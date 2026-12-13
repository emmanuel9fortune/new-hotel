-- Forward-only integrity rules for the single-hotel booking and finance model.

CREATE FUNCTION "prevent_hotel_profile_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The singleton hotel profile cannot be deleted';
END;
$$;
CREATE TRIGGER "hotel_profile_no_delete" BEFORE DELETE ON "hotel_profile"
FOR EACH ROW EXECUTE FUNCTION "prevent_hotel_profile_delete"();

ALTER TABLE "booking_financials"
  ADD CONSTRAINT "booking_financials_total_matches_components"
  CHECK ("discount_total" <= "room_subtotal"
    AND "grand_total" = "room_subtotal" - "discount_total" + "tax_total" + "additional_charges_total");
ALTER TABLE "booking_price_lines"
  ADD CONSTRAINT "booking_price_line_total_matches_quantity"
  CHECK ("line_total" = round("quantity" * "unit_amount", 2));

CREATE FUNCTION "assert_booking_commit_integrity"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_booking_id uuid; primary_guest_count integer; has_financials boolean;
BEGIN
  IF TG_TABLE_NAME = 'bookings' THEN
    target_booking_id := NEW."id";
  ELSIF TG_OP = 'DELETE' THEN
    target_booking_id := OLD."booking_id";
  ELSE
    target_booking_id := NEW."booking_id";
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "bookings" WHERE "id" = target_booking_id) THEN RETURN NULL; END IF;
  SELECT count(*) INTO primary_guest_count FROM "booking_guests"
    WHERE "booking_id" = target_booking_id AND "guest_role" = 'primary';
  SELECT EXISTS (SELECT 1 FROM "booking_financials" WHERE "booking_id" = target_booking_id) INTO has_financials;
  IF primary_guest_count <> 1 OR NOT has_financials THEN
    RAISE EXCEPTION 'A booking must commit with exactly one primary guest and a financial snapshot';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "bookings_require_guest_and_financials"
AFTER INSERT OR UPDATE ON "bookings" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "assert_booking_commit_integrity"();
CREATE CONSTRAINT TRIGGER "booking_guest_links_preserve_primary"
AFTER INSERT OR UPDATE OR DELETE ON "booking_guests" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "assert_booking_commit_integrity"();
CREATE CONSTRAINT TRIGGER "booking_financials_required"
AFTER INSERT OR UPDATE OR DELETE ON "booking_financials" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "assert_booking_commit_integrity"();

CREATE FUNCTION "assert_booking_financial_totals"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_booking_id uuid; financial_row "booking_financials"%ROWTYPE;
DECLARE rooms_total numeric(14,2); discounts_total numeric(14,2); taxes_total numeric(14,2); charges_total numeric(14,2);
BEGIN
  IF TG_TABLE_NAME = 'booking_financials' THEN
    target_booking_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."booking_id" ELSE NEW."booking_id" END;
  ELSE
    target_booking_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."booking_id" ELSE NEW."booking_id" END;
  END IF;
  SELECT * INTO financial_row FROM "booking_financials" WHERE "booking_id" = target_booking_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT
    COALESCE(sum("line_total") FILTER (WHERE "charge_type" = 'room'),0),
    COALESCE(sum("line_total") FILTER (WHERE "charge_type" = 'discount'),0),
    COALESCE(sum("line_total") FILTER (WHERE "charge_type" = 'tax'),0),
    COALESCE(sum("line_total") FILTER (WHERE "charge_type" IN ('fee','extra')),0)
  INTO rooms_total, discounts_total, taxes_total, charges_total
  FROM "booking_price_lines" WHERE "booking_id" = target_booking_id;
  IF rooms_total <> financial_row."room_subtotal" OR discounts_total <> financial_row."discount_total"
    OR taxes_total <> financial_row."tax_total" OR charges_total <> financial_row."additional_charges_total" THEN
    RAISE EXCEPTION 'Booking price lines do not reconcile with the financial snapshot';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "booking_financial_lines_reconcile"
AFTER INSERT OR UPDATE OR DELETE ON "booking_financials" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "assert_booking_financial_totals"();
CREATE CONSTRAINT TRIGGER "booking_price_lines_reconcile"
AFTER INSERT OR UPDATE OR DELETE ON "booking_price_lines" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION "assert_booking_financial_totals"();

CREATE FUNCTION "validate_refund_amount"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE payment_amount numeric(14,2); payment_currency char(3); existing_refunds numeric(14,2);
BEGIN
  SELECT "amount", "currency_code" INTO payment_amount, payment_currency
    FROM "payments" WHERE "id" = NEW."payment_id" FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Refund payment does not exist'; END IF;
  IF NEW."currency_code" <> payment_currency THEN RAISE EXCEPTION 'Refund currency must match its payment'; END IF;
  SELECT COALESCE(sum("amount"),0) INTO existing_refunds FROM "refunds"
    WHERE "payment_id" = NEW."payment_id" AND "status" <> 'failed'
      AND (TG_OP = 'INSERT' OR "id" <> NEW."id");
  IF NEW."status" <> 'failed' AND existing_refunds + NEW."amount" > payment_amount THEN
    RAISE EXCEPTION 'Refund total cannot exceed the original payment amount';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "refund_amount_within_payment" BEFORE INSERT OR UPDATE ON "refunds"
FOR EACH ROW EXECUTE FUNCTION "validate_refund_amount"();

CREATE FUNCTION "refresh_payment_refund_status"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_payment_id uuid; paid_amount numeric(14,2); refunded_amount numeric(14,2);
BEGIN
  target_payment_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."payment_id" ELSE NEW."payment_id" END;
  SELECT "amount" INTO paid_amount FROM "payments" WHERE "id" = target_payment_id FOR UPDATE;
  SELECT COALESCE(sum("amount"),0) INTO refunded_amount FROM "refunds"
    WHERE "payment_id" = target_payment_id AND "status" = 'succeeded';
  IF refunded_amount > 0 THEN
    UPDATE "payments" SET "status" = CASE WHEN refunded_amount >= paid_amount THEN 'refunded' ELSE 'partially_refunded' END,
      "updated_at" = now() WHERE "id" = target_payment_id AND "status" IN ('successful','partially_refunded','refunded');
  ELSE
    UPDATE "payments" SET "status" = 'successful', "updated_at" = now()
      WHERE "id" = target_payment_id AND "status" IN ('partially_refunded','refunded');
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER "refund_updates_payment_status" AFTER INSERT OR UPDATE OR DELETE ON "refunds"
FOR EACH ROW EXECUTE FUNCTION "refresh_payment_refund_status"();
