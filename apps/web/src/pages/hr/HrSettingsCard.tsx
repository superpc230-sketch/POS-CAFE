import { useState } from 'react';
import { HR_DEFAULTS, hrSettingsSchema, type HrSettings, type LateRule } from '@pos/shared';
import { api } from '../../lib/api';
import { useFormErrors } from '../../lib/forms';
import { Alert, Button, Card, Checkbox, LoadState, MoneyInput, TextField, useLoad, useToast } from '../../components/ui';
import { FormError, SectionNote } from '../stock/common';
import { rp } from '../finance/common';

const num = (s: string) => (s.trim() === '' ? NaN : Number(s));
const optNum = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));
const digits = (s: string, n = 4) => s.replace(/\D/g, '').slice(0, n);

/** Pengaturan karyawan & gaji (Owner). Aturan telat, lembur, dan tanggal gajian diisi Owner (G22–G24). */
export function HrSettingsCard() {
  const data = useLoad(() => api.get<HrSettings>('/hr/settings'));
  if (!data.data) return <LoadState loading={data.loading} error={data.error} onRetry={data.reload} />;
  return <Form key={JSON.stringify(data.data)} initial={data.data} onSaved={data.reload} />;
}

interface RuleRow {
  from: string;
  to: string;
  amount: number | null;
}

function Form({ initial, onSaved }: { initial: HrSettings; onSaved: () => void }) {
  const toast = useToast();
  const f = useFormErrors();
  const [loc, setLoc] = useState({ lat: initial.locationLat === null ? '' : String(initial.locationLat), lng: initial.locationLng === null ? '' : String(initial.locationLng) });
  const [v, setV] = useState({
    radius: String(initial.locationRadiusMeters),
    accuracy: String(initial.maxGpsAccuracyMeters),
    grace: String(initial.checkoutGraceHours),
    payday: initial.paydayDayOfMonth === null ? '' : String(initial.paydayDayOfMonth),
    remind: String(initial.paydayReminderDays),
  });
  const [allowTablet, setAllowTablet] = useState(initial.allowTabletCheckIn);
  const [allowPhone, setAllowPhone] = useState(initial.allowPhoneCheckIn);
  const [rules, setRules] = useState<RuleRow[]>(initial.lateRules.map((r) => ({ from: String(r.fromMinutes), to: r.toMinutes === null ? '' : String(r.toMinutes), amount: r.amount })));
  const [absence, setAbsence] = useState<number | null>(initial.unpaidAbsenceDeductionPerDay);
  const [otRate, setOtRate] = useState<number | null>(initial.overtimeRatePerHour);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locProblem, setLocProblem] = useState<string | null>(null);
  const setRule = (i: number, patch: Partial<RuleRow>) => setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  function useMyLocation() {
    if (!('geolocation' in navigator)) {
      setLocProblem('Perangkat ini tidak bisa membaca lokasi.');
      return;
    }
    setLocating(true);
    setLocProblem(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLoc({ lat: p.coords.latitude.toFixed(6), lng: p.coords.longitude.toFixed(6) });
        setLocating(false);
        if (p.coords.accuracy > 50) setLocProblem(`Akurasi lokasi ${Math.round(p.coords.accuracy)} m. Sebaiknya ulangi di dalam cafe dengan GPS menyala supaya titiknya tepat.`);
      },
      (err) => {
        setLocating(false);
        setLocProblem(err.code === err.PERMISSION_DENIED ? 'Izin lokasi ditolak. Izinkan lokasi untuk aplikasi ini di pengaturan browser.' : 'Lokasi belum terbaca. Coba lagi.');
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  }

  async function save() {
    const lateRules: LateRule[] = rules.map((r) => ({ fromMinutes: num(r.from), toMinutes: r.to.trim() === '' ? null : num(r.to), amount: r.amount ?? NaN }));
    const input = f.check(hrSettingsSchema, {
      locationLat: optNum(loc.lat),
      locationLng: optNum(loc.lng),
      locationRadiusMeters: num(v.radius),
      maxGpsAccuracyMeters: num(v.accuracy),
      allowTabletCheckIn: allowTablet,
      allowPhoneCheckIn: allowPhone,
      checkoutGraceHours: num(v.grace),
      lateRules,
      unpaidAbsenceDeductionPerDay: absence,
      overtimeRatePerHour: otRate,
      paydayDayOfMonth: v.payday.trim() === '' ? null : num(v.payday),
      paydayReminderDays: num(v.remind),
    });
    if (!input) return;
    setBusy(true);
    try {
      await api.put('/hr/settings', input);
      toast('Pengaturan karyawan & gaji disimpan.');
      onSaved();
    } catch (err) {
      f.fromError(err);
    } finally {
      setBusy(false);
    }
  }

  const hasLoc = loc.lat.trim() !== '' && loc.lng.trim() !== '';
  return (
    <Card title="Karyawan & gaji" description="Semua nominal diisi Owner. Bila dikosongkan, sistem meminta Owner mengisi nominalnya langsung di slip gaji.">
      <div className="stack">
        <h3 className="group-title">Absen masuk/pulang</h3>
        <Checkbox label="Boleh absen di tablet cafe yang terdaftar" checked={allowTablet} onChange={(e) => setAllowTablet(e.target.checked)} />
        <Checkbox label="Boleh absen dari HP pribadi (wajib di lokasi cafe, pakai GPS)" checked={allowPhone} onChange={(e) => setAllowPhone(e.target.checked)} />
        {allowPhone && (
          <>
            {!hasLoc && <Alert tone="warning">Titik lokasi cafe belum dipasang, jadi absen dari HP belum bisa dipakai.</Alert>}
            <div className="row wrap-fields">
              <TextField label="Lintang (latitude)" inputMode="decimal" value={loc.lat} onChange={(e) => setLoc({ ...loc, lat: e.target.value })} error={f.fields.locationLat} />
              <TextField label="Bujur (longitude)" inputMode="decimal" value={loc.lng} onChange={(e) => setLoc({ ...loc, lng: e.target.value })} error={f.fields.locationLng} />
            </div>
            <div className="row">
              <Button icon="refresh" busy={locating} onClick={useMyLocation}>
                Pakai lokasi saya sekarang
              </Button>
              {hasLoc && (
                <Button variant="ghost" onClick={() => setLoc({ lat: '', lng: '' })}>
                  Kosongkan
                </Button>
              )}
            </div>
            {locProblem && <span className="help error">{locProblem}</span>}
            <SectionNote>Tekan “Pakai lokasi saya sekarang” saat Anda berada di dalam cafe, lalu Simpan.</SectionNote>
            <div className="row wrap-fields">
              <TextField
                label="Radius dari titik cafe (meter)"
                inputMode="numeric"
                value={v.radius}
                onChange={(e) => setV({ ...v, radius: digits(e.target.value) })}
                error={f.fields.locationRadiusMeters}
                hint={`Usulan awal ${HR_DEFAULTS.locationRadiusMeters} m.`}
              />
              <TextField
                label="Akurasi GPS terburuk yang diterima (meter)"
                inputMode="numeric"
                value={v.accuracy}
                onChange={(e) => setV({ ...v, accuracy: digits(e.target.value) })}
                error={f.fields.maxGpsAccuracyMeters}
                hint={`Usulan awal ${HR_DEFAULTS.maxGpsAccuracyMeters} m.`}
              />
            </div>
          </>
        )}
        <TextField
          label="Batas absen pulang sendiri (jam setelah jadwal pulang)"
          inputMode="numeric"
          value={v.grace}
          onChange={(e) => setV({ ...v, grace: digits(e.target.value, 2) })}
          error={f.fields.checkoutGraceHours}
          hint="Lewat batas ini, jam pulang diisi Owner/penanggung jawab."
        />

        <h3 className="group-title">Potongan telat</h3>
        <SectionNote>Potongan per kejadian telat menurut lama telat (menit). Kosong = tidak ada potongan otomatis; Owner mengisi nominalnya di slip bila ada telat.</SectionNote>
        {rules.map((r, i) => (
          <div key={i} className="row wrap-fields adj-row">
            <TextField label="Telat dari menit ke-" inputMode="numeric" value={r.from} onChange={(e) => setRule(i, { from: digits(e.target.value) })} />
            <TextField label="Sampai menit ke- (kosong = seterusnya)" inputMode="numeric" value={r.to} onChange={(e) => setRule(i, { to: digits(e.target.value) })} />
            <MoneyInput label="Potongan" value={r.amount} onChange={(amount) => setRule(i, { amount })} />
            <Button variant="ghost" icon="close" aria-label={`Hapus rentang ${i + 1}`} onClick={() => setRules(rules.filter((_, j) => j !== i))} />
          </div>
        ))}
        {f.fields.lateRules && <span className="help error">{f.fields.lateRules}</span>}
        <div>
          <Button
            icon="plus"
            onClick={() => {
              const last = rules.at(-1);
              const from = last && last.to.trim() !== '' ? String(Number(last.to) + 1) : last ? '' : '1';
              setRules([...rules, { from, to: '', amount: null }]);
            }}
          >
            Tambah rentang telat
          </Button>
        </div>

        <h3 className="group-title">Tidak hadir & lembur</h3>
        <MoneyInput
          label="Potongan per hari tidak hadir yang dipotong (opsional)"
          value={absence}
          onChange={setAbsence}
          error={f.fields.unpaidAbsenceDeductionPerDay}
          hint="Kosong = Owner mengisi nominal di slip."
        />
        <MoneyInput
          label="Tarif lembur per jam (opsional)"
          value={otRate}
          onChange={setOtRate}
          error={f.fields.overtimeRatePerHour}
          hint={otRate ? `Hanya saran saat mencatat lembur (mis. 2 jam = ${rp(otRate * 2)}). Nominal tetap bisa diubah.` : 'Kosong = nominal lembur diketik setiap kali.'}
        />

        <h3 className="group-title">Gajian</h3>
        <div className="row wrap-fields">
          <TextField
            label="Tanggal gajian tiap bulan (1–31)"
            inputMode="numeric"
            value={v.payday}
            onChange={(e) => setV({ ...v, payday: digits(e.target.value, 2) })}
            error={f.fields.paydayDayOfMonth}
            hint="Kosong = belum diatur. Bulan pendek: hari terakhir bulan itu."
          />
          <TextField
            label="Pengingat di Beranda (hari sebelum gajian)"
            inputMode="numeric"
            value={v.remind}
            onChange={(e) => setV({ ...v, remind: digits(e.target.value, 2) })}
            error={f.fields.paydayReminderDays}
          />
        </div>
        <FormError message={f.formError} />
        <div>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            Simpan aturan karyawan & gaji
          </Button>
        </div>
      </div>
    </Card>
  );
}
