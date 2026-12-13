-- Penjaga data transaksi POS di tingkat database (Blueprint §1.4, keputusan Owner G11).
-- Berlaku juga untuk kode yang salah atau akses langsung ke database.
--  1. Data transaksi tidak boleh dihapus. Koreksi = pembatalan/void dengan alasan.
--  2. Transaksi yang sudah ditutup (PAID/CANCELLED) tidak bisa diubah sama sekali.
--     Pengecualian: checklist antrean (is_done) tetap boleh, karena itu status dapur/bar, bukan uang.

CREATE OR REPLACE FUNCTION pos_block_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Data transaksi POS (%) tidak boleh dihapus. Gunakan pembatalan dengan alasan.', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['table_sessions','table_session_moves','order_batches','order_items','order_item_checks',
                           'item_cancellations','bill_discounts','payments','receipt_prints','menu_price_history']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION pos_block_delete()', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION pos_block_delete()', t || '_no_truncate', t);
  END LOOP;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION table_sessions_closed_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'OPEN' THEN
    RAISE EXCEPTION 'Transaksi % sudah ditutup dan tidak bisa diubah.', OLD.bill_no
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER table_sessions_closed_immutable
  BEFORE UPDATE ON table_sessions
  FOR EACH ROW EXECUTE FUNCTION table_sessions_closed_guard();
--> statement-breakpoint
-- Baris yang punya session_id: tambah/ubah hanya selama sesi masih OPEN.
CREATE OR REPLACE FUNCTION pos_require_open_session() RETURNS trigger AS $$
DECLARE s text;
BEGIN
  SELECT status INTO s FROM table_sessions WHERE id = NEW.session_id;
  IF s IS DISTINCT FROM 'OPEN' THEN
    RAISE EXCEPTION 'Transaksi sudah ditutup; perubahan pada % ditolak.', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['table_session_moves','order_batches','item_cancellations','bill_discounts','payments']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION pos_require_open_session()', t || '_open_only', t);
  END LOOP;
END;
$$;
--> statement-breakpoint
-- Item pesanan: ditambah hanya saat OPEN; kolom uang/isi tidak bisa diubah setelah ditutup.
CREATE OR REPLACE FUNCTION order_items_guard() RETURNS trigger AS $$
DECLARE s text;
BEGIN
  SELECT status INTO s FROM table_sessions WHERE id = NEW.session_id;
  IF TG_OP = 'INSERT' THEN
    IF s IS DISTINCT FROM 'OPEN' THEN
      RAISE EXCEPTION 'Transaksi sudah ditutup; item baru ditolak.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF (NEW.session_id, NEW.batch_id, NEW.line_no, NEW.menu_item_id, NEW.name_snapshot, NEW.unit_price_snapshot,
         NEW.qty, NEW.cancelled_qty, NEW.station, NEW.note, NEW.outlet_id, NEW.created_at)
        IS DISTINCT FROM
        (OLD.session_id, OLD.batch_id, OLD.line_no, OLD.menu_item_id, OLD.name_snapshot, OLD.unit_price_snapshot,
         OLD.qty, OLD.cancelled_qty, OLD.station, OLD.note, OLD.outlet_id, OLD.created_at) THEN
    IF s IS DISTINCT FROM 'OPEN' THEN
      RAISE EXCEPTION 'Transaksi sudah ditutup; item tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    -- Isi item (nama, harga, jumlah) tidak pernah berubah; yang boleh bertambah hanya jumlah batal.
    IF (NEW.session_id, NEW.batch_id, NEW.line_no, NEW.menu_item_id, NEW.name_snapshot, NEW.unit_price_snapshot, NEW.qty, NEW.station, NEW.note)
       IS DISTINCT FROM
       (OLD.session_id, OLD.batch_id, OLD.line_no, OLD.menu_item_id, OLD.name_snapshot, OLD.unit_price_snapshot, OLD.qty, OLD.station, OLD.note)
       OR NEW.cancelled_qty < OLD.cancelled_qty THEN
      RAISE EXCEPTION 'Isi item pesanan tidak bisa diubah; gunakan pembatalan.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER order_items_guard
  BEFORE INSERT OR UPDATE ON order_items
  FOR EACH ROW EXECUTE FUNCTION order_items_guard();
--> statement-breakpoint
-- Riwayat checklist, pembatalan, dan cetak hanya ditambah, tidak diubah.
CREATE OR REPLACE FUNCTION pos_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% hanya boleh ditambah, tidak boleh diubah.', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER order_item_checks_append_only BEFORE UPDATE ON order_item_checks FOR EACH ROW EXECUTE FUNCTION pos_append_only();
--> statement-breakpoint
CREATE TRIGGER item_cancellations_append_only BEFORE UPDATE ON item_cancellations FOR EACH ROW EXECUTE FUNCTION pos_append_only();
--> statement-breakpoint
CREATE TRIGGER receipt_prints_append_only BEFORE UPDATE ON receipt_prints FOR EACH ROW EXECUTE FUNCTION pos_append_only();
--> statement-breakpoint
CREATE TRIGGER menu_price_history_append_only BEFORE UPDATE ON menu_price_history FOR EACH ROW EXECUTE FUNCTION pos_append_only();
