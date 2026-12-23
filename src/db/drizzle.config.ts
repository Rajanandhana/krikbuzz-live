import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

// Prefer unpooled URL for Neon schema migrations, then pooled DATABASE_URL, then Cloud SQL SQL_*.
const migrationUrl =
  process.env['DATABASE_URL_UNPOOLED']?.trim() || process.env['DATABASE_URL']?.trim();

function buildDbCredentials() {
  if (migrationUrl) {
    let parsed: URL;
    try {
      parsed = new URL(migrationUrl);
    } catch {
      throw new Error('DATABASE_URL / DATABASE_URL_UNPOOLED is not a valid PostgreSQL URL.');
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

    if (shouldUseSsl && parsed.searchParams.has('sslmode')) {
      parsed.searchParams.delete('sslmode');
    }
    if (parsed.searchParams.has('channel_binding')) {
      parsed.searchParams.delete('channel_binding');
    }

    return {
      url: parsed.toString(),
      ssl: shouldUseSsl ? { rejectUnauthorized: true } : false,
    };
  }

  const sqlHost = process.env['SQL_HOST'];
  const sqlDbName = process.env['SQL_DB_NAME'];
  const user = process.env['SQL_ADMIN_USER'];
  const password = process.env['SQL_ADMIN_PASSWORD'];

  if (!sqlHost) throw new Error('Set DATABASE_URL (Neon) or SQL_HOST (Cloud SQL).');
  if (!sqlDbName) throw new Error('SQL_DB_NAME must be set when DATABASE_URL is not provided.');
  if (!user) throw new Error('SQL_ADMIN_USER must be set when DATABASE_URL is not provided.');
  if (!password) {
    throw new Error('SQL_ADMIN_PASSWORD must be set when DATABASE_URL is not provided.');
  }

  return {
    host: sqlHost,
    user,
    password,
    database: sqlDbName,
    ssl: process.env['SQL_SSL'] === 'true' ? { rejectUnauthorized: true } : false,
  };
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: buildDbCredentials(),
  verbose: true,
});
