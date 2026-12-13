CREATE TABLE "asset_repairs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"damage_report_id" uuid NOT NULL,
	"status" text NOT NULL,
	"action" text NOT NULL,
	"spare_parts" text,
	"cost" bigint,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_repairs_status_check" CHECK ("asset_repairs"."status" in ('OUT_OF_SERVICE','IN_REPAIR','DONE','NO_ACTION')),
	CONSTRAINT "asset_repairs_cost_check" CHECK (coalesce("asset_repairs"."cost", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "asset_usages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"booking_id" uuid,
	"note" text,
	"started_by" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_by" uuid,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"kind" text NOT NULL,
	"normal_location" text NOT NULL,
	"note" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assets_category_check" CHECK ("assets"."category" in ('TV','SPEAKER','MIC','LAINNYA')),
	CONSTRAINT "assets_kind_check" CHECK ("assets"."kind" in ('FIXED','PORTABLE'))
);
--> statement-breakpoint
CREATE TABLE "booking_assets" (
	"booking_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	CONSTRAINT "booking_assets_booking_id_asset_id_pk" PRIMARY KEY("booking_id","asset_id")
);
--> statement-breakpoint
CREATE TABLE "booking_deposit_settlements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"method" text,
	"reason" text NOT NULL,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_settlements_kind_check" CHECK ("booking_deposit_settlements"."kind" in ('REFUND','FORFEIT')),
	CONSTRAINT "booking_settlements_amount_check" CHECK ("booking_deposit_settlements"."amount" > 0),
	CONSTRAINT "booking_settlements_method_check" CHECK (("booking_deposit_settlements"."kind" = 'REFUND' and "booking_deposit_settlements"."method" in ('CASH_DRAWER','TRANSFER')) or ("booking_deposit_settlements"."kind" = 'FORFEIT' and "booking_deposit_settlements"."method" is null))
);
--> statement-breakpoint
CREATE TABLE "booking_deposits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"no" text NOT NULL,
	"client_id" uuid NOT NULL,
	"method" text NOT NULL,
	"amount" bigint NOT NULL,
	"status" text DEFAULT 'UNVERIFIED' NOT NULL,
	"reference" text,
	"proof_file_id" uuid,
	"note" text,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"verify_note" text,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	CONSTRAINT "booking_deposits_method_check" CHECK ("booking_deposits"."method" in ('TRANSFER_OWNER','QRIS','CASH')),
	CONSTRAINT "booking_deposits_status_check" CHECK ("booking_deposits"."status" in ('UNVERIFIED','VERIFIED','VOID')),
	CONSTRAINT "booking_deposits_amount_check" CHECK ("booking_deposits"."amount" > 0),
	CONSTRAINT "booking_deposits_verified_check" CHECK ("booking_deposits"."status" <> 'VERIFIED' or ("booking_deposits"."verified_at" is not null and "booking_deposits"."verified_by" is not null)),
	CONSTRAINT "booking_deposits_void_check" CHECK ("booking_deposits"."status" <> 'VOID' or ("booking_deposits"."voided_at" is not null and length(trim(coalesce("booking_deposits"."void_reason", ''))) > 0))
);
--> statement-breakpoint
CREATE TABLE "booking_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"note" text,
	"data" jsonb,
	"by" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "booking_incidents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"asset_id" uuid,
	"problem" text NOT NULL,
	"solution" text NOT NULL,
	"compensation" text,
	"needs_owner_approval" boolean DEFAULT false NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"approval_note" text,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "booking_locks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"resource_key" text NOT NULL,
	"during" "tstzrange" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	CONSTRAINT "booking_locks_release_check" CHECK ("booking_locks"."active" or "booking_locks"."released_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"code" text NOT NULL,
	"client_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"karaoke" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"prep_status" text DEFAULT 'BELUM' NOT NULL,
	"floor_id" uuid NOT NULL,
	"table_id" uuid,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"prep_buffer_minutes" integer NOT NULL,
	"customer_name" text NOT NULL,
	"customer_phone" text,
	"channel" text NOT NULL,
	"guest_estimate" integer,
	"estimated_bill" bigint,
	"deposit_percent" integer NOT NULL,
	"note" text,
	"session_id" uuid,
	"arrived_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"release_reason" text,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_kind_check" CHECK ("bookings"."kind" in ('TABLE','FULL_FLOOR')),
	CONSTRAINT "bookings_status_check" CHECK ("bookings"."status" in ('DRAFT','CONFIRMED','COMPLETED','CANCELLED')),
	CONSTRAINT "bookings_prep_check" CHECK ("bookings"."prep_status" in ('BELUM','SEDANG','SIAP')),
	CONSTRAINT "bookings_channel_check" CHECK ("bookings"."channel" in ('WA_OWNER','INSTAGRAM','WALK_IN','TELEPON','LAINNYA')),
	CONSTRAINT "bookings_table_check" CHECK (("bookings"."kind" = 'TABLE') = ("bookings"."table_id" is not null)),
	CONSTRAINT "bookings_karaoke_check" CHECK (not "bookings"."karaoke" or "bookings"."kind" = 'FULL_FLOOR'),
	CONSTRAINT "bookings_time_check" CHECK ("bookings"."end_at" > "bookings"."start_at"),
	CONSTRAINT "bookings_numbers_check" CHECK ("bookings"."prep_buffer_minutes" >= 0 and "bookings"."deposit_percent" between 0 and 100 and coalesce("bookings"."estimated_bill", 0) >= 0 and coalesce("bookings"."guest_estimate", 1) > 0),
	CONSTRAINT "bookings_cancel_check" CHECK ("bookings"."status" <> 'CANCELLED' or ("bookings"."cancelled_at" is not null and length(trim(coalesce("bookings"."cancel_reason", ''))) > 0))
);
--> statement-breakpoint
CREATE TABLE "damage_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"booking_id" uuid,
	"description" text NOT NULL,
	"photo_file_id" uuid,
	"status" text DEFAULT 'REPORTED' NOT NULL,
	"reported_by" uuid NOT NULL,
	"reported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "damage_reports_status_check" CHECK ("damage_reports"."status" in ('REPORTED','OUT_OF_SERVICE','IN_REPAIR','DONE','NO_ACTION'))
);
--> statement-breakpoint
CREATE TABLE "karaoke_extensions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"karaoke_session_id" uuid NOT NULL,
	"table_session_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"minutes" integer NOT NULL,
	"rate_per_hour" bigint NOT NULL,
	"amount" bigint NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	CONSTRAINT "karaoke_extensions_status_check" CHECK ("karaoke_extensions"."status" in ('ACTIVE','VOID')),
	CONSTRAINT "karaoke_extensions_numbers_check" CHECK ("karaoke_extensions"."minutes" > 0 and "karaoke_extensions"."rate_per_hour" > 0 and "karaoke_extensions"."amount" > 0 and "karaoke_extensions"."ends_at" > "karaoke_extensions"."starts_at"),
	CONSTRAINT "karaoke_extensions_void_check" CHECK ("karaoke_extensions"."status" <> 'VOID' or ("karaoke_extensions"."voided_at" is not null and length(trim(coalesce("karaoke_extensions"."void_reason", ''))) > 0))
);
--> statement-breakpoint
CREATE TABLE "karaoke_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"table_session_id" uuid NOT NULL,
	"booking_id" uuid,
	"status" text DEFAULT 'RUNNING' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"started_by" uuid NOT NULL,
	"free_minutes" integer NOT NULL,
	"min_order" bigint NOT NULL,
	"order_value_at_start" bigint NOT NULL,
	"min_order_met" boolean NOT NULL,
	"override_by" uuid,
	"override_note" text,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	CONSTRAINT "karaoke_status_check" CHECK ("karaoke_sessions"."status" in ('RUNNING','ENDED')),
	CONSTRAINT "karaoke_override_check" CHECK ("karaoke_sessions"."min_order_met" or ("karaoke_sessions"."override_by" is not null and length(trim(coalesce("karaoke_sessions"."override_note", ''))) > 0)),
	CONSTRAINT "karaoke_ended_check" CHECK ("karaoke_sessions"."status" <> 'ENDED' or "karaoke_sessions"."ended_at" is not null),
	CONSTRAINT "karaoke_numbers_check" CHECK ("karaoke_sessions"."free_minutes" >= 0 and "karaoke_sessions"."min_order" >= 0 and "karaoke_sessions"."order_value_at_start" >= 0)
);
--> statement-breakpoint
ALTER TABLE "cash_movements" DROP CONSTRAINT "cash_movements_kind_check";--> statement-breakpoint
ALTER TABLE "cash_movements" DROP CONSTRAINT "cash_movements_sign_check";--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_purpose_check";--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_method_check";--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_cash_check";--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "booking_id" uuid;--> statement-breakpoint
ALTER TABLE "table_sessions" ADD COLUMN "charge_total" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "asset_repairs" ADD CONSTRAINT "asset_repairs_damage_report_id_damage_reports_id_fk" FOREIGN KEY ("damage_report_id") REFERENCES "public"."damage_reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_repairs" ADD CONSTRAINT "asset_repairs_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_usages" ADD CONSTRAINT "asset_usages_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_usages" ADD CONSTRAINT "asset_usages_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_usages" ADD CONSTRAINT "asset_usages_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_usages" ADD CONSTRAINT "asset_usages_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_usages" ADD CONSTRAINT "asset_usages_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_assets" ADD CONSTRAINT "booking_assets_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_assets" ADD CONSTRAINT "booking_assets_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_deposit_settlements" ADD CONSTRAINT "booking_deposit_settlements_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_deposit_settlements" ADD CONSTRAINT "booking_deposit_settlements_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_deposit_settlements" ADD CONSTRAINT "booking_deposit_settlements_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_deposits" ADD CONSTRAINT "booking_deposits_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_deposits" ADD CONSTRAINT "booking_deposits_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_deposits" ADD CONSTRAINT "booking_deposits_proof_file_id_files_id_fk" FOREIGN KEY ("proof_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_deposits" ADD CONSTRAINT "booking_deposits_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_deposits" ADD CONSTRAINT "booking_deposits_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_deposits" ADD CONSTRAINT "booking_deposits_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_by_users_id_fk" FOREIGN KEY ("by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_incidents" ADD CONSTRAINT "booking_incidents_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_incidents" ADD CONSTRAINT "booking_incidents_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_incidents" ADD CONSTRAINT "booking_incidents_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_incidents" ADD CONSTRAINT "booking_incidents_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_incidents" ADD CONSTRAINT "booking_incidents_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_locks" ADD CONSTRAINT "booking_locks_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_locks" ADD CONSTRAINT "booking_locks_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_floor_id_floors_id_fk" FOREIGN KEY ("floor_id") REFERENCES "public"."floors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_table_id_dining_tables_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."dining_tables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_session_id_table_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."table_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "damage_reports" ADD CONSTRAINT "damage_reports_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "damage_reports" ADD CONSTRAINT "damage_reports_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "damage_reports" ADD CONSTRAINT "damage_reports_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "damage_reports" ADD CONSTRAINT "damage_reports_photo_file_id_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "damage_reports" ADD CONSTRAINT "damage_reports_reported_by_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karaoke_extensions" ADD CONSTRAINT "karaoke_extensions_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karaoke_extensions" ADD CONSTRAINT "karaoke_extensions_karaoke_session_id_karaoke_sessions_id_fk" FOREIGN KEY ("karaoke_session_id") REFERENCES "public"."karaoke_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karaoke_extensions" ADD CONSTRAINT "karaoke_extensions_table_session_id_table_sessions_id_fk" FOREIGN KEY ("table_session_id") REFERENCES "public"."table_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karaoke_extensions" ADD CONSTRAINT "karaoke_extensions_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karaoke_extensions" ADD CONSTRAINT "karaoke_extensions_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karaoke_sessions" ADD CONSTRAINT "karaoke_sessions_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karaoke_sessions" ADD CONSTRAINT "karaoke_sessions_table_session_id_table_sessions_id_fk" FOREIGN KEY ("table_session_id") REFERENCES "public"."table_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karaoke_sessions" ADD CONSTRAINT "karaoke_sessions_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karaoke_sessions" ADD CONSTRAINT "karaoke_sessions_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karaoke_sessions" ADD CONSTRAINT "karaoke_sessions_override_by_users_id_fk" FOREIGN KEY ("override_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "karaoke_sessions" ADD CONSTRAINT "karaoke_sessions_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asset_repairs_report_idx" ON "asset_repairs" USING btree ("damage_report_id","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_usages_one_open_uq" ON "asset_usages" USING btree ("asset_id") WHERE "asset_usages"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "asset_usages_asset_idx" ON "asset_usages" USING btree ("asset_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_name_uq" ON "assets" USING btree ("outlet_id",lower("name"));--> statement-breakpoint
CREATE INDEX "booking_settlements_booking_idx" ON "booking_deposit_settlements" USING btree ("booking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_deposits_no_uq" ON "booking_deposits" USING btree ("outlet_id","no");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_deposits_client_uq" ON "booking_deposits" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE INDEX "booking_deposits_booking_idx" ON "booking_deposits" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "booking_events_booking_idx" ON "booking_events" USING btree ("booking_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_incidents_client_uq" ON "booking_incidents" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE INDEX "booking_incidents_booking_idx" ON "booking_incidents" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "booking_locks_booking_idx" ON "booking_locks" USING btree ("booking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_code_uq" ON "bookings" USING btree ("outlet_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_client_uq" ON "bookings" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_session_uq" ON "bookings" USING btree ("session_id") WHERE "bookings"."session_id" is not null;--> statement-breakpoint
CREATE INDEX "bookings_start_idx" ON "bookings" USING btree ("outlet_id","start_at");--> statement-breakpoint
CREATE INDEX "bookings_status_idx" ON "bookings" USING btree ("outlet_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "damage_reports_client_uq" ON "damage_reports" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE INDEX "damage_reports_asset_idx" ON "damage_reports" USING btree ("asset_id","reported_at");--> statement-breakpoint
CREATE UNIQUE INDEX "karaoke_extensions_client_uq" ON "karaoke_extensions" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "karaoke_extensions_seq_uq" ON "karaoke_extensions" USING btree ("karaoke_session_id","seq");--> statement-breakpoint
CREATE INDEX "karaoke_extensions_table_session_idx" ON "karaoke_extensions" USING btree ("table_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "karaoke_one_running_uq" ON "karaoke_sessions" USING btree ("outlet_id") WHERE "karaoke_sessions"."status" = 'RUNNING';--> statement-breakpoint
CREATE INDEX "karaoke_sessions_table_session_idx" ON "karaoke_sessions" USING btree ("table_session_id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_booking_idx" ON "payments" USING btree ("booking_id") WHERE "payments"."booking_id" is not null;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_kind_check" CHECK ("cash_movements"."kind" in ('PETTY_OUT','PETTY_RETURN','REIMBURSEMENT_PAY','OWNER_WITHDRAWAL','CASH_ADD','CASH_OUT','BOOKING_DP','BOOKING_DP_VOID','BOOKING_REFUND'));--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_sign_check" CHECK (("cash_movements"."kind" in ('PETTY_OUT','REIMBURSEMENT_PAY','OWNER_WITHDRAWAL','CASH_OUT','BOOKING_DP_VOID','BOOKING_REFUND') and "cash_movements"."amount" < 0) or ("cash_movements"."kind" in ('CASH_ADD','BOOKING_DP') and "cash_movements"."amount" > 0) or ("cash_movements"."kind" = 'PETTY_RETURN' and "cash_movements"."amount" <> 0));--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_purpose_check" CHECK ("files"."purpose" in ('RECEIPT_PHOTO','WASTE_PHOTO','FINANCE_PROOF','BOOKING_PROOF','DAMAGE_PHOTO'));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_check" CHECK (("payments"."method" = 'DEPOSIT') = ("payments"."booking_id" is not null));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_method_check" CHECK ("payments"."method" in ('CASH','QRIS','DEPOSIT'));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_cash_check" CHECK (("payments"."method" = 'CASH' and "payments"."cash_received" >= "payments"."amount" and "payments"."change_given" = "payments"."cash_received" - "payments"."amount") or ("payments"."method" in ('QRIS','DEPOSIT') and "payments"."cash_received" is null and "payments"."change_given" is null));--> statement-breakpoint
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_charge_check" CHECK ("table_sessions"."charge_total" >= 0);