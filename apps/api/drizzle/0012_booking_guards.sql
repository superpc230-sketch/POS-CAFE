-- Fase 5: penjaga data booking, DP, karaoke, dan aset di tingkat database (Blueprint §5, §6, §12, §16).
-- Berlaku juga untuk kode yang salah atau akses langsung ke database.
--  1. Slot yang bentrok DITOLAK PostgreSQL (EXCLUDE + btree_gist): satu meja/lantai/aset tidak bisa
--     dikunci dua booking pada waktu yang tumpang tindih (termasuk buffer persiapan).
--  2. Kunci slot hanya boleh dibuat untuk booking Confirmed; Confirmed hanya bila ada DP terverifikasi.
--  3. Data booking/DP/karaoke/aset tidak boleh dihapus. Riwayat, keputusan DP, dan catatan perbaikan hanya bertambah.
--  4. DP: nominal/metode tidak bisa diubah; status hanya Belum diverifikasi → Terverifikasi / Dibatalkan.
--  5. DP yang dipakai + dikembalikan + hangus tidak boleh melebihi DP terverifikasi.
--  6. Tagihan lunas → booking otomatis Selesai dan kuncinya dilepas; tagihan dibatalkan → tautan booking dilepas.
--  7. Ekstensi karaoke hanya ditambah/dibatalkan selama tagihan masih terbuka; nominalnya tidak bisa diubah.
--  8. Akun baru: 4104 Pendapatan karaoke (ekstensi).

CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE booking_locks
  ADD CONSTRAINT booking_locks_no_overlap EXCLUDE USING gist (resource_key WITH =, during WITH &&) WHERE (active);
--> statement-breakpoint
ALTER TABLE booking_locks ADD CONSTRAINT booking_locks_during_check CHECK (NOT isempty(during) AND lower(during) IS NOT NULL AND upper(during) IS NOT NULL);
--> statement-breakpoint
ALTER TABLE payments ADD CONSTRAINT payments_deposit_status_check CHECK (method <> 'DEPOSIT' OR status IN ('VERIFIED','CANCELLED'));
--> statement-breakpoint
INSERT INTO accounts (code, name, type) VALUES ('4104', 'Pendapatan karaoke (ekstensi)', 'REVENUE') ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION bk_block_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Data booking/aset (%) tidak boleh dihapus. Gunakan pembatalan dengan alasan.', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION bk_block_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Riwayat (%) hanya boleh ditambah, tidak boleh diubah.', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bookings','booking_locks','booking_deposits','booking_deposit_settlements','booking_events',
                           'booking_incidents','karaoke_sessions','karaoke_extensions','assets','asset_usages',
                           'damage_reports','asset_repairs']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION bk_block_delete()', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION bk_block_delete()', t || '_no_truncate', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['booking_deposit_settlements','booking_events','asset_repairs']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION bk_block_update()', t || '_append_only', t);
  END LOOP;
END;
$$;
--> statement-breakpoint
-- Status booking hanya maju. Confirmed hanya bila ada DP terverifikasi (§5.3). Selesai/Dibatalkan = final.
CREATE OR REPLACE FUNCTION bookings_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Booking baru harus berstatus Draft.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('COMPLETED','CANCELLED') THEN
    RAISE EXCEPTION 'Booking % sudah % dan tidak bisa diubah.', OLD.code, lower(OLD.status) USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.outlet_id, NEW.code, NEW.client_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.outlet_id, OLD.code, OLD.client_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Identitas booking tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.session_id IS NOT NULL AND NEW.session_id IS DISTINCT FROM OLD.session_id THEN
    IF NEW.status <> 'CONFIRMED' OR NOT EXISTS (SELECT 1 FROM table_sessions s WHERE s.id = NEW.session_id AND s.status = 'OPEN') THEN
      RAISE EXCEPTION 'Booking hanya bisa ditautkan ke tagihan yang masih terbuka setelah Confirmed.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.status <> OLD.status THEN
    IF NOT ((OLD.status = 'DRAFT' AND NEW.status IN ('CONFIRMED','CANCELLED'))
         OR (OLD.status = 'CONFIRMED' AND NEW.status IN ('COMPLETED','CANCELLED'))) THEN
      RAISE EXCEPTION 'Perubahan status booking % → % tidak diizinkan.', OLD.status, NEW.status USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.status = 'CONFIRMED' AND NOT EXISTS (
      SELECT 1 FROM booking_deposits d WHERE d.booking_id = NEW.id AND d.status = 'VERIFIED') THEN
      RAISE EXCEPTION 'Booking hanya bisa Confirmed setelah DP diverifikasi.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER bookings_guard BEFORE INSERT OR UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION bookings_guard();
--> statement-breakpoint
-- Kunci slot: dibuat hanya untuk booking Confirmed (slot tidak dikunci sebelum Confirmed, §16); hanya bisa dilepas.
CREATE OR REPLACE FUNCTION booking_locks_guard() RETURNS trigger AS $$
DECLARE s text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT status INTO s FROM bookings WHERE id = NEW.booking_id;
    IF s IS DISTINCT FROM 'CONFIRMED' OR NOT NEW.active THEN
      RAISE EXCEPTION 'Slot hanya dikunci untuk booking Confirmed.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.outlet_id, NEW.booking_id, NEW.resource_key, NEW.during, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.outlet_id, OLD.booking_id, OLD.resource_key, OLD.during, OLD.created_at)
     OR (NEW.active AND NOT OLD.active) THEN
    RAISE EXCEPTION 'Kunci slot tidak bisa diubah; lepas lalu buat kunci baru.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER booking_locks_guard BEFORE INSERT OR UPDATE ON booking_locks FOR EACH ROW EXECUTE FUNCTION booking_locks_guard();
--> statement-breakpoint
-- DP: isi tetap; status hanya maju dari Belum diverifikasi.
CREATE OR REPLACE FUNCTION booking_deposits_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'UNVERIFIED' THEN
      RAISE EXCEPTION 'DP baru harus berstatus belum diverifikasi.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.outlet_id, NEW.booking_id, NEW.no, NEW.client_id, NEW.method, NEW.amount, NEW.recorded_by, NEW.recorded_at, NEW.proof_file_id)
     IS DISTINCT FROM (OLD.id, OLD.outlet_id, OLD.booking_id, OLD.no, OLD.client_id, OLD.method, OLD.amount, OLD.recorded_by, OLD.recorded_at, OLD.proof_file_id) THEN
    RAISE EXCEPTION 'Nominal, cara bayar, dan booking pada DP tidak bisa diubah. Batalkan lalu catat ulang.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status <> 'UNVERIFIED' OR NEW.status NOT IN ('VERIFIED','VOID') THEN
    RAISE EXCEPTION 'DP % sudah % dan tidak bisa diubah.', OLD.no, lower(OLD.status) USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER booking_deposits_guard BEFORE INSERT OR UPDATE ON booking_deposits FOR EACH ROW EXECUTE FUNCTION booking_deposits_guard();
--> statement-breakpoint
-- DP terpakai + dikembalikan + hangus ≤ DP terverifikasi.
CREATE OR REPLACE FUNCTION bk_check_deposit_balance(b uuid) RETURNS void AS $$
DECLARE verified bigint; used bigint; settled bigint;
BEGIN
  SELECT coalesce(sum(amount), 0) INTO verified FROM booking_deposits WHERE booking_id = b AND status = 'VERIFIED';
  SELECT coalesce(sum(amount), 0) INTO used FROM payments WHERE booking_id = b AND method = 'DEPOSIT' AND status = 'VERIFIED';
  SELECT coalesce(sum(amount), 0) INTO settled FROM booking_deposit_settlements WHERE booking_id = b;
  IF used + settled > verified THEN
    RAISE EXCEPTION 'DP yang dipakai/dikembalikan/hangus (Rp%) melebihi DP terverifikasi (Rp%).', used + settled, verified
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION bk_deposit_balance_trigger() RETURNS trigger AS $$
BEGIN
  IF NEW.booking_id IS NOT NULL THEN
    PERFORM bk_check_deposit_balance(NEW.booking_id);
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER payments_deposit_balance AFTER INSERT OR UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION bk_deposit_balance_trigger();
--> statement-breakpoint
CREATE TRIGGER booking_settlements_balance AFTER INSERT ON booking_deposit_settlements FOR EACH ROW EXECUTE FUNCTION bk_deposit_balance_trigger();
--> statement-breakpoint
-- Tagihan lunas → booking Selesai (kunci dilepas). Tagihan dibatalkan → tautan booking dilepas (pelanggan bisa ditautkan lagi).
CREATE OR REPLACE FUNCTION bk_on_session_closed() RETURNS trigger AS $$
DECLARE b record;
BEGIN
  IF OLD.status <> 'OPEN' OR NEW.status = 'OPEN' THEN
    RETURN NULL;
  END IF;
  FOR b IN SELECT id FROM bookings WHERE session_id = NEW.id AND status = 'CONFIRMED' LOOP
    IF NEW.status = 'PAID' THEN
      UPDATE bookings SET status = 'COMPLETED', completed_at = NEW.closed_at, updated_at = now() WHERE id = b.id;
      UPDATE booking_locks SET active = false, released_at = now() WHERE booking_id = b.id AND active;
      INSERT INTO booking_events (id, booking_id, kind, note, by, at)
        VALUES (gen_random_uuid(), b.id, 'COMPLETED', 'Tagihan ' || NEW.bill_no || ' lunas', NEW.closed_by, coalesce(NEW.closed_at, now()));
    ELSE
      UPDATE bookings SET session_id = NULL, arrived_at = NULL, updated_at = now() WHERE id = b.id;
      INSERT INTO booking_events (id, booking_id, kind, note, by, at)
        VALUES (gen_random_uuid(), b.id, 'UNLINKED', 'Tagihan ' || NEW.bill_no || ' dibatalkan; tautan dilepas', NEW.closed_by, coalesce(NEW.closed_at, now()));
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER table_sessions_booking_sync AFTER UPDATE OF status ON table_sessions FOR EACH ROW EXECUTE FUNCTION bk_on_session_closed();
--> statement-breakpoint
-- Ekstensi karaoke: ditambah/dibatalkan hanya selama tagihan terbuka; isi tidak bisa diubah; hanya ACTIVE → VOID.
CREATE OR REPLACE FUNCTION karaoke_extensions_guard() RETURNS trigger AS $$
DECLARE s text;
BEGIN
  SELECT status INTO s FROM table_sessions WHERE id = NEW.table_session_id;
  IF s IS DISTINCT FROM 'OPEN' THEN
    RAISE EXCEPTION 'Tagihan sudah ditutup; ekstensi karaoke tidak bisa ditambah/diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'Ekstensi baru harus aktif.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.outlet_id, NEW.karaoke_session_id, NEW.table_session_id, NEW.client_id, NEW.seq, NEW.minutes, NEW.rate_per_hour,
      NEW.amount, NEW.starts_at, NEW.ends_at, NEW.recorded_by, NEW.recorded_at)
     IS DISTINCT FROM (OLD.id, OLD.outlet_id, OLD.karaoke_session_id, OLD.table_session_id, OLD.client_id, OLD.seq, OLD.minutes, OLD.rate_per_hour,
      OLD.amount, OLD.starts_at, OLD.ends_at, OLD.recorded_by, OLD.recorded_at)
     OR NOT (OLD.status = 'ACTIVE' AND NEW.status = 'VOID') THEN
    RAISE EXCEPTION 'Ekstensi karaoke hanya bisa dibatalkan, tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER karaoke_extensions_guard BEFORE INSERT OR UPDATE ON karaoke_extensions FOR EACH ROW EXECUTE FUNCTION karaoke_extensions_guard();
--> statement-breakpoint
-- Karaoke yang sudah selesai tidak bisa diubah; aturan saat aktivasi (gratis, minimum, persetujuan) tetap.
CREATE OR REPLACE FUNCTION karaoke_sessions_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'ENDED'
     OR (NEW.id, NEW.outlet_id, NEW.table_session_id, NEW.booking_id, NEW.started_at, NEW.started_by, NEW.free_minutes, NEW.min_order,
         NEW.order_value_at_start, NEW.min_order_met, NEW.override_by, NEW.override_note)
        IS DISTINCT FROM (OLD.id, OLD.outlet_id, OLD.table_session_id, OLD.booking_id, OLD.started_at, OLD.started_by, OLD.free_minutes, OLD.min_order,
         OLD.order_value_at_start, OLD.min_order_met, OLD.override_by, OLD.override_note) THEN
    RAISE EXCEPTION 'Data karaoke tidak bisa diubah (hanya bisa diselesaikan).' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER karaoke_sessions_guard BEFORE UPDATE ON karaoke_sessions FOR EACH ROW EXECUTE FUNCTION karaoke_sessions_guard();
--> statement-breakpoint
-- Pemakaian aset hanya bisa diakhiri sekali; laporan kerusakan: isi laporan tetap (status mengikuti catatan perbaikan).
CREATE OR REPLACE FUNCTION asset_usages_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL
     OR (NEW.id, NEW.outlet_id, NEW.asset_id, NEW.booking_id, NEW.note, NEW.started_by, NEW.started_at)
        IS DISTINCT FROM (OLD.id, OLD.outlet_id, OLD.asset_id, OLD.booking_id, OLD.note, OLD.started_by, OLD.started_at) THEN
    RAISE EXCEPTION 'Catatan pemakaian aset tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER asset_usages_guard BEFORE UPDATE ON asset_usages FOR EACH ROW EXECUTE FUNCTION asset_usages_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION damage_reports_guard() RETURNS trigger AS $$
BEGIN
  IF (NEW.id, NEW.outlet_id, NEW.client_id, NEW.asset_id, NEW.booking_id, NEW.description, NEW.photo_file_id, NEW.reported_by, NEW.reported_at)
     IS DISTINCT FROM (OLD.id, OLD.outlet_id, OLD.client_id, OLD.asset_id, OLD.booking_id, OLD.description, OLD.photo_file_id, OLD.reported_by, OLD.reported_at) THEN
    RAISE EXCEPTION 'Isi laporan kerusakan tidak bisa diubah. Tambahkan catatan perbaikan.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER damage_reports_guard BEFORE UPDATE ON damage_reports FOR EACH ROW EXECUTE FUNCTION damage_reports_guard();
