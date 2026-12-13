import { useState } from 'react';
import {
  ASSET_CATEGORY_LABEL,
  ASSET_KIND_LABEL,
  ASSET_STATUS_LABEL,
  assetSchema,
  DAMAGE_OPEN,
  DAMAGE_STATUS_LABEL,
  damageReportSchema,
  INITIAL_ASSETS,
  repairEntrySchema,
  type AssetCategory,
  type AssetKind,
  type AssetRow,
  type AssetsResponse,
  type AssetStatus,
  type DamageRow,
} from '@pos/shared';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useFormErrors } from '../../lib/forms';
import { newClientId } from '../../lib/ids';
import { Badge, Button, Card, ConfirmDialog, EmptyState, LoadState, Modal, MoneyInput, PageHeader, Segmented, SelectField, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, PhotoField, PhotoThumb, SectionNote, type PickedPhoto } from '../stock/common';
import { rp } from '../finance/common';
import { BookingTabs, DAMAGE_TONE } from './common';

const STATUS_TONE: Record<AssetStatus, 'success' | 'info' | 'warning' | 'danger'> = {
  AVAILABLE: 'success',
  IN_USE: 'info',
  DAMAGED: 'warning',
  OUT_OF_SERVICE: 'danger',
};

/** Aset karaoke/acara: status, pemakaian, laporan kerusakan & perbaikan (Blueprint §6). */
export function AssetsPage() {
  const list = useLoad(() => api.get<AssetsResponse>('/assets'));
  const toast = useToast();
  const [data, setData] = useState<AssetsResponse | null>(null);
  const d = data ?? list.data;
  const owner = d?.perms.manage ?? false;
  const [editing, setEditing] = useState<AssetRow | 'new' | null>(null);
  const [reporting, setReporting] = useState<AssetRow | 'pick' | null>(null);
  const [repairing, setRepairing] = useState<DamageRow | null>(null);
  const [returning, setReturning] = useState<AssetRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);

  async function act(key: string, fn: () => Promise<AssetsResponse>, msg: string) {
    setBusy(key);
    try {
      setData(await fn());
      toast(msg);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal.', 'danger');
    } finally {
      setBusy(null);
    }
  }
  const damages = (d?.damages ?? []).filter((x) => showDone || DAMAGE_OPEN.includes(x.status));

  return (
    <>
      <PageHeader
        title="Booking & Karaoke"
        description="Aset karaoke/acara (TV, speaker, mikrofon). Laporkan kerusakan dengan foto supaya Owner bisa menindaklanjuti."
        actions={
          <>
            {d?.perms.report && (
              <Button variant="primary" icon="alert" onClick={() => setReporting('pick')}>
                Lapor kerusakan
              </Button>
            )}
            {owner && (
              <Button icon="plus" onClick={() => setEditing('new')}>
                Tambah aset
              </Button>
            )}
          </>
        }
      />
      <BookingTabs refreshKey={d} />
      <div className="stack-lg">
        <LoadState loading={list.loading && !d} error={list.error} onRetry={list.reload} />
        {d && (
          <>
            <div className="kpi-row">
              <div className="kpi">
                <span className="kpi-label">Mikrofon siap pakai</span>
                <span className="kpi-value">
                  {d.mics.available} / {d.mics.total}
                </span>
              </div>
              <div className={`kpi${d.damages.some((x) => DAMAGE_OPEN.includes(x.status)) ? ' kpi-danger' : ''}`}>
                <span className="kpi-label">Kerusakan belum selesai</span>
                <span className="kpi-value">{d.damages.filter((x) => DAMAGE_OPEN.includes(x.status)).length}</span>
              </div>
            </div>

            {d.assets.length === 0 ? (
              <EmptyState icon="box" title="Belum ada aset">
                {owner ? (
                  <div className="stack">
                    <span>Isi daftar aset awal dari blueprint: {INITIAL_ASSETS.map((a) => a.name).join(', ')}.</span>
                    <div>
                      <Button variant="primary" busy={busy === 'seed'} onClick={() => void act('seed', () => api.post<AssetsResponse>('/assets/seed'), 'Daftar aset awal ditambahkan.')}>
                        Isi daftar aset awal
                      </Button>
                    </div>
                  </div>
                ) : (
                  'Owner belum mengisi daftar aset.'
                )}
              </EmptyState>
            ) : (
              <Card title="Daftar aset">
                <ul className="list">
                  {d.assets.map((a) => (
                    <li key={a.id}>
                      <div className={`list-row${a.isActive ? '' : ' muted'}`}>
                        <span className="list-main">
                          <strong>
                            {a.name} <Badge tone={STATUS_TONE[a.status]}>{ASSET_STATUS_LABEL[a.status]}</Badge>
                            {!a.isActive && <Badge>Nonaktif</Badge>}
                          </strong>
                          <span className="muted small">
                            {ASSET_CATEGORY_LABEL[a.category]} · {ASSET_KIND_LABEL[a.kind]} · lokasi normal: {a.normalLocation}
                            {a.note && ` · ${a.note}`}
                          </span>
                          {a.inUse && (
                            <span className="small">
                              Dipakai sejak {formatDateTime(a.inUse.since)} oleh {a.inUse.byName}
                              {a.inUse.bookingCode && ` · booking ${a.inUse.bookingCode}`}
                              {a.inUse.note && ` · ${a.inUse.note}`}
                            </span>
                          )}
                          {a.upcoming.length > 0 && (
                            <span className="muted small">
                              Dipesan: {a.upcoming.map((u) => `${u.code} (${formatDateTime(u.from)})`).join(', ')}
                            </span>
                          )}
                        </span>
                        <span className="list-end row">
                          {d.perms.use && a.isActive && a.kind === 'PORTABLE' && !a.inUse && (a.status === 'AVAILABLE' || a.status === 'DAMAGED') && (
                            <Button busy={busy === `use-${a.id}`} onClick={() => void act(`use-${a.id}`, () => api.post<AssetsResponse>(`/assets/${a.id}/use`, { note: null }), `${a.name} dicatat dipakai.`)}>
                              Pakai
                            </Button>
                          )}
                          {d.perms.use && a.inUse && <Button onClick={() => setReturning(a)}>Kembalikan</Button>}
                          {d.perms.report && a.isActive && (
                            <Button variant="ghost" onClick={() => setReporting(a)}>
                              Lapor rusak
                            </Button>
                          )}
                          {owner && (
                            <Button variant="ghost" icon="edit" aria-label={`Ubah ${a.name}`} onClick={() => setEditing(a)}>
                              Ubah
                            </Button>
                          )}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            <Card
              title="Laporan kerusakan"
              actions={
                <Segmented
                  label="Tampilkan"
                  value={showDone ? 'all' : 'open'}
                  onChange={(x) => setShowDone(x === 'all')}
                  options={[
                    { value: 'open', label: 'Belum selesai' },
                    { value: 'all', label: 'Semua' },
                  ]}
                />
              }
            >
              {damages.length === 0 ? (
                <p className="muted">Tidak ada laporan kerusakan.</p>
              ) : (
                <ul className="list">
                  {damages.map((x) => (
                    <li key={x.id}>
                      <div className="list-row">
                        <span className="list-main">
                          <strong>
                            {x.assetName} <Badge tone={DAMAGE_TONE[x.status]}>{DAMAGE_STATUS_LABEL[x.status]}</Badge>
                          </strong>
                          <span className="small">{x.description}</span>
                          <span className="muted small">
                            Dilaporkan {x.reportedByName}, {formatDateTime(x.reportedAt)}
                            {x.bookingCode && ` · booking ${x.bookingCode}`}
                          </span>
                          {x.repairs.map((r) => (
                            <span key={r.id} className="muted small">
                              {formatDateTime(r.at)} · {DAMAGE_STATUS_LABEL[r.status]}: {r.action}
                              {r.spareParts && ` · suku cadang: ${r.spareParts}`}
                              {r.cost !== null && ` · biaya ${rp(r.cost)}`} · {r.byName}
                            </span>
                          ))}
                          {x.totalCost !== null && x.totalCost > 0 && <span className="small">Total biaya perbaikan: {rp(x.totalCost)}</span>}
                        </span>
                        <span className="list-end row">
                          {x.photoFileId && <PhotoThumb fileId={x.photoFileId} label={`Foto kerusakan ${x.assetName}`} />}
                          {owner && DAMAGE_OPEN.includes(x.status) && (
                            <Button variant="primary" onClick={() => setRepairing(x)}>
                              Tindak lanjut
                            </Button>
                          )}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        )}
      </div>
      {editing && <AssetDialog asset={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={setData} />}
      {reporting && d && <DamageDialog assets={d.assets.filter((a) => a.isActive)} asset={reporting === 'pick' ? null : reporting} onClose={() => setReporting(null)} onSaved={setData} />}
      {repairing && <RepairDialog damage={repairing} onClose={() => setRepairing(null)} onSaved={setData} />}
      <ConfirmDialog
        open={!!returning}
        title={`Kembalikan ${returning?.name ?? ''}?`}
        message={returning ? `Pastikan ${returning.name} sudah kembali ke ${returning.normalLocation} dan tidak rusak. Bila rusak, laporkan kerusakannya.` : ''}
        confirmLabel="Sudah dikembalikan"
        onClose={() => setReturning(null)}
        onConfirm={async () => {
          setData(await api.post<AssetsResponse>(`/assets/usages/${returning!.inUse!.usageId}/return`));
          toast('Aset dikembalikan.');
        }}
      />
    </>
  );
}

function AssetDialog({ asset, onClose, onSaved }: { asset: AssetRow | null; onClose: () => void; onSaved: (d: AssetsResponse) => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [v, setV] = useState({
    name: asset?.name ?? '',
    category: asset?.category ?? ('MIC' as AssetCategory),
    kind: asset?.kind ?? ('PORTABLE' as AssetKind),
    normalLocation: asset?.normalLocation ?? '',
    note: asset?.note ?? '',
  });
  const [busy, setBusy] = useState<string | null>(null);

  async function save() {
    const input = f.check(assetSchema, { ...v, note: v.note || null });
    if (!input) return;
    setBusy('save');
    try {
      onSaved(asset ? await api.patch<AssetsResponse>(`/assets/${asset.id}`, input) : await api.post<AssetsResponse>('/assets', input));
      toast('Aset disimpan.');
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(null);
    }
  }
  async function toggle() {
    setBusy('toggle');
    try {
      onSaved(await api.post<AssetsResponse>(`/assets/${asset!.id}/active`, { isActive: !asset!.isActive }));
      toast(asset!.isActive ? 'Aset dinonaktifkan.' : 'Aset diaktifkan lagi.');
      onClose();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal
      open
      title={asset ? `Ubah aset · ${asset.name}` : 'Tambah aset'}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          {asset && (
            <Button variant={asset.isActive ? 'danger' : 'secondary'} busy={busy === 'toggle'} disabled={!!busy} onClick={() => void toggle()}>
              {asset.isActive ? 'Nonaktifkan' : 'Aktifkan lagi'}
            </Button>
          )}
          <Button onClick={onClose} disabled={!!busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy === 'save'} disabled={!!busy} onClick={() => void save()}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="stack">
        <TextField label="Nama aset" value={v.name} maxLength={60} onChange={(e) => setV({ ...v, name: e.target.value })} error={f.fields.name} hint="mis. Mic 3" />
        <div className="row wrap-fields">
          <SelectField label="Kategori" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value as AssetCategory })} error={f.fields.category}>
            {Object.entries(ASSET_CATEGORY_LABEL).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </SelectField>
          <SelectField label="Jenis" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as AssetKind })} error={f.fields.kind}>
            {Object.entries(ASSET_KIND_LABEL).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </SelectField>
        </div>
        <TextField label="Lokasi normal" value={v.normalLocation} maxLength={60} onChange={(e) => setV({ ...v, normalLocation: e.target.value })} error={f.fields.normalLocation} hint="mis. Lantai 2 / lemari kasir" />
        <TextField label="Catatan (opsional)" value={v.note} maxLength={300} onChange={(e) => setV({ ...v, note: e.target.value })} error={f.fields.note} />
        {asset && <SectionNote>Aset tidak dihapus agar riwayat pemakaian & kerusakan tetap ada. Nonaktifkan bila sudah tidak dipakai.</SectionNote>}
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function DamageDialog({ assets, asset, onClose, onSaved }: { assets: AssetRow[]; asset: AssetRow | null; onClose: () => void; onSaved: (d: AssetsResponse) => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [clientId] = useState(newClientId);
  const [assetId, setAssetId] = useState(asset?.id ?? '');
  const [description, setDescription] = useState('');
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(damageReportSchema, { clientId, assetId: assetId || undefined, bookingId: null, description, photoFileId: photo?.id ?? null });
    if (!input) return;
    setBusy(true);
    try {
      onSaved(await api.post<AssetsResponse>('/assets/damages', input));
      toast('Kerusakan dilaporkan ke Owner.');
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
      title="Lapor kerusakan aset"
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Kirim laporan
          </Button>
        </>
      }
    >
      <div className="stack">
        <SelectField label="Aset" value={assetId} onChange={(e) => setAssetId(e.target.value)} error={f.fields.assetId}>
          <option value="">— Pilih aset —</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </SelectField>
        <TextField label="Kerusakannya" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} error={f.fields.description} hint="mis. mic tidak bunyi, kabel putus di ujung" />
        <PhotoField purpose="DAMAGE_PHOTO" label="Foto kerusakan" hint="Sangat disarankan sebagai bukti." value={photo} onChange={setPhoto} error={f.fields.photoFileId} />
        <SectionNote>Saat masih berstatus “Dilaporkan”, aset tetap bisa dipakai. Owner yang memutuskan tidak bisa dipakai / diperbaiki.</SectionNote>
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}

function RepairDialog({ damage, onClose, onSaved }: { damage: DamageRow; onClose: () => void; onSaved: (d: AssetsResponse) => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [status, setStatus] = useState<'OUT_OF_SERVICE' | 'IN_REPAIR' | 'DONE' | 'NO_ACTION'>(damage.status === 'REPORTED' ? 'OUT_OF_SERVICE' : 'DONE');
  const [action, setAction] = useState('');
  const [spareParts, setSpareParts] = useState('');
  const [cost, setCost] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const input = f.check(repairEntrySchema, { status, action, spareParts: spareParts || null, cost });
    if (!input) return;
    setBusy(true);
    try {
      onSaved(await api.post<AssetsResponse>(`/assets/damages/${damage.id}/repairs`, input));
      toast('Tindak lanjut dicatat.');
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
      title={`Tindak lanjut · ${damage.assetName}`}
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
        <p className="small">{damage.description}</p>
        {damage.photoFileId && <PhotoThumb fileId={damage.photoFileId} label={`Foto kerusakan ${damage.assetName}`} large />}
        <SelectField label="Status sekarang" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} error={f.fields.status}>
          <option value="OUT_OF_SERVICE">{DAMAGE_STATUS_LABEL.OUT_OF_SERVICE}</option>
          <option value="IN_REPAIR">{DAMAGE_STATUS_LABEL.IN_REPAIR}</option>
          <option value="DONE">{DAMAGE_STATUS_LABEL.DONE}</option>
          <option value="NO_ACTION">{DAMAGE_STATUS_LABEL.NO_ACTION}</option>
        </SelectField>
        <TextField label="Tindakan" value={action} maxLength={300} onChange={(e) => setAction(e.target.value)} error={f.fields.action} hint="mis. dibawa ke servis elektronik" />
        <TextField label="Suku cadang (opsional)" value={spareParts} maxLength={200} onChange={(e) => setSpareParts(e.target.value)} error={f.fields.spareParts} />
        <MoneyInput label="Biaya (opsional, untuk riwayat)" value={cost} onChange={setCost} error={f.fields.cost} hint="Pembayarannya tetap dicatat lewat kas kecil / penggantian uang supaya tidak dobel." />
        <FormError message={f.formError} />
      </div>
    </Modal>
  );
}
