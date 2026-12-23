import { pool, hasDatabaseConfig } from './index.ts';

let schemaReady = false;
let schemaPromise: Promise<void> | null = null;

// Purely additive, non-destructive schema initialization (CREATE TABLE/INDEX IF NOT EXISTS).
// Never drops, alters, or deletes existing data.
const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS "users" (
    "id" serial PRIMARY KEY NOT NULL,
    "uid" text UNIQUE,
    "email" text NOT NULL UNIQUE,
    "name" text NOT NULL,
    "password_hash" text,
    "role" text NOT NULL DEFAULT 'fan',
    "avatar_url" text,
    "created_at" timestamp DEFAULT now() NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "matches" (
    "id" text PRIMARY KEY NOT NULL,
    "title" text NOT NULL,
    "format" text NOT NULL DEFAULT 'T20',
    "tournament" text NOT NULL DEFAULT 'Krikbuzz Premier Series',
    "venue" text NOT NULL,
    "team_a" text NOT NULL,
    "team_a_short" text NOT NULL,
    "team_a_color" text NOT NULL DEFAULT '#16C7B7',
    "team_b" text NOT NULL,
    "team_b_short" text NOT NULL,
    "team_b_color" text NOT NULL DEFAULT '#FF9F43',
    "status" text NOT NULL DEFAULT 'live',
    "current_innings" integer NOT NULL DEFAULT 1,
    "overs_limit" integer NOT NULL DEFAULT 20,
    "target" integer,
    "toss_summary" text,
    "result_summary" text,
    "is_demo" boolean NOT NULL DEFAULT false,
    "current_seq" integer NOT NULL DEFAULT 0,
    "sim_paused" boolean NOT NULL DEFAULT false,
    "scheduled_at" timestamp DEFAULT now() NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "innings" (
    "id" serial PRIMARY KEY NOT NULL,
    "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
    "innings_number" integer NOT NULL,
    "batting_team" text NOT NULL,
    "bowling_team" text NOT NULL,
    "total_runs" integer NOT NULL DEFAULT 0,
    "wickets" integer NOT NULL DEFAULT 0,
    "legal_balls" integer NOT NULL DEFAULT 0,
    "extras" integer NOT NULL DEFAULT 0,
    "status" text NOT NULL DEFAULT 'in_progress',
    "summary" text,
    "updated_at" timestamp DEFAULT now() NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "innings_match_num_idx" ON "innings" ("match_id", "innings_number")`,
  `CREATE TABLE IF NOT EXISTS "balls" (
    "id" serial PRIMARY KEY NOT NULL,
    "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
    "seq" integer NOT NULL,
    "innings" integer NOT NULL,
    "over" integer NOT NULL,
    "ball_in_over" integer NOT NULL,
    "batter" text NOT NULL,
    "non_striker" text NOT NULL DEFAULT '',
    "bowler" text NOT NULL,
    "runs_batter" integer NOT NULL DEFAULT 0,
    "runs_extras" integer NOT NULL DEFAULT 0,
    "total_runs" integer NOT NULL,
    "extra_type" text,
    "is_legal" boolean NOT NULL DEFAULT true,
    "is_wicket" boolean NOT NULL DEFAULT false,
    "wicket_type" text,
    "player_out" text,
    "commentary" text,
    "created_at" timestamp DEFAULT now() NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "balls_match_seq_idx" ON "balls" ("match_id", "seq")`,
  `CREATE INDEX IF NOT EXISTS "balls_match_innings_over_idx" ON "balls" ("match_id", "innings", "over")`,
  `CREATE TABLE IF NOT EXISTS "predictions" (
    "id" serial PRIMARY KEY NOT NULL,
    "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
    "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
    "innings" integer NOT NULL,
    "over" integer NOT NULL,
    "bucket" text NOT NULL,
    "actual_runs" integer,
    "points_awarded" integer,
    "status" text NOT NULL DEFAULT 'pending',
    "created_at" timestamp DEFAULT now() NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "predictions_unique_user_over_idx" ON "predictions" ("match_id", "user_id", "innings", "over")`,
  `CREATE TABLE IF NOT EXISTS "prediction_scores" (
    "id" serial PRIMARY KEY NOT NULL,
    "prediction_id" integer NOT NULL UNIQUE REFERENCES "predictions"("id") ON DELETE cascade,
    "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
    "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
    "innings" integer NOT NULL,
    "over" integer NOT NULL,
    "predicted_bucket" text NOT NULL,
    "actual_runs" integer NOT NULL,
    "actual_bucket" text NOT NULL,
    "points" integer NOT NULL,
    "scored_at" timestamp DEFAULT now() NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS "prediction_scores_match_user_idx" ON "prediction_scores" ("match_id", "user_id")`,
  `CREATE TABLE IF NOT EXISTS "chat_messages" (
    "id" serial PRIMARY KEY NOT NULL,
    "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
    "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE cascade,
    "user_name" text NOT NULL,
    "user_avatar" text,
    "text" text NOT NULL,
    "is_blocked" boolean NOT NULL DEFAULT false,
    "moderation_reason" text,
    "created_at" timestamp DEFAULT now() NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS "chat_messages_match_created_idx" ON "chat_messages" ("match_id", "created_at")`,
  `CREATE TABLE IF NOT EXISTS "ai_commentary" (
    "id" serial PRIMARY KEY NOT NULL,
    "match_id" text NOT NULL REFERENCES "matches"("id") ON DELETE cascade,
    "ball_seq" integer NOT NULL,
    "line" text NOT NULL,
    "source" text NOT NULL DEFAULT 'gemini',
    "created_at" timestamp DEFAULT now() NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "ai_commentary_match_seq_idx" ON "ai_commentary" ("match_id", "ball_seq")`,
];

const REQUIRED_TABLES = [
  'users',
  'matches',
  'innings',
  'balls',
  'predictions',
  'prediction_scores',
  'chat_messages',
  'ai_commentary',
];

export async function ensureSchema(): Promise<void> {
  if (schemaReady) return;
  if (!schemaPromise) {
    schemaPromise = (async () => {
      if (!hasDatabaseConfig()) {
        throw new Error(
          'Database is not configured. Set DATABASE_URL (Neon) or SQL_HOST/SQL_USER/SQL_PASSWORD/SQL_DB_NAME.',
        );
      }
      const client = await pool.connect();
      try {
        // Check existing tables first (read-only) so least-privilege runtime roles
        // without CREATE privilege on schema `public` never fail with 42501.
        const existing = await client.query<{ table_name: string }>(
          `SELECT table_name FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
          [REQUIRED_TABLES],
        );
        const present = new Set(existing.rows.map((r) => r.table_name));
        const allPresent = REQUIRED_TABLES.every((t) => present.has(t));

        if (allPresent) {
          schemaReady = true;
          return;
        }

        // Only run additive CREATE TABLE/INDEX IF NOT EXISTS when tables are actually missing
        // (e.g., fresh Neon database on Render).
        for (const stmt of SCHEMA_STATEMENTS) {
          await client.query(stmt);
        }
        schemaReady = true;
      } finally {
        client.release();
      }
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  await schemaPromise;
}

export interface SafeDbError {
  status: number;
  code: string;
  userMessage: string;
  logMessage: string;
}

export function extractPgCode(error: unknown): string {
  const err = error as { code?: string; cause?: { code?: string } };
  return String(err?.code || err?.cause?.code || '');
}

export function describeDbError(error: unknown, fallback: string): SafeDbError {
  const err = error as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = String(err?.code || err?.cause?.code || 'UNKNOWN');
  const rawMessage = String(err?.message || err?.cause?.message || fallback);

  if (!hasDatabaseConfig() || rawMessage.includes('Database is not configured')) {
    return {
      status: 500,
      code: 'DB_NOT_CONFIGURED',
      userMessage: 'Database is not configured on the server. Set DATABASE_URL in Render.',
      logMessage: 'Missing DATABASE_URL / SQL_* configuration',
    };
  }
  if (code === '23505') {
    return {
      status: 409,
      code,
      userMessage: 'An account with this email already exists.',
      logMessage: rawMessage,
    };
  }
  if (code === '42P01') {
    return {
      status: 500,
      code,
      userMessage: 'Database table is missing (42P01). Run schema setup (npm run db:push) and retry.',
      logMessage: rawMessage,
    };
  }
  if (code === '28P01') {
    return {
      status: 500,
      code,
      userMessage: 'Database authentication failed (28P01). Check DATABASE_URL credentials on Render.',
      logMessage: rawMessage,
    };
  }
  if (code === '3D000') {
    return {
      status: 500,
      code,
      userMessage: 'Database not found (3D000). Check the database name in DATABASE_URL.',
      logMessage: rawMessage,
    };
  }
  if (code === '42501') {
    return {
      status: 500,
      code,
      userMessage: 'Database permission denied (42501). Run npm run db:push using your database owner URL.',
      logMessage: rawMessage,
    };
  }
  if (code === '42703') {
    return {
      status: 500,
      code,
      userMessage: 'Database column mismatch (42703). Run npm run db:push to sync the schema.',
      logMessage: rawMessage,
    };
  }
  if (
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'ETIMEDOUT' ||
    code === 'EAI_AGAIN' ||
    code === '57P01'
  ) {
    return {
      status: 503,
      code,
      userMessage: `Database is unreachable (${code}). Check Neon DATABASE_URL and retry.`,
      logMessage: rawMessage,
    };
  }
  if (
    code.startsWith('ERR_TLS') ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    rawMessage.toLowerCase().includes('ssl')
  ) {
    return {
      status: 500,
      code,
      userMessage: `Database SSL connection failed (${code}). Check Neon SSL settings.`,
      logMessage: rawMessage,
    };
  }
  if (rawMessage.includes('not a valid PostgreSQL connection URL')) {
    return {
      status: 500,
      code: 'DB_INVALID_URL',
      userMessage: 'DATABASE_URL on the server is malformed. Paste the exact Neon connection string.',
      logMessage: rawMessage,
    };
  }

  return {
    status: 500,
    code,
    userMessage: fallback,
    logMessage: rawMessage,
  };
}
