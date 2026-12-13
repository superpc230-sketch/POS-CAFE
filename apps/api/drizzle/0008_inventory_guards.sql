-- Fase 3: penjaga data inventaris & pembelian di tingkat database (Blueprint §1.4, §7, §12).
-- Berlaku juga untuk kode yang salah atau akses langsung ke database.
--  1. Buku stok (stock_movements) hanya boleh ditambah. Koreksi = mutasi baru dengan alasan.
--  2. Dokumen stok/pembelian tidak boleh dihapus. Pembatalan memakai status + alasan.
--  3. Mutasi baru harus cocok dengan jumlah di stock_items (qty_after = qty_on_hand saat itu).
--  4. Isi baris barang datang & waste tidak berubah setelah dicatat; keputusan final tidak bisa diubah.
--  5. Baris resep hanya bisa diubah selama versinya DRAFT; resep disetujui hanya bisa dipensiunkan.
--  6. Hitungan opname hanya bisa diubah selama status COUNTING.
--  7. Resep yang tercatat di item pesanan tidak bisa diganti.
--  8. Izin "isi nominal nota" tidak lagi bawaan role Supervisor (keputusan Owner G14 & G16: Owner saja dulu).

CREATE OR REPLACE FUNCTION inv_block_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Data inventaris (%) tidak boleh dihapus. Gunakan pembatalan/penyesuaian dengan alasan.', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['stock_items','stock_item_units','stock_movements','waste_reports','files','purchase_requests',
                           'purchase_request_lines','shopping_list_items','goods_receipts','goods_receipt_lines',
                           'goods_receipt_amount_log','stock_opnames','stock_opname_lines','doc_counters']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION inv_block_delete()', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION inv_block_delete()', t || '_no_truncate', t);
  END LOOP;
END;
$$;
--> statement-breakpoint
-- Recipe: versi DRAFT boleh dibuang (belum pernah dipakai memotong stok). Yang lain tidak boleh dihapus.
CREATE OR REPLACE FUNCTION recipe_versions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'Resep yang pernah disetujui tidak boleh dihapus.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.id, NEW.outlet_id, NEW.menu_item_id, NEW.version_no, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.outlet_id, OLD.menu_item_id, OLD.version_no, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'Identitas versi resep tidak boleh diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'RETIRED' THEN
    RAISE EXCEPTION 'Resep yang sudah dipensiunkan tidak boleh diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'APPROVED' AND (NEW.status <> 'RETIRED'
      OR (NEW.note, NEW.approved_by, NEW.approved_at, NEW.cost_at_approval)
         IS DISTINCT FROM (OLD.note, OLD.approved_by, OLD.approved_at, OLD.cost_at_approval)) THEN
    RAISE EXCEPTION 'Resep yang disetujui hanya bisa dipensiunkan (diganti versi baru).' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER recipe_versions_guard BEFORE UPDATE OR DELETE ON recipe_versions FOR EACH ROW EXECUTE FUNCTION recipe_versions_guard();
--> statement-breakpoint
CREATE TRIGGER recipe_versions_no_truncate BEFORE TRUNCATE ON recipe_versions FOR EACH STATEMENT EXECUTE FUNCTION inv_block_delete();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION recipe_lines_guard() RETURNS trigger AS $$
DECLARE s text; vid uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN vid := OLD.recipe_version_id; ELSE vid := NEW.recipe_version_id; END IF;
  SELECT status INTO s FROM recipe_versions WHERE id = vid;
  -- Saat versi DRAFT dihapus, barisnya ikut dihapus lebih dulu (status masih DRAFT).
  IF s IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'Bahan resep hanya bisa diubah selama resep masih draft.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.recipe_version_id IS DISTINCT FROM OLD.recipe_version_id THEN
    RAISE EXCEPTION 'Bahan resep tidak bisa dipindah ke versi lain.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER recipe_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON recipe_lines FOR EACH ROW EXECUTE FUNCTION recipe_lines_guard();
--> statement-breakpoint
CREATE TRIGGER recipe_lines_no_truncate BEFORE TRUNCATE ON recipe_lines FOR EACH STATEMENT EXECUTE FUNCTION inv_block_delete();
--> statement-breakpoint
-- Buku stok: hanya tambah, dan harus cocok dengan jumlah di stock_items.
CREATE OR REPLACE FUNCTION stock_movements_guard() RETURNS trigger AS $$
DECLARE q numeric; v numeric;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Buku stok tidak boleh diubah. Buat penyesuaian baru dengan alasan.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT qty_on_hand, stock_value INTO q, v FROM stock_items WHERE id = NEW.stock_item_id;
  IF q IS DISTINCT FROM NEW.qty_after OR v IS DISTINCT FROM NEW.value_after THEN
    RAISE EXCEPTION 'Mutasi stok tidak cocok dengan jumlah di daftar stok.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stock_movements_guard BEFORE INSERT OR UPDATE ON stock_movements FOR EACH ROW EXECUTE FUNCTION stock_movements_guard();
--> statement-breakpoint
-- Barang datang: barang & jumlah tidak berubah. Yang boleh berubah hanya nominal (dengan riwayat di amount_log).
CREATE OR REPLACE FUNCTION goods_receipt_lines_guard() RETURNS trigger AS $$
BEGIN
  IF (NEW.id, NEW.goods_receipt_id, NEW.line_no, NEW.stock_item_id, NEW.unit_id, NEW.unit_name, NEW.factor_to_base, NEW.qty, NEW.qty_base)
     IS DISTINCT FROM
     (OLD.id, OLD.goods_receipt_id, OLD.line_no, OLD.stock_item_id, OLD.unit_id, OLD.unit_name, OLD.factor_to_base, OLD.qty, OLD.qty_base) THEN
    RAISE EXCEPTION 'Barang dan jumlah yang sudah diterima tidak bisa diubah. Gunakan penyesuaian stok.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER goods_receipt_lines_guard BEFORE UPDATE ON goods_receipt_lines FOR EACH ROW EXECUTE FUNCTION goods_receipt_lines_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION goods_receipts_guard() RETURNS trigger AS $$
BEGIN
  IF (NEW.id, NEW.outlet_id, NEW.client_id, NEW.supplier_name, NEW.note, NEW.received_by, NEW.received_at)
     IS DISTINCT FROM
     (OLD.id, OLD.outlet_id, OLD.client_id, OLD.supplier_name, OLD.note, OLD.received_by, OLD.received_at) THEN
    RAISE EXCEPTION 'Catatan barang datang tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.photo_file_id IS NOT NULL AND NEW.photo_file_id IS DISTINCT FROM OLD.photo_file_id THEN
    RAISE EXCEPTION 'Foto nota yang sudah dilampirkan tidak bisa diganti.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.purchase_request_id IS NOT NULL AND NEW.purchase_request_id IS DISTINCT FROM OLD.purchase_request_id THEN
    RAISE EXCEPTION 'Tautan pengajuan pembelian tidak bisa diganti.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER goods_receipts_guard BEFORE UPDATE ON goods_receipts FOR EACH ROW EXECUTE FUNCTION goods_receipts_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION goods_receipt_amount_log_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Riwayat nominal nota tidak boleh diubah.' USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER goods_receipt_amount_log_no_update BEFORE UPDATE ON goods_receipt_amount_log FOR EACH ROW EXECUTE FUNCTION goods_receipt_amount_log_guard();
--> statement-breakpoint
-- Waste: isi laporan tetap; keputusan (APPROVED/REJECTED) final.
CREATE OR REPLACE FUNCTION waste_reports_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'PENDING_APPROVAL' THEN
    RAISE EXCEPTION 'Laporan waste yang sudah diputuskan tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.id, NEW.outlet_id, NEW.client_id, NEW.stock_item_id, NEW.unit_id, NEW.unit_name, NEW.qty, NEW.qty_base, NEW.category,
      NEW.note, NEW.photo_file_id, NEW.mark_unavailable, NEW.reported_by, NEW.reported_at)
     IS DISTINCT FROM
     (OLD.id, OLD.outlet_id, OLD.client_id, OLD.stock_item_id, OLD.unit_id, OLD.unit_name, OLD.qty, OLD.qty_base, OLD.category,
      OLD.note, OLD.photo_file_id, OLD.mark_unavailable, OLD.reported_by, OLD.reported_at) THEN
    RAISE EXCEPTION 'Isi laporan waste tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER waste_reports_guard BEFORE UPDATE ON waste_reports FOR EACH ROW EXECUTE FUNCTION waste_reports_guard();
--> statement-breakpoint
-- Status akhir dokumen tidak bisa diubah lagi.
CREATE OR REPLACE FUNCTION inv_final_status_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status = ANY (TG_ARGV) THEN
    RAISE EXCEPTION 'Dokumen dengan status % sudah final dan tidak bisa diubah.', OLD.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER purchase_requests_final BEFORE UPDATE ON purchase_requests FOR EACH ROW
  EXECUTE FUNCTION inv_final_status_guard('REJECTED', 'RECEIVED', 'CANCELLED');
--> statement-breakpoint
CREATE TRIGGER stock_opnames_final BEFORE UPDATE ON stock_opnames FOR EACH ROW
  EXECUTE FUNCTION inv_final_status_guard('APPROVED', 'REJECTED', 'CANCELLED');
--> statement-breakpoint
CREATE TRIGGER shopping_list_items_final BEFORE UPDATE ON shopping_list_items FOR EACH ROW
  EXECUTE FUNCTION inv_final_status_guard('DONE', 'CANCELLED');
--> statement-breakpoint
CREATE OR REPLACE FUNCTION purchase_request_lines_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Isi pengajuan pembelian tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER purchase_request_lines_no_update BEFORE UPDATE ON purchase_request_lines FOR EACH ROW EXECUTE FUNCTION purchase_request_lines_guard();
--> statement-breakpoint
-- Opname: hitungan hanya bisa ditambah/diubah selama COUNTING.
CREATE OR REPLACE FUNCTION stock_opname_lines_guard() RETURNS trigger AS $$
DECLARE s text;
BEGIN
  SELECT status INTO s FROM stock_opnames WHERE id = NEW.opname_id;
  IF s IS DISTINCT FROM 'COUNTING' THEN
    RAISE EXCEPTION 'Hitungan opname hanya bisa diubah selama masih dihitung.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.opname_id, NEW.stock_item_id) IS DISTINCT FROM (OLD.opname_id, OLD.stock_item_id) THEN
    RAISE EXCEPTION 'Baris opname tidak bisa dipindah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stock_opname_lines_guard BEFORE INSERT OR UPDATE ON stock_opname_lines FOR EACH ROW EXECUTE FUNCTION stock_opname_lines_guard();
--> statement-breakpoint
-- Foto tidak bisa diganti isinya.
CREATE OR REPLACE FUNCTION files_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Berkas yang sudah diunggah tidak bisa diubah.' USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER files_no_update BEFORE UPDATE ON files FOR EACH ROW EXECUTE FUNCTION files_guard();
--> statement-breakpoint
-- Item pesanan: resep yang dipakai memotong stok tidak bisa diganti.
CREATE OR REPLACE FUNCTION order_items_recipe_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.recipe_version_id IS DISTINCT FROM OLD.recipe_version_id THEN
    RAISE EXCEPTION 'Resep pada item pesanan tidak bisa diganti.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER order_items_recipe_immutable BEFORE UPDATE ON order_items FOR EACH ROW EXECUTE FUNCTION order_items_recipe_guard();
--> statement-breakpoint
-- Keputusan Owner G14/G16: izin isi nominal nota tidak lagi bawaan Supervisor (sebelumnya belum berfungsi).
-- Owner bisa memberikannya lagi per role/orang di halaman Role.
DELETE FROM role_permissions
WHERE permission_code = 'inventory.receipt.amount.enter'
  AND role_id IN (SELECT id FROM roles WHERE code = 'SUPERVISOR' AND is_system);
