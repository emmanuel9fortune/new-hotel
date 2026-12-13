-- Forward-only support for one checkout containing several distinct room types.
CREATE TABLE "booking_groups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_reference" varchar(24) NOT NULL UNIQUE,
  "guest_name" varchar(160) NOT NULL,
  "email" varchar(254) NOT NULL,
  "phone" varchar(32) NOT NULL,
  "check_in" date NOT NULL,
  "check_out" date NOT NULL,
  "room_count" smallint NOT NULL CHECK ("room_count" > 0),
  "adult_count" smallint NOT NULL CHECK ("adult_count" > 0),
  "child_count" smallint NOT NULL DEFAULT 0 CHECK ("child_count" >= 0),
  "source" varchar(24) NOT NULL DEFAULT 'website' CHECK ("source" IN ('website','walk_in','phone','staff','other')),
  "status" varchar(24) NOT NULL DEFAULT 'pending_payment' CHECK ("status" IN ('pending_payment','confirmed','checked_in','checked_out','cancelled','expired','no_show')),
  "hold_expires_at" timestamptz,
  "currency_code" char(3) NOT NULL DEFAULT 'NGN',
  "room_subtotal" numeric(14,2) NOT NULL CHECK ("room_subtotal" >= 0),
  "discount_total" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("discount_total" >= 0),
  "tax_total" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("tax_total" >= 0),
  "additional_charges_total" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("additional_charges_total" >= 0),
  "grand_total" numeric(14,2) NOT NULL CHECK ("grand_total" >= 0),
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CHECK ("check_out" > "check_in"),
  CHECK ("discount_total" <= "room_subtotal" AND "grand_total" = "room_subtotal" - "discount_total" + "tax_total" + "additional_charges_total"),
  CHECK (("status" = 'pending_payment' AND "hold_expires_at" IS NOT NULL) OR "status" <> 'pending_payment')
);
CREATE INDEX "booking_groups_status_dates_idx" ON "booking_groups" ("status", "check_in", "check_out");
ALTER TABLE "bookings" ADD COLUMN "booking_group_id" uuid REFERENCES "booking_groups"("id") ON DELETE RESTRICT;
CREATE INDEX "bookings_group_idx" ON "bookings" ("booking_group_id");
ALTER TABLE "payments" ADD COLUMN "booking_group_id" uuid REFERENCES "booking_groups"("id") ON DELETE RESTRICT;
CREATE INDEX "payments_group_status_idx" ON "payments" ("booking_group_id", "status", "created_at");

CREATE FUNCTION "sync_booking_group_checkout_status"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" IN ('confirmed','checked_in','checked_out','cancelled','expired','no_show') AND NEW."booking_group_id" IS NOT NULL THEN
    UPDATE "bookings" SET "status" = NEW."status", "updated_at" = NEW."updated_at"
      WHERE "booking_group_id" = NEW."id" AND "status" IN ('pending_payment','hold','confirmed','checked_in');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "booking_group_status_sync"
AFTER UPDATE OF "status" ON "booking_groups"
FOR EACH ROW EXECUTE FUNCTION "sync_booking_group_checkout_status"();
