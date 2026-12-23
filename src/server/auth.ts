import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db, pool } from '../db/index.ts';
import { describeDbError, ensureSchema, extractPgCode, hasUserColumn } from '../db/bootstrap.ts';
import { users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

// Ephemeral fallback avoids hardcoding any secret while keeping dev restarts safe.
const JWT_SECRET = process.env['JWT_SECRET'] || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

const DEFAULT_ADMIN_EMAIL = (process.env['ADMIN_EMAIL'] || '').trim().toLowerCase();

function isConfiguredAdminEmail(email: string): boolean {
  return Boolean(DEFAULT_ADMIN_EMAIL) && email.trim().toLowerCase() === DEFAULT_ADMIN_EMAIL;
}

export interface PublicUser {
  id: number;
  uid: string | null;
  email: string;
  name: string;
  role: 'fan' | 'admin';
  avatarUrl: string | null;
  createdAt: Date;
}

export class AccountConflictError extends Error {
  public readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'AccountConflictError';
  }
}

export interface AuthRequest extends Request {
  authUser?: PublicUser;
}

interface RawUserRow {
  id: number;
  uid: string | null;
  email: string;
  name: string;
  password_hash: string | null;
  role: string;
  avatar_url: string | null;
  created_at: Date;
}

const PUBLIC_USER_COLUMNS = `"id", "uid", "email", "name", "role", "avatar_url", "created_at"`;

function mapRawPublicUser(row: RawUserRow): PublicUser {
  return {
    id: row.id,
    uid: row.uid ?? null,
    email: row.email,
    name: row.name,
    role: row.role === 'admin' ? 'admin' : 'fan',
    avatarUrl: row.avatar_url ?? null,
    createdAt: row.created_at,
  };
}

export async function createUserWithPassword(params: {
  email: string;
  name: string;
  password: string;
  role: 'admin' | 'fan';
}): Promise<PublicUser> {
  await ensureSchema();
  const passwordHash = hashPassword(params.password);
  const includeFullName = hasUserColumn('full_name');
  const result = includeFullName
    ? await pool.query<RawUserRow>(
        `INSERT INTO "users" ("email", "name", "full_name", "password_hash", "role")
         VALUES ($1, $2, $3, $4, $5)
         RETURNING ${PUBLIC_USER_COLUMNS}`,
        [params.email, params.name, params.name, passwordHash, params.role],
      )
    : await pool.query<RawUserRow>(
        `INSERT INTO "users" ("email", "name", "password_hash", "role")
         VALUES ($1, $2, $3, $4)
         RETURNING ${PUBLIC_USER_COLUMNS}`,
        [params.email, params.name, passwordHash, params.role],
      );
  return mapRawPublicUser(result.rows[0]);
}

export async function updateUserProfile(params: {
  userId: number;
  name: string;
  avatarUrl: string | null;
}): Promise<PublicUser> {
  await ensureSchema();
  const includeFullName = hasUserColumn('full_name');
  const result = includeFullName
    ? await pool.query<RawUserRow>(
        `UPDATE "users"
         SET "name" = $1, "full_name" = $2, "avatar_url" = $3
         WHERE "id" = $4
         RETURNING ${PUBLIC_USER_COLUMNS}`,
        [params.name, params.name, params.avatarUrl, params.userId],
      )
    : await pool.query<RawUserRow>(
        `UPDATE "users"
         SET "name" = $1, "avatar_url" = $2
         WHERE "id" = $3
         RETURNING ${PUBLIC_USER_COLUMNS}`,
        [params.name, params.avatarUrl, params.userId],
      );
  return mapRawPublicUser(result.rows[0]);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  let normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  while (normalized.length % 4 !== 0) {
    normalized += '=';
  }
  return Buffer.from(normalized, 'base64').toString('utf8');
}

export function signAppToken(user: { id: number; email: string }): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  // Role is deliberately omitted from trust assumptions; server always reads role from PostgreSQL.
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: String(user.id),
      email: user.email,
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
    }),
  );
  const signature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest();
  return `${header}.${payload}.${base64UrlEncode(signature)}`;
}

export function verifyAppToken(token: string): { userId: number; email: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest(),
  );
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(payload)) as {
      sub?: string;
      email?: string;
      exp?: number;
    };
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.sub || !parsed.exp || parsed.exp < now) return null;
    const userId = Number(parsed.sub);
    if (!Number.isInteger(userId) || userId <= 0) return null;
    return { userId, email: parsed.email || '' };
  } catch {
    return null;
  }
}

export function toPublicUser(row: typeof users.$inferSelect): PublicUser {
  return {
    id: row.id,
    uid: row.uid ?? null,
    email: row.email,
    name: row.name,
    role: row.role === 'admin' ? 'admin' : 'fan',
    avatarUrl: row.avatarUrl ?? null,
    createdAt: row.createdAt,
  };
}

export function resolveInitialRole(email: string): 'admin' | 'fan' {
  return isConfiguredAdminEmail(email) ? 'admin' : 'fan';
}

export async function syncFirebaseUser(params: {
  uid: string;
  email: string;
  emailVerified?: boolean;
  name?: string | null;
  picture?: string | null;
}): Promise<PublicUser> {
  const cleanEmail = params.email.toLowerCase().trim();
  const displayName =
    (params.name && params.name.trim()) ||
    cleanEmail.split('@')[0]?.replace(/[._-]/g, ' ') ||
    'Cricket Fan';

  await ensureSchema();
  const includeFullName = hasUserColumn('full_name');

  const maxRetries = 3;
  let attempt = 0;

  while (attempt < maxRetries) {
    attempt++;
    try {
      // 1. Exact lookup by Firebase UID (primary identity for Google users)
      const existingByUid = await db
        .select()
        .from(users)
        .where(eq(users.uid, params.uid))
        .limit(1);

      if (existingByUid.length > 0) {
        const current = existingByUid[0];
        const nextRole =
          current.role === 'admin' || isConfiguredAdminEmail(cleanEmail) ? 'admin' : 'fan';
        const nextName = current.name || displayName;
        const nextAvatar = params.picture ?? current.avatarUrl ?? null;
        const updated = includeFullName
          ? await pool.query<RawUserRow>(
              `UPDATE "users"
               SET "email" = $1,
                   "name" = $2,
                   "full_name" = COALESCE(NULLIF("full_name", ''), $3),
                   "avatar_url" = $4,
                   "role" = $5
               WHERE "id" = $6
               RETURNING ${PUBLIC_USER_COLUMNS}`,
              [cleanEmail, nextName, nextName, nextAvatar, nextRole, current.id],
            )
          : await pool.query<RawUserRow>(
              `UPDATE "users"
               SET "email" = $1, "name" = $2, "avatar_url" = $3, "role" = $4
               WHERE "id" = $5
               RETURNING ${PUBLIC_USER_COLUMNS}`,
              [cleanEmail, nextName, nextAvatar, nextRole, current.id],
            );
        return mapRawPublicUser(updated.rows[0]);
      }

      // 2. Lookup by email address (handles linking an unlinked password account to Google sign-in)
      const existingByEmail = await db
        .select()
        .from(users)
        .where(eq(users.email, cleanEmail))
        .limit(1);

      if (existingByEmail.length > 0) {
        const current = existingByEmail[0];
        // SECURITY: Only link if no Firebase UID is bound yet, or if it already matches this UID.
        // Never overwrite or sign into an account owned by a different Firebase UID.
        if (current.uid && current.uid !== params.uid) {
          throw new AccountConflictError(
            'An account with this email is already linked to a different Google account.',
          );
        }
        // SECURITY: Require verified email from Firebase before linking an existing password account.
        if (!current.uid && params.emailVerified !== true) {
          throw new AccountConflictError(
            'Verify your email address with Google before linking this existing account.',
          );
        }

        const nextRole =
          current.role === 'admin' || isConfiguredAdminEmail(cleanEmail) ? 'admin' : 'fan';
        const nextName = current.name || displayName;
        const nextAvatar = params.picture ?? current.avatarUrl ?? null;
        const updated = includeFullName
          ? await pool.query<RawUserRow>(
              `UPDATE "users"
               SET "uid" = $1,
                   "name" = $2,
                   "full_name" = COALESCE(NULLIF("full_name", ''), $3),
                   "avatar_url" = $4,
                   "role" = $5
               WHERE "id" = $6 AND ("uid" IS NULL OR "uid" = $1)
               RETURNING ${PUBLIC_USER_COLUMNS}`,
              [params.uid, nextName, nextName, nextAvatar, nextRole, current.id],
            )
          : await pool.query<RawUserRow>(
              `UPDATE "users"
               SET "uid" = $1, "name" = $2, "avatar_url" = $3, "role" = $4
               WHERE "id" = $5 AND ("uid" IS NULL OR "uid" = $1)
               RETURNING ${PUBLIC_USER_COLUMNS}`,
              [params.uid, nextName, nextAvatar, nextRole, current.id],
            );

        if (updated.rows.length > 0) {
          return mapRawPublicUser(updated.rows[0]);
        }
        // Concurrent request bound a different UID; retry to resolve cleanly.
        continue;
      }

      // 3. Atomic first-time insert with ON CONFLICT (uid) to resolve concurrent requests cleanly.
      const initialRole = resolveInitialRole(cleanEmail);
      const inserted = includeFullName
        ? await pool.query<RawUserRow>(
            `INSERT INTO "users" ("uid", "email", "name", "full_name", "avatar_url", "role")
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT ("uid") DO UPDATE SET
               "email" = EXCLUDED."email",
               "full_name" = COALESCE(NULLIF("users"."full_name", ''), EXCLUDED."full_name"),
               "avatar_url" = COALESCE(EXCLUDED."avatar_url", "users"."avatar_url")
             RETURNING ${PUBLIC_USER_COLUMNS}`,
            [params.uid, cleanEmail, displayName, displayName, params.picture ?? null, initialRole],
          )
        : await pool.query<RawUserRow>(
            `INSERT INTO "users" ("uid", "email", "name", "avatar_url", "role")
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT ("uid") DO UPDATE SET
               "email" = EXCLUDED."email",
               "avatar_url" = COALESCE(EXCLUDED."avatar_url", "users"."avatar_url")
             RETURNING ${PUBLIC_USER_COLUMNS}`,
            [params.uid, cleanEmail, displayName, params.picture ?? null, initialRole],
          );

      if (inserted.rows.length > 0) {
        return mapRawPublicUser(inserted.rows[0]);
      }
    } catch (error: unknown) {
      if (error instanceof AccountConflictError) {
        throw error;
      }

      const code = extractPgCode(error);
      const isTransient =
        code === '40001' || // serialization_failure
        code === '40P01' || // deadlock_detected
        code === '08006' || // connection_failure
        code === '08001' || // sqlclient_unable_to_establish_sqlconnection
        code === '57P01';   // admin_shutdown

      if ((code === '23505' || isTransient) && attempt < maxRetries) {
        const delayMs = Math.min(1000 * Math.pow(2, attempt - 1), 4000) + Math.random() * 200;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }

      // On final unique violation, resolve ONLY if UID matches (or email account is unlinked).
      if (code === '23505') {
        const retryByUid = await db
          .select()
          .from(users)
          .where(eq(users.uid, params.uid))
          .limit(1);
        if (retryByUid.length > 0) return toPublicUser(retryByUid[0]);

        const retryByEmail = await db
          .select()
          .from(users)
          .where(eq(users.email, cleanEmail))
          .limit(1);
        if (retryByEmail.length > 0) {
          if (retryByEmail[0].uid && retryByEmail[0].uid !== params.uid) {
            throw new AccountConflictError(
              'An account with this email is already linked to a different Google account.',
            );
          }
          if (!retryByEmail[0].uid) {
            throw new AccountConflictError(
              'An account with this email already exists. Sign in with your password or retry Google linking.',
            );
          }
          return toPublicUser(retryByEmail[0]);
        }
      }

      throw error;
    }
  }

  throw new Error('Failed to synchronize user account after multiple attempts.');
}

export async function authenticateToken(token: string): Promise<PublicUser | null> {
  if (!token) return null;

  // 1) App-issued HS256 JWT (from /api/auth/signup or /api/auth/login)
  const appPayload = verifyAppToken(token);
  if (appPayload) {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.id, appPayload.userId))
      .limit(1);
    return rows.length > 0 ? toPublicUser(rows[0]) : null;
  }

  // 2) Firebase ID token (from Google Sign-In)
  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch (error: unknown) {
    const fbErr = error as { code?: string; message?: string };
    // Log error code/message only — never log the raw token string.
    console.warn('Firebase ID token verification failed:', {
      code: fbErr?.code || 'unknown',
      message: fbErr?.message || 'Verification failed',
      expectedProjectId: adminAuth.app.options.projectId,
    });
    return null;
  }

  if (!decoded.uid || !decoded.email) {
    console.warn('Firebase ID token missing uid or email claim.');
    return null;
  }

  // Keep DB sync outside the token-verification catch so PostgreSQL errors surface as 500
  // instead of being misreported as 401 "Invalid Firebase ID token.".
  return await syncFirebaseUser({
    uid: decoded.uid,
    email: decoded.email,
    emailVerified: decoded.email_verified === true,
    name: decoded.name,
    picture: decoded.picture,
  });
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is missing.' });
    return;
  }

  try {
    const user = await authenticateToken(token);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
      return;
    }
    req.authUser = user;
    next();
  } catch (error) {
    if (error instanceof AccountConflictError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    const safe = describeDbError(error, 'Authentication service unavailable.');
    console.error('Auth verification error:', { code: safe.code, message: safe.logMessage });
    res.status(safe.status).json({ error: safe.userMessage });
  }
};

export const requireAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.authUser.role !== 'admin') {
    res.status(403).json({ error: 'Forbidden: administrator access required.' });
    return;
  }
  next();
};
