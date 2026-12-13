import { useState } from 'react';
import { floorCreateSchema, floorUpdateSchema, tableCreateSchema, tableUpdateSchema, type FloorRow, type TableRow } from '@pos/shared';
import { api, errorMessage } from '../lib/api';
import { useFormErrors } from '../lib/forms';
import { Alert, Badge, Button, Card, Checkbox, EmptyState, LoadState, Modal, PageHeader, SelectField, TextField, useLoad, useToast } from '../components/ui';

/**
 * Ubah "1-12" atau "A1, A2, VIP" menjadi daftar kode meja.
 * Rentang angka menjaga nol di depan: "01-12" → 01, 02, … 12. Maksimal 50 sekaligus.
 */
export function expandTableCodes(input: string): { codes: string[]; error: string | null } {
  const codes: string[] = [];
  for (const part of input.split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = /^(.*?)(\d+)\s*-\s*(\d+)$/.exec(part);
    if (m) {
      const [, prefix = '', a = '', b = ''] = m;
      const from = Number(a);
      const to = Number(b);
      if (to < from) return { codes: [], error: `Rentang "${part}" terbalik.` };
      if (to - from > 49) return { codes: [], error: 'Maksimal 50 meja sekaligus.' };
      for (let n = from; n <= to; n++) codes.push(prefix + String(n).padStart(a.length, '0'));
    } else codes.push(part);
  }
  if (codes.length === 0) return { codes, error: 'Isi kode meja.' };
  if (codes.length > 50) return { codes: [], error: 'Maksimal 50 meja sekaligus.' };
  if (new Set(codes).size !== codes.length) return { codes: [], error: 'Ada kode yang sama.' };
  return { codes, error: null };
}

/** Meja ditambah sendiri oleh Owner (G6). Meja tidak dihapus, cukup dinonaktifkan. */
export function TableSettingsPage() {
  const floors = useLoad(() => api.get<FloorRow[]>('/pos/floors?all=1'));
  const [floorEdit, setFloorEdit] = useState<FloorRow | 'new' | null>(null);
  const [addTo, setAddTo] = useState<FloorRow | null>(null);
  const [tableEdit, setTableEdit] = useState<TableRow | null>(null);
  const list = floors.data ?? [];
  return (
    <>
      <PageHeader
        title="Meja & Lantai"
        description="Kode meja tampil di layar kasir dan struk. Meja yang tidak dipakai cukup dinonaktifkan."
        actions={
          <Button variant="primary" icon="plus" onClick={() => setFloorEdit('new')}>
            Lantai / area
          </Button>
        }
      />
      <LoadState loading={floors.loading && !floors.data} error={floors.error} onRetry={floors.reload} />
      {floors.data && list.length === 0 && (
        <EmptyState icon="table" title="Belum ada lantai/area">
          Tambahkan dulu lantai atau area, misalnya "Lantai 1", "Teras", atau "Indoor". Setelah itu tambahkan mejanya.
        </EmptyState>
      )}
      <div className="stack-lg">
        {list.map((f) => (
          <Card
            key={f.id}
            title={
              <>
                {f.name} {!f.isActive && <Badge tone="neutral">Nonaktif</Badge>}
              </>
            }
            description={`${f.tables.filter((t) => t.isActive).length} meja aktif`}
            actions={
              <>
                <Button variant="ghost" icon="edit" onClick={() => setFloorEdit(f)}>
                  Ubah
                </Button>
                <Button icon="plus" onClick={() => setAddTo(f)}>
                  Meja
                </Button>
              </>
            }
          >
            {f.tables.length === 0 ? (
              <p className="muted small">Belum ada meja.</p>
            ) : (
              <div className="tables">
                {f.tables.map((t) => (
                  <button key={t.id} type="button" className={`tile${t.isActive ? '' : ' inactive'}`} onClick={() => setTableEdit(t)}>
                    <span className="code">{t.code}</span>
                    <span className="st">{t.isActive ? (t.openSession ? 'Terisi' : 'Aktif') : 'Nonaktif'}</span>
                  </button>
                ))}
              </div>
            )}
          </Card>
        ))}
      </div>
      {floorEdit && <FloorDialog floor={floorEdit === 'new' ? null : floorEdit} onClose={() => setFloorEdit(null)} onSaved={floors.reload} />}
      {addTo && <AddTablesDialog floor={addTo} onClose={() => setAddTo(null)} onSaved={floors.reload} />}
      {tableEdit && <TableDialog table={tableEdit} floors={list} onClose={() => setTableEdit(null)} onSaved={floors.reload} />}
    </>
  );
}

function FloorDialog({ floor, onClose, onSaved }: { floor: FloorRow | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [v, setV] = useState({ name: floor?.name ?? '', sortOrder: String(floor?.sortOrder ?? 0), isActive: floor?.isActive ?? true });
  const [busy, setBusy] = useState(false);
  async function save() {
    const body = { name: v.name, sortOrder: Number(v.sortOrder || 0), ...(floor ? { isActive: v.isActive } : {}) };
    const input = floor ? f.check(floorUpdateSchema, body) : f.check(floorCreateSchema, body);
    if (!input) return;
    setBusy(true);
    try {
      if (floor) await api.patch(`/pos/floors/${floor.id}`, input);
      else await api.post('/pos/floors', input);
      toast('Disimpan.');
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
      title={floor ? `Ubah ${floor.name}` : 'Lantai / area baru'}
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
        <TextField label="Nama" value={v.name} maxLength={40} onChange={(e) => setV({ ...v, name: e.target.value })} error={f.fields.name} hint='Contoh: "Lantai 1", "Teras", "Smoking".' autoFocus />
        <TextField label="Urutan tampil" inputMode="numeric" value={v.sortOrder} onChange={(e) => setV({ ...v, sortOrder: e.target.value.replace(/\D/g, '').slice(0, 4) })} error={f.fields.sortOrder} />
        {floor && <Checkbox label="Aktif" hint="Tidak bisa dinonaktifkan selama masih ada meja yang terisi." checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />}
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
      </div>
    </Modal>
  );
}

function AddTablesDialog({ floor, onClose, onSaved }: { floor: FloorRow; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = expandTableCodes(text);
  async function save() {
    if (parsed.error) return setError(parsed.error);
    for (const code of parsed.codes) {
      const r = tableCreateSchema.safeParse({ floorId: floor.id, code });
      if (!r.success) return setError(`"${code}": ${r.error.issues[0]?.message ?? 'tidak valid'}`);
    }
    setBusy(true);
    setError(null);
    const start = floor.tables.reduce((m, t) => Math.max(m, t.sortOrder), 0);
    let done = 0;
    try {
      for (const [i, code] of parsed.codes.entries()) {
        await api.post('/pos/tables', { floorId: floor.id, code, sortOrder: Math.min(9999, start + i + 1) });
        done++;
      }
      toast(`${done} meja ditambahkan.`);
      onSaved();
      onClose();
    } catch (err) {
      setError(`${done > 0 ? `${done} meja sudah ditambahkan. ` : ''}Berhenti di "${parsed.codes[done]}": ${errorMessage(err)}`);
      if (done > 0) onSaved();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={`Tambah meja · ${floor.name}`}
      onClose={onClose}
      dismissable={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button variant="primary" busy={busy} disabled={!!parsed.error} onClick={() => void save()}>
            Tambah {parsed.codes.length || ''} meja
          </Button>
        </>
      }
    >
      <div className="stack">
        <TextField label="Kode meja" value={text} onChange={(e) => setText(e.target.value)} hint='Satu kode ("5"), daftar ("A1, A2, VIP"), atau rentang ("1-12", "01-12", "T1-T6").' autoFocus />
        {text.trim() && !parsed.error && <p className="small muted">Akan dibuat: {parsed.codes.join(', ')}</p>}
        {text.trim() && parsed.error && <p className="help error">{parsed.error}</p>}
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  );
}

function TableDialog({ table, floors, onClose, onSaved }: { table: TableRow; floors: FloorRow[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [v, setV] = useState({ code: table.code, floorId: table.floorId, sortOrder: String(table.sortOrder), isActive: table.isActive });
  const [busy, setBusy] = useState(false);
  async function save() {
    const input = f.check(tableUpdateSchema, { code: v.code, floorId: v.floorId, sortOrder: Number(v.sortOrder || 0), isActive: v.isActive });
    if (!input) return;
    setBusy(true);
    try {
      await api.patch(`/pos/tables/${table.id}`, input);
      toast('Meja disimpan.');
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
      title={`Meja ${table.code}`}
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
        <TextField label="Kode meja" value={v.code} maxLength={12} onChange={(e) => setV({ ...v, code: e.target.value })} error={f.fields.code} />
        <SelectField label="Lantai / area" value={v.floorId} onChange={(e) => setV({ ...v, floorId: e.target.value })} error={f.fields.floorId}>
          {floors.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </SelectField>
        <TextField label="Urutan tampil" inputMode="numeric" value={v.sortOrder} onChange={(e) => setV({ ...v, sortOrder: e.target.value.replace(/\D/g, '').slice(0, 4) })} error={f.fields.sortOrder} />
        <Checkbox label="Aktif" hint="Meja nonaktif tidak tampil di layar kasir. Tidak bisa dinonaktifkan saat terisi." checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
      </div>
    </Modal>
  );
}
