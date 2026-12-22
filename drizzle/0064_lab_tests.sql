-- Lab tests get an id; prescriptions and plans keep their own copy of the generic and procedure name.
CREATE TABLE "lab_test" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenant"("id"),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"name" text NOT NULL,
	"aliases" text[] DEFAULT '{}' NOT NULL,
	"price_paise" integer,
	"billed_here" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "lab_test_name" ON "lab_test" ("tenant_id", lower(regexp_replace(btrim("name"), '\s+', ' ', 'g')));--> statement-breakpoint
ALTER TABLE "recommendation" ADD COLUMN "test_id" uuid;--> statement-breakpoint
ALTER TABLE "recommendation" ADD COLUMN "price_asked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "recommendation" ADD COLUMN "price_asked_by" text;--> statement-breakpoint
ALTER TABLE "recommendation" ADD COLUMN "procedure_name" text;--> statement-breakpoint
ALTER TABLE "charge" ADD COLUMN "test_id" uuid;--> statement-breakpoint
ALTER TABLE "charge" ADD COLUMN "recommendation_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "charge_order" ON "charge" ("tenant_id", "recommendation_id") WHERE "recommendation_id" IS NOT NULL AND "status" <> 'cancelled';--> statement-breakpoint
ALTER TABLE "prescription_item" ADD COLUMN "generic" text;--> statement-breakpoint
ALTER TABLE "medicine" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE FUNCTION keep_procedure_name() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.procedure_id IS NOT NULL AND (TG_OP = 'INSERT' AND NEW.procedure_name IS NULL OR TG_OP = 'UPDATE' AND NEW.procedure_id IS DISTINCT FROM OLD.procedure_id) THEN
    SELECT name INTO NEW.procedure_name FROM procedure_catalog WHERE id = NEW.procedure_id;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER recommendation_keep_name BEFORE INSERT OR UPDATE OF procedure_id ON "recommendation" FOR EACH ROW EXECUTE FUNCTION keep_procedure_name();--> statement-breakpoint
CREATE FUNCTION keep_generic() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP = 'INSERT' AND NEW.generic IS NULL OR TG_OP = 'UPDATE' AND NEW.medicine_id IS DISTINCT FROM OLD.medicine_id THEN
    NEW.generic := (SELECT generic FROM medicine WHERE id = NEW.medicine_id);
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER prescription_keep_generic BEFORE INSERT OR UPDATE OF medicine_id ON "prescription_item" FOR EACH ROW EXECUTE FUNCTION keep_generic();--> statement-breakpoint
-- old rows get today's values, the best available; one clinic at a time, as row security asks
DO $$ DECLARE t record; BEGIN
  FOR t IN SELECT id FROM tenant LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    UPDATE recommendation r SET procedure_name = p.name FROM procedure_catalog p WHERE r.tenant_id = t.id AND p.id = r.procedure_id AND r.procedure_name IS NULL;
    UPDATE prescription_item i SET generic = m.generic FROM medicine m WHERE i.tenant_id = t.id AND m.id = i.medicine_id AND i.generic IS NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
