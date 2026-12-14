/**
 * "Foto" data POS untuk Tablet POS offline (Fase 2, doc 07).
 *
 * Tablet menyimpan foto ini di perangkat. Saat internet mati, kasir tetap bisa membuka meja,
 * mencatat pesanan, dan menerima tunai memakai menu, harga, meja, dan pengaturan terakhir ini.
 * Dibaca dalam satu transaksi REPEATABLE READ supaya semua bagiannya dari waktu yang sama.
 */
import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { canonicalJson, PAID_QUEUE_HOURS, type OfflineUser, type PosSnapshot, type PosSnapshotResponse } from '@pos/shared';
import type { Db, DbOrTx } from '../db/client';
import { deviceUserKeys, devices, outlets, users } from '../db/schema';
import { loadUserGrants } from '../auth/sessions';
import { readSettings } from './settings';
import { sessionDetails } from './pos';
import { listIssues } from './pos-sync';
import { loadFloors, loadMenu } from '../routes/pos-master';

/** Tagihan yang baru ditutup tetap dikirim sebentar (untuk cetak ulang/cek di tablet). */
const RECENT_CLOSED_MINUTES = 30;
const RECENT_CLOSED_MAX = 30;

export async function buildSnapshot(db: Db, deviceId: string, outletId: string, clientEtag: string | null): Promise<PosSnapshotResponse> {
  const body = await db.transaction(
    async (tx) => {
      const [device] = await tx
        .select({ id: devices.id, name: devices.name, billPrefix: devices.billPrefix, isOfflinePos: devices.isOfflinePos, lastSeq: devices.lastSeq })
        .from(devices)
        .where(eq(devices.id, deviceId));
      const [outlet] = await tx.select({ id: outlets.id, name: outlets.name, timezone: outlets.timezone }).from(outlets).where(eq(outlets.id, outletId));

      const sessionIds = await tx.execute<{ id: string }>(sql`
        (select id from table_sessions where outlet_id = ${outletId} and status = 'OPEN')
        union
        (select s.id from table_sessions s where s.outlet_id = ${outletId} and s.status = 'PAID'
           and s.closed_at > now() - make_interval(hours => ${PAID_QUEUE_HOURS})
           and exists (select 1 from order_items x where x.session_id = s.id and not x.is_done and x.cancelled_qty < x.qty))
        union
        (select id from (select id from table_sessions where outlet_id = ${outletId} and status <> 'OPEN'
           and closed_at > now() - make_interval(mins => ${RECENT_CLOSED_MINUTES})
           order by closed_at desc limit ${RECENT_CLOSED_MAX}) recent)`);

      const [settings, floorRows, menu, sessions, people, issues, counters] = await Promise.all([
        readSettings(tx, outletId),
        loadFloors(tx, outletId, false),
        loadMenu(tx, outletId, false),
        sessionDetails(
          tx,
          outletId,
          [...sessionIds].map((r) => r.id),
        ),
        // Pengguna yang punya kunci di tablet ini (pernah masuk di sini saat online).
        tx
          .select({
            id: users.id,
            displayName: users.displayName,
            username: users.username,
            isOwner: users.isOwner,
            status: users.status,
            mustChange: users.mustChangeCredential,
            hasPin: sql<boolean>`exists (select 1 from device_user_pins p where p.device_id = ${deviceId} and p.user_id = ${users.id})`,
          })
          .from(deviceUserKeys)
          .innerJoin(users, eq(users.id, deviceUserKeys.userId))
          .where(and(eq(deviceUserKeys.deviceId, deviceId), eq(users.outletId, outletId))),
        listIssues(tx, outletId, { state: 'open', deviceId, limit: 50 }),
        billCounters(tx, outletId, deviceId),
      ]);
      const offlineUsers: OfflineUser[] = [];
      for (const u of people.sort((a, b) => a.displayName.localeCompare(b.displayName))) {
        const g = await loadUserGrants(tx, u.id, u.isOwner);
        offlineUsers.push({
          id: u.id,
          displayName: u.displayName,
          username: u.username,
          isOwner: u.isOwner,
          permissions: [...g.permissions].filter((p) => p.startsWith('pos.')).sort(),
          hasPin: u.hasPin,
          canWork: u.status === 'ACTIVE' && !u.mustChange,
        });
      }
      const snapshot: Omit<PosSnapshot, 'etag' | 'serverTime'> = {
        device: { id: device!.id, name: device!.name, billPrefix: device!.billPrefix, isOfflinePos: device!.isOfflinePos },
        lastSeq: device!.lastSeq,
        billCounters: counters,
        outlet: outlet!,
        settings,
        floors: floorRows.map((f) => ({
          id: f.id,
          name: f.name,
          sortOrder: f.sortOrder,
          tables: f.tables.map((t) => ({ id: t.id, floorId: t.floorId, code: t.code, sortOrder: t.sortOrder, needsCleaning: t.needsCleaning })),
        })),
        menu,
        sessions: sessions.sort((a, b) => a.openedAt.localeCompare(b.openedAt) || a.id.localeCompare(b.id)),
        users: offlineUsers,
        issues,
      };
      return snapshot;
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
  const etag = createHash('sha256').update(canonicalJson(body)).digest('base64url').slice(0, 27);
  const serverTime = new Date().toISOString();
  if (clientEtag && clientEtag === etag) return { unchanged: true, etag, serverTime, lastSeq: body.lastSeq };
  return { ...body, etag, serverTime };
}

/**
 * Nomor tagihan tablet tertinggi per hari (3 hari terakhir), dari tagihan yang tersimpan
 * maupun dari event "buka tagihan" yang bermasalah — supaya nomor tidak pernah dipakai dua kali.
 */
async function billCounters(db: DbOrTx, outletId: string, deviceId: string): Promise<Record<string, number>> {
  const [d] = await db.select({ prefix: devices.billPrefix }).from(devices).where(eq(devices.id, deviceId));
  const pattern = `^[0-9]{6}-${d!.prefix}[0-9]+$`;
  const rows = await db.execute<{ day: string; n: number }>(sql`
    select substr(bill_no, 1, 6) as day, max(substring(bill_no from '[0-9]+$')::int) as n from (
      select bill_no from table_sessions
        where outlet_id = ${outletId} and opened_at > now() - interval '3 days' and bill_no ~ ${pattern}
      union all
      select payload->>'billNo' from pos_sync_events
        where device_id = ${deviceId} and type = 'session.open' and received_at > now() - interval '3 days'
          and (payload->>'billNo') ~ ${pattern}
    ) x group by 1`);
  return Object.fromEntries([...rows].map((r) => [r.day, Number(r.n)]));
}
