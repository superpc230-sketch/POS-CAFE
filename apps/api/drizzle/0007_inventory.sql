CREATE TABLE "doc_counters" (
	"outlet_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"day" date NOT NULL,
	"last_no" integer NOT NULL,
	CONSTRAINT "doc_counters_outlet_id_kind_day_pk" PRIMARY KEY("outlet_id","kind","day")
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"data" "bytea" NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "files_purpose_check" CHECK ("files"."purpose" in ('RECEIPT_PHOTO','WASTE_PHOTO')),
	CONSTRAINT "files_size_check" CHECK ("files"."size" > 0 and "files"."size" <= 2097152)
);
--> statement-breakpoint
CREATE TABLE "goods_receipt_amount_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"goods_receipt_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"previous_amount" bigint,
	"amount" bigint NOT NULL,
	"paid_from" text NOT NULL,
	"reason" text,
	"entered_by" uuid NOT NULL,
	"entered_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "goods_receipt_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"goods_receipt_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"unit_id" uuid,
	"unit_name" text NOT NULL,
	"factor_to_base" numeric(14, 3) NOT NULL,
	"qty" numeric(14, 3) NOT NULL,
	"qty_base" numeric(14, 3) NOT NULL,
	"amount_final" bigint,
	"booked_value" numeric(18, 2) NOT NULL,
	CONSTRAINT "goods_receipt_lines_qty_check" CHECK ("goods_receipt_lines"."qty" > 0 and "goods_receipt_lines"."qty_base" > 0),
	CONSTRAINT "goods_receipt_lines_amount_check" CHECK ("goods_receipt_lines"."amount_final" is null or "goods_receipt_lines"."amount_final" >= 0)
);
--> statement-breakpoint
CREATE TABLE "goods_receipts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"purchase_request_id" uuid,
	"supplier_name" text,
	"note" text,
	"photo_file_id" uuid,
	"received_by" uuid NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"amount_status" text DEFAULT 'PENDING' NOT NULL,
	"paid_from" text,
	"amount_entered_by" uuid,
	"amount_entered_at" timestamp with time zone,
	CONSTRAINT "goods_receipts_amount_status_check" CHECK ("goods_receipts"."amount_status" in ('PENDING','FINAL'))
);
--> statement-breakpoint
CREATE TABLE "purchase_request_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"purchase_request_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"shopping_item_id" uuid,
	"stock_item_id" uuid,
	"name" text NOT NULL,
	"qty" numeric(14, 3),
	"unit" text
);
--> statement-breakpoint
CREATE TABLE "purchase_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"request_no" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"note" text,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	CONSTRAINT "purchase_requests_status_check" CHECK ("purchase_requests"."status" in ('PENDING','APPROVED','REJECTED','RECEIVED','CANCELLED'))
);
--> statement-breakpoint
CREATE TABLE "recipe_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"recipe_version_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"unit_id" uuid,
	"unit_name" text NOT NULL,
	"qty" numeric(14, 3) NOT NULL,
	"qty_base" numeric(14, 3) NOT NULL,
	CONSTRAINT "recipe_lines_qty_check" CHECK ("recipe_lines"."qty" > 0 and "recipe_lines"."qty_base" > 0)
);
--> statement-breakpoint
CREATE TABLE "recipe_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"menu_item_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"cost_at_approval" numeric(18, 2),
	"retired_at" timestamp with time zone,
	CONSTRAINT "recipe_versions_status_check" CHECK ("recipe_versions"."status" in ('DRAFT','APPROVED','RETIRED'))
);
--> statement-breakpoint
CREATE TABLE "shopping_list_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"stock_item_id" uuid,
	"name" text NOT NULL,
	"qty" numeric(14, 3),
	"unit" text,
	"note" text,
	"source" text NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"added_by" uuid,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"purchase_request_id" uuid,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	CONSTRAINT "shopping_list_items_source_check" CHECK ("shopping_list_items"."source" in ('AUTO_MIN_STOCK','MANUAL')),
	CONSTRAINT "shopping_list_items_status_check" CHECK ("shopping_list_items"."status" in ('OPEN','REQUESTED','DONE','CANCELLED')),
	CONSTRAINT "shopping_list_items_qty_check" CHECK ("shopping_list_items"."qty" is null or "shopping_list_items"."qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_item_units" (
	"id" uuid PRIMARY KEY NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"factor_to_base" numeric(14, 3) NOT NULL,
	"variable_weight" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_item_units_factor_check" CHECK ("stock_item_units"."factor_to_base" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"base_unit" text NOT NULL,
	"status" text DEFAULT 'NEEDS_OWNER_SETUP' NOT NULL,
	"min_stock" numeric(14, 3),
	"qty_on_hand" numeric(14, 3) DEFAULT '0' NOT NULL,
	"stock_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"avg_cost" numeric(18, 6) DEFAULT '0' NOT NULL,
	"temporarily_unavailable" boolean DEFAULT false NOT NULL,
	"unavailable_note" text,
	"unavailable_by" uuid,
	"unavailable_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"setup_by" uuid,
	"setup_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_items_status_check" CHECK ("stock_items"."status" in ('NEEDS_OWNER_SETUP','ACTIVE','INACTIVE')),
	CONSTRAINT "stock_items_min_check" CHECK ("stock_items"."min_stock" is null or "stock_items"."min_stock" >= 0),
	CONSTRAINT "stock_items_avg_check" CHECK ("stock_items"."avg_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"qty_delta" numeric(14, 3) NOT NULL,
	"qty_after" numeric(14, 3) NOT NULL,
	"value_delta" numeric(18, 2) NOT NULL,
	"value_after" numeric(18, 2) NOT NULL,
	"variance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"unit_cost" numeric(18, 6) NOT NULL,
	"avg_after" numeric(18, 6) NOT NULL,
	"ref_type" text NOT NULL,
	"ref_id" uuid NOT NULL,
	"reason" text,
	"actor_user_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_kind_check" CHECK ("stock_movements"."kind" in ('RECEIPT','SALE','WASTE','INTERNAL_USE','ADJUSTMENT','OPNAME','COST_ADJUSTMENT'))
);
--> statement-breakpoint
CREATE TABLE "stock_opname_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"opname_id" uuid NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"system_qty" numeric(14, 3),
	"counted_qty" numeric(14, 3),
	"reason" text,
	"counted_by" uuid,
	"counted_at" timestamp with time zone,
	CONSTRAINT "stock_opname_lines_counted_check" CHECK ("stock_opname_lines"."counted_qty" is null or "stock_opname_lines"."counted_qty" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_opnames" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"status" text DEFAULT 'COUNTING' NOT NULL,
	"note" text,
	"started_by" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	CONSTRAINT "stock_opnames_status_check" CHECK ("stock_opnames"."status" in ('COUNTING','SUBMITTED','APPROVED','REJECTED','CANCELLED'))
);
--> statement-breakpoint
CREATE TABLE "waste_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"unit_id" uuid,
	"unit_name" text NOT NULL,
	"qty" numeric(14, 3) NOT NULL,
	"qty_base" numeric(14, 3) NOT NULL,
	"category" text NOT NULL,
	"classification" text NOT NULL,
	"note" text,
	"photo_file_id" uuid,
	"mark_unavailable" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'PENDING_APPROVAL' NOT NULL,
	"reported_by" uuid NOT NULL,
	"reported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	CONSTRAINT "waste_reports_category_check" CHECK ("waste_reports"."category" in ('KEDALUWARSA','RUSAK','TUMPAH','GAGAL_PRODUKSI','MAKAN_KARYAWAN','SAMPEL_PROMO','PEMAKAIAN_INTERNAL','LAINNYA')),
	CONSTRAINT "waste_reports_class_check" CHECK ("waste_reports"."classification" in ('LOSS','INTERNAL_USE')),
	CONSTRAINT "waste_reports_status_check" CHECK ("waste_reports"."status" in ('PENDING_APPROVAL','APPROVED','REJECTED')),
	CONSTRAINT "waste_reports_qty_check" CHECK ("waste_reports"."qty" > 0 and "waste_reports"."qty_base" > 0)
);
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "recipe_version_id" uuid;--> statement-breakpoint
ALTER TABLE "doc_counters" ADD CONSTRAINT "doc_counters_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_amount_log" ADD CONSTRAINT "goods_receipt_amount_log_goods_receipt_id_goods_receipts_id_fk" FOREIGN KEY ("goods_receipt_id") REFERENCES "public"."goods_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_amount_log" ADD CONSTRAINT "goods_receipt_amount_log_line_id_goods_receipt_lines_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."goods_receipt_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_amount_log" ADD CONSTRAINT "goods_receipt_amount_log_entered_by_users_id_fk" FOREIGN KEY ("entered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_goods_receipt_id_goods_receipts_id_fk" FOREIGN KEY ("goods_receipt_id") REFERENCES "public"."goods_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_stock_item_id_stock_items_id_fk" FOREIGN KEY ("stock_item_id") REFERENCES "public"."stock_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_unit_id_stock_item_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."stock_item_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_purchase_request_id_purchase_requests_id_fk" FOREIGN KEY ("purchase_request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_photo_file_id_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_received_by_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_amount_entered_by_users_id_fk" FOREIGN KEY ("amount_entered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_purchase_request_id_purchase_requests_id_fk" FOREIGN KEY ("purchase_request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_shopping_item_id_shopping_list_items_id_fk" FOREIGN KEY ("shopping_item_id") REFERENCES "public"."shopping_list_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_stock_item_id_stock_items_id_fk" FOREIGN KEY ("stock_item_id") REFERENCES "public"."stock_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_recipe_version_id_recipe_versions_id_fk" FOREIGN KEY ("recipe_version_id") REFERENCES "public"."recipe_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_stock_item_id_stock_items_id_fk" FOREIGN KEY ("stock_item_id") REFERENCES "public"."stock_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_unit_id_stock_item_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."stock_item_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_versions" ADD CONSTRAINT "recipe_versions_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_versions" ADD CONSTRAINT "recipe_versions_menu_item_id_menu_items_id_fk" FOREIGN KEY ("menu_item_id") REFERENCES "public"."menu_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_versions" ADD CONSTRAINT "recipe_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_versions" ADD CONSTRAINT "recipe_versions_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_list_items" ADD CONSTRAINT "shopping_list_items_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_list_items" ADD CONSTRAINT "shopping_list_items_stock_item_id_stock_items_id_fk" FOREIGN KEY ("stock_item_id") REFERENCES "public"."stock_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_list_items" ADD CONSTRAINT "shopping_list_items_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_list_items" ADD CONSTRAINT "shopping_list_items_purchase_request_id_purchase_requests_id_fk" FOREIGN KEY ("purchase_request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopping_list_items" ADD CONSTRAINT "shopping_list_items_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_item_units" ADD CONSTRAINT "stock_item_units_stock_item_id_stock_items_id_fk" FOREIGN KEY ("stock_item_id") REFERENCES "public"."stock_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_unavailable_by_users_id_fk" FOREIGN KEY ("unavailable_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_setup_by_users_id_fk" FOREIGN KEY ("setup_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_stock_item_id_stock_items_id_fk" FOREIGN KEY ("stock_item_id") REFERENCES "public"."stock_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_opname_lines" ADD CONSTRAINT "stock_opname_lines_opname_id_stock_opnames_id_fk" FOREIGN KEY ("opname_id") REFERENCES "public"."stock_opnames"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_opname_lines" ADD CONSTRAINT "stock_opname_lines_stock_item_id_stock_items_id_fk" FOREIGN KEY ("stock_item_id") REFERENCES "public"."stock_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_opname_lines" ADD CONSTRAINT "stock_opname_lines_counted_by_users_id_fk" FOREIGN KEY ("counted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_opnames" ADD CONSTRAINT "stock_opnames_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_opnames" ADD CONSTRAINT "stock_opnames_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_opnames" ADD CONSTRAINT "stock_opnames_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_opnames" ADD CONSTRAINT "stock_opnames_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waste_reports" ADD CONSTRAINT "waste_reports_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waste_reports" ADD CONSTRAINT "waste_reports_stock_item_id_stock_items_id_fk" FOREIGN KEY ("stock_item_id") REFERENCES "public"."stock_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waste_reports" ADD CONSTRAINT "waste_reports_unit_id_stock_item_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."stock_item_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waste_reports" ADD CONSTRAINT "waste_reports_photo_file_id_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waste_reports" ADD CONSTRAINT "waste_reports_reported_by_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waste_reports" ADD CONSTRAINT "waste_reports_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "files_uploader_idx" ON "files" USING btree ("uploaded_by","uploaded_at");--> statement-breakpoint
CREATE INDEX "goods_receipt_amount_log_receipt_idx" ON "goods_receipt_amount_log" USING btree ("goods_receipt_id","entered_at");--> statement-breakpoint
CREATE INDEX "goods_receipt_lines_receipt_idx" ON "goods_receipt_lines" USING btree ("goods_receipt_id","line_no");--> statement-breakpoint
CREATE INDEX "goods_receipt_lines_stock_idx" ON "goods_receipt_lines" USING btree ("stock_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "goods_receipts_client_uq" ON "goods_receipts" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE INDEX "goods_receipts_received_idx" ON "goods_receipts" USING btree ("outlet_id","received_at");--> statement-breakpoint
CREATE INDEX "goods_receipts_pending_idx" ON "goods_receipts" USING btree ("outlet_id") WHERE "goods_receipts"."amount_status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "purchase_request_lines_req_idx" ON "purchase_request_lines" USING btree ("purchase_request_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_requests_no_uq" ON "purchase_requests" USING btree ("outlet_id","request_no");--> statement-breakpoint
CREATE INDEX "purchase_requests_status_idx" ON "purchase_requests" USING btree ("outlet_id","status","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "recipe_lines_item_uq" ON "recipe_lines" USING btree ("recipe_version_id","stock_item_id");--> statement-breakpoint
CREATE INDEX "recipe_lines_stock_idx" ON "recipe_lines" USING btree ("stock_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "recipe_versions_no_uq" ON "recipe_versions" USING btree ("menu_item_id","version_no");--> statement-breakpoint
CREATE UNIQUE INDEX "recipe_versions_approved_uq" ON "recipe_versions" USING btree ("menu_item_id") WHERE "recipe_versions"."status" = 'APPROVED';--> statement-breakpoint
CREATE UNIQUE INDEX "recipe_versions_draft_uq" ON "recipe_versions" USING btree ("menu_item_id") WHERE "recipe_versions"."status" = 'DRAFT';--> statement-breakpoint
CREATE UNIQUE INDEX "shopping_list_items_open_uq" ON "shopping_list_items" USING btree ("stock_item_id") WHERE "shopping_list_items"."stock_item_id" is not null and "shopping_list_items"."status" in ('OPEN','REQUESTED');--> statement-breakpoint
CREATE INDEX "shopping_list_items_status_idx" ON "shopping_list_items" USING btree ("outlet_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_item_units_name_uq" ON "stock_item_units" USING btree ("stock_item_id",lower("name")) WHERE "stock_item_units"."is_active";--> statement-breakpoint
CREATE UNIQUE INDEX "stock_items_name_uq" ON "stock_items" USING btree ("outlet_id",lower("name"));--> statement-breakpoint
CREATE INDEX "stock_items_status_idx" ON "stock_items" USING btree ("outlet_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_movements_ref_uq" ON "stock_movements" USING btree ("ref_type","ref_id","stock_item_id","kind");--> statement-breakpoint
CREATE INDEX "stock_movements_item_idx" ON "stock_movements" USING btree ("stock_item_id","at");--> statement-breakpoint
CREATE INDEX "stock_movements_outlet_kind_idx" ON "stock_movements" USING btree ("outlet_id","kind","at");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_opname_lines_item_uq" ON "stock_opname_lines" USING btree ("opname_id","stock_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_opnames_active_uq" ON "stock_opnames" USING btree ("outlet_id") WHERE "stock_opnames"."status" in ('COUNTING','SUBMITTED');--> statement-breakpoint
CREATE INDEX "stock_opnames_started_idx" ON "stock_opnames" USING btree ("outlet_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "waste_reports_client_uq" ON "waste_reports" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE INDEX "waste_reports_status_idx" ON "waste_reports" USING btree ("outlet_id","status","reported_at");--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_recipe_version_id_recipe_versions_id_fk" FOREIGN KEY ("recipe_version_id") REFERENCES "public"."recipe_versions"("id") ON DELETE no action ON UPDATE no action;