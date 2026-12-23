import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export function hasDatabaseConfig(): boolean {
  return Boolean(process.env['DATABASE_URL']?.trim() || process.env['SQL_HOST']?.trim());
}

function buildPoolConfig(): PoolConfig {
  const databaseUrl = process.env['DATABASE_URL']?.trim();

  if (databaseUrl) {
    let parsed: URL;
    try {
      parsed = new URL(databaseUrl);
    } catch {
      throw new Error('DATABASE_URL is not a valid PostgreSQL connection URL.');
    }

    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    const isLocalHost =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1';

    const shouldUseSsl =
      process.env['SQL_SSL'] === 'true' ||
      (sslMode !== 'disable' &&
        (!isLocalHost || sslMode === 'require' || sslMode === 'verify-full'));

    // Strip sslmode and channel_binding so explicit Node TLS options work reliably on Neon + pg v8.
    if (shouldUseSsl && parsed.searchParams.has('sslmode')) {
      parsed.searchParams.delete('sslmode');
    }
    if (parsed.searchParams.has('channel_binding')) {
      parsed.searchParams.delete('channel_binding');
    }

    return {
      connectionString: parsed.toString(),
      ssl: shouldUseSsl ? { rejectUnauthorized: true } : false,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
    };
  }

  return {
    host: process.env['SQL_HOST'],
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
    ssl: process.env['SQL_SSL'] === 'true' ? { rejectUnauthorized: true } : false,
    max: 12,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  };
}

export const createPool = () => {
  if (!global._postgresPool) {
    const poolInstance = new Pool(buildPoolConfig());

    poolInstance.on('error', (err) => {
      // Prevent unhandled 'error' event crash when Neon closes idle or scaled-to-zero connections.
      console.warn('[db] Idle SQL pool client connection dropped/terminated:', err.message);
    });

    global._postgresPool = poolInstance;
  }
  return global._postgresPool;
};

export const pool = createPool();
export const db = drizzle(pool, { schema });
