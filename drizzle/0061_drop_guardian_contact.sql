-- Guardian link and "who answers this phone" are no longer kept; anything useful goes in the patient's notes.
ALTER TABLE "patient" DROP COLUMN "guardian_id";--> statement-breakpoint
ALTER TABLE "patient" DROP COLUMN "contact_label";
