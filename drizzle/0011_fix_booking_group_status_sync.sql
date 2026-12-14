-- Booking group status changes must use the group's own id when syncing child bookings.
CREATE OR REPLACE FUNCTION "sync_booking_group_checkout_status"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" IN ('confirmed','checked_in','checked_out','cancelled','expired','no_show') THEN
    UPDATE "bookings" SET "status" = NEW."status", "updated_at" = NEW."updated_at"
      WHERE "booking_group_id" = NEW."id" AND "status" IN ('pending_payment','hold','confirmed','checked_in');
  END IF;
  RETURN NEW;
END;
$$;
