import { useState } from 'react';
import { SYNC_FORCEABLE_CODES, type SyncIssueRow, type SyncResolveResponse } from '@pos/shared';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { Alert, Badge, Button, Card, Checkbox, EmptyState, LoadState, Modal, PageHeader, Segmented, TextField, useLoad, useToast } from '../components/ui';

/** Event tidak sah (tanda tangan salah, rusak, pengguna tak dikenal): tidak bisa diterapkan, hanya dibuang. */
const UNTRUSTED = new Set(['BAD_SIGNATURE', 'INVALID_EVENT', 'USER_UNKNOWN']);
const FORCEABLE = new Set<string>(SYNC_FORCEABLE_CODES);

const STATUS: Record<SyncIssueRow['status'], { label: string; tone: 'danger' | 'warning' | 'neutral' | 'success' }> = {
  CONFLICT: { label: 'Konflik', tone: 'danger' },
  HELD: { label: 'Tertahan', tone: 'warning' },
  REJECTED: { label: 'Ditolak', tone: 'danger' },
  DISCARDED: { label: 'Dibuang', tone: 'neutral' },
  APPLIED: { label: 'Diterapkan', tone: 'success' },
};

const RESOLUTION: Record<string, string> = { RETRIED: 'Dikirim ulang', FORCED: 'Diterapkan paksa', DISCARDED: 'Dibuang' };

/** Arti kode konflik dalam bahasa sehari-hari, plus saran tindakan. */
const HINT: Record<string, string> = {
  TOTAL_CHANGED: 'Total di tablet berbeda dengan hitungan server (mis. harga/diskon berubah saat offline). Bila uang memang sudah diterima sesuai tablet, pilih "Terapkan paksa".',
  PRICE_INVALID: 'Harga di tablet tidak cocok dengan menu saat ini. Bila memang dijual dengan harga itu, pilih "Terapkan paksa".',
  BILL_NO_TAKEN: 'Nomor tagihan sudah dipakai. "Terapkan paksa" memberi nomor baru dari server.',
  USER_NOT_ALLOWED: 'Akun yang melakukan aksi ini sudah nonaktif atau tidak punya izin saat diterima server. Bila aksinya memang terjadi, pilih "Terapkan paksa".',
  TABLE_OCCUPIED: 'Meja sudah dipakai tagihan lain di server. Pindahkan/tutup tagihan lain dulu lalu "Kirim ulang", atau buang.',
  QRIS_OFFLINE: 'QRIS tidak boleh dicatat saat offline. Cek mutasi QRIS; bila uang masuk, catat ulang pembayaran QRIS dari layar kasir saat online, lalu buang event ini.',
  BAD_SIGNATURE: 'Tanda tangan event tidak cocok (bisa karena data tablet diubah atau kunci lama). Event ini tidak bisa diterapkan.',
  HELD: 'Menunggu event sebelumnya pada tagihan/meja yang sama diselesaikan.',
};

export function SyncPage() {
  const toast = useToast();
  const [state, setState] = useState<'open' | 'notes' | 'resolved'>('open');
  const list = useLoad(() => api.get<SyncIssueRow[]>(`/pos/sync/issues?state=${state}`), [state]);
  const [retry, setRetry] = useState<{ row: SyncIssueRow; force: boolean } | null>(null);
  const [discard, setDiscard] = useState<SyncIssueRow | null>(null);

  function report(r: SyncResolveResponse, done: string) {
    const ok = r.result.status === 'APPLIED' || r.result.status === 'DISCARDED';
    const follow = r.followers.filter((f) => f.status === 'APPLIED').length;
    const stuck = r.followers.length - follow;
    if (ok) toast(`${done}${follow ? ` ${follow} aksi berikutnya ikut diterapkan.` : ''}${stuck ? ` ${stuck} aksi berikutnya masih perlu dicek.` : ''}`);
    else toast(`Masih gagal: ${r.result.message ?? r.result.code ?? 'konflik'}`, 'danger');
    list.reload();
  }

  return (
    <>
      <PageHeader
        title="Sinkron Tablet"
        description="Aksi kasir dari Tablet POS offline yang tidak bisa diterapkan otomatis. Tidak ada data yang ditimpa diam-diam: periksa, lalu kirim ulang, terapkan paksa, atau buang dengan alasan. Semua keputusan tercatat di Catatan Aktivitas."
      />
      <div className="stack-lg">
        <Segmented
          label="Tampilkan"
          value={state}
          options={[
            { value: 'open', label: 'Perlu dicek' },
            { value: 'notes', label: 'Diterima dengan catatan' },
            { value: 'resolved', label: 'Sudah selesai (30 hari)' },
          ]}
          onChange={setState}
        />
        <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
        {list.data && list.data.length === 0 && (
          <EmptyState icon="check" title={state === 'open' ? 'Tidak ada masalah sinkron' : state === 'notes' ? 'Tidak ada catatan' : 'Belum ada yang diselesaikan'}>
            {state === 'open' ? 'Semua aksi dari tablet sudah masuk ke server.' : null}
          </EmptyState>
        )}
        {state === 'notes' && list.data && list.data.length > 0 && (
          <p className="muted small">Aksi ini sudah diterapkan (transaksinya memang terjadi di tablet). Catatan ditampilkan supaya Owner tahu, misalnya harga berubah selama offline. 30 hari terakhir.</p>
        )}
        {list.data?.map((r) => (
          <IssueCard key={r.id} row={r} onRetry={(force) => setRetry({ row: r, force })} onDiscard={() => setDiscard(r)} />
        ))}
      </div>
      <RetryDialog
        target={retry}
        onClose={() => setRetry(null)}
        onDone={(res) => report(res, retry?.force ? 'Diterapkan paksa.' : 'Berhasil diterapkan.')}
      />
      <DiscardDialog target={discard} onClose={() => setDiscard(null)} onDone={(res) => report(res, 'Event dibuang.')} />
    </>
  );
}

function IssueCard({ row: r, onRetry, onDiscard }: { row: SyncIssueRow; onRetry: (force: boolean) => void; onDiscard: () => void }) {
  const open = !r.resolvedAt && r.status !== 'DISCARDED' && r.status !== 'APPLIED';
  const st = STATUS[r.status];
  const hint = HINT[r.code ?? ''] ?? (r.status === 'HELD' ? HINT.HELD : null);
  const canRetry = open && !(r.status === 'REJECTED' && UNTRUSTED.has(r.code ?? ''));
  const canForce = open && r.status === 'CONFLICT' && FORCEABLE.has(r.code ?? '');
  return (
    <Card
      title={
        <span>
          <Badge tone={st.tone}>{st.label}</Badge> {r.typeLabel}
          {r.billNo ? ` · ${r.billNo}` : ''}
        </span>
      }
      description={`${r.deviceName} · nomor ${r.seq} · ${r.actorName ?? 'pengguna tidak dikenal'} · ${formatDateTime(r.at)}${r.offline ? ' (saat offline)' : ''}`}
    >
      <div className="stack">
        <p>{r.summary}</p>
        {r.message && (
          <Alert tone={open ? 'warning' : 'info'} title={r.code ?? undefined}>
            {r.message}
          </Alert>
        )}
        {open && hint && <p className="muted small">{hint}</p>}
        {r.warnings.length > 0 && (
          <ul className="plain-list small">
            {r.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
        {open && r.heldCount > 0 && <p className="small">{r.heldCount} aksi berikutnya pada tagihan/meja yang sama tertahan menunggu keputusan ini.</p>}
        {!open && r.status !== 'APPLIED' && (
          <p className="small muted">
            {RESOLUTION[r.resolution ?? ''] ?? r.resolution ?? 'Selesai'}
            {r.resolvedByName ? ` oleh ${r.resolvedByName}` : ''}
            {r.resolvedAt ? ` · ${formatDateTime(r.resolvedAt)}` : ''}
            {r.resolutionNote ? ` · "${r.resolutionNote}"` : ''}
          </p>
        )}
        <p className="small muted">Diterima server {formatDateTime(r.receivedAt)}</p>
        {open && (
          <div className="row">
            {canRetry && (
              <Button icon="refresh" onClick={() => onRetry(false)}>
                Kirim ulang
              </Button>
            )}
            {canForce && (
              <Button variant="primary" onClick={() => onRetry(true)}>
                Terapkan paksa
              </Button>
            )}
            <Button variant="danger" onClick={onDiscard}>
              Buang
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function RetryDialog({ target, onClose, onDone }: { target: { row: SyncIssueRow; force: boolean } | null; onClose: () => void; onDone: (r: SyncResolveResponse) => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const force = !!target?.force;
  return (
    <Modal
      open={!!target}
      title={force ? 'Terapkan paksa?' : 'Kirim ulang?'}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button
            variant="primary"
            busy={busy}
            onClick={async () => {
              if (!target) return;
              setBusy(true);
              setError(null);
              try {
                const r = await api.post<SyncResolveResponse>(`/pos/sync/issues/${target.row.id}/retry`, { force, note: note.trim() || undefined });
                setNote('');
                onClose();
                onDone(r);
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Gagal.');
              } finally {
                setBusy(false);
              }
            }}
          >
            {force ? 'Terapkan paksa' : 'Kirim ulang'}
          </Button>
        </>
      }
    >
      <div className="stack">
        {target && <p>{target.row.summary}</p>}
        {force ? (
          <Alert tone="warning">Aksi diterapkan sesuai data tablet walau berbeda dengan server (harga, total, nomor, atau izin akun). Pakai hanya bila aksi ini memang terjadi di cafe.</Alert>
        ) : (
          <p className="muted small">Server memeriksa ulang aksi ini dengan data terbaru. Bila masih bermasalah, aksi tetap menunggu di sini.</p>
        )}
        <TextField label="Catatan (opsional, tercatat di catatan aktivitas)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

function DiscardDialog({ target, onClose, onDone }: { target: SyncIssueRow | null; onClose: () => void; onDone: (r: SyncResolveResponse) => void }) {
  const [reason, setReason] = useState('');
  const [includeHeld, setIncludeHeld] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = reason.trim().length >= 3;
  return (
    <Modal
      open={!!target}
      title="Buang aksi ini?"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button
            variant="danger"
            busy={busy}
            disabled={!valid}
            onClick={async () => {
              if (!target) return;
              setBusy(true);
              setError(null);
              try {
                const r = await api.post<SyncResolveResponse>(`/pos/sync/issues/${target.id}/discard`, { reason: reason.trim(), includeHeld });
                setReason('');
                setIncludeHeld(false);
                onClose();
                onDone(r);
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Gagal.');
              } finally {
                setBusy(false);
              }
            }}
          >
            Buang
          </Button>
        </>
      }
    >
      <div className="stack">
        {target && <p>{target.summary}</p>}
        <Alert tone="warning">Aksi ini tidak akan diterapkan ke data server. Catatan event tetap disimpan (tidak dihapus) beserta alasan Anda.</Alert>
        <TextField label="Alasan (wajib)" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} hint="Contoh: pembayaran QRIS dicatat ulang saat online." />
        {target && target.heldCount > 0 && (
          <Checkbox
            label={`Ikut buang ${target.heldCount} aksi berikutnya yang tertahan`}
            hint="Bila tidak dicentang, aksi berikutnya diperiksa ulang setelah ini."
            checked={includeHeld}
            onChange={(e) => setIncludeHeld(e.target.checked)}
          />
        )}
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}
