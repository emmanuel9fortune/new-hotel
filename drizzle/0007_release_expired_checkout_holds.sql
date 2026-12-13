-- Extend explicit hold cleanup to multi-room website checkouts. Safe to run repeatedly.
CREATE OR REPLACE FUNCTION "release_expired_booking_holds"(p_as_of timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE released_count integer;
BEGIN
  UPDATE "booking_rooms" br SET "allocation_status" = 'released', "released_at" = p_as_of
  FROM "bookings" b
  WHERE br."booking_id" = b."id" AND br."allocation_status" = 'held'
    AND b."status" IN ('hold','pending_payment') AND b."hold_expires_at" <= p_as_of;
  GET DIAGNOSTICS released_count = ROW_COUNT;
  UPDATE "booking_groups" SET "status" = 'expired', "updated_at" = p_as_of
  WHERE "status" = 'pending_payment' AND "hold_expires_at" <= p_as_of;
  UPDATE "bookings" SET "status" = 'expired', "updated_at" = p_as_of
  WHERE "booking_group_id" IS NULL AND "status" IN ('hold','pending_payment') AND "hold_expires_at" <= p_as_of;
  RETURN released_count;
END;
$$;
