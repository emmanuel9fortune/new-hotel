CREATE TABLE "guest_folios" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL UNIQUE REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "folio_number" varchar(40) NOT NULL UNIQUE,
  "status" varchar(16) NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','closed')),
  "currency_code" char(3) NOT NULL,
  "opened_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "opened_at" timestamptz NOT NULL DEFAULT now(),
  "closed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "closed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CHECK (("status" = 'open' AND "closed_at" IS NULL) OR ("status" = 'closed' AND "closed_at" IS NOT NULL))
);
CREATE INDEX "guest_folios_status_opened_idx" ON "guest_folios" ("status", "opened_at");

CREATE TABLE "folio_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "folio_id" uuid NOT NULL REFERENCES "guest_folios"("id") ON DELETE RESTRICT,
  "source_price_line_id" uuid UNIQUE REFERENCES "booking_price_lines"("id") ON DELETE RESTRICT,
  "entry_type" varchar(24) NOT NULL CHECK ("entry_type" IN ('room_charge','in_house_charge','tax','discount','adjustment')),
  "category" varchar(24) NOT NULL CHECK ("category" IN ('room','restaurant','bar','spa','laundry','minibar','transport','other','tax','discount','adjustment')),
  "description" varchar(240) NOT NULL,
  "service_date" date NOT NULL DEFAULT CURRENT_DATE,
  "quantity" numeric(12,3) NOT NULL DEFAULT 1 CHECK ("quantity" > 0),
  "unit_amount" numeric(14,2) NOT NULL CHECK ("unit_amount" >= 0),
  "amount" numeric(14,2) NOT NULL CHECK ("amount" <> 0),
  "currency_code" char(3) NOT NULL,
  "reason" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "folio_entries_folio_date_idx" ON "folio_entries" ("folio_id", "service_date", "created_at");

CREATE TABLE "folio_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "folio_id" uuid NOT NULL REFERENCES "guest_folios"("id") ON DELETE RESTRICT,
  "payment_id" uuid NOT NULL REFERENCES "payments"("id") ON DELETE RESTRICT,
  "amount" numeric(14,2) NOT NULL CHECK ("amount" > 0),
  "currency_code" char(3) NOT NULL,
  "allocated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "folio_payments_folio_payment_unique" UNIQUE ("folio_id", "payment_id")
);
CREATE INDEX "folio_payments_payment_idx" ON "folio_payments" ("payment_id");

CREATE TABLE "folio_refunds" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "folio_id" uuid NOT NULL REFERENCES "guest_folios"("id") ON DELETE RESTRICT,
  "refund_id" uuid NOT NULL REFERENCES "refunds"("id") ON DELETE RESTRICT,
  "amount" numeric(14,2) NOT NULL CHECK ("amount" > 0),
  "currency_code" char(3) NOT NULL,
  "allocated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "folio_refunds_folio_refund_unique" UNIQUE ("folio_id", "refund_id")
);
CREATE INDEX "folio_refunds_refund_idx" ON "folio_refunds" ("refund_id");

CREATE TABLE "folio_invoices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "folio_id" uuid NOT NULL UNIQUE REFERENCES "guest_folios"("id") ON DELETE RESTRICT,
  "invoice_number" varchar(40) NOT NULL UNIQUE,
  "currency_code" char(3) NOT NULL,
  "charges_total" numeric(14,2) NOT NULL CHECK ("charges_total" >= 0),
  "credits_total" numeric(14,2) NOT NULL CHECK ("credits_total" >= 0),
  "total_amount" numeric(14,2) NOT NULL,
  "amount_paid" numeric(14,2) NOT NULL CHECK ("amount_paid" >= 0),
  "refunds_total" numeric(14,2) NOT NULL CHECK ("refunds_total" >= 0),
  "balance_due" numeric(14,2) NOT NULL,
  "snapshot" jsonb NOT NULL,
  "issued_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "issued_at" timestamptz NOT NULL DEFAULT now()
);

-- A folio is created automatically with the immutable booking financial snapshot.
CREATE FUNCTION "create_guest_folio_for_booking"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "guest_folios" ("booking_id", "folio_number", "currency_code")
  VALUES (NEW."booking_id", 'F-' || upper(substr(replace(NEW."booking_id"::text, '-', ''), 1, 16)), NEW."currency_code")
  ON CONFLICT ("booking_id") DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER "booking_financials_create_folio" AFTER INSERT ON "booking_financials"
FOR EACH ROW EXECUTE FUNCTION "create_guest_folio_for_booking"();

-- Preserve the original booking price lines as folio ledger entries.
CREATE FUNCTION "copy_booking_price_line_to_folio"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_folio uuid; mapped_type varchar(24); mapped_category varchar(24); mapped_amount numeric(14,2);
BEGIN
  SELECT "id" INTO target_folio FROM "guest_folios" WHERE "booking_id" = NEW."booking_id";
  IF target_folio IS NULL THEN RETURN NEW; END IF;
  mapped_type := CASE NEW."charge_type" WHEN 'room' THEN 'room_charge' WHEN 'tax' THEN 'tax' WHEN 'discount' THEN 'discount' ELSE 'in_house_charge' END;
  mapped_category := CASE NEW."charge_type" WHEN 'room' THEN 'room' WHEN 'tax' THEN 'tax' WHEN 'discount' THEN 'discount' ELSE 'other' END;
  mapped_amount := CASE WHEN NEW."charge_type" = 'discount' THEN -abs(NEW."line_total") ELSE NEW."line_total" END;
  IF mapped_amount <> 0 THEN
    INSERT INTO "folio_entries" ("folio_id", "source_price_line_id", "entry_type", "category", "description", "service_date", "quantity", "unit_amount", "amount", "currency_code")
    VALUES (target_folio, NEW."id", mapped_type, mapped_category, NEW."description", coalesce(NEW."service_date", CURRENT_DATE), NEW."quantity", NEW."unit_amount", mapped_amount, NEW."currency_code")
    ON CONFLICT ("source_price_line_id") DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "booking_price_line_copy_to_folio" AFTER INSERT ON "booking_price_lines"
FOR EACH ROW EXECUTE FUNCTION "copy_booking_price_line_to_folio"();

CREATE FUNCTION "allocate_successful_direct_payment_to_folio"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_folio uuid;
BEGIN
  IF NEW."status" = 'successful' AND OLD."status" IS DISTINCT FROM 'successful' AND NEW."booking_group_id" IS NULL THEN
    SELECT "id" INTO target_folio FROM "guest_folios" WHERE "booking_id" = NEW."booking_id";
    IF target_folio IS NOT NULL THEN
      INSERT INTO "folio_payments" ("folio_id", "payment_id", "amount", "currency_code", "allocated_by")
      VALUES (target_folio, NEW."id", NEW."amount", NEW."currency_code", NEW."recorded_by") ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "payment_success_allocate_folio" AFTER UPDATE OF "status" ON "payments"
FOR EACH ROW EXECUTE FUNCTION "allocate_successful_direct_payment_to_folio"();

CREATE FUNCTION "allocate_successful_refund_to_folio"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allocation record; remaining numeric(14,2); cents numeric(14,2); allocated numeric(14,2); payment_total numeric(14,2);
BEGIN
  IF NEW."status" = 'succeeded' AND OLD."status" IS DISTINCT FROM 'succeeded' THEN
    SELECT coalesce(sum(fp."amount"),0) INTO payment_total FROM "folio_payments" fp WHERE fp."payment_id" = NEW."payment_id";
    remaining := NEW."amount";
    allocated := 0;
    FOR allocation IN SELECT fp."folio_id", fp."amount" FROM "folio_payments" fp WHERE fp."payment_id" = NEW."payment_id" ORDER BY fp."folio_id" LOOP
      cents := CASE WHEN allocation."folio_id" = (SELECT fp2."folio_id" FROM "folio_payments" fp2 WHERE fp2."payment_id" = NEW."payment_id" ORDER BY fp2."folio_id" DESC LIMIT 1)
        THEN remaining ELSE least(remaining, round(NEW."amount" * allocation."amount" / nullif(payment_total,0), 2)) END;
      remaining := remaining - cents;
      IF cents > 0 THEN
        INSERT INTO "folio_refunds" ("folio_id", "refund_id", "amount", "currency_code", "allocated_by")
        VALUES (allocation."folio_id", NEW."id", cents, NEW."currency_code", NEW."initiated_by") ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "refund_success_allocate_folio" AFTER UPDATE OF "status" ON "refunds"
FOR EACH ROW EXECUTE FUNCTION "allocate_successful_refund_to_folio"();

-- Backfill existing stays and their original price lines without changing booking records.
INSERT INTO "guest_folios" ("booking_id", "folio_number", "currency_code", "opened_at")
SELECT b."id", 'F-' || upper(substr(replace(b."id"::text, '-', ''), 1, 16)), bf."currency_code", b."created_at"
FROM "bookings" b JOIN "booking_financials" bf ON bf."booking_id" = b."id"
ON CONFLICT ("booking_id") DO NOTHING;
INSERT INTO "folio_entries" ("folio_id", "source_price_line_id", "entry_type", "category", "description", "service_date", "quantity", "unit_amount", "amount", "currency_code")
SELECT f."id", pl."id",
  CASE pl."charge_type" WHEN 'room' THEN 'room_charge' WHEN 'tax' THEN 'tax' WHEN 'discount' THEN 'discount' ELSE 'in_house_charge' END,
  CASE pl."charge_type" WHEN 'room' THEN 'room' WHEN 'tax' THEN 'tax' WHEN 'discount' THEN 'discount' ELSE 'other' END,
  pl."description", coalesce(pl."service_date", b."check_in"), pl."quantity", pl."unit_amount",
  CASE WHEN pl."charge_type" = 'discount' THEN -abs(pl."line_total") ELSE pl."line_total" END, pl."currency_code"
FROM "booking_price_lines" pl JOIN "guest_folios" f ON f."booking_id" = pl."booking_id" JOIN "bookings" b ON b."id" = pl."booking_id"
WHERE pl."line_total" <> 0 ON CONFLICT ("source_price_line_id") DO NOTHING;

-- Existing successful direct payments map to their booking folio. Group payments are distributed
-- by staff reconciliation in the app; the shared payment stays visible through its booking group.
INSERT INTO "folio_payments" ("folio_id", "payment_id", "amount", "currency_code")
SELECT f."id", p."id", p."amount", p."currency_code" FROM "payments" p JOIN "guest_folios" f ON f."booking_id" = p."booking_id"
WHERE p."status" = 'successful' AND p."booking_group_id" IS NULL ON CONFLICT DO NOTHING;
WITH group_allocations AS (
  SELECT p."id" AS payment_id, f."id" AS folio_id, bf."currency_code",
    CASE WHEN row_number() OVER (PARTITION BY p."id" ORDER BY b."id") = count(*) OVER (PARTITION BY p."id") THEN
      p."amount" - coalesce(sum(round(p."amount" * bf."grand_total" / nullif(totals.booking_total, 0), 2)) OVER (PARTITION BY p."id" ORDER BY b."id" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)
    ELSE round(p."amount" * bf."grand_total" / nullif(totals.booking_total, 0), 2) END AS allocated_amount
  FROM "payments" p JOIN "bookings" b ON b."booking_group_id" = p."booking_group_id"
  JOIN "guest_folios" f ON f."booking_id" = b."id" JOIN "booking_financials" bf ON bf."booking_id" = b."id"
  JOIN LATERAL (SELECT sum(bf2."grand_total") AS booking_total FROM "bookings" b2 JOIN "booking_financials" bf2 ON bf2."booking_id" = b2."id" WHERE b2."booking_group_id" = p."booking_group_id") totals ON true
  WHERE p."status" = 'successful' AND p."booking_group_id" IS NOT NULL
)
INSERT INTO "folio_payments" ("folio_id", "payment_id", "amount", "currency_code")
SELECT folio_id, payment_id, allocated_amount, currency_code FROM group_allocations WHERE allocated_amount > 0 ON CONFLICT DO NOTHING;
INSERT INTO "folio_refunds" ("folio_id", "refund_id", "amount", "currency_code")
SELECT f."id", r."id", r."amount", r."currency_code" FROM "refunds" r JOIN "payments" p ON p."id" = r."payment_id" JOIN "folio_payments" fp ON fp."payment_id" = p."id" JOIN "guest_folios" f ON f."id" = fp."folio_id"
WHERE r."status" = 'succeeded' AND p."booking_group_id" IS NULL ON CONFLICT DO NOTHING;
WITH refund_allocations AS (
  SELECT r."id" AS refund_id, fp."folio_id", r."currency_code",
    CASE WHEN row_number() OVER (PARTITION BY r."id" ORDER BY fp."folio_id") = count(*) OVER (PARTITION BY r."id") THEN
      r."amount" - coalesce(sum(round(r."amount" * fp."amount" / nullif(totals.allocated_total, 0), 2)) OVER (PARTITION BY r."id" ORDER BY fp."folio_id" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)
    ELSE round(r."amount" * fp."amount" / nullif(totals.allocated_total, 0), 2) END AS allocated_amount
  FROM "refunds" r JOIN "folio_payments" fp ON fp."payment_id" = r."payment_id"
  JOIN LATERAL (SELECT sum(fp2."amount") AS allocated_total FROM "folio_payments" fp2 WHERE fp2."payment_id" = r."payment_id") totals ON true
  WHERE r."status" = 'succeeded'
)
INSERT INTO "folio_refunds" ("folio_id", "refund_id", "amount", "currency_code")
SELECT folio_id, refund_id, allocated_amount, currency_code FROM refund_allocations WHERE allocated_amount > 0 ON CONFLICT DO NOTHING;

INSERT INTO "permissions" ("permission_key", "description") VALUES
  ('folios.read', 'View guest folios and invoices'),
  ('folios.manage', 'Post guest charges, payments, and close folios')
ON CONFLICT ("permission_key") DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."code" IN ('general_manager','receptionist','accountant') AND p."permission_key" IN ('folios.read','folios.manage')
ON CONFLICT DO NOTHING;
