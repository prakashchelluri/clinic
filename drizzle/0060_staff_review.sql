-- Staff review: technicians, the doctor's session time on a plan, the date a patient named, estimates with discount and acceptance.
ALTER TABLE "practitioner" ADD COLUMN "kind" text DEFAULT 'doctor' NOT NULL;
--> statement-breakpoint
ALTER TABLE "practitioner" ADD COLUMN "skills" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "procedure_catalog" ADD COLUMN "performer" text DEFAULT 'doctor' NOT NULL;
--> statement-breakpoint
ALTER TABLE "recommendation" ADD COLUMN "minutes" integer;
--> statement-breakpoint
ALTER TABLE "callback" ADD COLUMN "agreed_on" date;
--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "discount_paise" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "terms" text;
--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "accepted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "accepted_by" text;
--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "accepted_how" text;
--> statement-breakpoint
ALTER TABLE "quote" ADD COLUMN "accepted_document_id" uuid;
