CREATE TABLE "absences" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"date" date NOT NULL,
	"kind" text NOT NULL,
	"paid" boolean NOT NULL,
	"note" text,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	CONSTRAINT "absences_kind_check" CHECK ("absences"."kind" in ('IZIN','SAKIT','CUTI','ALPA')),
	CONSTRAINT "absences_status_check" CHECK ("absences"."status" in ('ACTIVE','VOID')),
	CONSTRAINT "absences_void_check" CHECK ("absences"."status" <> 'VOID' or ("absences"."voided_at" is not null and length(trim(coalesce("absences"."void_reason", ''))) > 0))
);
--> statement-breakpoint
CREATE TABLE "attendances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"planned_start" text,
	"planned_end" text,
	"planned_start_at" timestamp with time zone,
	"planned_end_at" timestamp with time zone,
	"check_in_at" timestamp with time zone NOT NULL,
	"check_in_method" text NOT NULL,
	"check_in_lat" double precision,
	"check_in_lng" double precision,
	"check_in_accuracy" double precision,
	"check_in_distance" integer,
	"check_in_device_id" uuid,
	"check_in_by" uuid NOT NULL,
	"check_out_at" timestamp with time zone,
	"check_out_method" text,
	"check_out_lat" double precision,
	"check_out_lng" double precision,
	"check_out_accuracy" double precision,
	"check_out_distance" integer,
	"check_out_device_id" uuid,
	"check_out_by" uuid,
	"note" text,
	"check_out_note" text,
	"late_minutes" integer DEFAULT 0 NOT NULL,
	"late_excused_by" uuid,
	"late_excused_at" timestamp with time zone,
	"late_excuse_note" text,
	"client_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendances_method_check" CHECK ("attendances"."check_in_method" in ('TABLET','GPS','OWNER') and ("attendances"."check_out_method" is null or "attendances"."check_out_method" in ('TABLET','GPS','OWNER'))),
	CONSTRAINT "attendances_out_check" CHECK ("attendances"."check_out_at" is null or ("attendances"."check_out_at" >= "attendances"."check_in_at" and "attendances"."check_out_method" is not null and "attendances"."check_out_by" is not null)),
	CONSTRAINT "attendances_late_check" CHECK ("attendances"."late_minutes" >= 0),
	CONSTRAINT "attendances_owner_note_check" CHECK ("attendances"."check_in_method" <> 'OWNER' or length(trim(coalesce("attendances"."note", ''))) > 0)
);
--> statement-breakpoint
CREATE TABLE "bonuses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"period" text NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	CONSTRAINT "bonuses_period_check" CHECK ("bonuses"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "bonuses_amount_check" CHECK ("bonuses"."amount" > 0),
	CONSTRAINT "bonuses_status_check" CHECK ("bonuses"."status" in ('ACTIVE','VOID')),
	CONSTRAINT "bonuses_void_check" CHECK ("bonuses"."status" <> 'VOID' or ("bonuses"."voided_at" is not null and length(trim(coalesce("bonuses"."void_reason", ''))) > 0))
);
--> statement-breakpoint
CREATE TABLE "cash_advances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"no" text NOT NULL,
	"client_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"method" text NOT NULL,
	"note" text,
	"given_by" uuid NOT NULL,
	"given_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	CONSTRAINT "cash_advances_amount_check" CHECK ("cash_advances"."amount" > 0),
	CONSTRAINT "cash_advances_method_check" CHECK ("cash_advances"."method" in ('CASH_DRAWER','TRANSFER')),
	CONSTRAINT "cash_advances_status_check" CHECK ("cash_advances"."status" in ('ACTIVE','VOID')),
	CONSTRAINT "cash_advances_void_check" CHECK ("cash_advances"."status" <> 'VOID' or ("cash_advances"."voided_at" is not null and length(trim(coalesce("cash_advances"."void_reason", ''))) > 0))
);
--> statement-breakpoint
CREATE TABLE "employee_salaries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"effective_from" date NOT NULL,
	"note" text,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_salaries_amount_check" CHECK ("employee_salaries"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "overtime_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"minutes" integer NOT NULL,
	"amount" bigint NOT NULL,
	"note" text,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	CONSTRAINT "overtime_numbers_check" CHECK ("overtime_entries"."minutes" > 0 and "overtime_entries"."amount" > 0),
	CONSTRAINT "overtime_status_check" CHECK ("overtime_entries"."status" in ('ACTIVE','VOID')),
	CONSTRAINT "overtime_void_check" CHECK ("overtime_entries"."status" <> 'VOID' or ("overtime_entries"."voided_at" is not null and length(trim(coalesce("overtime_entries"."void_reason", ''))) > 0))
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"period" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_runs_period_check" CHECK ("payroll_runs"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "payslip_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"payslip_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "payslip_lines_amount_check" CHECK ("payslip_lines"."amount" >= 0),
	CONSTRAINT "payslip_lines_kind_check" CHECK ("payslip_lines"."kind" in ('BASE','OVERTIME','BONUS','ADDITION','LATE_DEDUCTION','ABSENCE_DEDUCTION','OTHER_DEDUCTION','KASBON_DEDUCTION'))
);
--> statement-breakpoint
CREATE TABLE "payslips" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"period" text NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"excluded" boolean DEFAULT false NOT NULL,
	"base_override" bigint,
	"late_override" bigint,
	"absence_override" bigint,
	"kasbon_deduction" bigint,
	"adjustments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"override_note" text,
	"summary" jsonb,
	"earnings" bigint,
	"salary_deductions" bigint,
	"kasbon_amount" bigint,
	"net_pay" bigint,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"paid_amount" bigint,
	"paid_method" text,
	"paid_on" date,
	"paid_by" uuid,
	"paid_at" timestamp with time zone,
	"paid_proof_file_id" uuid,
	"pay_note" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payslips_status_check" CHECK ("payslips"."status" in ('DRAFT','APPROVED','PAID')),
	CONSTRAINT "payslips_excluded_check" CHECK (not "payslips"."excluded" or "payslips"."status" = 'DRAFT'),
	CONSTRAINT "payslips_frozen_check" CHECK ("payslips"."status" = 'DRAFT' or ("payslips"."earnings" is not null and "payslips"."salary_deductions" is not null and "payslips"."kasbon_amount" is not null and "payslips"."net_pay" is not null and "payslips"."net_pay" >= 0 and "payslips"."kasbon_amount" >= 0 and "payslips"."net_pay" = "payslips"."earnings" - "payslips"."salary_deductions" - "payslips"."kasbon_amount" and "payslips"."approved_at" is not null and "payslips"."approved_by" is not null)),
	CONSTRAINT "payslips_paid_full_check" CHECK ("payslips"."status" <> 'PAID' or ("payslips"."paid_amount" = "payslips"."net_pay" and "payslips"."paid_method" in ('CASH_DRAWER','TRANSFER') and "payslips"."paid_on" is not null and "payslips"."paid_at" is not null and "payslips"."paid_by" is not null)),
	CONSTRAINT "payslips_paid_only_when_paid" CHECK ("payslips"."status" = 'PAID' or "payslips"."paid_amount" is null)
);
--> statement-breakpoint
CREATE TABLE "schedule_overrides" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" date NOT NULL,
	"work" boolean NOT NULL,
	"start_time" text,
	"end_time" text,
	"note" text,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_overrides_time_check" CHECK (not "schedule_overrides"."work" or ("schedule_overrides"."start_time" is not null and "schedule_overrides"."end_time" is not null))
);
--> statement-breakpoint
CREATE TABLE "schedule_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"days" jsonb NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cash_movements" DROP CONSTRAINT "cash_movements_kind_check";--> statement-breakpoint
ALTER TABLE "cash_movements" DROP CONSTRAINT "cash_movements_sign_check";--> statement-breakpoint
ALTER TABLE "files" DROP CONSTRAINT "files_purpose_check";--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_check_in_device_id_devices_id_fk" FOREIGN KEY ("check_in_device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_check_in_by_users_id_fk" FOREIGN KEY ("check_in_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_check_out_device_id_devices_id_fk" FOREIGN KEY ("check_out_device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_check_out_by_users_id_fk" FOREIGN KEY ("check_out_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_late_excused_by_users_id_fk" FOREIGN KEY ("late_excused_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bonuses" ADD CONSTRAINT "bonuses_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bonuses" ADD CONSTRAINT "bonuses_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bonuses" ADD CONSTRAINT "bonuses_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bonuses" ADD CONSTRAINT "bonuses_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_advances" ADD CONSTRAINT "cash_advances_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_advances" ADD CONSTRAINT "cash_advances_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_advances" ADD CONSTRAINT "cash_advances_given_by_users_id_fk" FOREIGN KEY ("given_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_advances" ADD CONSTRAINT "cash_advances_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_entries" ADD CONSTRAINT "overtime_entries_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_entries" ADD CONSTRAINT "overtime_entries_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_entries" ADD CONSTRAINT "overtime_entries_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_entries" ADD CONSTRAINT "overtime_entries_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_payslip_id_payslips_id_fk" FOREIGN KEY ("payslip_id") REFERENCES "public"."payslips"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_paid_by_users_id_fk" FOREIGN KEY ("paid_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_paid_proof_file_id_files_id_fk" FOREIGN KEY ("paid_proof_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_overrides" ADD CONSTRAINT "schedule_overrides_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_overrides" ADD CONSTRAINT "schedule_overrides_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_overrides" ADD CONSTRAINT "schedule_overrides_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_versions" ADD CONSTRAINT "schedule_versions_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_versions" ADD CONSTRAINT "schedule_versions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_versions" ADD CONSTRAINT "schedule_versions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "absences_active_uq" ON "absences" USING btree ("employee_id","date") WHERE "absences"."status" = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX "absences_client_uq" ON "absences" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE INDEX "absences_date_idx" ON "absences" USING btree ("outlet_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "attendances_emp_date_uq" ON "attendances" USING btree ("employee_id","work_date");--> statement-breakpoint
CREATE UNIQUE INDEX "attendances_client_uq" ON "attendances" USING btree ("outlet_id","client_id") WHERE "attendances"."client_id" is not null;--> statement-breakpoint
CREATE INDEX "attendances_date_idx" ON "attendances" USING btree ("outlet_id","work_date");--> statement-breakpoint
CREATE UNIQUE INDEX "bonuses_client_uq" ON "bonuses" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE INDEX "bonuses_emp_idx" ON "bonuses" USING btree ("employee_id","period");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_advances_no_uq" ON "cash_advances" USING btree ("outlet_id","no");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_advances_client_uq" ON "cash_advances" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE INDEX "cash_advances_emp_idx" ON "cash_advances" USING btree ("employee_id","given_at");--> statement-breakpoint
CREATE INDEX "employee_salaries_emp_idx" ON "employee_salaries" USING btree ("employee_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "overtime_client_uq" ON "overtime_entries" USING btree ("outlet_id","client_id");--> statement-breakpoint
CREATE INDEX "overtime_emp_idx" ON "overtime_entries" USING btree ("employee_id","work_date");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_period_uq" ON "payroll_runs" USING btree ("outlet_id","period");--> statement-breakpoint
CREATE UNIQUE INDEX "payslip_lines_no_uq" ON "payslip_lines" USING btree ("payslip_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "payslips_run_emp_uq" ON "payslips" USING btree ("run_id","employee_id");--> statement-breakpoint
CREATE INDEX "payslips_emp_idx" ON "payslips" USING btree ("employee_id","period");--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_overrides_emp_date_uq" ON "schedule_overrides" USING btree ("employee_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_versions_emp_from_uq" ON "schedule_versions" USING btree ("employee_id","effective_from");--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_kind_check" CHECK ("cash_movements"."kind" in ('PETTY_OUT','PETTY_RETURN','REIMBURSEMENT_PAY','OWNER_WITHDRAWAL','CASH_ADD','CASH_OUT','BOOKING_DP','BOOKING_DP_VOID','BOOKING_REFUND','CASH_ADVANCE','CASH_ADVANCE_VOID','PAYROLL_PAY'));--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_sign_check" CHECK (("cash_movements"."kind" in ('PETTY_OUT','REIMBURSEMENT_PAY','OWNER_WITHDRAWAL','CASH_OUT','BOOKING_DP_VOID','BOOKING_REFUND','CASH_ADVANCE','PAYROLL_PAY') and "cash_movements"."amount" < 0) or ("cash_movements"."kind" in ('CASH_ADD','BOOKING_DP','CASH_ADVANCE_VOID') and "cash_movements"."amount" > 0) or ("cash_movements"."kind" = 'PETTY_RETURN' and "cash_movements"."amount" <> 0));--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_purpose_check" CHECK ("files"."purpose" in ('RECEIPT_PHOTO','WASTE_PHOTO','FINANCE_PROOF','BOOKING_PROOF','DAMAGE_PHOTO','PAYROLL_PROOF'));