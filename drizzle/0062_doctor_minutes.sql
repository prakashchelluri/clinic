-- How long the doctor is needed in a procedure's sessions (from the start): on the plan, and on each booked sitting.
ALTER TABLE "recommendation" ADD COLUMN "doctor_minutes" integer;--> statement-breakpoint
ALTER TABLE "procedure_session" ADD COLUMN "doctor_minutes" integer;
