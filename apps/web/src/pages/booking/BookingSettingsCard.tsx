import { useState } from 'react';
import { BOOKING_DEFAULTS, bookingSettingsSchema, type BookingSettings } from '@pos/shared';
import { api } from '../../lib/api';
import { useFormErrors } from '../../lib/forms';
import { Alert, Button, Card, LoadState, MoneyInput, TextField, useLoad, useToast } from '../../components/ui';
import { rp } from '../finance/common';

const num = (s: string) => (s.trim() === '' ? NaN : Number(s));

/** Pengaturan booking & karaoke (Owner). Nilai bawaan dari blueprint; tarif ekstensi sengaja kosong (TBD). */
export function BookingSettingsCard() {
  const data = useLoad(() => api.get<BookingSettings>('/bookings/settings'));
  if (!data.data) return <LoadState loading={data.loading} error={data.error} onRetry={data.reload} />;
  return <Form key={JSON.stringify(data.data)} initial={data.data} onSaved={data.reload} />;
}

function Form({ initial, onSaved }: { initial: BookingSettings; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [v, setV] = useState({
    prepBufferMinutes: String(initial.prepBufferMinutes),
    minLeadDays: String(initial.minLeadDays),
    depositPercent: String(initial.depositPercent),
    karaokeFreeMinutes: String(initial.karaokeFreeMinutes),
    karaokeWarningMinutes: String(initial.karaokeWarningMinutes),
  });
  const [minOrder, setMinOrder] = useState<number | null>(initial.karaokeMinOrder);
  const [rate, setRate] = useState<number | null>(initial.karaokeExtensionRatePerHour);
  const [busy, setBusy] = useState(false);
  const digits = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value.replace(/\D/g, '').slice(0, 3) });

  async function save() {
    const input = f.check(bookingSettingsSchema, {
      prepBufferMinutes: num(v.prepBufferMinutes),
      minLeadDays: num(v.minLeadDays),
      depositPercent: num(v.depositPercent),
      karaokeMinOrder: minOrder ?? NaN,
      karaokeFreeMinutes: num(v.karaokeFreeMinutes),
      karaokeWarningMinutes: num(v.karaokeWarningMinutes),
      karaokeExtensionRatePerHour: rate,
    });
    if (!input) return;
    setBusy(true);
    try {
      await api.put('/bookings/settings', input);
      toast('Pengaturan booking & karaoke disimpan.');
      onSaved();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="Booking & karaoke"
      description={`Nilai bawaan dari blueprint: persiapan ${BOOKING_DEFAULTS.prepBufferMinutes} menit, acara minimal H-${BOOKING_DEFAULTS.minLeadDays}, DP ${BOOKING_DEFAULTS.depositPercent}%, karaoke minimum order ${rp(BOOKING_DEFAULTS.karaokeMinOrder)} gratis ${BOOKING_DEFAULTS.karaokeFreeMinutes} menit.`}
    >
      <div className="stack">
        <div className="row wrap-fields">
          <TextField label="Waktu persiapan (menit)" inputMode="numeric" value={v.prepBufferMinutes} onChange={digits('prepBufferMinutes')} error={f.fields.prepBufferMinutes} hint="Slot dikunci sejak jam mulai dikurangi waktu ini." />
          <TextField label="Acara/karaoke minimal H-" inputMode="numeric" value={v.minLeadDays} onChange={digits('minLeadDays')} error={f.fields.minLeadDays} />
          <TextField label="DP standar (%)" inputMode="numeric" value={v.depositPercent} onChange={digits('depositPercent')} error={f.fields.depositPercent} hint="Dari estimasi tagihan." />
        </div>
        <div className="row wrap-fields">
          <MoneyInput label="Minimum order karaoke (sebelum pajak)" value={minOrder} onChange={setMinOrder} error={f.fields.karaokeMinOrder} />
          <TextField label="Karaoke gratis (menit)" inputMode="numeric" value={v.karaokeFreeMinutes} onChange={digits('karaokeFreeMinutes')} error={f.fields.karaokeFreeMinutes} />
          <TextField label="Peringatan sebelum habis (menit)" inputMode="numeric" value={v.karaokeWarningMinutes} onChange={digits('karaokeWarningMinutes')} error={f.fields.karaokeWarningMinutes} />
        </div>
        <MoneyInput
          label="Tarif ekstensi karaoke per jam"
          value={rate}
          onChange={setRate}
          error={f.fields.karaokeExtensionRatePerHour}
          hint="Belum ditentukan di blueprint. Selama kosong, karyawan tidak bisa mencatat ekstensi."
        />
        {f.formError && <Alert tone="danger">{f.formError}</Alert>}
        <div>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan aturan booking & karaoke
          </Button>
        </div>
      </div>
    </Card>
  );
}
