CREATE TABLE "bill_counters" (
	"outlet_id" uuid NOT NULL,
	"day" date NOT NULL,
	"last_no" integer NOT NULL,
	CONSTRAINT "bill_counters_outlet_id_day_pk" PRIMARY KEY("outlet_id","day")
);
--> statement-breakpoint
CREATE TABLE "bill_discounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"order_item_id" uuid,
	"kind" text NOT NULL,
	"value" bigint NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_by" uuid,
	"removed_at" timestamp with time zone,
	"remove_reason" text,
	CONSTRAINT "bill_discounts_kind_check" CHECK ("bill_discounts"."kind" in ('PERCENT','AMOUNT')),
	CONSTRAINT "bill_discounts_value_check" CHECK ("bill_discounts"."value" > 0 and ("bill_discounts"."kind" <> 'PERCENT' or "bill_discounts"."value" <= 10000)),
	CONSTRAINT "bill_discounts_status_check" CHECK ("bill_discounts"."status" in ('ACTIVE','REMOVED'))
);
--> statement-breakpoint
CREATE TABLE "device_user_pins" (
	"device_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"pin_hash" text NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"lock_level" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "device_user_pins_device_id_user_id_pk" PRIMARY KEY("device_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "dining_tables" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"floor_id" uuid NOT NULL,
	"code" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"needs_cleaning" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "floors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "item_cancellations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_item_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"reason_code" text NOT NULL,
	"note" text,
	"was_done" boolean NOT NULL,
	"value_snapshot" bigint NOT NULL,
	"cancelled_by" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_cancellations_qty_check" CHECK ("item_cancellations"."qty" > 0),
	CONSTRAINT "item_cancellations_reason_check" CHECK ("item_cancellations"."reason_code" in ('SALAH_INPUT','BERUBAH_PIKIRAN','STOK_HABIS','TERLALU_LAMA','KESALAHAN_OPERASIONAL','LAINNYA')),
	CONSTRAINT "item_cancellations_note_check" CHECK ("item_cancellations"."reason_code" <> 'LAINNYA' or coalesce(length(trim("item_cancellations"."note")), 0) > 0)
);
--> statement-breakpoint
CREATE TABLE "menu_categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"name" text NOT NULL,
	"station" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "menu_categories_station_check" CHECK ("menu_categories"."station" in ('FOOD','DRINK'))
);
--> statement-breakpoint
CREATE TABLE "menu_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"name" text NOT NULL,
	"station" text NOT NULL,
	"price" bigint NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "menu_items_station_check" CHECK ("menu_items"."station" in ('FOOD','DRINK')),
	CONSTRAINT "menu_items_price_check" CHECK ("menu_items"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "menu_price_history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"menu_item_id" uuid NOT NULL,
	"price" bigint NOT NULL,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" uuid
);
--> statement-breakpoint
CREATE TABLE "order_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"batch_no" integer NOT NULL,
	"sent_by" uuid,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_item_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_item_id" uuid NOT NULL,
	"checked" boolean NOT NULL,
	"actor_user_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"menu_item_id" uuid NOT NULL,
	"name_snapshot" text NOT NULL,
	"unit_price_snapshot" bigint NOT NULL,
	"qty" integer NOT NULL,
	"cancelled_qty" integer DEFAULT 0 NOT NULL,
	"station" text NOT NULL,
	"note" text,
	"is_done" boolean DEFAULT false NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_items_qty_check" CHECK ("order_items"."qty" > 0 and "order_items"."cancelled_qty" >= 0 and "order_items"."cancelled_qty" <= "order_items"."qty"),
	CONSTRAINT "order_items_price_check" CHECK ("order_items"."unit_price_snapshot" >= 0),
	CONSTRAINT "order_items_station_check" CHECK ("order_items"."station" in ('FOOD','DRINK'))
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"method" text NOT NULL,
	"amount" bigint NOT NULL,
	"cash_received" bigint,
	"change_given" bigint,
	"status" text NOT NULL,
	"reference" text,
	"recorded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "payments_method_check" CHECK ("payments"."method" in ('CASH','QRIS')),
	CONSTRAINT "payments_status_check" CHECK ("payments"."status" in ('PENDING_VERIFICATION','VERIFIED','CANCELLED')),
	CONSTRAINT "payments_amount_check" CHECK ("payments"."amount" > 0),
	CONSTRAINT "payments_cash_check" CHECK (("payments"."method" = 'CASH' and "payments"."cash_received" >= "payments"."amount" and "payments"."change_given" = "payments"."cash_received" - "payments"."amount") or ("payments"."method" = 'QRIS' and "payments"."cash_received" is null and "payments"."change_given" is null)),
	CONSTRAINT "payments_verified_check" CHECK ("payments"."status" <> 'VERIFIED' or "payments"."verified_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "receipt_prints" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"is_reprint" boolean NOT NULL,
	"printed_by" uuid,
	"printed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_prints_kind_check" CHECK ("receipt_prints"."kind" in ('BILL','RECEIPT'))
);
--> statement-breakpoint
CREATE TABLE "table_session_moves" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"from_table_id" uuid,
	"to_table_id" uuid,
	"moved_by" uuid,
	"moved_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "table_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"bill_no" text NOT NULL,
	"kind" text NOT NULL,
	"table_id" uuid,
	"customer_name" text,
	"guest_count" integer,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"opened_by" uuid,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"cancel_reason" text,
	"tax_enabled" boolean NOT NULL,
	"tax_name" text NOT NULL,
	"tax_basis_points" integer NOT NULL,
	"tax_base" text NOT NULL,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"discount_total" bigint DEFAULT 0 NOT NULL,
	"tax_amount" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"device_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "table_sessions_kind_check" CHECK ("table_sessions"."kind" in ('DINE_IN','TAKEAWAY')),
	CONSTRAINT "table_sessions_status_check" CHECK ("table_sessions"."status" in ('OPEN','PAID','CANCELLED')),
	CONSTRAINT "table_sessions_table_check" CHECK (("table_sessions"."kind" = 'DINE_IN') = ("table_sessions"."table_id" is not null)),
	CONSTRAINT "table_sessions_tax_base_check" CHECK ("table_sessions"."tax_base" in ('AFTER_DISCOUNT','BEFORE_DISCOUNT')),
	CONSTRAINT "table_sessions_money_check" CHECK ("table_sessions"."subtotal" >= 0 and "table_sessions"."discount_total" >= 0 and "table_sessions"."tax_amount" >= 0 and "table_sessions"."total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "bill_counters" ADD CONSTRAINT "bill_counters_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_discounts" ADD CONSTRAINT "bill_discounts_session_id_table_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."table_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_discounts" ADD CONSTRAINT "bill_discounts_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_discounts" ADD CONSTRAINT "bill_discounts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_discounts" ADD CONSTRAINT "bill_discounts_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_user_pins" ADD CONSTRAINT "device_user_pins_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_user_pins" ADD CONSTRAINT "device_user_pins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_floor_id_floors_id_fk" FOREIGN KEY ("floor_id") REFERENCES "public"."floors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floors" ADD CONSTRAINT "floors_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_cancellations" ADD CONSTRAINT "item_cancellations_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_cancellations" ADD CONSTRAINT "item_cancellations_session_id_table_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."table_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_cancellations" ADD CONSTRAINT "item_cancellations_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_categories" ADD CONSTRAINT "menu_categories_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_category_id_menu_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."menu_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_price_history" ADD CONSTRAINT "menu_price_history_menu_item_id_menu_items_id_fk" FOREIGN KEY ("menu_item_id") REFERENCES "public"."menu_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_batches" ADD CONSTRAINT "order_batches_session_id_table_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."table_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_batches" ADD CONSTRAINT "order_batches_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_item_checks" ADD CONSTRAINT "order_item_checks_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_item_checks" ADD CONSTRAINT "order_item_checks_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_session_id_table_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."table_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_batch_id_order_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."order_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_menu_item_id_menu_items_id_fk" FOREIGN KEY ("menu_item_id") REFERENCES "public"."menu_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_session_id_table_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."table_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_prints" ADD CONSTRAINT "receipt_prints_session_id_table_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."table_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_prints" ADD CONSTRAINT "receipt_prints_printed_by_users_id_fk" FOREIGN KEY ("printed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_session_moves" ADD CONSTRAINT "table_session_moves_session_id_table_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."table_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_session_moves" ADD CONSTRAINT "table_session_moves_from_table_id_dining_tables_id_fk" FOREIGN KEY ("from_table_id") REFERENCES "public"."dining_tables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_session_moves" ADD CONSTRAINT "table_session_moves_to_table_id_dining_tables_id_fk" FOREIGN KEY ("to_table_id") REFERENCES "public"."dining_tables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_session_moves" ADD CONSTRAINT "table_session_moves_moved_by_users_id_fk" FOREIGN KEY ("moved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_table_id_dining_tables_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."dining_tables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bill_discounts_session_idx" ON "bill_discounts" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bill_discounts_one_bill_uq" ON "bill_discounts" USING btree ("session_id") WHERE "bill_discounts"."order_item_id" is null and "bill_discounts"."status" = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX "bill_discounts_one_item_uq" ON "bill_discounts" USING btree ("order_item_id") WHERE "bill_discounts"."order_item_id" is not null and "bill_discounts"."status" = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX "dining_tables_code_uq" ON "dining_tables" USING btree ("outlet_id",lower("code"));--> statement-breakpoint
CREATE INDEX "dining_tables_floor_idx" ON "dining_tables" USING btree ("floor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "floors_name_uq" ON "floors" USING btree ("outlet_id",lower("name"));--> statement-breakpoint
CREATE INDEX "item_cancellations_session_idx" ON "item_cancellations" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "item_cancellations_at_idx" ON "item_cancellations" USING btree ("at");--> statement-breakpoint
CREATE UNIQUE INDEX "menu_categories_name_uq" ON "menu_categories" USING btree ("outlet_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "menu_items_name_uq" ON "menu_items" USING btree ("outlet_id",lower("name"));--> statement-breakpoint
CREATE INDEX "menu_items_category_idx" ON "menu_items" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "menu_price_history_item_idx" ON "menu_price_history" USING btree ("menu_item_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "order_batches_no_uq" ON "order_batches" USING btree ("session_id","batch_no");--> statement-breakpoint
CREATE INDEX "order_item_checks_item_idx" ON "order_item_checks" USING btree ("order_item_id");--> statement-breakpoint
CREATE INDEX "order_items_session_idx" ON "order_items" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "order_items_batch_idx" ON "order_items" USING btree ("batch_id","line_no");--> statement-breakpoint
CREATE INDEX "payments_session_idx" ON "payments" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "payments_created_idx" ON "payments" USING btree ("outlet_id","created_at");--> statement-breakpoint
CREATE INDEX "receipt_prints_session_idx" ON "receipt_prints" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "table_session_moves_session_idx" ON "table_session_moves" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "table_sessions_bill_no_uq" ON "table_sessions" USING btree ("outlet_id","bill_no");--> statement-breakpoint
CREATE UNIQUE INDEX "table_sessions_one_open_per_table_uq" ON "table_sessions" USING btree ("table_id") WHERE "table_sessions"."status" = 'OPEN';--> statement-breakpoint
CREATE INDEX "table_sessions_status_idx" ON "table_sessions" USING btree ("outlet_id","status");--> statement-breakpoint
CREATE INDEX "table_sessions_closed_idx" ON "table_sessions" USING btree ("outlet_id","closed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "devices_token_uq" ON "devices" USING btree ("device_token_hash");