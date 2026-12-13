-- Fase 2: Tablet POS offline.
--  1. Perangkat lama mendapat huruf nomor tagihan (A, B, C, … urut waktu daftar per outlet).
--  2. Perangkat aktif pertama tiap outlet otomatis menjadi Tablet POS offline (PROPOSED, bisa dipindah Owner).
--  3. Event sinkron tidak boleh dihapus, dan isinya tidak boleh diubah. Yang boleh berubah hanya
--     status penyelesaian (oleh Owner) untuk event yang bermasalah; event yang sudah diterapkan final.

CREATE OR REPLACE FUNCTION device_bill_prefix(n integer) RETURNS text AS $$
  SELECT CASE WHEN n <= 26 THEN chr(64 + n)
              ELSE chr(64 + ((n - 27) / 26) + 1) || chr(65 + ((n - 27) % 26)) END;
$$ LANGUAGE sql IMMUTABLE;
--> statement-breakpoint
UPDATE devices d SET bill_prefix = device_bill_prefix(x.rn::int)
FROM (SELECT id, row_number() OVER (PARTITION BY outlet_id ORDER BY created_at, id) AS rn FROM devices) x
WHERE d.id = x.id AND d.bill_prefix IS NULL;
--> statement-breakpoint
UPDATE devices d SET is_offline_pos = true
WHERE d.id IN (
  SELECT DISTINCT ON (outlet_id) id FROM devices
  WHERE revoked_at IS NULL
  ORDER BY outlet_id, created_at, id
)
AND NOT EXISTS (SELECT 1 FROM devices o WHERE o.outlet_id = d.outlet_id AND o.is_offline_pos AND o.revoked_at IS NULL);
--> statement-breakpoint
CREATE TRIGGER pos_sync_events_no_delete BEFORE DELETE ON pos_sync_events FOR EACH ROW EXECUTE FUNCTION pos_block_delete();
--> statement-breakpoint
CREATE TRIGGER pos_sync_events_no_truncate BEFORE TRUNCATE ON pos_sync_events FOR EACH STATEMENT EXECUTE FUNCTION pos_block_delete();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION pos_sync_events_guard() RETURNS trigger AS $$
BEGIN
  IF (NEW.id, NEW.outlet_id, NEW.device_id, NEW.seq, NEW.type, NEW.stream_key, NEW.actor_user_id, NEW.device_time,
      NEW.clock_offset_ms, NEW.offline, NEW.payload, NEW.received_at)
     IS DISTINCT FROM
     (OLD.id, OLD.outlet_id, OLD.device_id, OLD.seq, OLD.type, OLD.stream_key, OLD.actor_user_id, OLD.device_time,
      OLD.clock_offset_ms, OLD.offline, OLD.payload, OLD.received_at) THEN
    RAISE EXCEPTION 'Isi event sinkron tidak boleh diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status IN ('APPLIED', 'DISCARDED') THEN
    RAISE EXCEPTION 'Event sinkron yang sudah selesai tidak boleh diubah.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER pos_sync_events_guard BEFORE UPDATE ON pos_sync_events FOR EACH ROW EXECUTE FUNCTION pos_sync_events_guard();
