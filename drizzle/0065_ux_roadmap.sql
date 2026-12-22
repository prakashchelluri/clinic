-- Medicines: a barcode for the counter, and "no drug to check" said on purpose (so an empty generic means nobody looked).
ALTER TABLE "medicine" ADD COLUMN "barcode" text;--> statement-breakpoint
ALTER TABLE "medicine" ADD COLUMN "no_allergy_group" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "medicine_barcode" ON "medicine" ("tenant_id", "barcode") WHERE "barcode" IS NOT NULL;--> statement-breakpoint
-- A screen that broke in someone's browser: what and where, never patient details.
CREATE TABLE "client_error" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenant"("id"),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"page" text NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"stack" text,
	"role" text,
	"browser" text,
	"ms" integer
);--> statement-breakpoint
CREATE INDEX "client_error_t" ON "client_error" ("tenant_id", "created_at");
