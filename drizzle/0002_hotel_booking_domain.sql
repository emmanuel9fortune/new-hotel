-- Hotel and room inventory foundation. Existing room and booking IDs remain valid.
CREATE TABLE "hotels" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(160) NOT NULL,
  "slug" varchar(180) NOT NULL UNIQUE,
  "description" text NOT NULL DEFAULT '',
  "address" text NOT NULL DEFAULT '',
  "city" varchar(120) NOT NULL DEFAULT '',
  "region" varchar(120) NOT NULL DEFAULT '',
  "country" varchar(2) NOT NULL DEFAULT 'NG',
  "timezone" varchar(64) NOT NULL DEFAULT 'Africa/Lagos',
  "currency" varchar(3) NOT NULL DEFAULT 'NGN',
  "email" varchar(254),
  "phone" varchar(32),
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "hotels" ("id", "name", "slug", "address", "city", "region", "country", "timezone", "currency", "email", "phone")
VALUES ('20000000-0000-4000-8000-000000000001', 'Regal Empire Luxury Hotel', 'regal-empire-luxury-hotel', 'KM 132 Auchi-Okene Expressway', 'Auchi', 'Edo State', 'NG', 'Africa/Lagos', 'NGN', 'info@regalempire.org', '+2348163529281');

CREATE TABLE "room_types" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "hotel_id" uuid NOT NULL REFERENCES "hotels"("id") ON DELETE CASCADE,
  "legacy_room_id" uuid UNIQUE REFERENCES "rooms"("id") ON DELETE SET NULL,
  "name" varchar(120) NOT NULL,
  "slug" varchar(140) NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "max_adults" integer NOT NULL DEFAULT 2 CHECK ("max_adults" > 0),
  "max_children" integer NOT NULL DEFAULT 0 CHECK ("max_children" >= 0),
  "size_sqft" integer NOT NULL DEFAULT 0 CHECK ("size_sqft" >= 0),
  "base_rate_naira" bigint NOT NULL CHECK ("base_rate_naira" >= 0),
  "image_url" text NOT NULL DEFAULT '',
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("hotel_id", "slug")
);
INSERT INTO "room_types" ("id", "hotel_id", "legacy_room_id", "name", "slug", "description", "max_adults", "max_children", "size_sqft", "base_rate_naira", "image_url")
SELECT r."id", '20000000-0000-4000-8000-000000000001', r."id", r."name",
  trim(both '-' from regexp_replace(lower(r."name"), '[^a-z0-9]+', '-', 'g')),
  r."description", r."max_guests", 0, r."size_sqft", r."price_naira", r."image_url"
FROM "rooms" r;

CREATE TABLE "hotel_rooms" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "hotel_id" uuid NOT NULL REFERENCES "hotels"("id") ON DELETE CASCADE,
  "room_type_id" uuid NOT NULL REFERENCES "room_types"("id") ON DELETE RESTRICT,
  "room_number" varchar(32) NOT NULL,
  "floor" varchar(32),
  "status" varchar(24) NOT NULL DEFAULT 'available' CHECK ("status" IN ('available', 'out_of_service', 'maintenance')),
  "notes" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("hotel_id", "room_number")
);
CREATE INDEX "hotel_rooms_type_status_idx" ON "hotel_rooms" ("room_type_id", "status");

CREATE TABLE "guests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "first_name" varchar(100) NOT NULL,
  "last_name" varchar(100) NOT NULL DEFAULT '',
  "email" varchar(254) NOT NULL,
  "phone" varchar(32) NOT NULL,
  "notes" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "guests_email_unique" ON "guests" ("email");

ALTER TABLE "bookings" ADD COLUMN "hotel_id" uuid REFERENCES "hotels"("id");
ALTER TABLE "bookings" ADD COLUMN "room_type_id" uuid REFERENCES "room_types"("id") ON DELETE RESTRICT;
ALTER TABLE "bookings" ADD COLUMN "guest_id" uuid REFERENCES "guests"("id") ON DELETE SET NULL;
ALTER TABLE "bookings" ADD COLUMN "currency" varchar(3) NOT NULL DEFAULT 'NGN';
ALTER TABLE "bookings" ADD COLUMN "nightly_rate_naira" bigint NOT NULL DEFAULT 0;
ALTER TABLE "bookings" ADD COLUMN "quoted_total_naira" bigint NOT NULL DEFAULT 0;
ALTER TABLE "bookings" ADD COLUMN "final_total_naira" bigint;
ALTER TABLE "bookings" ADD COLUMN "checked_in_at" timestamptz;
ALTER TABLE "bookings" ADD COLUMN "checked_out_at" timestamptz;
ALTER TABLE "bookings" ADD COLUMN "cancelled_at" timestamptz;
ALTER TABLE "bookings" ADD COLUMN "cancellation_reason" text;
ALTER TABLE "bookings" ADD COLUMN "updated_at" timestamptz NOT NULL DEFAULT now();
UPDATE "bookings" b SET "hotel_id" = '20000000-0000-4000-8000-000000000001', "room_type_id" = b."room_id";
UPDATE "bookings" b SET "nightly_rate_naira" = r."price_naira", "quoted_total_naira" = b."estimated_total_naira"
FROM "rooms" r WHERE b."room_id" = r."id";
UPDATE "bookings" SET "status" = 'requested' WHERE "status" NOT IN ('requested', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show');
INSERT INTO "guests" ("first_name", "last_name", "email", "phone")
SELECT split_part(trim(b."guest_name"), ' ', 1),
  trim(substr(trim(b."guest_name"), length(split_part(trim(b."guest_name"), ' ', 1)) + 1)),
  lower(trim(b."email")), max(b."phone")
FROM "bookings" b
GROUP BY lower(trim(b."email")), trim(b."guest_name")
ON CONFLICT ("email") DO NOTHING;
UPDATE "bookings" b SET "guest_id" = g."id"
FROM "guests" g WHERE lower(trim(b."email")) = g."email";
ALTER TABLE "bookings" ALTER COLUMN "hotel_id" SET NOT NULL;
ALTER TABLE "bookings" ALTER COLUMN "room_type_id" SET NOT NULL;
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_dates_valid" CHECK ("check_out" > "check_in");
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_status_valid" CHECK ("status" IN ('requested', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show'));
CREATE INDEX "bookings_hotel_dates_idx" ON "bookings" ("hotel_id", "check_in", "check_out");
CREATE INDEX "bookings_room_type_dates_idx" ON "bookings" ("room_type_id", "check_in", "check_out");
CREATE INDEX "bookings_guest_idx" ON "bookings" ("guest_id");

CREATE TABLE "booking_rooms" (
  "booking_id" uuid NOT NULL REFERENCES "bookings"("id") ON DELETE CASCADE,
  "hotel_room_id" uuid NOT NULL REFERENCES "hotel_rooms"("id") ON DELETE RESTRICT,
  "assigned_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("booking_id", "hotel_room_id")
);
CREATE INDEX "booking_rooms_hotel_room_idx" ON "booking_rooms" ("hotel_room_id");

CREATE TABLE "room_type_rates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "room_type_id" uuid NOT NULL REFERENCES "room_types"("id") ON DELETE CASCADE,
  "name" varchar(120) NOT NULL DEFAULT 'Standard rate',
  "amount_naira" bigint NOT NULL CHECK ("amount_naira" >= 0),
  "valid_from" date NOT NULL,
  "valid_to" date NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CHECK ("valid_to" > "valid_from")
);
CREATE INDEX "room_type_rates_dates_idx" ON "room_type_rates" ("room_type_id", "valid_from", "valid_to");

CREATE TABLE "payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "amount_minor" bigint NOT NULL CHECK ("amount_minor" > 0),
  "currency" varchar(3) NOT NULL DEFAULT 'NGN',
  "status" varchar(24) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'processing', 'succeeded', 'failed', 'partially_refunded', 'refunded')),
  "method" varchar(40),
  "provider" varchar(40),
  "provider_reference" varchar(180),
  "paid_at" timestamptz,
  "refunded_at" timestamptz,
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX "payments_provider_reference_unique" ON "payments" ("provider", "provider_reference");
CREATE INDEX "payments_booking_status_idx" ON "payments" ("booking_id", "status");

CREATE TABLE "staff" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "hotel_id" uuid NOT NULL REFERENCES "hotels"("id") ON DELETE CASCADE,
  "first_name" varchar(100) NOT NULL,
  "last_name" varchar(100) NOT NULL,
  "email" varchar(254) NOT NULL,
  "phone" varchar(32),
  "password_hash" text NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "last_login_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("hotel_id", "email")
);

CREATE TABLE "roles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "hotel_id" uuid NOT NULL REFERENCES "hotels"("id") ON DELETE CASCADE,
  "name" varchar(80) NOT NULL,
  "slug" varchar(90) NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("hotel_id", "slug")
);
CREATE TABLE "permissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "key" varchar(100) NOT NULL UNIQUE,
  "description" text NOT NULL DEFAULT ''
);
CREATE TABLE "staff_roles" (
  "staff_id" uuid NOT NULL REFERENCES "staff"("id") ON DELETE CASCADE,
  "role_id" uuid NOT NULL REFERENCES "roles"("id") ON DELETE CASCADE,
  "assigned_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("staff_id", "role_id")
);
CREATE TABLE "role_permissions" (
  "role_id" uuid NOT NULL REFERENCES "roles"("id") ON DELETE CASCADE,
  "permission_id" uuid NOT NULL REFERENCES "permissions"("id") ON DELETE CASCADE,
  PRIMARY KEY ("role_id", "permission_id")
);

CREATE TABLE "booking_cancellations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "requested_by" varchar(20) NOT NULL DEFAULT 'guest' CHECK ("requested_by" IN ('guest', 'staff', 'system')),
  "reason" text NOT NULL,
  "status" varchar(24) NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested', 'approved', 'declined', 'completed')),
  "refund_amount_minor" bigint NOT NULL DEFAULT 0 CHECK ("refund_amount_minor" >= 0),
  "reviewed_by" uuid REFERENCES "staff"("id") ON DELETE SET NULL,
  "requested_at" timestamptz NOT NULL DEFAULT now(),
  "reviewed_at" timestamptz
);

CREATE TABLE "site_settings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "hotel_id" uuid NOT NULL REFERENCES "hotels"("id") ON DELETE CASCADE,
  "key" varchar(120) NOT NULL,
  "value" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("hotel_id", "key")
);

INSERT INTO "permissions" ("key", "description") VALUES
  ('bookings.read', 'View hotel reservations'),
  ('bookings.manage', 'Create and update reservations'),
  ('bookings.check_in', 'Check guests in and out'),
  ('bookings.cancel', 'Manage reservation cancellations'),
  ('payments.read', 'View payment records'),
  ('payments.manage', 'Manage payment and refund records'),
  ('rooms.manage', 'Manage room types and room inventory'),
  ('staff.manage', 'Manage staff accounts and role assignments'),
  ('settings.manage', 'Manage hotel site settings')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "roles" ("hotel_id", "name", "slug", "description") VALUES
  ('20000000-0000-4000-8000-000000000001', 'Administrator', 'administrator', 'Full access to hotel operations'),
  ('20000000-0000-4000-8000-000000000001', 'Front Desk', 'front-desk', 'Guest service and reservation operations'),
  ('20000000-0000-4000-8000-000000000001', 'Finance', 'finance', 'Payment and refund operations')
ON CONFLICT ("hotel_id", "slug") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."hotel_id" = '20000000-0000-4000-8000-000000000001'
  AND (r."slug" = 'administrator'
    OR (r."slug" = 'front-desk' AND p."key" IN ('bookings.read', 'bookings.manage', 'bookings.check_in', 'bookings.cancel', 'rooms.manage'))
    OR (r."slug" = 'finance' AND p."key" IN ('bookings.read', 'payments.read', 'payments.manage')))
ON CONFLICT DO NOTHING;
