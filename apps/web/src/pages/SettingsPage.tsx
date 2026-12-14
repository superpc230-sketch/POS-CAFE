import { useEffect, useState, type FormEvent } from 'react';
import { settingsUpdateSchema, TIMEZONES, type SettingsResponse } from '@pos/shared';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useFormErrors } from '../lib/forms';
import { BookingSettingsCard } from './booking/BookingSettingsCard';
import { HrSettingsCard } from './hr/HrSettingsCard';
import { Alert, Button, Card, Checkbox, LoadState, PageHeader, SelectField, TextField, useLoad, useToast } from '../components/ui';

interface FormValue {
  cafeName: string;
  timezone: string;
  taxEnabled: boolean;
  taxName: string;
  taxRate: string;
  taxBase: 'AFTER_DISCOUNT' | 'BEFORE_DISCOUNT';
  paperWidthMm: 58 | 80;
  receiptFooter: string;
}

const toForm = (s: SettingsResponse): FormValue => ({
  cafeName: s.cafeName,
  timezone: s.timezone,
  taxEnabled: s.tax.enabled,
  taxName: s.tax.name,
  taxRate: String(s.tax.ratePercent).replace('.', ','),
  taxBase: s.tax.base,
  paperWidthMm: s.printer.paperWidthMm,
  receiptFooter: s.printer.receiptFooter,
});

export function SettingsPage() {
  const data = useLoad(() => api.get<SettingsResponse>('/settings'));
  return (
    <>
      <PageHeader title="Pengaturan" description="Pengaturan umum cafe. Setiap perubahan tercatat di Catatan Aktivitas." />
      <LoadState loading={data.loading && !data.data} error={data.error} onRetry={data.reload} />
      {data.data && <SettingsForm initial={data.data} onSaved={data.reload} />}
      <div className="settings">
        <BookingSettingsCard />
        <HrSettingsCard />
      </div>
    </>
  );
}

function SettingsForm({ initial, onSaved }: { initial: SettingsResponse; onSaved: () => void }) {
  const { refresh } = useAuth();
  const toast = useToast();
  const f = useFormErrors();
  const [v, setV] = useState<FormValue>(() => toForm(initial));
  const [busy, setBusy] = useState(false);
  useEffect(() => setV(toForm(initial)), [initial]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const rate = v.taxRate.trim() === '' ? 0 : Number(v.taxRate.replace(',', '.'));
    const input = f.check(settingsUpdateSchema, {
      cafeName: v.cafeName,
      timezone: v.timezone,
      tax: { enabled: v.taxEnabled, name: v.taxName, ratePercent: Number.isFinite(rate) ? rate : NaN, base: v.taxBase },
      printer: { paperWidthMm: v.paperWidthMm, receiptFooter: v.receiptFooter },
    });
    if (!input) return;
    setBusy(true);
    try {
      await api.put('/settings', input);
      toast('Pengaturan disimpan.');
      onSaved();
      await refresh();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="settings" onSubmit={submit} noValidate>
      <Card title="Cafe">
        <div className="stack-lg">
          <TextField label="Nama cafe" value={v.cafeName} onChange={(e) => setV({ ...v, cafeName: e.target.value })} error={f.fields.cafeName} hint="Tampil di aplikasi dan di bagian atas struk." />
          <SelectField
            label="Zona waktu"
            value={v.timezone}
            onChange={(e) => setV({ ...v, timezone: e.target.value })}
            error={f.fields.timezone}
            hint="Menentukan jam di struk, catatan aktivitas, dan batas hari pada laporan."
          >
            {TIMEZONES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </SelectField>
        </div>
      </Card>

      <Card title="Pajak" description="Harga menu belum termasuk pajak. Saat ini cafe belum dikenai pajak, jadi bawaannya nonaktif.">
        <div className="stack-lg">
          <Checkbox
            label="Tambahkan pajak ke tagihan"
            hint="Jika aktif, pajak ditambahkan ke tagihan baru dan dicetak terpisah di struk. Tagihan yang sudah dibuka tetap memakai pengaturan saat dibuka."
            checked={v.taxEnabled}
            onChange={(e) => setV({ ...v, taxEnabled: e.target.checked })}
          />
          <div className="row wrap-fields">
            <TextField label="Nama pajak" value={v.taxName} onChange={(e) => setV({ ...v, taxName: e.target.value })} error={f.fields['tax.name']} disabled={!v.taxEnabled} hint="Contoh: PBJT" />
            <TextField
              label="Tarif (%)"
              inputMode="decimal"
              value={v.taxRate}
              onChange={(e) => setV({ ...v, taxRate: e.target.value })}
              error={f.fields['tax.ratePercent']}
              disabled={!v.taxEnabled}
              hint="Boleh 0. Maksimal 2 angka di belakang koma."
            />
          </div>
          <SelectField
            label="Pajak dihitung dari"
            value={v.taxBase}
            onChange={(e) => setV({ ...v, taxBase: e.target.value as FormValue['taxBase'] })}
            disabled={!v.taxEnabled}
            hint="Usulan awal: setelah diskon. Pastikan dengan konsultan pajak/Bapenda sebelum pajak diaktifkan."
          >
            <option value="AFTER_DISCOUNT">Harga setelah diskon</option>
            <option value="BEFORE_DISCOUNT">Harga sebelum diskon</option>
          </SelectField>
          <Alert tone="info">Tarif pajak tidak diisi otomatis oleh aplikasi. Isi sesuai ketentuan yang berlaku untuk cafe Anda bila sudah dikenai pajak.</Alert>
        </div>
      </Card>

      <Card title="Printer struk" description="Bisa diubah kapan saja, misalnya setelah printernya dicek.">
        <fieldset className="fieldset">
          <legend>Lebar kertas</legend>
          <div className="seg" role="radiogroup" aria-label="Lebar kertas">
            {([58, 80] as const).map((w) => (
              <button key={w} type="button" role="radio" aria-checked={v.paperWidthMm === w} aria-pressed={v.paperWidthMm === w} onClick={() => setV({ ...v, paperWidthMm: w })}>
                {w} mm
              </button>
            ))}
          </div>
          <span className="help">Ukuran tertulis di dus kertas atau di bawah printer. 58 mm lebih umum untuk printer kecil/Bluetooth.</span>
        </fieldset>
        <TextField
          label="Tulisan di bawah struk (opsional)"
          value={v.receiptFooter}
          maxLength={200}
          onChange={(e) => setV({ ...v, receiptFooter: e.target.value })}
          error={f.fields['printer.receiptFooter']}
          hint="Contoh: Terima kasih! IG @namacafe. Maksimal 200 karakter."
        />
      </Card>

      <div className="sticky-actions">
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
        <Button type="submit" variant="primary" busy={busy}>
          Simpan pengaturan
        </Button>
      </div>
    </form>
  );
}
