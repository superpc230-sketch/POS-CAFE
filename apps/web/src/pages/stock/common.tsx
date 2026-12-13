/**
 * Bagian bersama layar Stok & Pembelian (Fase 3): izin, tab, isian jumlah, pilihan barang/satuan, foto.
 * Izin di sini hanya untuk tampilan; server tetap memeriksa ulang setiap permintaan.
 */
import { useId, useRef, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router';
import {
  compareQty,
  FILE_MAX_BYTES,
  formatQty,
  trimDecimal,
  type FilePurpose,
  type FileUploadResponse,
  type InventorySummaryResponse,
  type MeResponse,
  type StockItemRow,
  type StockUnitRow,
  type StockWarning,
} from '@pos/shared';
import { api, errorMessage } from '../../lib/api';
import { can, canAny, useMe } from '../../lib/auth';
import { Icon } from '../../components/icons';
import { Alert, Badge, Button, Modal, SelectField, TextField, useLoad } from '../../components/ui';

/** Izin yang membuat seseorang boleh membuka daftar stok (sama dengan server). */
export const INVENTORY_ANY = [
  'inventory.item.create',
  'inventory.receive',
  'inventory.waste.report',
  'inventory.opname.count',
  'purchase.request',
  'inventory.cost.view',
  'inventory.receipt.amount.enter',
] as const;

export interface InvPerms {
  owner: boolean;
  seeCost: boolean;
  createItem: boolean;
  receive: boolean;
  enterAmount: boolean;
  wasteReport: boolean;
  wasteApprove: boolean;
  adjust: boolean;
  opnameCount: boolean;
  opnameApprove: boolean;
  purchaseRequest: boolean;
  purchaseApprove: boolean;
  /** Halaman yang boleh dibuka. */
  stockList: boolean;
  receipts: boolean;
  waste: boolean;
  purchasing: boolean;
  opname: boolean;
  recipes: boolean;
  any: boolean;
}

export function invPerms(me: MeResponse): InvPerms {
  const owner = me.user.isOwner;
  const scope = (s: string) => owner || me.approvalScopes.includes(s);
  const p = (code: string) => can(me, code);
  const base = {
    owner,
    seeCost: p('inventory.cost.view'),
    createItem: p('inventory.item.create'),
    receive: p('inventory.receive'),
    enterAmount: p('inventory.receipt.amount.enter'),
    wasteReport: p('inventory.waste.report'),
    wasteApprove: scope('inventory.waste.approve'),
    adjust: scope('inventory.adjustment'),
    opnameCount: p('inventory.opname.count'),
    opnameApprove: scope('inventory.opname.approve'),
    purchaseRequest: p('purchase.request'),
    purchaseApprove: scope('purchase.approve'),
  };
  const pages = {
    stockList: canAny(me, INVENTORY_ANY),
    receipts: base.receive || base.enterAmount || base.seeCost,
    waste: base.wasteReport || base.wasteApprove,
    purchasing: base.purchaseRequest || base.receive || base.purchaseApprove,
    opname: base.opnameCount || base.opnameApprove,
    recipes: owner,
  };
  return { ...base, ...pages, any: Object.values(pages).some(Boolean) };
}

export const useInvPerms = () => invPerms(useMe());

interface InvTab {
  to: string;
  label: string;
  show: (p: InvPerms) => boolean;
  count?: (s: InventorySummaryResponse) => number;
}
const TABS: InvTab[] = [
  { to: '/stok', label: 'Stok', show: (p) => p.stockList, count: (s) => s.needsSetup },
  { to: '/stok/barang-datang', label: 'Barang datang', show: (p) => p.receipts, count: (s) => s.pendingAmount ?? 0 },
  { to: '/stok/waste', label: 'Waste', show: (p) => p.waste, count: (s) => s.pendingWaste ?? 0 },
  { to: '/stok/belanja', label: 'Belanja', show: (p) => p.purchasing, count: (s) => s.pendingPurchase ?? 0 },
  { to: '/stok/opname', label: 'Stock opname', show: (p) => p.opname, count: (s) => s.pendingOpname ?? 0 },
  { to: '/stok/resep', label: 'Resep', show: (p) => p.recipes },
];

/** Halaman stok pertama yang boleh dibuka (untuk menu samping). */
export function firstInventoryPath(p: InvPerms): string {
  return TABS.find((t) => t.show(p))?.to ?? '/stok';
}

/** Tab di atas setiap halaman Stok & Pembelian, dengan angka hal yang menunggu tindakan. */
export function InventoryTabs({ refreshKey }: { refreshKey?: unknown }) {
  const p = useInvPerms();
  const summary = useLoad(() => api.get<InventorySummaryResponse>('/inventory/summary'), [refreshKey]);
  const tabs = TABS.filter((t) => t.show(p));
  if (tabs.length < 2) return null;
  return (
    <nav className="tabs" aria-label="Stok & pembelian">
      {tabs.map((t) => {
        const n = summary.data && t.count ? t.count(summary.data) : 0;
        return (
          <NavLink key={t.to} to={t.to} end className="tab">
            {t.label}
            {n > 0 && (
              <span className="tab-count" aria-label={`${n} menunggu`}>
                {n}
              </span>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------
// Jumlah
// ---------------------------------------------------------------------------------------------

/** Bersihkan ketikan jumlah: angka dengan satu koma/titik desimal, maksimal 3 angka di belakang koma. */
export function cleanQty(s: string): string {
  const m = s.replace(/[^\d.,]/g, '');
  const i = m.search(/[.,]/);
  if (i < 0) return m.slice(0, 9);
  return `${m.slice(0, i).slice(0, 9)},${m
    .slice(i + 1)
    .replace(/[.,]/g, '')
    .slice(0, 3)}`;
}

/** "1,5" → 1.5. Kosong → undefined (biar skema yang memberi pesan). */
export function parseQty(s: string): number | undefined {
  const t = s.trim();
  if (!t) return undefined;
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) ? n : Number.NaN;
}

/** Nilai dari server ("1.500") ke isian ("1,5"). */
export const qtyInput = (d: string | null | undefined) => (d === null || d === undefined ? '' : trimDecimal(d).replace('.', ','));

export const fq = (d: string | number, unit: string) => `${formatQty(d)} ${unit}`;

/** "+1,5" / "−2" untuk perubahan jumlah. */
export function signedQty(d: string): string {
  const c = compareQty(d, 0);
  return c > 0 ? `+${formatQty(d)}` : formatQty(d);
}

export function QtyField({
  label,
  value,
  onChange,
  error,
  hint,
  autoFocus,
}: {
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  error?: string | undefined;
  hint?: ReactNode;
  autoFocus?: boolean;
}) {
  return (
    <TextField
      label={label}
      inputMode="decimal"
      autoComplete="off"
      value={value}
      onChange={(e) => onChange(cleanQty(e.target.value))}
      error={error}
      hint={hint}
      autoFocus={autoFocus}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Barang & satuan
// ---------------------------------------------------------------------------------------------

export function ItemBadges({ item }: { item: StockItemRow }) {
  return (
    <>
      {item.status === 'NEEDS_OWNER_SETUP' && <Badge tone="warning">Menunggu setup Owner</Badge>}
      {item.status === 'INACTIVE' && <Badge tone="neutral">Tidak dipakai</Badge>}
      {item.status !== 'INACTIVE' && compareQty(item.qtyOnHand, 0) < 0 && <Badge tone="danger">Stok minus</Badge>}
      {item.status !== 'INACTIVE' && item.low && compareQty(item.qtyOnHand, 0) >= 0 && <Badge tone="warning">Menipis</Badge>}
      {item.temporarilyUnavailable && <Badge tone="danger">Tidak tersedia</Badge>}
    </>
  );
}

/** Pilihan barang dikelompokkan per kategori. */
export function ItemSelect({
  items,
  value,
  onChange,
  label = 'Barang',
  error,
  hint,
}: {
  items: StockItemRow[];
  value: string;
  onChange: (id: string) => void;
  label?: ReactNode;
  error?: string | undefined;
  hint?: ReactNode;
}) {
  const groups = new Map<string, StockItemRow[]>();
  for (const it of [...items].sort((a, b) => a.name.localeCompare(b.name, 'id'))) {
    const g = groups.get(it.category) ?? [];
    g.push(it);
    groups.set(it.category, g);
  }
  return (
    <SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)} error={error} hint={hint}>
      <option value="">— Pilih barang —</option>
      {[...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b, 'id'))
        .map(([cat, list]) => (
          <optgroup key={cat} label={cat}>
            {list.map((it) => (
              <option key={it.id} value={it.id}>
                {it.name}
                {it.status === 'NEEDS_OWNER_SETUP' ? ' (menunggu setup)' : ''}
              </option>
            ))}
          </optgroup>
        ))}
    </SelectField>
  );
}

export const unitOf = (item: StockItemRow | undefined, unitId: string): StockUnitRow | null =>
  (unitId && item?.units.find((u) => u.id === unitId)) || null;

/** Pilihan satuan: satuan dasar ('') atau satuan tambahan buatan Owner. */
export function UnitSelect({
  item,
  value,
  onChange,
  allowVariable = true,
  error,
  label = 'Satuan',
}: {
  item: StockItemRow | undefined;
  value: string;
  onChange: (unitId: string) => void;
  allowVariable?: boolean;
  error?: string | undefined;
  label?: ReactNode;
}) {
  if (!item) return <SelectField label={label} value="" disabled onChange={() => {}}><option value="">—</option></SelectField>;
  const units = item.units.filter((u) => allowVariable || !u.variableWeight);
  return (
    <SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)} error={error} disabled={units.length === 0}>
      <option value="">{item.baseUnit}</option>
      {units.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name} {u.variableWeight ? '(ditimbang)' : `(= ${fq(u.factorToBase, item.baseUnit)})`}
        </option>
      ))}
    </SelectField>
  );
}

// ---------------------------------------------------------------------------------------------
// Foto nota / waste
// ---------------------------------------------------------------------------------------------

export interface PickedPhoto {
  id: string;
  preview: string;
}

/** Kecilkan foto di perangkat (sisi terpanjang ±1600 px, JPEG) agar cepat dikirim dan muat ≤ 2 MB. */
export async function compressPhoto(file: File, maxSide = 1600): Promise<{ base64: string; dataUrl: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new Error('Berkas ini bukan foto yang bisa dibuka. Ambil foto lagi.');
    }
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Perangkat ini tidak bisa memproses foto.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    for (const q of [0.82, 0.7, 0.55, 0.4]) {
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      if ((base64.length * 3) / 4 <= FILE_MAX_BYTES) return { base64, dataUrl };
    }
    throw new Error('Foto terlalu besar. Coba ambil foto lebih dekat.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Tombol ambil foto (kamera belakang di tablet/HP) + pratinjau. Foto langsung diunggah. */
export function PhotoField({
  purpose,
  label,
  hint,
  value,
  onChange,
  error,
}: {
  purpose: FilePurpose;
  label: string;
  hint?: ReactNode;
  value: PickedPhoto | null;
  onChange: (v: PickedPhoto | null) => void;
  error?: string | undefined;
}) {
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      const { base64, dataUrl } = await compressPhoto(file);
      const res = await api.post<FileUploadResponse>('/files', { purpose, mime: 'image/jpeg', dataBase64: base64 });
      onChange({ id: res.id, preview: dataUrl });
    } catch (err) {
      setProblem(err instanceof Error && !('status' in err) ? err.message : errorMessage(err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="field">
      <span className="label" id={id}>
        {label}
      </span>
      <input ref={input} type="file" accept="image/*" capture="environment" hidden aria-labelledby={id} onChange={(e) => void pick(e.target.files?.[0])} />
      {value ? (
        <div className="photo-picked">
          <img src={value.preview} alt="Pratinjau foto" />
          <div className="row">
            <Button icon="refresh" busy={busy} onClick={() => input.current?.click()}>
              Ganti foto
            </Button>
            <Button variant="ghost" icon="close" disabled={busy} onClick={() => onChange(null)}>
              Hapus
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button icon="plus" busy={busy} onClick={() => input.current?.click()}>
            {busy ? 'Mengunggah foto…' : 'Ambil / pilih foto'}
          </Button>
        </div>
      )}
      {hint && <span className="help">{hint}</span>}
      {(problem || error) && <span className="help error">{problem ?? error}</span>}
    </div>
  );
}

/** Miniatur foto tersimpan; ketuk untuk memperbesar. Server memeriksa siapa yang boleh melihat. */
export function PhotoThumb({ fileId, label, large }: { fileId: string; label: string; large?: boolean }) {
  const [open, setOpen] = useState(false);
  const src = `/api/files/${fileId}`;
  return (
    <>
      <button type="button" className={`photo-thumb${large ? ' large' : ''}`} onClick={() => setOpen(true)} aria-label={`Lihat ${label}`}>
        <img src={src} alt="" loading="lazy" />
      </button>
      {open && (
        <Modal open title={label} onClose={() => setOpen(false)} size="lg">
          <img className="photo-full" src={src} alt={label} />
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Peringatan stok untuk kasir
// ---------------------------------------------------------------------------------------------

/** Kalimat singkat untuk kasir: pesanan tetap terkirim, stok sistem perlu dicek. */
export function stockWarningText(ws: StockWarning[] | undefined): string | null {
  if (!ws || ws.length === 0) return null;
  const parts = ws.slice(0, 4).map((w) => {
    if (w.kind === 'UNAVAILABLE') return `${w.name} (ditandai tidak tersedia)`;
    if (w.kind === 'NEGATIVE') return `${w.name} (stok sistem minus: ${fq(w.qtyOnHand, w.baseUnit)})`;
    return `${w.name} (menipis, sisa ${fq(w.qtyOnHand, w.baseUnit)})`;
  });
  const more = ws.length > 4 ? ` dan ${ws.length - 4} bahan lain` : '';
  return `Pesanan terkirim. Cek bahan: ${parts.join(', ')}${more}.`;
}

/** Ringkasan bahan bermasalah di dialog. */
export function FormError({ message }: { message: string | null }) {
  return message ? <Alert tone="danger">{message}</Alert> : null;
}

export function SectionNote({ children }: { children: ReactNode }) {
  return (
    <p className="muted small note-line">
      <Icon name="info" /> {children}
    </p>
  );
}
