import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  BOOKING_CHANNELS,
  BOOKING_STATUS_LABEL,
  bookingChannelLabel,
  bookingCreateSchema,
  bookingRescheduleSchema,
  bookingUpdateSchema,
  daysBetween,
  DEPOSIT_METHODS,
  DEPOSIT_STATUS_LABEL,
  depositCreateSchema,
  depositMethodLabel,
  PREP_LABEL,
  REFUND_METHODS,
  refundMethodLabel,
  type AssetsResponse,
  type BookingFormOptions,
  type BookingListResponse,
  type BookingRow,
  type DepositMethod,
  type DepositRow,
  type PrepStatus,
  type RefundMethod,
  type SlotRow,
} from '@pos/shared';
import { api, errorMessage } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { formatDate, formatDateTime, formatTime, outletToday } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { usePoll } from '../../lib/poll';
import { Icon } from '../../components/icons';
import { Alert, Badge, Button, Checkbox, EmptyState, LoadState, Modal, MoneyInput, PageHeader, Segmented, SelectField, Spinner, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, PhotoField, PhotoThumb, SectionNote, type PickedPhoto } from '../stock/common';
import { ReasonDialog } from '../pos/common';
import { rp } from '../finance/common';
import { addDays, BookingTabs, dayLabel, DEPOSIT_TONE, PREP_TONE, STATUS_TONE, useBkPerms } from './common';

type Span = 1 | 7 | 30;

/** Jadwal booking & daftar yang perlu tindakan (Blueprint §5). */
export function BookingPage({ attention = false }: { attention?: boolean }) {
  const p = useBkPerms();
  const [from, setFrom] = useState(outletToday);
  const [span, setSpan] = useState<Span>(7);
  const to = addDays(from, span - 1);
  const list = usePoll(
    () => api.get<BookingListResponse>(attention ? '/bookings?scope=attention' : `/bookings?from=${from}&to=${to}`),
    30_000,
    [attention, from, to],
  );
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = list.data?.rows ?? [];
  const today = list.data?.today ?? outletToday();
  const groups = useMemo(() => {
    const m = new Map<string, BookingRow[]>();
    for (const r of rows) m.set(r.date, [...(m.get(r.date) ?? []), r]);
    return [...m.entries()];
  }, [rows]);

  return (
    <>
      <PageHeader
        title="Booking & Karaoke"
        description={
          attention
            ? 'Booking yang menunggu tindakan: DP belum diverifikasi, slot dilepas, sisa DP, atau kompensasi yang menunggu Owner.'
            : 'Jadwal booking meja dan acara/karaoke. Slot baru dikunci setelah DP diverifikasi (Confirmed).'
        }
        actions={
          p.manage && (
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              Booking baru
            </Button>
          )
        }
      />
      <BookingTabs refreshKey={list.data} />
      <div className="stack-lg">
        {!attention && (
          <div className="row filters">
            <TextField label="Mulai tanggal" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
            <Segmented
              label="Rentang"
              value={span}
              onChange={setSpan}
              options={[
                { value: 1, label: '1 hari' },
                { value: 7, label: '7 hari' },
                { value: 30, label: '30 hari' },
              ]}
            />
            {from !== today && (
              <Button variant="ghost" onClick={() => setFrom(today)}>
                Kembali ke hari ini
              </Button>
            )}
          </div>
        )}
        <LoadState loading={!list.data && !list.error} error={list.error} onRetry={() => void list.reload()} />
        {list.data &&
          (rows.length === 0 ? (
            <EmptyState icon={attention ? 'check' : 'calendar'} title={attention ? 'Tidak ada yang perlu ditindaklanjuti' : 'Belum ada booking pada tanggal ini'}>
              {!attention && p.manage && 'Tekan “Booking baru” untuk mencatat pesanan tempat.'}
            </EmptyState>
          ) : (
            groups.map(([date, items]) => (
              <section key={date} className="card" aria-label={dayLabel(date, today)}>
                <h2 className="group-title">{dayLabel(date, today)}</h2>
                <ul className="list">
                  {items.map((b) => (
                    <li key={b.id}>
                      <button type="button" className="list-row" onClick={() => setOpenId(b.id)} aria-label={`Booking ${b.code}, ${b.customerName}, ${b.place}`}>
                        <span className="bk-time num">
                          {b.startTime}
                          <small>{b.endTime}</small>
                        </span>
                        <span className="list-main">
                          <strong>
                            {b.place} · {b.customerName}
                            {b.karaoke && <Badge tone="info">Karaoke</Badge>}
                          </strong>
                          <span className="muted small">
                            {b.code} · {bookingChannelLabel(b.channel)}
                            {b.guestEstimate ? ` · ${b.guestEstimate} orang` : ''}
                            {attention && ` · ${formatDate(b.date)}`}
                          </span>
                          <span className="muted small">{depositLine(b)}</span>
                        </span>
                        <span className="list-end">
                          <Badge tone={STATUS_TONE[b.status]}>{BOOKING_STATUS_LABEL[b.status]}</Badge>
                          {b.status === 'CONFIRMED' && !b.session && !b.releasedAt && <Badge tone={PREP_TONE[b.prep]}>{PREP_LABEL[b.prep]}</Badge>}
                          {b.session && b.status === 'CONFIRMED' && <Badge tone="info">Sudah datang</Badge>}
                          {b.releasedAt && b.status === 'CONFIRMED' && <Badge tone="danger">Slot dilepas</Badge>}
                          {attention && <span className="small">{attentionReason(b)}</span>}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          ))}
      </div>
      {creating && (
        <BookingFormDialog
          mode="create"
          onClose={() => setCreating(false)}
          onSaved={(b) => {
            void list.reload();
            setOpenId(b.id);
          }}
        />
      )}
      {openId && <BookingDetailDialog id={openId} onClose={() => setOpenId(null)} onChanged={() => void list.reload()} />}
    </>
  );
}

function depositLine(b: BookingRow): string {
  const d = b.deposit;
  const parts: string[] = [];
  if (d.verified > 0) parts.push(`DP ${rp(d.verified)} terverifikasi`);
  if (d.unverified > 0) parts.push(`DP ${rp(d.unverified)} belum diverifikasi`);
  if (d.applied > 0) parts.push(`${rp(d.applied)} dipakai bayar`);
  if (d.available > 0 && (b.status === 'COMPLETED' || b.releasedAt)) parts.push(`sisa ${rp(d.available)}`);
  if (parts.length === 0) return b.status === 'DRAFT' ? 'Belum ada DP' : 'Tanpa DP tersisa';
  return parts.join(' · ');
}

function attentionReason(b: BookingRow): string {
  if (b.deposit.unverified > 0) return 'DP menunggu verifikasi';
  if (b.status === 'CONFIRMED' && b.releasedAt) return 'Slot dilepas, DP menunggu keputusan Owner';
  if (b.incidents.some((i) => i.needsOwnerApproval && !i.approvedAt)) return 'Kompensasi menunggu Owner';
  if (b.status === 'COMPLETED' && b.deposit.available > 0) return 'Sisa DP menunggu keputusan Owner';
  return '';
}

// ---------------------------------------------------------------------------------------------
// Detail booking & tindakan
// ---------------------------------------------------------------------------------------------

type Sub =
  | { type: 'edit' }
  | { type: 'reschedule' }
  | { type: 'deposit' }
  | { type: 'verify'; d: DepositRow }
  | { type: 'void'; d: DepositRow }
  | { type: 'arrive' }
  | { type: 'late' }
  | { type: 'cancel' }
  | { type: 'settle' }
  | { type: 'incident' }
  | { type: 'approve'; incidentId: string }
  | null;

function BookingDetailDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const p = useBkPerms();
  const toast = useToast();
  const navigate = useNavigate();
  const load = useLoad(() => api.get<BookingRow>(`/bookings/${id}`), [id]);
  const [b, setB] = useState<BookingRow | null>(null);
  const [sub, setSub] = useState<Sub>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const row = b ?? load.data;

  function update(next: BookingRow) {
    setB(next);
    onChanged();
  }
  async function act(key: string, fn: () => Promise<BookingRow>, msg: string) {
    setBusy(key);
    try {
      update(await fn());
      toast(msg);
    } catch (err) {
      toast(errorMessage(err), 'danger');
    } finally {
      setBusy(null);
    }
  }

  const started = row ? Date.now() >= Date.parse(row.startAt) : false;
  const active = row?.status === 'DRAFT' || row?.status === 'CONFIRMED';

  return (
    <Modal open title={row ? `Booking ${row.code}` : 'Booking'} onClose={onClose} size="lg">
      {!row ? (
        <LoadState loading={load.loading} error={load.error} onRetry={load.reload} />
      ) : (
        <div className="stack-lg">
          <div className="row">
            <Badge tone={STATUS_TONE[row.status]}>{BOOKING_STATUS_LABEL[row.status]}</Badge>
            {row.status === 'CONFIRMED' && !row.session && !row.releasedAt && <Badge tone={PREP_TONE[row.prep]}>{PREP_LABEL[row.prep]}</Badge>}
            {row.karaoke && <Badge tone="info">Karaoke</Badge>}
            {row.locked && (
              <span className="muted small">
                <Icon name="lock" /> Slot terkunci mulai {formatTime(row.lockFrom)}
              </span>
            )}
          </div>

          {row.status === 'DRAFT' && (
            <Alert tone="warning" title="Belum Confirmed — slot belum dikunci">
              Catat DP, lalu Owner (atau yang diberi wewenang) memverifikasi uangnya. Setelah DP terverifikasi, booking otomatis Confirmed dan slot dikunci.
            </Alert>
          )}
          {row.status === 'CONFIRMED' && row.releasedAt && (
            <Alert tone="danger" title="Slot sudah dilepas">
              Pelanggan terlambat/tidak datang. Slot bisa dipakai pelanggan lain. Sisa DP {rp(row.deposit.available)} menunggu keputusan Owner (batalkan booking: dikembalikan atau
              hangus).
            </Alert>
          )}
          {row.status === 'COMPLETED' && row.deposit.available > 0 && (
            <Alert tone="warning" title={`Sisa DP ${rp(row.deposit.available)} belum diputuskan`}>
              Owner memutuskan sisa DP dikembalikan ke pelanggan atau hangus.
            </Alert>
          )}

          <dl className="kv">
            <dt>Tempat</dt>
            <dd>{row.place}</dd>
            <dt>Waktu</dt>
            <dd>
              {formatDate(row.date)}, {row.startTime}–{row.endTime}
              <span className="muted small"> · persiapan {row.prepBufferMinutes} menit sebelumnya</span>
            </dd>
            <dt>Pemesan</dt>
            <dd>
              {row.customerName}
              {row.customerPhone && ` · ${row.customerPhone}`}
              <span className="muted small"> · lewat {bookingChannelLabel(row.channel)}</span>
            </dd>
            {row.guestEstimate !== null && (
              <>
                <dt>Perkiraan tamu</dt>
                <dd>{row.guestEstimate} orang</dd>
              </>
            )}
            {row.estimatedBill !== null && (
              <>
                <dt>Estimasi tagihan</dt>
                <dd>
                  {rp(row.estimatedBill)}
                  {row.suggestedDeposit !== null && <span className="muted small"> · DP standar {rp(row.suggestedDeposit)}</span>}
                </dd>
              </>
            )}
            {row.assets.length > 0 && (
              <>
                <dt>Aset dipesan</dt>
                <dd>{row.assets.map((a) => a.name).join(', ')}</dd>
              </>
            )}
            {row.note && (
              <>
                <dt>Catatan</dt>
                <dd>{row.note}</dd>
              </>
            )}
            {row.session && (
              <>
                <dt>Tagihan</dt>
                <dd>
                  {row.session.billNo} · {rp(row.session.total)} ·{' '}
                  {row.session.status === 'OPEN' ? 'masih terbuka' : row.session.status === 'PAID' ? 'lunas' : 'dibatalkan'}
                </dd>
              </>
            )}
            {row.cancelReason && (
              <>
                <dt>Alasan batal</dt>
                <dd>{row.cancelReason}</dd>
              </>
            )}
            <dt>Dicatat</dt>
            <dd>
              {row.createdByName}, {formatDateTime(row.createdAt)}
            </dd>
          </dl>

          {row.status === 'CONFIRMED' && !row.session && !row.releasedAt && p.manage && (
            <div className="stack">
              <span className="label">Persiapan tempat</span>
              <Segmented<PrepStatus>
                label="Persiapan tempat"
                value={row.prepStatus}
                disabled={!!busy}
                onChange={(prepStatus) => void act('prep', () => api.post<BookingRow>(`/bookings/${row.id}/prep`, { prepStatus }), 'Status persiapan disimpan.')}
                options={[
                  { value: 'BELUM', label: 'Belum' },
                  { value: 'SEDANG', label: 'Sedang disiapkan' },
                  { value: 'SIAP', label: 'Siap' },
                ]}
              />
            </div>
          )}

          {p.manage && active && (
            <div className="row">
              {row.status === 'CONFIRMED' && !row.session && !row.releasedAt && (
                <Button variant="primary" icon="check" onClick={() => setSub({ type: 'arrive' })}>
                  Pelanggan datang
                </Button>
              )}
              {row.session?.status === 'OPEN' && (
                <Button variant="primary" icon="table" onClick={() => navigate('/kasir')}>
                  Buka di Kasir
                </Button>
              )}
              {row.status === 'DRAFT' && row.deposit.verified > 0 && (
                <Button variant="primary" busy={busy === 'confirm'} onClick={() => void act('confirm', () => api.post<BookingRow>(`/bookings/${row.id}/confirm`), 'Booking Confirmed. Slot dikunci.')}>
                  Confirm sekarang
                </Button>
              )}
              {row.status === 'CONFIRMED' && !row.session && !row.releasedAt && started && <Button onClick={() => setSub({ type: 'late' })}>Pelanggan terlambat</Button>}
              {!row.session && (
                <Button icon="calendar" onClick={() => setSub({ type: 'reschedule' })}>
                  Pindah jadwal
                </Button>
              )}
              <Button icon="edit" onClick={() => setSub({ type: 'edit' })}>
                Ubah data pemesan
              </Button>
              {!row.session && (p.owner || (row.status === 'DRAFT' && row.deposit.verified + row.deposit.unverified === 0)) && (
                <Button variant="danger" onClick={() => setSub({ type: 'cancel' })}>
                  Batalkan booking
                </Button>
              )}
            </div>
          )}

          <section className="stack" aria-label="Uang muka (DP)">
            <div className="row between">
              <h3 className="section-title">Uang muka (DP)</h3>
              {p.manage && active && !row.session && (
                <Button icon="plus" onClick={() => setSub({ type: 'deposit' })}>
                  Catat DP
                </Button>
              )}
            </div>
            <div className="sum-list">
              <DepRow label="Terverifikasi" value={row.deposit.verified} />
              {row.deposit.unverified > 0 && <DepRow label="Belum diverifikasi" value={row.deposit.unverified} />}
              {row.deposit.applied > 0 && <DepRow label="Dipakai membayar tagihan" value={row.deposit.applied} />}
              {row.deposit.refunded > 0 && <DepRow label="Dikembalikan" value={row.deposit.refunded} />}
              {row.deposit.forfeited > 0 && <DepRow label="Hangus" value={row.deposit.forfeited} />}
              <div className="r sum-row sum-total">
                <span>Sisa DP</span>
                <span className="num">{rp(row.deposit.available)}</span>
              </div>
            </div>
            {row.deposits.length > 0 && (
              <ul className="list compact">
                {row.deposits.map((d) => (
                  <li key={d.id}>
                    <div className="list-row">
                      <span className="list-main">
                        <strong>
                          {d.no} · {depositMethodLabel(d.method)} · {rp(d.amount)} <Badge tone={DEPOSIT_TONE[d.status]}>{DEPOSIT_STATUS_LABEL[d.status]}</Badge>
                        </strong>
                        <span className="muted small">
                          Dicatat {d.recordedByName}, {formatDateTime(d.recordedAt)}
                          {d.reference && ` · ref ${d.reference}`}
                          {d.note && ` · ${d.note}`}
                        </span>
                        {d.verifiedAt && (
                          <span className="muted small">
                            Diverifikasi {d.verifiedByName}, {formatDateTime(d.verifiedAt)}
                          </span>
                        )}
                        {d.voidedAt && (
                          <span className="muted small">
                            Dibatalkan {d.voidedByName}, {formatDateTime(d.voidedAt)}: “{d.voidReason}”
                          </span>
                        )}
                      </span>
                      <span className="list-end row">
                        {d.proofFileId && <PhotoThumb fileId={d.proofFileId} label={`Bukti DP ${d.no}`} />}
                        {d.status === 'UNVERIFIED' && d.canVerify && (
                          <Button variant="primary" icon="check" onClick={() => setSub({ type: 'verify', d })}>
                            Verifikasi
                          </Button>
                        )}
                        {d.status === 'UNVERIFIED' && p.manage && (
                          <Button variant="ghost" onClick={() => setSub({ type: 'void', d })}>
                            Salah catat
                          </Button>
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {row.settlements.map((s) => (
              <p key={s.id} className="muted small">
                {s.kind === 'REFUND' ? `Dikembalikan ${rp(s.amount)} (${refundMethodLabel(s.method ?? '')})` : `Hangus ${rp(s.amount)}`} oleh {s.byName}, {formatDateTime(s.at)} — “{s.reason}”
              </p>
            ))}
            {p.owner && row.status === 'COMPLETED' && row.deposit.available > 0 && (
              <div>
                <Button variant="primary" onClick={() => setSub({ type: 'settle' })}>
                  Putuskan sisa DP
                </Button>
              </div>
            )}
          </section>

          <section className="stack" aria-label="Kendala & kompensasi">
            <div className="row between">
              <h3 className="section-title">Kendala & kompensasi</h3>
              {(p.manage || p.karaoke) && row.status !== 'CANCELLED' && (
                <Button icon="plus" onClick={() => setSub({ type: 'incident' })}>
                  Catat kendala
                </Button>
              )}
            </div>
            {row.incidents.length === 0 ? (
              <p className="muted small">Belum ada kendala tercatat.</p>
            ) : (
              <ul className="list compact">
                {row.incidents.map((i) => (
                  <li key={i.id}>
                    <div className="list-row">
                      <span className="list-main">
                        <strong>
                          {i.assetName ? `${i.assetName}: ` : ''}
                          {i.problem}
                        </strong>
                        <span className="small">Solusi: {i.solution}</span>
                        {i.compensation && <span className="small">Kompensasi: {i.compensation}</span>}
                        <span className="muted small">
                          {i.recordedByName}, {formatDateTime(i.recordedAt)}
                          {i.approvedAt && ` · disetujui ${i.approvedByName}${i.approvalNote ? `: “${i.approvalNote}”` : ''}`}
                        </span>
                      </span>
                      <span className="list-end">
                        {i.needsOwnerApproval && !i.approvedAt && <Badge tone="warning">Menunggu Owner</Badge>}
                        {p.owner && i.needsOwnerApproval && !i.approvedAt && (
                          <Button variant="primary" onClick={() => setSub({ type: 'approve', incidentId: i.id })}>
                            Setujui
                          </Button>
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <details>
            <summary>Riwayat booking ({row.events.length})</summary>
            <ul className="list compact">
              {row.events.map((e) => (
                <li key={e.id} className="list-row">
                  <span className="list-main">
                    <strong>{e.label}</strong>
                    {e.note && <span className="small">{e.note}</span>}
                  </span>
                  <span className="muted small">
                    {e.byName ?? 'Sistem'} · {formatDateTime(e.at)}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}

      {row && sub?.type === 'edit' && <BookingFormDialog mode="edit" booking={row} onClose={() => setSub(null)} onSaved={update} />}
      {row && sub?.type === 'reschedule' && <BookingFormDialog mode="reschedule" booking={row} onClose={() => setSub(null)} onSaved={update} />}
      {row && sub?.type === 'deposit' && <DepositDialog b={row} onClose={() => setSub(null)} onSaved={update} />}
      {row && sub?.type === 'verify' && <VerifyDialog d={sub.d} onClose={() => setSub(null)} onSaved={update} />}
      <ReasonDialog
        open={sub?.type === 'void'}
        title="Batalkan catatan DP?"
        message={sub?.type === 'void' ? `DP ${sub.d.no} ${rp(sub.d.amount)} ditandai salah catat. Catatannya tetap tersimpan.` : null}
        confirmLabel="Batalkan DP"
        onConfirm={async (reason) => {
          if (sub?.type !== 'void') return;
          update(await api.post<BookingRow>(`/bookings/deposits/${sub.d.id}/void`, { reason }));
          toast('Catatan DP dibatalkan.');
        }}
        onClose={() => setSub(null)}
      />
      {row && sub?.type === 'arrive' && (
        <ArriveDialog
          b={row}
          onClose={() => setSub(null)}
          onSaved={(next, warning) => {
            update(next);
            toast(warning ?? 'Pelanggan datang. Tagihan terhubung ke booking.', warning ? 'warning' : 'success');
          }}
        />
      )}
      {row && sub?.type === 'late' && <LateDialog b={row} onClose={() => setSub(null)} onSaved={update} />}
      {row && (sub?.type === 'cancel' || sub?.type === 'settle') && <SettleDialog b={row} mode={sub.type} onClose={() => setSub(null)} onSaved={update} />}
      {row && sub?.type === 'incident' && <IncidentDialog b={row} onClose={() => setSub(null)} onSaved={update} />}
      <ReasonDialog
        open={sub?.type === 'approve'}
        title="Setujui kompensasi?"
        message="Kompensasi yang dicatat karyawan disetujui Owner. Persetujuan tercatat di riwayat booking."
        label="Catatan Owner"
        tone="primary"
        confirmLabel="Setujui"
        onConfirm={async (note) => {
          if (sub?.type !== 'approve') return;
          update(await api.post<BookingRow>(`/bookings/incidents/${sub.incidentId}/approve`, { note }));
          toast('Kompensasi disetujui.');
        }}
        onClose={() => setSub(null)}
      />
    </Modal>
  );
}

function DepRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="r sum-row">
      <span>{label}</span>
      <span className="num">{rp(value)}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Form booking: baru, ubah data pemesan, pindah jadwal
// ---------------------------------------------------------------------------------------------

function BookingFormDialog({ mode, booking, onClose, onSaved }: { mode: 'create' | 'edit' | 'reschedule'; booking?: BookingRow; onClose: () => void; onSaved: (b: BookingRow) => void }) {
  const me = useMe();
  const toast = useToast();
  const f = useFormErrors();
  const options = useLoad(() => api.get<BookingFormOptions>('/bookings/options'));
  const [clientId] = useState(newClientId);
  const [v, setV] = useState({
    kind: booking?.kind ?? ('TABLE' as 'TABLE' | 'FULL_FLOOR'),
    karaoke: booking?.karaoke ?? false,
    floorId: booking?.floor.id ?? '',
    tableId: booking?.table?.id ?? '',
    date: booking?.date ?? outletToday(),
    startTime: booking?.startTime ?? '',
    endTime: booking?.endTime ?? '',
    assetIds: booking?.assets.map((a) => a.id) ?? [],
    customerName: booking?.customerName ?? '',
    customerPhone: booking?.customerPhone ?? '',
    channel: booking?.channel ?? 'WA_OWNER',
    guestEstimate: booking?.guestEstimate ? String(booking.guestEstimate) : '',
    note: booking?.note ?? '',
    reason: '',
    allowShortNotice: false,
  });
  const [estimatedBill, setEstimatedBill] = useState<number | null>(booking?.estimatedBill ?? null);
  const [busy, setBusy] = useState(false);
  const slots = useLoad(() => (mode === 'edit' || !v.date ? Promise.resolve([] as SlotRow[]) : api.get<SlotRow[]>(`/bookings/slots?date=${v.date}`)), [v.date, mode]);
  const o = options.data;
  const set = (patch: Partial<typeof v>) => setV((x) => ({ ...x, ...patch }));
  const showSlot = mode !== 'edit';
  const showDetail = mode !== 'reschedule';
  const settings = o?.settings;
  const shortNotice = !!(o && settings && v.kind === 'FULL_FLOOR' && v.date && daysBetween(o.today, v.date) < settings.minLeadDays);
  const suggested = settings && estimatedBill ? Math.round((estimatedBill * settings.depositPercent) / 100) : null;
  const otherSlots = (slots.data ?? []).filter((s) => s.bookingId !== booking?.id);

  async function save() {
    const slot = {
      kind: v.kind,
      tableId: v.kind === 'TABLE' ? v.tableId || null : null,
      floorId: v.kind === 'FULL_FLOOR' ? v.floorId || null : null,
      karaoke: v.kind === 'FULL_FLOOR' && v.karaoke,
      date: v.date,
      startTime: v.startTime,
      endTime: v.endTime,
      assetIds: v.assetIds,
      allowShortNotice: me.user.isOwner && shortNotice && v.allowShortNotice,
    };
    const detail = {
      customerName: v.customerName,
      customerPhone: v.customerPhone || null,
      channel: v.channel,
      guestEstimate: v.guestEstimate ? Number(v.guestEstimate) : null,
      estimatedBill,
      note: v.note || null,
    };
    let path: string;
    let body: unknown;
    let method: 'post' | 'patch' = 'post';
    if (mode === 'create') {
      body = f.check(bookingCreateSchema, { clientId, ...slot, ...detail });
      path = '/bookings';
    } else if (mode === 'edit') {
      body = f.check(bookingUpdateSchema, detail);
      path = `/bookings/${booking!.id}`;
      method = 'patch';
    } else {
      body = f.check(bookingRescheduleSchema, { ...slot, reason: v.reason });
      path = `/bookings/${booking!.id}/reschedule`;
    }
    if (!body) return;
    setBusy(true);
    try {
      const b = await api[method]<BookingRow>(path, body);
      toast(mode === 'create' ? `Booking ${b.code} dicatat sebagai Draft.` : mode === 'edit' ? 'Data pemesan disimpan.' : 'Jadwal dipindah.');
      onSaved(b);
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  const title = mode === 'create' ? 'Booking baru' : mode === 'edit' ? `Ubah data pemesan · ${booking!.code}` : `Pindah jadwal · ${booking!.code}`;
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      dismissable={!busy}
      size="lg"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} disabled={!o} onClick={() => void save()}>
            {mode === 'create' ? 'Simpan sebagai Draft' : 'Simpan'}
          </Button>
        </>
      }
    >
      {!o ? (
        <LoadState loading={options.loading} error={options.error} onRetry={options.reload} />
      ) : (
        <div className="stack">
          {showSlot && (
            <>
              <Segmented
                label="Jenis booking"
                value={v.kind}
                onChange={(kind) => set({ kind, karaoke: kind === 'FULL_FLOOR' ? v.karaoke : false })}
                options={[
                  { value: 'TABLE', label: 'Meja' },
                  { value: 'FULL_FLOOR', label: 'Satu lantai penuh (acara/karaoke)' },
                ]}
              />
              {v.kind === 'TABLE' ? (
                <SelectField label="Meja" value={v.tableId} onChange={(e) => set({ tableId: e.target.value })} error={f.fields.tableId}>
                  <option value="">— Pilih meja —</option>
                  {o.floors.map((fl) => (
                    <optgroup key={fl.id} label={fl.name}>
                      {fl.tables.map((t) => (
                        <option key={t.id} value={t.id}>
                          Meja {t.code}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </SelectField>
              ) : (
                <>
                  <SelectField label="Lantai" value={v.floorId} onChange={(e) => set({ floorId: e.target.value })} error={f.fields.floorId} hint="Semua meja di lantai ini dikunci.">
                    <option value="">— Pilih lantai —</option>
                    {o.floors.map((fl) => (
                      <option key={fl.id} value={fl.id}>
                        {fl.name} ({fl.tables.length} meja)
                      </option>
                    ))}
                  </SelectField>
                  <Checkbox label="Acara karaoke" checked={v.karaoke} onChange={(e) => set({ karaoke: e.target.checked })} hint={`Minimum order ${rp(settings!.karaokeMinOrder)} sebelum pajak, gratis ${settings!.karaokeFreeMinutes} menit.`} />
                </>
              )}
              <div className="row wrap-fields">
                <TextField label="Tanggal" type="date" value={v.date} onChange={(e) => set({ date: e.target.value })} error={f.fields.date} />
                <TextField label="Jam mulai" type="time" value={v.startTime} onChange={(e) => set({ startTime: e.target.value })} error={f.fields.startTime} />
                <TextField
                  label="Jam selesai"
                  type="time"
                  value={v.endTime}
                  onChange={(e) => set({ endTime: e.target.value })}
                  error={f.fields.endTime}
                  hint={v.startTime && v.endTime && v.endTime <= v.startTime ? 'Lewat tengah malam (selesai besoknya).' : undefined}
                />
              </div>
              {shortNotice && (
                <Alert tone="warning" title={`Acara/karaoke minimal H-${settings!.minLeadDays}`}>
                  {me.user.isOwner ? (
                    <Checkbox label="Owner mengizinkan booking mendadak ini" checked={v.allowShortNotice} onChange={(e) => set({ allowShortNotice: e.target.checked })} />
                  ) : (
                    'Tanggal ini terlalu dekat. Minta Owner bila tetap ingin dicatat.'
                  )}
                </Alert>
              )}
              <div className="stack">
                <span className="label">Jadwal terkunci pada {v.date ? formatDate(v.date) : 'tanggal ini'}</span>
                {slots.loading ? (
                  <Spinner />
                ) : otherSlots.length === 0 ? (
                  <p className="muted small">Belum ada slot terkunci.</p>
                ) : (
                  <ul className="slot-list">
                    {otherSlots.map((s) => (
                      <li key={s.bookingId}>
                        <span className="num">
                          {formatTime(s.from)}–{formatTime(s.to)}
                        </span>{' '}
                        {s.place} · {s.code} ({s.customerName})
                      </li>
                    ))}
                  </ul>
                )}
                <span className="help">
                  Jam kunci sudah termasuk waktu persiapan {settings!.prepBufferMinutes} menit. Booking Draft tidak mengunci slot.
                </span>
              </div>
              {o.assets.length > 0 && (
                <fieldset className="fieldset">
                  <legend>Aset portable yang ikut dipesan (opsional)</legend>
                  <div className="choice-grid">
                    {o.assets.map((a) => (
                      <Checkbox
                        key={a.id}
                        label={a.name}
                        hint={a.status === 'AVAILABLE' ? undefined : a.status === 'IN_USE' ? 'Sedang dipakai' : 'Rusak / tidak bisa dipakai'}
                        checked={v.assetIds.includes(a.id)}
                        onChange={(e) => set({ assetIds: e.target.checked ? [...v.assetIds, a.id] : v.assetIds.filter((x) => x !== a.id) })}
                      />
                    ))}
                  </div>
                </fieldset>
              )}
            </>
          )}
          {showDetail && (
            <>
              <div className="row wrap-fields">
                <TextField label="Nama pemesan" value={v.customerName} maxLength={80} onChange={(e) => set({ customerName: e.target.value })} error={f.fields.customerName} />
                <TextField label="No. HP / WA (opsional)" inputMode="tel" value={v.customerPhone} maxLength={30} onChange={(e) => set({ customerPhone: e.target.value })} error={f.fields.customerPhone} />
              </div>
              <div className="row wrap-fields">
                <SelectField label="Booking lewat" value={v.channel} onChange={(e) => set({ channel: e.target.value as typeof v.channel })} error={f.fields.channel}>
                  {BOOKING_CHANNELS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </SelectField>
                <TextField label="Perkiraan tamu (opsional)" inputMode="numeric" value={v.guestEstimate} onChange={(e) => set({ guestEstimate: e.target.value.replace(/\D/g, '').slice(0, 4) })} error={f.fields.guestEstimate} />
              </div>
              <MoneyInput
                label="Estimasi tagihan (opsional)"
                value={estimatedBill}
                onChange={setEstimatedBill}
                error={f.fields.estimatedBill}
                hint={suggested ? `DP standar ${settings!.depositPercent}% = ${rp(suggested)}` : `Dipakai menghitung DP standar ${settings!.depositPercent}%.`}
              />
              <TextField label="Catatan (opsional)" value={v.note} maxLength={300} onChange={(e) => set({ note: e.target.value })} error={f.fields.note} />
            </>
          )}
          {mode === 'reschedule' && (
            <TextField label="Alasan pindah jadwal" value={v.reason} maxLength={300} onChange={(e) => set({ reason: e.target.value })} error={f.fields.reason} />
          )}
          {mode === 'reschedule' && booking?.status === 'CONFIRMED' && <SectionNote>Booking Confirmed dicek bentrok lalu dikunci ulang di jadwal baru. DP tetap.</SectionNote>}
          <FormError message={f.formError} />
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------
// DP: catat, verifikasi
// ---------------------------------------------------------------------------------------------

function DepositDialog({ b, onClose, onSaved }: { b: BookingRow; onClose: () => void; onSaved: (b: BookingRow) => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const [method, setMethod] = useState<DepositMethod>('TRANSFER_OWNER');
  const left = b.suggestedDeposit !== null ? b.suggestedDeposit - b.deposit.verified - b.deposit.unverified : null;
  const [amount, setAmount] = useState<number | null>(left && left > 0 ? left : null);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(depositCreateSchema, {
      clientId,
      method,
      amount: amount ?? undefined,
      reference: method === 'CASH' ? null : reference || null,
      proofFileId: photo?.id ?? null,
      note: note || null,
    });
    if (!input) return;
    setBusy(true);
    try {
      const next = await api.post<BookingRow>(`/bookings/${b.id}/deposits`, input);
      toast('DP dicatat. Menunggu verifikasi.');
      onSaved(next);
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={`Catat DP · ${b.code}`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan DP
          </Button>
        </>
      }
    >
      <div className="stack">
        <Segmented label="Cara bayar DP" value={method} onChange={setMethod} options={DEPOSIT_METHODS.map((m) => ({ value: m.value, label: m.label }))} />
        <MoneyInput
          label="Nominal DP"
          value={amount}
          onChange={setAmount}
          error={f.fields.amount}
          hint={b.suggestedDeposit !== null ? `DP standar ${rp(b.suggestedDeposit)}. Sudah tercatat ${rp(b.deposit.verified + b.deposit.unverified)}.` : undefined}
        />
        {method === 'CASH' ? (
          <SectionNote>Uang tunai masuk ke kas laci yang sedang buka (tercatat sebagai “DP booking tunai”). Kas laci harus sudah dibuka.</SectionNote>
        ) : (
          <TextField label="No. referensi transfer/QRIS (opsional)" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} error={f.fields.reference} />
        )}
        <PhotoField purpose="BOOKING_PROOF" label="Foto/screenshot bukti (opsional)" hint="Hanya pendukung. Verifikasi tetap dengan mengecek mutasi rekening/aplikasi." value={photo} onChange={setPhoto} error={f.fields.proofFileId} />
        <TextField label="Catatan (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} error={f.fields.note} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function VerifyDialog({ d, onClose, onSaved }: { d: DepositRow; onClose: () => void; onSaved: (b: BookingRow) => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ booking: BookingRow; warning: string | null }>(`/bookings/deposits/${d.id}/verify`, { note: note.trim() || null });
      if (r.warning) toast(r.warning, 'warning');
      else toast(r.booking.status === 'CONFIRMED' ? `DP terverifikasi. Booking ${r.booking.code} Confirmed, slot dikunci.` : 'DP terverifikasi.');
      onSaved(r.booking);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={`Verifikasi DP ${d.no}`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Uang sudah masuk
          </Button>
        </>
      }
    >
      <div className="stack">
        <p>
          Pastikan <b>{rp(d.amount)}</b> ({depositMethodLabel(d.method)}) benar-benar sudah diterima:{' '}
          {d.method === 'CASH' ? 'uang tunai ada di kas laci.' : 'cek mutasi rekening / aplikasi QRIS, bukan hanya screenshot.'}
        </p>
        {d.proofFileId && <PhotoThumb fileId={d.proofFileId} label={`Bukti DP ${d.no}`} large />}
        <TextField label="Catatan (opsional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------
// Datang, terlambat, batal/sisa DP, kendala
// ---------------------------------------------------------------------------------------------

function ArriveDialog({ b, onClose, onSaved }: { b: BookingRow; onClose: () => void; onSaved: (b: BookingRow, warning: string | null) => void }) {
  const options = useLoad(() => api.get<BookingFormOptions>('/bookings/options'));
  const f = useFormErrors();
  const [mode, setMode] = useState<'new' | 'link'>('new');
  const [tableId, setTableId] = useState(b.table?.id ?? '');
  const [sessionId, setSessionId] = useState('');
  const [guests, setGuests] = useState(b.guestEstimate ? String(b.guestEstimate) : '');
  const [newSessionId] = useState(newClientId);
  const [busy, setBusy] = useState(false);
  const floor = options.data?.floors.find((x) => x.id === b.floor.id);
  const tables = b.kind === 'TABLE' ? (floor?.tables.filter((t) => t.id === b.table?.id) ?? []) : (floor?.tables ?? []);
  const open = options.data?.openSessions ?? [];
  const sameFloor = open.filter((s) => (b.kind === 'TABLE' ? s.tableId === b.table?.id : s.floorId === b.floor.id));

  async function save() {
    f.reset();
    if (mode === 'new' && !tableId) return f.setFormError('Pilih meja untuk tagihan baru.');
    if (mode === 'link' && !sessionId) return f.setFormError('Pilih tagihan yang sudah dibuka.');
    setBusy(true);
    try {
      const body = mode === 'new' ? { tableId, newSessionId, guestCount: guests ? Number(guests) : null } : { sessionId };
      const { warning, ...next } = await api.post<BookingRow & { warning?: string | null }>(`/bookings/${b.id}/arrive`, body);
      onSaved(next, warning ?? null);
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={`Pelanggan datang · ${b.code}`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} disabled={!options.data} onClick={() => void save()}>
            {mode === 'new' ? 'Buka tagihan' : 'Tautkan tagihan'}
          </Button>
        </>
      }
    >
      {!options.data ? (
        <LoadState loading={options.loading} error={options.error} onRetry={options.reload} />
      ) : (
        <div className="stack">
          <Segmented
            label="Tagihan"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'new', label: 'Buka tagihan baru' },
              { value: 'link', label: 'Tagihan sudah dibuka', disabled: open.length === 0 },
            ]}
          />
          {mode === 'new' ? (
            <>
              <SelectField label="Meja" value={tableId} onChange={(e) => setTableId(e.target.value)} error={f.fields.tableId}>
                <option value="">— Pilih meja —</option>
                {tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    Meja {t.code}
                  </option>
                ))}
              </SelectField>
              <TextField label="Jumlah tamu (opsional)" inputMode="numeric" value={guests} onChange={(e) => setGuests(e.target.value.replace(/\D/g, '').slice(0, 4))} />
            </>
          ) : (
            <SelectField label="Tagihan" value={sessionId} onChange={(e) => setSessionId(e.target.value)} error={f.fields.sessionId}>
              <option value="">— Pilih tagihan —</option>
              {(sameFloor.length ? sameFloor : open).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.billNo} · {s.place} · {rp(s.total)}
                </option>
              ))}
            </SelectField>
          )}
          <SectionNote>DP terverifikasi {rp(b.deposit.available)} bisa dipakai di layar Kasir (tombol “Pakai DP booking”).</SectionNote>
          <FormError message={f.formError} />
        </div>
      )}
    </Modal>
  );
}

function LateDialog({ b, onClose, onSaved }: { b: BookingRow; onClose: () => void; onSaved: (b: BookingRow) => void }) {
  const toast = useToast();
  const [decision, setDecision] = useState<'KEEP' | 'RELEASE'>('KEEP');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.post<BookingRow>(`/bookings/${b.id}/late`, { decision, reason: reason.trim() }));
      toast(decision === 'KEEP' ? 'Dicatat: pelanggan tetap ditunggu.' : 'Slot dilepas. DP menunggu keputusan Owner.');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={`Pelanggan terlambat · ${b.code}`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant={decision === 'RELEASE' ? 'danger' : 'primary'} busy={busy} disabled={reason.trim().length < 3} onClick={() => void save()}>
            {decision === 'KEEP' ? 'Tetap tunggu' : 'Lepas slot'}
          </Button>
        </>
      }
    >
      <div className="stack">
        <Segmented
          label="Keputusan"
          value={decision}
          onChange={setDecision}
          options={[
            { value: 'KEEP', label: 'Tetap ditunggu' },
            { value: 'RELEASE', label: 'Lepas slot' },
          ]}
        />
        {decision === 'RELEASE' && (
          <Alert tone="warning">Meja/lantai bisa dipakai pelanggan lain. DP tidak otomatis hangus: Owner yang memutuskan dikembalikan atau hangus.</Alert>
        )}
        <TextField label="Alasan / keterangan" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} hint="mis. sudah dihubungi, katanya 20 menit lagi" />
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

/** Batalkan booking atau putuskan sisa DP setelah selesai. Keputusan DP hanya oleh Owner. */
function SettleDialog({ b, mode, onClose, onSaved }: { b: BookingRow; mode: 'cancel' | 'settle'; onClose: () => void; onSaved: (b: BookingRow) => void }) {
  const p = useBkPerms();
  const toast = useToast();
  const f = useFormErrors();
  const available = b.deposit.available;
  const decide = p.owner && available > 0;
  const [refund, setRefund] = useState<number | null>(mode === 'settle' ? available : 0);
  const [forfeit, setForfeit] = useState<number | null>(0);
  const [method, setMethod] = useState<RefundMethod>('CASH_DRAWER');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const total = (refund ?? 0) + (forfeit ?? 0);

  async function save() {
    f.reset();
    if (reason.trim().length < 3) return f.setFormError('Tulis alasannya (minimal 3 huruf).');
    setBusy(true);
    try {
      const body = decide ? { refundAmount: refund ?? 0, refundMethod: (refund ?? 0) > 0 ? method : null, forfeitAmount: forfeit ?? 0, reason: reason.trim() } : { reason: reason.trim() };
      const next = await api.post<BookingRow>(`/bookings/${b.id}/${mode === 'cancel' ? 'cancel' : 'settle-deposit'}`, body);
      toast(mode === 'cancel' ? 'Booking dibatalkan.' : 'Keputusan sisa DP disimpan.');
      onSaved(next);
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={mode === 'cancel' ? `Batalkan booking ${b.code}?` : `Sisa DP · ${b.code}`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Kembali
          </Button>
          <Button variant={mode === 'cancel' ? 'danger' : 'primary'} busy={busy} onClick={() => void save()}>
            {mode === 'cancel' ? 'Batalkan booking' : 'Simpan keputusan'}
          </Button>
        </>
      }
    >
      <div className="stack">
        {mode === 'cancel' && <p>Slot yang terkunci dilepas. Data booking tetap tersimpan dengan status Dibatalkan.</p>}
        {mode === 'cancel' && b.deposit.unverified > 0 && <SectionNote>DP transfer/QRIS yang belum diverifikasi otomatis ditandai batal.</SectionNote>}
        {decide && (
          <>
            <p>
              Sisa DP terverifikasi: <b>{rp(available)}</b>. {mode === 'cancel' ? 'Bagi seluruhnya menjadi dikembalikan dan/atau hangus.' : 'Isi yang dikembalikan dan/atau hangus.'}
            </p>
            <MoneyInput label="Dikembalikan ke pelanggan" value={refund} onChange={setRefund} error={f.fields.refundAmount} />
            {(refund ?? 0) > 0 && (
              <Segmented label="Cara mengembalikan" value={method} onChange={setMethod} options={REFUND_METHODS.map((m) => ({ value: m.value, label: m.label }))} />
            )}
            {(refund ?? 0) > 0 && method === 'CASH_DRAWER' && <SectionNote>Uang diambil dari kas laci yang sedang buka (tercatat sebagai pengembalian DP).</SectionNote>}
            <MoneyInput label="Hangus (jadi pendapatan cafe)" value={forfeit} onChange={setForfeit} error={f.fields.forfeitAmount} />
            <p className={`small ${mode === 'cancel' && total !== available ? 'text-danger' : 'muted'}`}>
              Jumlah keputusan {rp(total)} dari sisa {rp(available)}.
            </p>
          </>
        )}
        <TextField label="Alasan" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} error={f.fields.reason} />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function IncidentDialog({ b, onClose, onSaved }: { b: BookingRow; onClose: () => void; onSaved: (b: BookingRow) => void }) {
  const p = useBkPerms();
  const toast = useToast();
  const f = useFormErrors();
  const assets = useLoad(() => api.get<AssetsResponse>('/assets'));
  const [clientId] = useState(newClientId);
  const [v, setV] = useState({ assetId: '', problem: '', solution: '', compensation: '', needsOwnerApproval: false });
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const next = await api.post<BookingRow>(`/bookings/${b.id}/incidents`, {
        clientId,
        assetId: v.assetId || null,
        problem: v.problem,
        solution: v.solution,
        compensation: v.compensation || null,
        needsOwnerApproval: v.needsOwnerApproval,
      });
      toast('Kendala dicatat.');
      onSaved(next);
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={`Catat kendala · ${b.code}`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="stack">
        <SelectField label="Aset terkait (opsional)" value={v.assetId} onChange={(e) => setV({ ...v, assetId: e.target.value })} error={f.fields.assetId}>
          <option value="">— Tidak ada —</option>
          {assets.data?.assets
            .filter((a) => a.isActive)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </SelectField>
        <TextField label="Masalah" value={v.problem} maxLength={500} onChange={(e) => setV({ ...v, problem: e.target.value })} error={f.fields.problem} hint="mis. mic 2 mati di tengah acara" />
        <TextField label="Solusi yang disepakati" value={v.solution} maxLength={500} onChange={(e) => setV({ ...v, solution: e.target.value })} error={f.fields.solution} />
        <TextField label="Kompensasi (opsional)" value={v.compensation} maxLength={300} onChange={(e) => setV({ ...v, compensation: e.target.value })} error={f.fields.compensation} hint="Diskon tagihan tetap dicatat lewat tombol Diskon di Kasir." />
        {!p.owner && <Checkbox label="Perlu persetujuan Owner" checked={v.needsOwnerApproval} onChange={(e) => setV({ ...v, needsOwnerApproval: e.target.checked })} />}
        <SectionNote>
          Kerusakan aset juga dilaporkan di <Link to="/booking/aset">Aset & kerusakan</Link> supaya status aset ikut berubah.
        </SectionNote>
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}
