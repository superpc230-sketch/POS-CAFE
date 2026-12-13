/**
 * Server untuk uji browser (Playwright): kosongkan database e2e, lalu jalankan bundel produksi (dist/main.js).
 * Hanya mau jalan pada database yang namanya berakhiran _e2e atau _test.
 */
import postgres from 'postgres';
import { assertThrowawayDatabase } from './throwaway-db.mjs';

const url = assertThrowawayDatabase(process.env.DATABASE_URL, 'E2E_DATABASE_URL');
const sql = postgres(url, { max: 1, onnotice: () => {} });
await sql`drop schema if exists public cascade`;
await sql`drop schema if exists drizzle cascade`;
await sql`create schema public`;
await sql.end();
await import('../dist/main.js');
