-- A doctor's late / leave-early / not-coming request: the front desk handles the affected patients.
CREATE TABLE "day_change_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenant"("id"),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"practitioner_id" uuid NOT NULL REFERENCES "public"."practitioner"("id"),
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"from_time" text NOT NULL,
	"minutes" integer,
	"reason" text,
	"block_id" uuid,
	"requested_by" text,
	"status" text DEFAULT 'open' NOT NULL,
	"handled" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"done_at" timestamp with time zone
);--> statement-breakpoint
CREATE INDEX "dcr_t" ON "day_change_request" ("tenant_id", "status", "day");
