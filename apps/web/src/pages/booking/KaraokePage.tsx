import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { extensionAmount, karaokeExtendSchema, karaokeTimer, type KaraokeCandidate, type KaraokeResponse, type KaraokeRow } from '@pos/shared';
import { api } from '../../lib/api';
import { formatDateTime, formatTime } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { usePoll } from '../../lib/poll';
import { Alert, Badge, Button, Card, ConfirmDialog, EmptyState, LoadState, Modal, MoneyInput, PageHeader, Segmented, SelectField, TextField, useToast } from '../../components/ui';
import { FormError, SectionNote } from '../stock/common';
import { ReasonDialog } from '../pos/common';
import { rp } from '../finance/common';
import { BookingTabs, clock } from './common';

/** Karaoke: aktivasi, timer gratis, ekstensi berbayar (Blueprint §5.4). Tidak ada pemutusan otomatis. */
export function KaraokePage() {
  const data = usePoll(() => api.get<KaraokeResponse>('/karaoke'), 15_000);
  const toast = useToast();
  const offset = useRef(0);
  const [, setTick] = useState(0);
  const [extending, setExtending] = useState<KaraokeRow | null>(null);
  const [ending, setEnding] = useState<KaraokeRow | null>(null);
  const [voiding, setVoiding] = useState<{ k: KaraokeRow; extId: string } | null>(null);
  useEffect(() => {
    if (data.data) offset.current = Date.parse(data.data.serverTime) - Date.now();
  }, [data.data]);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const d = data.data;
  const now = new Date(Date.now() + offset.current);

  return (
    <>
      <PageHeader title="Booking & Karaoke" description="Karaoke gratis selama waktu yang ditentukan bila minimum order terpenuhi. Waktu habis tidak memutus otomatis: catat ekstensi sebelum dimulai." />
      <BookingTabs refreshKey={d} />
      <div className="stack-lg">
        <LoadState loading={!d && !data.error} error={data.error} onRetry={() => void data.reload()} />
        {d && (
          <>
            {d.settings.karaokeExtensionRatePerHour === null && (
              <Alert tone="warning" title="Tarif ekstensi karaoke belum diisi">
                Ekstensi belum bisa dicatat sampai Owner mengisi tarif per jam{d.perms.owner ? <> di <Link to="/pengaturan">Pengaturan</Link></> : ''}.
              </Alert>
            )}
            {d.running.length === 0 ? (
              <EmptyState icon="clock" title="Tidak ada karaoke yang berjalan" />
            ) : (
              d.running.map((k) => (
                <RunningCard
                  key={k.id}
                  k={k}
                  now={now}
                  warningMinutes={d.settings.karaokeWarningMinutes}
                  canOperate={d.perms.operate}
                  onExtend={() => setExtending(k)}
                  onEnd={() => setEnding(k)}
                  onVoid={(extId) => setVoiding({ k, extId })}
                />
              ))
            )}
            {d.perms.operate && d.running.length === 0 && <StartCard d={d} onStarted={() => void data.reload()} />}
            {d.recent.length > 0 && (
              <Card title="Karaoke selesai (terbaru)">
                <ul className="list compact">
                  {d.recent.map((k) => (
                    <li key={k.id} className="list-row">
                      <span className="list-main">
                        <strong>
                          {k.place} · {k.billNo}
                          {k.bookingCode && ` · ${k.bookingCode}`}
                        </strong>
                        <span className="muted small">
                          {formatDateTime(k.startedAt)} – {formatTime(k.endedAt)} · {k.extensions.filter((e) => e.status === 'ACTIVE').length} ekstensi
                        </span>
                      </span>
                      <span className="num">{rp(k.extensionTotal)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}
      </div>
      {extending && d && (
        <ExtendDialog
          k={extending}
          rate={d.settings.karaokeExtensionRatePerHour}
          owner={d.perms.owner}
          onClose={() => setExtending(null)}
          onSaved={() => {
            void data.reload();
            toast('Ekstensi dicatat dan masuk ke tagihan.');
          }}
        />
      )}
      <ConfirmDialog
        open={!!ending}
        title="Akhiri karaoke?"
        message={ending ? `Karaoke di ${ending.place} (${ending.billNo}) ditandai selesai. Biaya ekstensi tetap ada di tagihan.` : ''}
        confirmLabel="Akhiri karaoke"
        onClose={() => setEnding(null)}
        onConfirm={async () => {
          await api.post(`/karaoke/${ending!.id}/end`);
          toast('Karaoke selesai.');
          void data.reload();
        }}
      />
      <ReasonDialog
        open={!!voiding}
        title="Batalkan ekstensi?"
        message="Biaya ekstensi ini dihapus dari tagihan. Catatannya tetap tersimpan."
        confirmLabel="Batalkan ekstensi"
        onClose={() => setVoiding(null)}
        onConfirm={async (reason) => {
          await api.post(`/karaoke/extensions/${voiding!.extId}/void`, { reason });
          toast('Ekstensi dibatalkan.');
          void data.reload();
        }}
      />
    </>
  );
}

function RunningCard({
  k,
  now,
  warningMinutes,
  canOperate,
  onExtend,
  onEnd,
  onVoid,
}: {
  k: KaraokeRow;
  now: Date;
  warningMinutes: number;
  canOperate: boolean;
  onExtend: () => void;
  onEnd: () => void;
  onVoid: (extId: string) => void;
}) {
  const t = karaokeTimer(new Date(k.endsAt), now, warningMinutes);
  const cls = t.state === 'WARNING' ? 'warning' : t.state === 'OVERTIME' ? 'overtime' : '';
  return (
    <section className={`card karaoke-card ${cls}`} aria-label={`Karaoke ${k.place}`}>
      <div className="card-head">
        <div>
          <h2>
            {k.place} · {k.billNo}
          </h2>
          <p className="muted small">
            {k.customerName ?? 'Tanpa booking'}
            {k.bookingCode && ` · ${k.bookingCode}`} · mulai {formatTime(k.startedAt)} oleh {k.startedByName} · gratis {k.freeMinutes} menit
          </p>
        </div>
        <div className="stack" style={{ alignItems: 'flex-end', gap: 4 }}>
          <span className={`timer ${cls}`} role="timer" aria-live="off">
            {clock(t.remainingSeconds)}
          </span>
          <span className="small">selesai {formatTime(k.endsAt)}</span>
        </div>
      </div>
      {t.state === 'WARNING' && <Alert tone="warning" title="Waktu hampir habis">Tawarkan ekstensi ke pelanggan. Ekstensi dicatat sebelum dimulai.</Alert>}
      {t.state === 'OVERTIME' && (
        <Alert tone="danger" title="Waktu sudah habis">
          Karaoke tidak diputus otomatis. Catat ekstensi bila pelanggan lanjut, atau akhiri karaoke.
        </Alert>
      )}
      {!k.minOrderMet && (
        <SectionNote>
          Di bawah minimum order ({rp(k.orderValueAtStart)} dari {rp(k.minOrder)}), diizinkan {k.overrideByName}: “{k.overrideNote}”.
        </SectionNote>
      )}
      {k.extensions.length > 0 && (
        <ul className="list compact">
          {k.extensions.map((e) => (
            <li key={e.id} className={`list-row${e.status === 'VOID' ? ' muted' : ''}`}>
              <span className="list-main">
                <strong>
                  Ekstensi {e.seq} · {e.minutes} menit · {rp(e.amount)} {e.status === 'VOID' && <Badge>Dibatalkan</Badge>}
                </strong>
                <span className="muted small">
                  {formatTime(e.startsAt)}–{formatTime(e.endsAt)} · tarif {rp(e.ratePerHour)}/jam · dicatat {e.recordedByName}
                  {e.voidReason && ` · batal: ${e.voidReason}`}
                </span>
              </span>
              {canOperate && e.status === 'ACTIVE' && e.canVoid && (
                <Button variant="ghost" onClick={() => onVoid(e.id)}>
                  Batalkan
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canOperate && (
        <div className="row">
          <Button variant="primary" icon="plus" onClick={onExtend}>
            Catat ekstensi
          </Button>
          <Button onClick={onEnd}>Akhiri karaoke</Button>
          <span className="muted small">Biaya ekstensi: {rp(k.extensionTotal)} (masuk tagihan {k.billNo})</span>
        </div>
      )}
    </section>
  );
}

function StartCard({ d, onStarted }: { d: KaraokeResponse; onStarted: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [sessionId, setSessionId] = useState(d.candidates.find((c) => c.bookingId)?.sessionId ?? '');
  const [overrideNote, setOverrideNote] = useState('');
  const [busy, setBusy] = useState(false);
  const c: KaraokeCandidate | undefined = d.candidates.find((x) => x.sessionId === sessionId);
  const below = !!c && c.orderValue < d.settings.karaokeMinOrder;

  async function start() {
    f.reset();
    if (!c) return f.setFormError('Pilih tagihan yang memakai karaoke.');
    setBusy(true);
    try {
      await api.post('/karaoke/start', { sessionId: c.sessionId, bookingId: c.bookingId, overrideNote: below ? overrideNote.trim() || null : null });
      toast(`Karaoke dimulai. Gratis ${d.settings.karaokeFreeMinutes} menit.`);
      onStarted();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Mulai karaoke" description={`Minimum order ${rp(d.settings.karaokeMinOrder)} sebelum pajak (setelah diskon) → gratis ${d.settings.karaokeFreeMinutes} menit.`}>
      {d.candidates.length === 0 ? (
        <p className="muted">Belum ada tagihan terbuka. Buka tagihan pelanggan di Kasir dulu (atau lewat booking “Pelanggan datang”).</p>
      ) : (
        <div className="stack">
          <SelectField label="Tagihan" value={sessionId} onChange={(e) => setSessionId(e.target.value)} error={f.fields.sessionId}>
            <option value="">— Pilih tagihan —</option>
            {d.candidates.map((x) => (
              <option key={x.sessionId} value={x.sessionId}>
                {x.place} · {x.billNo} · order {rp(x.orderValue)}
                {x.bookingCode ? ` · booking ${x.bookingCode}` : ''}
              </option>
            ))}
          </SelectField>
          {c &&
            (below ? (
              d.perms.override ? (
                <>
                  <Alert tone="warning" title={`Order baru ${rp(c.orderValue)} — kurang ${rp(d.settings.karaokeMinOrder - c.orderValue)}`}>
                    Anda boleh mengizinkan karaoke di bawah minimum order. Alasannya tercatat.
                  </Alert>
                  <TextField label="Alasan mengizinkan" value={overrideNote} maxLength={300} onChange={(e) => setOverrideNote(e.target.value)} error={f.fields.overrideNote} />
                </>
              ) : (
                <Alert tone="warning" title={`Order baru ${rp(c.orderValue)} — kurang ${rp(d.settings.karaokeMinOrder - c.orderValue)}`}>
                  Minimum order belum terpenuhi. Tambah pesanan dulu, atau minta Owner mengizinkan.
                </Alert>
              )
            ) : (
              <Badge tone="success">Minimum order terpenuhi</Badge>
            ))}
          <FormError message={f.formError} />
          <div>
            <Button variant="primary" busy={busy} disabled={!c || (below && !d.perms.override)} onClick={() => void start()}>
              Mulai karaoke
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function ExtendDialog({ k, rate, owner, onClose, onSaved }: { k: KaraokeRow; rate: number | null; owner: boolean; onClose: () => void; onSaved: () => void }) {
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const [minutes, setMinutes] = useState<number>(60);
  const [custom, setCustom] = useState('');
  const [ratePerHour, setRatePerHour] = useState<number | null>(rate);
  const [busy, setBusy] = useState(false);
  const mins = minutes === 0 ? Number(custom || 0) : minutes;
  const amount = ratePerHour && mins > 0 ? extensionAmount(ratePerHour, mins) : null;

  async function save() {
    const input = f.check(karaokeExtendSchema, { clientId, minutes: mins, ratePerHour: ratePerHour ?? undefined });
    if (!input) return;
    setBusy(true);
    try {
      await api.post(`/karaoke/${k.id}/extend`, input);
      onSaved();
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
      title={`Catat ekstensi · ${k.place}`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} disabled={!ratePerHour} onClick={() => void save()}>
            Catat {amount !== null ? rp(amount) : ''}
          </Button>
        </>
      }
    >
      <div className="stack">
        <Segmented
          label="Durasi"
          value={minutes}
          onChange={setMinutes}
          options={[
            { value: 30, label: '30 menit' },
            { value: 60, label: '1 jam' },
            { value: 120, label: '2 jam' },
            { value: 0, label: 'Lainnya' },
          ]}
        />
        {minutes === 0 && (
          <TextField label="Durasi (menit)" inputMode="numeric" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, '').slice(0, 3))} error={f.fields.minutes} />
        )}
        {owner ? (
          <MoneyInput label="Tarif per jam" value={ratePerHour} onChange={setRatePerHour} error={f.fields.ratePerHour} hint={rate ? `Tarif di Pengaturan: ${rp(rate)}/jam.` : 'Tarif di Pengaturan belum diisi.'} />
        ) : rate ? (
          <p>Tarif {rp(rate)}/jam (dari Pengaturan).</p>
        ) : (
          <Alert tone="warning">Tarif ekstensi belum diisi Owner.</Alert>
        )}
        <SectionNote>
          Ekstensi dimulai {formatTime(k.endsAt)} (setelah waktu sekarang habis). Biayanya masuk tagihan {k.billNo}, tidak kena diskon/pajak.
        </SectionNote>
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}
