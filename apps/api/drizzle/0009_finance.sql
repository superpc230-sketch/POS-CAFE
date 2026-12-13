CREATE TABLE "accounts" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	CONSTRAINT "accounts_type_check" CHECK ("accounts"."type" in ('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE'))
);
--> statement-breakpoint
CREATE TABLE "cash_closing_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"period_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"note" text NOT NULL,
	"reviewed_by" uuid NOT NULL,
	"reviewed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cash_movements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"period_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"counterpart" text,
	"ref_type" text,
	"ref_id" uuid,
	"client_id" uuid,
	"note" text,
	"recorded_by" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_movements_kind_check" CHECK ("cash_movements"."kind" in ('PETTY_OUT','PETTY_RETURN','REIMBURSEMENT_PAY','OWNER_WITHDRAWAL','CASH_ADD','CASH_OUT')),
	CONSTRAINT "cash_movements_sign_check" CHECK (("cash_movements"."kind" in ('PETTY_OUT','REIMBURSEMENT_PAY','OWNER_WITHDRAWAL','CASH_OUT') and "cash_movements"."amount" < 0) or ("cash_movements"."kind" = 'CASH_ADD' and "cash_movements"."amount" > 0) or ("cash_movements"."kind" = 'PETTY_RETURN' and "cash_movements"."amount" <> 0)),
	CONSTRAINT "cash_movements_counterpart_check" CHECK ("cash_movements"."kind" not in ('CASH_ADD','CASH_OUT') or "cash_movements"."counterpart" in ('SAFE','BANK','OWNER'))
);
--> statement-breakpoint
CREATE TABLE "cash_periods" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"opened_by" uuid,
	"opening_balance" bigint NOT NULL,
	"opening_adjustment" bigint,
	"opening_note" text,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"expected_amount" bigint,
	"cash_sales_snapshot" bigint,
	"counted_amount" bigint,
	"difference" bigint,
	"difference_reason" text,
	CONSTRAINT "cash_periods_status_check" CHECK ("cash_periods"."status" in ('OPEN','CLOSED')),
	CONSTRAINT "cash_periods_opening_check" CHECK ("cash_periods"."opening_balance" >= 0),
	CONSTRAINT "cash_periods_closed_check" CHECK ("cash_periods"."status" = 'OPEN' or ("cash_periods"."closed_at" is not null and "cash_periods"."expected_amount" is not null and "cash_periods"."cash_sales_snapshot" is not null and "cash_periods"."counted_amount" >= 0 and "cash_periods"."difference" = "cash_periods"."counted_amount" - "cash_periods"."expected_amount")),
	CONSTRAINT "cash_periods_reason_check" CHECK (coalesce("cash_periods"."difference", 0) = 0 or length(trim(coalesce("cash_periods"."difference_reason", ''))) >= 3)
);
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"entry_date" date NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"memo" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journal_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"entry_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"account_code" text NOT NULL,
	"debit" numeric(18, 2) NOT NULL,
	"credit" numeric(18, 2) NOT NULL,
	"category" text,
	CONSTRAINT "journal_lines_side_check" CHECK ("journal_lines"."debit" >= 0 and "journal_lines"."credit" >= 0 and ("journal_lines"."debit" = 0) <> ("journal_lines"."credit" = 0))
);
--> statement-breakpoint
CREATE TABLE "petty_cash" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"taken_by" uuid NOT NULL,
	"recorded_by" uuid NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"amount_taken" bigint NOT NULL,
	"purpose" text NOT NULL,
	"category" text,
	"reason" text NOT NULL,
	"receipt_file_id" uuid,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"amount_spent" bigint,
	"amount_returned" bigint,
	"settled_by" uuid,
	"settled_at" timestamp with time zone,
	"settle_note" text,
	CONSTRAINT "petty_cash_purpose_check" CHECK ("petty_cash"."purpose" in ('OPERASIONAL','INVENTARIS')),
	CONSTRAINT "petty_cash_status_check" CHECK ("petty_cash"."status" in ('OPEN','SETTLED')),
	CONSTRAINT "petty_cash_taken_check" CHECK ("petty_cash"."amount_taken" > 0),
	CONSTRAINT "petty_cash_category_check" CHECK ("petty_cash"."purpose" <> 'OPERASIONAL' or "petty_cash"."category" is not null),
	CONSTRAINT "petty_cash_settled_check" CHECK ("petty_cash"."status" = 'OPEN' or ("petty_cash"."amount_spent" >= 0 and "petty_cash"."amount_returned" = "petty_cash"."amount_taken" - "petty_cash"."amount_spent" and "petty_cash"."settled_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "reimbursement_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"reimbursement_id" uuid NOT NULL,
	"from_amount" bigint NOT NULL,
	"to_amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"changed_by" uuid NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reimbursements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"purpose" text NOT NULL,
	"category" text,
	"amount_requested" bigint NOT NULL,
	"amount_approved" bigint,
	"proof_file_id" uuid,
	"goods_receipt_id" uuid,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"paid_method" text,
	"paid_on" date,
	"paid_by" uuid,
	"paid_at" timestamp with time zone,
	"paid_proof_file_id" uuid,
	"pay_note" text,
	CONSTRAINT "reimbursements_status_check" CHECK ("reimbursements"."status" in ('PENDING','APPROVED_UNPAID','PAID','REJECTED','CANCELLED')),
	CONSTRAINT "reimbursements_amount_check" CHECK ("reimbursements"."amount_requested" > 0 and coalesce("reimbursements"."amount_approved", 1) > 0),
	CONSTRAINT "reimbursements_approved_check" CHECK ("reimbursements"."status" not in ('APPROVED_UNPAID','PAID') or ("reimbursements"."amount_approved" is not null and "reimbursements"."decided_at" is not null)),
	CONSTRAINT "reimbursements_paid_check" CHECK ("reimbursements"."status" <> 'PAID' or ("reimbursements"."paid_method" in ('CASH_DRAWER','BANK','OWNER') and "reimbursements"."paid_on" is not null and "reimbursements"."paid_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_purpose_check";--> statement-breakpoint
ALTER TABLE "cash_closing_reviews" ADD CONSTRAINT "cash_closing_reviews_period_id_cash_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."cash_periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_closing_reviews" ADD CONSTRAINT "cash_closing_reviews_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_period_id_cash_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."cash_periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_periods" ADD CONSTRAINT "cash_periods_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_periods" ADD CONSTRAINT "cash_periods_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_periods" ADD CONSTRAINT "cash_periods_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_code_accounts_code_fk" FOREIGN KEY ("account_code") REFERENCES "public"."accounts"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash" ADD CONSTRAINT "petty_cash_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash" ADD CONSTRAINT "petty_cash_taken_by_users_id_fk" FOREIGN KEY ("taken_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash" ADD CONSTRAINT "petty_cash_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash" ADD CONSTRAINT "petty_cash_receipt_file_id_files_id_fk" FOREIGN KEY ("receipt_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "petty_cash" ADD CONSTRAINT "petty_cash_settled_by_users_id_fk" FOREIGN KEY ("settled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursement_changes" ADD CONSTRAINT "reimbursement_changes_reimbursement_id_reimbursements_id_fk" FOREIGN KEY ("reimbursement_id") REFERENCES "public"."reimbursements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursement_changes" ADD CONSTRAINT "reimbursement_changes_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_proof_file_id_files_id_fk" FOREIGN KEY ("proof_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_goods_receipt_id_goods_receipts_id_fk" FOREIGN KEY ("goods_receipt_id") REFERENCES "public"."goods_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_paid_by_users_id_fk" FOREIGN KEY ("paid_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reimbursements" ADD CONSTRAINT "reimbursements_paid_proof_file_id_files_id_fk" FOREIGN KEY ("paid_proof_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_closing_reviews_period_idx" ON "cash_closing_reviews" USING btree ("period_id");--> statement-breakpoint
CREATE INDEX "cash_movements_period_idx" ON "cash_movements" USING btree ("period_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_movements_ref_uq" ON "cash_movements" USING btree ("ref_type","ref_id","kind") WHERE "cash_movements"."ref_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_movements_client_uq" ON "cash_movements" USING btree ("outlet_id","client_id") WHERE "cash_movements"."client_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_periods_seq_uq" ON "cash_periods" USING btree ("outlet_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_periods_one_open_uq" ON "cash_periods" USING btree ("outlet_id") WHERE "cash_periods"."status" = 'OPEN';--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entries_source_uq" ON "journal_entries" USING btree ("source_type","source_id","kind");--> statement-breakpoint
CREATE INDEX "journal_entries_date_idx" ON "journal_entries" USING btree ("outlet_id","entry_date");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_lines_no_uq" ON "journal_lines" USING btree ("entry_id","line_no");--> statement-breakpoint
CREATE INDEX "journal_lines_account_idx" ON "journal_lines" USING btree ("account_code");--> statement-breakpoint
CREATE UNIQUE INDEX "petty_cash_client_uq" ON "petty_cash" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE INDEX "petty_cash_status_idx" ON "petty_cash" USING btree ("outlet_id","status","taken_at");--> statement-breakpoint
CREATE INDEX "reimbursement_changes_idx" ON "reimbursement_changes" USING btree ("reimbursement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reimbursements_client_uq" ON "reimbursements" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE INDEX "reimbursements_status_idx" ON "reimbursements" USING btree ("outlet_id","status","requested_at");--> statement-breakpoint
CREATE INDEX "reimbursements_requester_idx" ON "reimbursements" USING btree ("requested_by","requested_at");--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_purpose_check" CHECK ("files"."purpose" in ('RECEIPT_PHOTO','WASTE_PHOTO','FINANCE_PROOF'));