-- Fase 6: penjaga data karyawan, absensi, payroll, dan kasbon di tingkat database (Blueprint §10, §12, §16).
-- Berlaku juga untuk kode yang salah atau akses langsung ke database.
--  1. Data gaji, absensi, izin, lembur, bonus, kasbon, dan payroll tidak boleh dihapus.
--     Riwayat gaji pokok dan rincian slip yang disetujui hanya bertambah.
--  2. Absensi: jam masuk & lokasi tidak bisa diubah; jam pulang hanya diisi sekali; telat dimaafkan sekali.
--  3. Izin/lembur/bonus/kasbon: isi tidak bisa diubah; status hanya Aktif → Dibatalkan (alasan wajib).
--  4. Slip gaji hanya maju Draft → Disetujui → Dibayar. Setelah disetujui angka dibekukan; dibayar = PENUH (check).
--  5. Kasbon hanya berkurang lewat potongan slip yang disetujui, dan saldonya tidak boleh minus.
--  6. Setelah slip gaji bulan itu disetujui, izin/lembur/bonus bulan itu tidak bisa ditambah atau dibatalkan.
--  7. Akun baru: 2106 Utang gaji karyawan.

INSERT INTO accounts (code, name, type) VALUES ('2106', 'Utang gaji karyawan (slip disetujui, belum dibayar)', 'LIABILITY') ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hr_block_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Data karyawan/payroll (%) tidak boleh dihapus. Gunakan pembatalan dengan alasan.', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hr_block_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Riwayat (%) hanya boleh ditambah, tidak boleh diubah.', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['employee_salaries','attendances','absences','overtime_entries','bonuses','cash_advances',
                           'payroll_runs','payslips','payslip_lines']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION hr_block_delete()', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION hr_block_delete()', t || '_no_truncate', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['employee_salaries','payroll_runs','payslip_lines']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION hr_block_update()', t || '_append_only', t);
  END LOOP;
END;
$$;
--> statement-breakpoint
-- Absensi: jam masuk dan lokasinya tetap; jam pulang diisi sekali; telat dimaafkan sekali (§10.2: karyawan tidak mengedit sendiri).
CREATE OR REPLACE FUNCTION attendances_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id OR NEW.work_date IS DISTINCT FROM OLD.work_date
     OR NEW.check_in_at IS DISTINCT FROM OLD.check_in_at OR NEW.check_in_method IS DISTINCT FROM OLD.check_in_method
     OR NEW.check_in_lat IS DISTINCT FROM OLD.check_in_lat OR NEW.check_in_lng IS DISTINCT FROM OLD.check_in_lng
     OR NEW.check_in_accuracy IS DISTINCT FROM OLD.check_in_accuracy OR NEW.check_in_distance IS DISTINCT FROM OLD.check_in_distance
     OR NEW.check_in_device_id IS DISTINCT FROM OLD.check_in_device_id OR NEW.check_in_by IS DISTINCT FROM OLD.check_in_by
     OR NEW.planned_start IS DISTINCT FROM OLD.planned_start OR NEW.planned_end IS DISTINCT FROM OLD.planned_end
     OR NEW.planned_start_at IS DISTINCT FROM OLD.planned_start_at OR NEW.planned_end_at IS DISTINCT FROM OLD.planned_end_at
     OR NEW.late_minutes IS DISTINCT FROM OLD.late_minutes OR NEW.note IS DISTINCT FROM OLD.note
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.client_id IS DISTINCT FROM OLD.client_id THEN
    RAISE EXCEPTION 'Data absen masuk tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.check_out_at IS NOT NULL AND (NEW.check_out_at IS DISTINCT FROM OLD.check_out_at OR NEW.check_out_method IS DISTINCT FROM OLD.check_out_method
     OR NEW.check_out_by IS DISTINCT FROM OLD.check_out_by OR NEW.check_out_note IS DISTINCT FROM OLD.check_out_note
     OR NEW.check_out_lat IS DISTINCT FROM OLD.check_out_lat OR NEW.check_out_lng IS DISTINCT FROM OLD.check_out_lng
     OR NEW.check_out_accuracy IS DISTINCT FROM OLD.check_out_accuracy OR NEW.check_out_distance IS DISTINCT FROM OLD.check_out_distance
     OR NEW.check_out_device_id IS DISTINCT FROM OLD.check_out_device_id) THEN
    RAISE EXCEPTION 'Jam pulang sudah tercatat dan tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.late_excused_at IS NOT NULL AND (NEW.late_excused_at IS DISTINCT FROM OLD.late_excused_at
     OR NEW.late_excused_by IS DISTINCT FROM OLD.late_excused_by OR NEW.late_excuse_note IS DISTINCT FROM OLD.late_excuse_note) THEN
    RAISE EXCEPTION 'Keterangan telat sudah tercatat.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER attendances_guard BEFORE UPDATE ON attendances FOR EACH ROW EXECUTE FUNCTION attendances_guard();
--> statement-breakpoint
-- Izin, lembur, bonus, kasbon: isi tetap; hanya bisa dibatalkan (Aktif → Dibatalkan) dengan alasan.
CREATE OR REPLACE FUNCTION hr_void_only_guard() RETURNS trigger AS $$
DECLARE
  o jsonb := to_jsonb(OLD) - ARRAY['status','voided_by','voided_at','void_reason'];
  n jsonb := to_jsonb(NEW) - ARRAY['status','voided_by','voided_at','void_reason'];
BEGIN
  IF o IS DISTINCT FROM n THEN
    RAISE EXCEPTION 'Catatan (%) tidak bisa diubah. Batalkan lalu catat ulang.', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status <> 'ACTIVE' OR NEW.status NOT IN ('ACTIVE','VOID') THEN
    RAISE EXCEPTION 'Catatan yang sudah dibatalkan tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'ACTIVE' AND (NEW.voided_at IS NOT NULL OR NEW.void_reason IS NOT NULL) THEN
    RAISE EXCEPTION 'Status tidak sah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['absences','overtime_entries','bonuses','cash_advances']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION hr_void_only_guard()', t || '_void_only', t);
  END LOOP;
END;
$$;
--> statement-breakpoint
-- Saldo kasbon karyawan = kasbon aktif − potongan pada slip yang disetujui/dibayar. Tidak boleh minus (§10.5).
CREATE OR REPLACE FUNCTION hr_check_kasbon_balance(emp uuid) RETURNS void AS $$
DECLARE given bigint; deducted bigint;
BEGIN
  SELECT coalesce(sum(amount), 0) INTO given FROM cash_advances WHERE employee_id = emp AND status = 'ACTIVE';
  SELECT coalesce(sum(kasbon_amount), 0) INTO deducted FROM payslips WHERE employee_id = emp AND status IN ('APPROVED','PAID');
  IF deducted > given THEN
    RAISE EXCEPTION 'Potongan kasbon melebihi sisa kasbon karyawan.' USING ERRCODE = 'check_violation';
  END IF;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hr_kasbon_balance_trigger() RETURNS trigger AS $$
BEGIN
  PERFORM hr_check_kasbon_balance(NEW.employee_id);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER cash_advances_balance AFTER UPDATE ON cash_advances FOR EACH ROW EXECUTE FUNCTION hr_kasbon_balance_trigger();
--> statement-breakpoint
CREATE TRIGGER payslips_kasbon_balance AFTER INSERT OR UPDATE ON payslips FOR EACH ROW EXECUTE FUNCTION hr_kasbon_balance_trigger();
--> statement-breakpoint
-- Slip gaji: hanya maju. Selama Draft isian Owner boleh berubah; setelah disetujui angka dibekukan;
-- setelah dibayar tidak bisa diubah sama sekali.
CREATE OR REPLACE FUNCTION payslips_guard() RETURNS trigger AS $$
DECLARE
  frozen text[] := ARRAY['id','outlet_id','run_id','employee_id','period','excluded','base_override','late_override','absence_override',
                         'kasbon_deduction','adjustments','override_note','summary','earnings','salary_deductions','kasbon_amount','net_pay',
                         'approved_by','approved_at'];
  k text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Slip gaji baru harus berstatus Draft.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.id <> OLD.id OR NEW.run_id <> OLD.run_id OR NEW.employee_id <> OLD.employee_id OR NEW.period <> OLD.period OR NEW.outlet_id <> OLD.outlet_id THEN
    RAISE EXCEPTION 'Slip gaji tidak bisa dipindah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'PAID' THEN
    RAISE EXCEPTION 'Slip gaji yang sudah dibayar tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'APPROVED' THEN
    IF NEW.status NOT IN ('APPROVED','PAID') THEN
      RAISE EXCEPTION 'Slip gaji yang sudah disetujui tidak bisa kembali ke Draft.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    FOREACH k IN ARRAY frozen LOOP
      IF to_jsonb(NEW) -> k IS DISTINCT FROM to_jsonb(OLD) -> k THEN
        RAISE EXCEPTION 'Angka slip gaji yang sudah disetujui tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
      END IF;
    END LOOP;
  END IF;
  IF OLD.status = 'DRAFT' AND NEW.status NOT IN ('DRAFT','APPROVED') THEN
    RAISE EXCEPTION 'Slip gaji harus disetujui sebelum dibayar.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER payslips_guard BEFORE INSERT OR UPDATE ON payslips FOR EACH ROW EXECUTE FUNCTION payslips_guard();
--> statement-breakpoint
-- Rincian slip hanya ditulis sekali, tepat saat slip disetujui (slip masih Draft di dalam transaksi yang sama).
CREATE OR REPLACE FUNCTION payslip_lines_guard() RETURNS trigger AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM payslips WHERE id = NEW.payslip_id;
  IF st IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'Rincian slip gaji yang sudah disetujui tidak bisa ditambah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER payslip_lines_guard BEFORE INSERT ON payslip_lines FOR EACH ROW EXECUTE FUNCTION payslip_lines_guard();
--> statement-breakpoint
-- Bulan yang slip gajinya sudah disetujui dikunci untuk izin, lembur, dan bonus karyawan itu.
CREATE OR REPLACE FUNCTION hr_period_open_guard() RETURNS trigger AS $$
DECLARE
  j jsonb := to_jsonb(NEW);
  p text := coalesce(j->>'period', left(coalesce(j->>'date', j->>'work_date'), 7));
BEGIN
  IF EXISTS (SELECT 1 FROM payslips WHERE employee_id = NEW.employee_id AND period = p AND status <> 'DRAFT') THEN
    RAISE EXCEPTION 'Slip gaji bulan % untuk karyawan ini sudah disetujui. Koreksi lewat tambahan/potongan di slip bulan berikutnya.', p
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['absences','overtime_entries','bonuses']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION hr_period_open_guard()', t || '_period_open', t);
  END LOOP;
END;
$$;
