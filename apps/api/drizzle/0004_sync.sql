CREATE TABLE "device_user_keys" (
	"device_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"secret" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "device_user_keys_device_id_user_id_pk" PRIMARY KEY("device_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "pos_sync_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"outlet_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"type" text NOT NULL,
	"stream_key" text NOT NULL,
	"actor_user_id" uuid,
	"device_time" timestamp with time zone,
	"clock_offset_ms" bigint,
	"effective_at" timestamp with time zone,
	"offline" boolean DEFAULT false NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text NOT NULL,
	"code" text,
	"message" text,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"resolution" text,
	"resolution_note" text,
	CONSTRAINT "pos_sync_events_status_check" CHECK ("pos_sync_events"."status" in ('APPLIED','CONFLICT','HELD','REJECTED','DISCARDED')),
	CONSTRAINT "pos_sync_events_resolution_check" CHECK ("pos_sync_events"."resolution" is null or "pos_sync_events"."resolution" in ('RETRIED','FORCED','DISCARDED'))
);
--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "bill_prefix" text;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "last_seq" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "pending_count" integer;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "app_version" text;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "last_sync_error" text;--> statement-breakpoint
ALTER TABLE "device_user_keys" ADD CONSTRAINT "device_user_keys_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_user_keys" ADD CONSTRAINT "device_user_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_sync_events" ADD CONSTRAINT "pos_sync_events_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_sync_events" ADD CONSTRAINT "pos_sync_events_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_sync_events" ADD CONSTRAINT "pos_sync_events_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pos_sync_events_device_seq_idx" ON "pos_sync_events" USING btree ("device_id","seq");--> statement-breakpoint
CREATE INDEX "pos_sync_events_stream_idx" ON "pos_sync_events" USING btree ("device_id","stream_key","seq");--> statement-breakpoint
CREATE INDEX "pos_sync_events_open_idx" ON "pos_sync_events" USING btree ("outlet_id","status") WHERE "pos_sync_events"."status" in ('CONFLICT','HELD','REJECTED');--> statement-breakpoint
CREATE UNIQUE INDEX "devices_bill_prefix_uq" ON "devices" USING btree ("outlet_id","bill_prefix");