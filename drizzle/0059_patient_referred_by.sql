-- Who referred the patient (the RMP/PMP's name), so the doctor can thank them.
ALTER TABLE "patient" ADD COLUMN "referred_by" text;
