import { pool, hasDatabaseConfig } from './index.ts';

let schemaReady = false;
let schemaPromise: Promise<void> | null = null;
let userColumnsCache = new Set<string>();

export function hasUserColumn(colName: string): boolean {
  if (userColumnsCache.size === 0) return false;
  return userColumnsCache.has(colName);
}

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

const REQUIRED_COLUMNS: Record<string, Array<{ name: string; ddl: string }>> = {
  users: [
    { name: 'uid', ddl: '"uid" text' },
    { name: 'email', ddl: '"email" text' },
    { name: 'name', ddl: '"name" text NOT NULL DEFAULT \'\'' },
    { name: 'password_hash', ddl: '"password_hash" text' },
    { name: 'role', ddl: '"role" text NOT NULL DEFAULT \'fan\'' },
    { name: 'avatar_url', ddl: '"avatar_url" text' },
    { name: 'created_at', ddl: '"created_at" timestamp NOT NULL DEFAULT now()' },
  ],
  matches: [
    { name: 'title', ddl: '"title" text NOT NULL DEFAULT \'\'' },
    { name: 'format', ddl: '"format" text NOT NULL DEFAULT \'T20\'' },
    { name: 'tournament', ddl: '"tournament" text NOT NULL DEFAULT \'Krikbuzz Premier Series\'' },
    { name: 'venue', ddl: '"venue" text NOT NULL DEFAULT \'\'' },
    { name: 'team_a', ddl: '"team_a" text NOT NULL DEFAULT \'\'' },
    { name: 'team_a_short', ddl: '"team_a_short" text NOT NULL DEFAULT \'\'' },
    { name: 'team_a_color', ddl: '"team_a_color" text NOT NULL DEFAULT \'#16C7B7\'' },
    { name: 'team_b', ddl: '"team_b" text NOT NULL DEFAULT \'\'' },
    { name: 'team_b_short', ddl: '"team_b_short" text NOT NULL DEFAULT \'\'' },
    { name: 'team_b_color', ddl: '"team_b_color" text NOT NULL DEFAULT \'#FF9F43\'' },
    { name: 'status', ddl: '"status" text NOT NULL DEFAULT \'live\'' },
    { name: 'current_innings', ddl: '"current_innings" integer NOT NULL DEFAULT 1' },
    { name: 'overs_limit', ddl: '"overs_limit" integer NOT NULL DEFAULT 20' },
    { name: 'target', ddl: '"target" integer' },
    { name: 'toss_summary', ddl: '"toss_summary" text' },
    { name: 'result_summary', ddl: '"result_summary" text' },
    { name: 'is_demo', ddl: '"is_demo" boolean NOT NULL DEFAULT false' },
    { name: 'current_seq', ddl: '"current_seq" integer NOT NULL DEFAULT 0' },
    { name: 'sim_paused', ddl: '"sim_paused" boolean NOT NULL DEFAULT false' },
    { name: 'scheduled_at', ddl: '"scheduled_at" timestamp NOT NULL DEFAULT now()' },
    { name: 'created_at', ddl: '"created_at" timestamp NOT NULL DEFAULT now()' },
  ],
  innings: [
    { name: 'total_runs', ddl: '"total_runs" integer NOT NULL DEFAULT 0' },
    { name: 'wickets', ddl: '"wickets" integer NOT NULL DEFAULT 0' },
    { name: 'legal_balls', ddl: '"legal_balls" integer NOT NULL DEFAULT 0' },
    { name: 'extras', ddl: '"extras" integer NOT NULL DEFAULT 0' },
    { name: 'status', ddl: '"status" text NOT NULL DEFAULT \'in_progress\'' },
    { name: 'summary', ddl: '"summary" text' },
    { name: 'updated_at', ddl: '"updated_at" timestamp NOT NULL DEFAULT now()' },
  ],
  balls: [
    { name: 'non_striker', ddl: '"non_striker" text NOT NULL DEFAULT \'\'' },
    { name: 'runs_batter', ddl: '"runs_batter" integer NOT NULL DEFAULT 0' },
    { name: 'runs_extras', ddl: '"runs_extras" integer NOT NULL DEFAULT 0' },
    { name: 'extra_type', ddl: '"extra_type" text' },
    { name: 'is_legal', ddl: '"is_legal" boolean NOT NULL DEFAULT true' },
    { name: 'is_wicket', ddl: '"is_wicket" boolean NOT NULL DEFAULT false' },
    { name: 'wicket_type', ddl: '"wicket_type" text' },
    { name: 'player_out', ddl: '"player_out" text' },
    { name: 'commentary', ddl: '"commentary" text' },
    { name: 'created_at', ddl: '"created_at" timestamp NOT NULL DEFAULT now()' },
  ],
  predictions: [
    { name: 'actual_runs', ddl: '"actual_runs" integer' },
    { name: 'points_awarded', ddl: '"points_awarded" integer' },
    { name: 'status', ddl: '"status" text NOT NULL DEFAULT \'pending\'' },
    { name: 'created_at', ddl: '"created_at" timestamp NOT NULL DEFAULT now()' },
  ],
  prediction_scores: [
    { name: 'scored_at', ddl: '"scored_at" timestamp NOT NULL DEFAULT now()' },
  ],
  chat_messages: [
    { name: 'user_avatar', ddl: '"user_avatar" text' },
    { name: 'is_blocked', ddl: '"is_blocked" boolean NOT NULL DEFAULT false' },
    { name: 'moderation_reason', ddl: '"moderation_reason" text' },
    { name: 'created_at', ddl: '"created_at" timestamp NOT NULL DEFAULT now()' },
  ],
  ai_commentary: [
    { name: 'source', ddl: '"source" text NOT NULL DEFAULT \'gemini\'' },
    { name: 'created_at', ddl: '"created_at" timestamp NOT NULL DEFAULT now()' },
  ],
};

const REQUIRED_TABLES = Object.keys(REQUIRED_COLUMNS);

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
        // Read-only check first so least-privilege runtime roles without CREATE/ALTER
        // privileges on schema `public` never fail with 42501 when schema is already synced.
        const existingTablesRes = await client.query<{ table_name: string }>(
          `SELECT table_name FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
          [REQUIRED_TABLES],
        );
        const presentTables = new Set(existingTablesRes.rows.map((r) => r.table_name));
        const missingTables = REQUIRED_TABLES.filter((t) => !presentTables.has(t));

        const existingColsRes = await client.query<{ table_name: string; column_name: string }>(
          `SELECT table_name, column_name FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
          [REQUIRED_TABLES],
        );
        const colsByTable = new Map<string, Set<string>>();
        for (const row of existingColsRes.rows) {
          let set = colsByTable.get(row.table_name);
          if (!set) {
            set = new Set<string>();
            colsByTable.set(row.table_name, set);
          }
          set.add(row.column_name);
        }
        userColumnsCache = colsByTable.get('users') ?? new Set<string>();

        const missingCols: Array<{ table: string; col: { name: string; ddl: string } }> = [];
        for (const [table, cols] of Object.entries(REQUIRED_COLUMNS)) {
          if (!presentTables.has(table)) continue;
          const existing = colsByTable.get(table) ?? new Set<string>();
          for (const col of cols) {
            if (!existing.has(col.name)) {
              missingCols.push({ table, col });
            }
          }
        }

        if (missingTables.length === 0 && missingCols.length === 0) {
          // If legacy full_name exists on production Neon, safely ensure a default and backfill NULL/empty rows.
          if (userColumnsCache.has('full_name')) {
            try {
              await client.query(`ALTER TABLE "users" ALTER COLUMN "full_name" SET DEFAULT ''`);
            } catch (e) {
              const code = extractPgCode(e);
              if (code === '42501') {
                console.warn('[db] Permission denied (42501) updating legacy full_name default. Runtime inserts will still populate full_name.');
              } else {
                console.warn('[db] Note on legacy full_name default:', (e as Error)?.message || e);
              }
            }
            try {
              await client.query(
                `UPDATE "users" SET "full_name" = COALESCE(NULLIF("full_name", ''), NULLIF("name", ''), split_part("email", '@', 1), 'User') WHERE "full_name" IS NULL OR "full_name" = ''`,
              );
            } catch (e) {
              const code = extractPgCode(e);
              if (code === '42501') {
                console.warn('[db] Permission denied (42501) backfilling legacy full_name rows. Runtime inserts will still populate full_name.');
              } else {
                console.warn('[db] Note on legacy full_name backfill:', (e as Error)?.message || e);
              }
            }
          }
          schemaReady = true;
          return;
        }

        // Only run strictly additive DDL (never DROP, DELETE, or overwrite existing data).
        if (missingTables.length > 0) {
          console.log('[db] Creating missing tables:', missingTables);
          for (const stmt of SCHEMA_STATEMENTS) {
            try {
              await client.query(stmt);
            } catch (err: unknown) {
              if (extractPgCode(err) === '42501') {
                console.warn('[db] Permission denied (42501) to create table. Proceeding.');
              } else {
                throw err;
              }
            }
          }
        }

        for (const { table, col } of missingCols) {
          console.log(`[db] Adding missing column ${table}.${col.name}`);
          try {
            await client.query(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS ${col.ddl}`);
            if (table === 'users' && col.name === 'uid') {
              await client.query(
                `CREATE UNIQUE INDEX IF NOT EXISTS "users_uid_unique" ON "users" ("uid")`,
              );
            }
            if (table === 'users' && col.name === 'email') {
              await client.query(
                `CREATE UNIQUE INDEX IF NOT EXISTS "users_email_unique" ON "users" ("email")`,
              );
            }
            if (table === 'users') {
              userColumnsCache.add(col.name);
            }
          } catch (err: unknown) {
            if (extractPgCode(err) === '42501') {
              console.warn(`[db] Permission denied (42501) on table ${table} column ${col.name}. Proceeding.`);
            } else {
              throw err;
            }
          }
        }

        // Non-destructively ensure defaults and backfill existing columns to prevent 23502 NOT NULL violations
        try {
          await client.query(`ALTER TABLE "users" ALTER COLUMN "name" SET DEFAULT ''`);
          await client.query(`ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'fan'`);
          await client.query(`ALTER TABLE "users" ALTER COLUMN "created_at" SET DEFAULT now()`);
          if (userColumnsCache.has('full_name')) {
            await client.query(`ALTER TABLE "users" ALTER COLUMN "full_name" SET DEFAULT ''`);
            await client.query(
              `UPDATE "users" SET "full_name" = COALESCE(NULLIF("full_name", ''), NULLIF("name", ''), split_part("email", '@', 1), 'User') WHERE "full_name" IS NULL OR "full_name" = ''`,
            );
          }
        } catch (e) {
          const code = extractPgCode(e);
          if (code === '42501') {
            console.warn('[db] Permission denied (42501) to set column defaults. Proceeding with existing schema.');
          } else {
            console.warn('[db] Note on setting users column defaults:', (e as Error)?.message || e);
          }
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
  const err = error as {
    code?: string;
    column?: string;
    table?: string;
    constraint?: string;
    detail?: string;
    message?: string;
    cause?: {
      code?: string;
      column?: string;
      table?: string;
      constraint?: string;
      detail?: string;
      message?: string;
    };
  };
  // Drizzle ORM wraps pg errors inside err.cause; prefer cause fields so real PG diagnostics are never lost.
  const cause = err?.cause;
  const code = String(cause?.code || err?.code || 'UNKNOWN');
  const column = String(cause?.column || err?.column || '');
  const table = String(cause?.table || err?.table || '');
  const constraint = String(cause?.constraint || err?.constraint || '');
  const detail = String(cause?.detail || err?.detail || '');
  const rawMessage = String(cause?.message || err?.message || fallback);

  if (!hasDatabaseConfig() || rawMessage.includes('Database is not configured')) {
    return {
      status: 500,
      code: 'DB_NOT_CONFIGURED',
      userMessage: 'Database is not configured on the server. Set DATABASE_URL in Render.',
      logMessage: 'Missing DATABASE_URL / SQL_* configuration',
    };
  }
  if (code === '23502') {
    return {
      status: 500,
      code,
      userMessage: `Database not-null constraint violation (23502) on column "${column || 'unknown'}" (table: "${table || 'users'}").`,
      logMessage: `[DB 23502] table=${table} column=${column} constraint=${constraint} detail=${detail} msg=${rawMessage}`,
    };
  }
  if (code === '23505') {
    return {
      status: 409,
      code,
      userMessage: 'An account with this email already exists.',
      logMessage: `[DB 23505] table=${table} constraint=${constraint} detail=${detail} msg=${rawMessage}`,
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
    const match = rawMessage.match(/column\s+"?([a-zA-Z0-9_.]+)"?(?:\s+of\s+relation\s+"?([a-zA-Z0-9_]+)"?)?\s+does not exist/i);
    const detail = match
      ? match[2]
        ? `${match[2]}.${match[1]}`
        : match[1]
      : 'unknown column';
    return {
      status: 500,
      code,
      userMessage: `Database column mismatch (42703): missing "${detail}". Run npm run db:push to sync the schema.`,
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
