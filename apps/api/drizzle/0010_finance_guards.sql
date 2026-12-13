-- Fase 4: penjaga data kas & keuangan di tingkat database (Blueprint §9, §12).
-- Berlaku juga untuk kode yang salah atau akses langsung ke database.
--  1. Data kas/keuangan tidak boleh dihapus. Koreksi = baris baru dengan alasan.
--  2. Buku kas laci, review closing, perubahan nominal reimbursement, dan jurnal hanya boleh ditambah.
--  3. Periode kas yang sudah closing tidak bisa diubah; saldo awal tidak bisa diubah.
--  4. Kas kecil yang sudah dipertanggungjawabkan tidak bisa diubah.
--  5. Status reimbursement hanya maju: PENDING → disetujui/ditolak/dibatalkan → dibayar. Nominal awal tetap.
--  6. Setiap jurnal wajib seimbang (debit = kredit), dicek saat transaksi selesai.
--  7. Daftar akun awal (USULAN, dicek akuntan) — sama dengan ACCOUNTS di packages/shared/src/finance.ts.

INSERT INTO accounts (code, name, type) VALUES
  ('1101', 'Kas laci kasir', 'ASSET'),
  ('1102', 'Uang belanja di tangan karyawan', 'ASSET'),
  ('1103', 'Kas disimpan (brankas / dipegang Owner)', 'ASSET'),
  ('1104', 'Rekening bank cafe', 'ASSET'),
  ('1105', 'Saldo QRIS (merchant)', 'ASSET'),
  ('1201', 'Persediaan bahan', 'ASSET'),
  ('1301', 'Piutang karyawan (kasbon)', 'ASSET'),
  ('1901', 'Selisih kas menunggu review Owner', 'ASSET'),
  ('2101', 'Uang muka pelanggan (DP booking)', 'LIABILITY'),
  ('2102', 'Utang penggantian ke karyawan (reimbursement)', 'LIABILITY'),
  ('2103', 'Barang datang belum diisi nominal', 'LIABILITY'),
  ('2104', 'Utang pajak penjualan', 'LIABILITY'),
  ('2105', 'Pembayaran tagihan yang belum ditutup', 'LIABILITY'),
  ('3101', 'Modal / setoran Owner', 'EQUITY'),
  ('3102', 'Penarikan Owner (prive)', 'EQUITY'),
  ('4101', 'Penjualan makanan', 'REVENUE'),
  ('4102', 'Penjualan minuman', 'REVENUE'),
  ('4103', 'Diskon penjualan', 'REVENUE'),
  ('4201', 'Pendapatan pembatalan booking', 'REVENUE'),
  ('4901', 'Selisih kas lebih', 'REVENUE'),
  ('5101', 'Harga pokok penjualan (HPP)', 'EXPENSE'),
  ('5201', 'Beban waste', 'EXPENSE'),
  ('5202', 'Konsumsi internal', 'EXPENSE'),
  ('5203', 'Selisih stok (opname & penyesuaian)', 'EXPENSE'),
  ('5301', 'Beban gaji', 'EXPENSE'),
  ('5401', 'Beban operasional', 'EXPENSE'),
  ('5901', 'Selisih kas kurang', 'EXPENSE')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION fin_block_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Data keuangan (%) tidak boleh dihapus. Gunakan koreksi dengan alasan.', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION fin_block_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Data keuangan (%) hanya boleh ditambah, tidak boleh diubah.', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cash_periods','cash_movements','petty_cash','cash_closing_reviews','reimbursements',
                           'reimbursement_changes','accounts','journal_entries','journal_lines']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION fin_block_delete()', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION fin_block_delete()', t || '_no_truncate', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['cash_movements','cash_closing_reviews','reimbursement_changes','journal_entries','journal_lines']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION fin_block_update()', t || '_no_update', t);
  END LOOP;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION cash_periods_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'CLOSED' THEN
    RAISE EXCEPTION 'Periode kas yang sudah closing tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status <> 'CLOSED' OR NEW.outlet_id <> OLD.outlet_id OR NEW.seq <> OLD.seq OR NEW.opened_at <> OLD.opened_at
     OR NEW.opening_balance <> OLD.opening_balance OR NEW.opening_adjustment IS DISTINCT FROM OLD.opening_adjustment THEN
    RAISE EXCEPTION 'Periode kas hanya bisa ditutup (closing); saldo awal tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER cash_periods_guard BEFORE UPDATE ON cash_periods FOR EACH ROW EXECUTE FUNCTION cash_periods_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION petty_cash_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'SETTLED' THEN
    RAISE EXCEPTION 'Kas kecil yang sudah dipertanggungjawabkan tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status <> 'SETTLED' OR NEW.taken_by <> OLD.taken_by OR NEW.recorded_by <> OLD.recorded_by OR NEW.taken_at <> OLD.taken_at
     OR NEW.amount_taken <> OLD.amount_taken OR NEW.purpose <> OLD.purpose OR NEW.reason <> OLD.reason OR NEW.client_id <> OLD.client_id THEN
    RAISE EXCEPTION 'Data pengambilan kas kecil tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER petty_cash_guard BEFORE UPDATE ON petty_cash FOR EACH ROW EXECUTE FUNCTION petty_cash_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION reimbursements_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.amount_requested <> OLD.amount_requested OR NEW.requested_by <> OLD.requested_by OR NEW.requested_at <> OLD.requested_at
     OR NEW.client_id <> OLD.client_id OR NEW.purpose <> OLD.purpose OR NEW.goods_receipt_id IS DISTINCT FROM OLD.goods_receipt_id THEN
    RAISE EXCEPTION 'Isi pengajuan reimbursement tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('PAID','REJECTED','CANCELLED') THEN
    RAISE EXCEPTION 'Reimbursement yang sudah selesai tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'PENDING' AND NEW.status NOT IN ('APPROVED_UNPAID','REJECTED','CANCELLED') THEN
    RAISE EXCEPTION 'Status reimbursement tidak valid.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'APPROVED_UNPAID' AND (NEW.status <> 'PAID' OR NEW.amount_approved <> OLD.amount_approved) THEN
    RAISE EXCEPTION 'Reimbursement yang sudah disetujui hanya bisa dibayar.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER reimbursements_guard BEFORE UPDATE ON reimbursements FOR EACH ROW EXECUTE FUNCTION reimbursements_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION journal_entry_balanced() RETURNS trigger AS $$
DECLARE n int; d numeric; c numeric;
BEGIN
  SELECT count(*), coalesce(sum(debit), 0), coalesce(sum(credit), 0) INTO n, d, c FROM journal_lines WHERE entry_id = NEW.id;
  -- 0 baris = penanda "sudah diproses, tidak ada nilai" (mis. nominal 0). 1 baris tidak mungkin seimbang.
  IF n = 1 OR d <> c THEN
    RAISE EXCEPTION 'Jurnal % tidak seimbang (baris %, debit %, kredit %).', NEW.id, n, d, c USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_balanced AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_balanced();
