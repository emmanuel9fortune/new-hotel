-- Forward migration from 0002. Keep this file immutable after it is applied.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- One profile row; settings stay global and intentionally have no profile FK.
CREATE TABLE "hotel_profile" (
  "id" smallint PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
  "name" varchar(160) NOT NULL,
  "slug" varchar(180) NOT NULL UNIQUE,
  "description" text NOT NULL DEFAULT '',
  "address_line_1" varchar(200) NOT NULL,
  "address_line_2" varchar(200),
  "city" varchar(120) NOT NULL,
  "region" varchar(120) NOT NULL,
  "postal_code" varchar(20),
  "country_code" char(2) NOT NULL,
  "timezone" varchar(64) NOT NULL,
  "currency_code" char(3) NOT NULL,
  "email" varchar(254),
  "phone" varchar(32),
  "website_url" text,
  "logo_url" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CHECK (char_length("country_code") = 2),
  CHECK (char_length("currency_code") = 3)
);
INSERT INTO "hotel_profile" ("id", "name", "slug", "description", "address_line_1", "city", "region", "country_code", "timezone", "currency_code", "email", "phone", "website_url", "logo_url")
SELECT 1, "name", "slug", "description", COALESCE(NULLIF("address", ''), 'KM 132 Auchi-Okene Expressway'), COALESCE(NULLIF("city", ''), 'Auchi'), COALESCE(NULLIF("region", ''), 'Edo State'), COALESCE("country", 'NG'), COALESCE("timezone", 'Africa/Lagos'), COALESCE("currency", 'NGN'), "email", "phone", 'https://regalempireluxuryhotel.com', 'https://regalempireluxuryhotel.com/wp-content/uploads/2026/05/regalempirelogo_nobg-255x255.webp'
FROM "hotels" WHERE "slug" = 'regal-empire-luxury-hotel'
ON CONFLICT ("id") DO NOTHING;
INSERT INTO "hotel_profile" ("id", "name", "slug", "address_line_1", "city", "region", "country_code", "timezone", "currency_code")
SELECT 1, 'Regal Empire Luxury Hotel', 'regal-empire-luxury-hotel', 'KM 132 Auchi-Okene Expressway', 'Auchi', 'Edo State', 'NG', 'Africa/Lagos', 'NGN'
WHERE NOT EXISTS (SELECT 1 FROM "hotel_profile");

ALTER TABLE "rooms" RENAME TO "legacy_room_catalog_stage";
ALTER TABLE "room_types" DROP CONSTRAINT "room_types_hotel_id_slug_key";
ALTER TABLE "room_types" DROP CONSTRAINT "room_types_legacy_room_id_fkey";
ALTER TABLE "room_types" ALTER COLUMN "base_rate_naira" TYPE numeric(14,2) USING "base_rate_naira"::numeric(14,2);
ALTER TABLE "room_types" RENAME COLUMN "base_rate_naira" TO "default_nightly_rate";
ALTER TABLE "room_types" ALTER COLUMN "max_adults" TYPE smallint USING "max_adults"::smallint;
ALTER TABLE "room_types" ALTER COLUMN "max_children" TYPE smallint USING "max_children"::smallint;
ALTER TABLE "room_types" ADD COLUMN "max_occupancy" smallint NOT NULL DEFAULT 2;
UPDATE "room_types" SET "max_occupancy" = GREATEST("max_adults" + "max_children", "max_adults");
ALTER TABLE "room_types" ADD COLUMN "currency_code" char(3) NOT NULL DEFAULT 'NGN';
ALTER TABLE "room_types" ADD COLUMN "gallery_images" jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE "room_types" ADD COLUMN "is_bookable" boolean NOT NULL DEFAULT true;
ALTER TABLE "room_types" ADD CONSTRAINT "room_types_capacity_valid" CHECK ("max_adults" > 0 AND "max_children" >= 0 AND "max_occupancy" >= "max_adults" AND "default_nightly_rate" >= 0);
ALTER TABLE "room_types" ADD CONSTRAINT "room_types_slug_unique" UNIQUE ("slug");
ALTER TABLE "room_types" ADD CONSTRAINT "room_types_name_unique" UNIQUE ("name");
ALTER TABLE "room_types" DROP COLUMN "hotel_id" CASCADE;
ALTER TABLE "room_types" DROP COLUMN "legacy_room_id";
ALTER TABLE "room_types" ALTER COLUMN "size_sqft" DROP DEFAULT;

CREATE TABLE "rooms" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "room_type_id" uuid NOT NULL REFERENCES "room_types"("id") ON DELETE RESTRICT,
  "room_number" varchar(32) NOT NULL UNIQUE,
  "floor" varchar(32),
  "operational_status" varchar(24) NOT NULL DEFAULT 'operational' CHECK ("operational_status" IN ('operational','out_of_service','maintenance')),
  "housekeeping_status" varchar(24) NOT NULL DEFAULT 'dirty' CHECK ("housekeeping_status" IN ('clean','dirty','in_progress','inspected')),
  "notes" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "rooms_type_operational_housekeeping_idx" ON "rooms" ("room_type_id", "operational_status", "housekeeping_status");
INSERT INTO "rooms" ("id", "room_type_id", "room_number", "floor", "operational_status", "housekeeping_status", "notes", "created_at", "updated_at")
SELECT "id", "room_type_id", "room_number", "floor", CASE "status" WHEN 'maintenance' THEN 'maintenance' WHEN 'out_of_service' THEN 'out_of_service' ELSE 'operational' END, 'dirty', "notes", "created_at", "updated_at"
FROM "hotel_rooms";

CREATE TABLE "room_type_beds" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "room_type_id" uuid NOT NULL REFERENCES "room_types"("id") ON DELETE CASCADE,
  "bed_type" varchar(32) NOT NULL,
  "quantity" smallint NOT NULL CHECK ("quantity" > 0),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("room_type_id", "bed_type")
);
CREATE TABLE "amenities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(100) NOT NULL UNIQUE,
  "category" varchar(60) NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "icon_key" varchar(80),
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE "room_type_amenities" (
  "room_type_id" uuid NOT NULL REFERENCES "room_types"("id") ON DELETE CASCADE,
  "amenity_id" uuid NOT NULL REFERENCES "amenities"("id") ON DELETE RESTRICT,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("room_type_id", "amenity_id")
);
CREATE TABLE "room_amenities" (
  "room_id" uuid NOT NULL REFERENCES "rooms"("id") ON DELETE CASCADE,
  "amenity_id" uuid NOT NULL REFERENCES "amenities"("id") ON DELETE RESTRICT,
  "state" varchar(16) NOT NULL CHECK ("state" IN ('included','excluded')),
  "notes" text,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("room_id", "amenity_id")
);

CREATE TABLE "users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" varchar(254) NOT NULL,
  "email_normalized" varchar(254) NOT NULL UNIQUE,
  "password_hash" text NOT NULL,
  "account_status" varchar(16) NOT NULL DEFAULT 'invited' CHECK ("account_status" IN ('invited','active','locked','suspended','disabled')),
  "email_verified_at" timestamptz,
  "password_changed_at" timestamptz,
  "failed_login_count" smallint NOT NULL DEFAULT 0 CHECK ("failed_login_count" >= 0),
  "locked_until" timestamptz,
  "mfa_enabled" boolean NOT NULL DEFAULT false,
  "mfa_secret_encrypted" text,
  "last_login_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "users" ("id", "email", "email_normalized", "password_hash", "account_status", "last_login_at", "created_at", "updated_at")
SELECT s."id", s."email", lower(trim(s."email")), s."password_hash", CASE WHEN s."is_active" THEN 'active' ELSE 'disabled' END, s."last_login_at", s."created_at", s."updated_at" FROM "staff" s
ON CONFLICT ("email_normalized") DO NOTHING;

CREATE TABLE "hotel_media" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "hotel_profile_id" smallint NOT NULL DEFAULT 1 REFERENCES "hotel_profile"("id") ON DELETE CASCADE,
  "media_type" varchar(24) NOT NULL CHECK ("media_type" IN ('hero','gallery')),
  "url" text NOT NULL,
  "alt_text" text NOT NULL DEFAULT '',
  "sort_order" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "hotel_media_type_active_order_idx" ON "hotel_media" ("media_type", "is_active", "sort_order");
ALTER TABLE "site_settings" RENAME TO "legacy_site_settings";
CREATE TABLE "site_settings" (
  "key" varchar(120) PRIMARY KEY,
  "value" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "site_settings" ("key", "value", "updated_at") SELECT "key", "value", "updated_at" FROM "legacy_site_settings" ON CONFLICT ("key") DO NOTHING;

CREATE TABLE "rate_plans" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" varchar(40) NOT NULL UNIQUE,
  "name" varchar(100) NOT NULL,
  "cancellation_terms" text NOT NULL DEFAULT '',
  "is_refundable" boolean NOT NULL DEFAULT false,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "rate_plans" ("code", "name", "cancellation_terms", "is_refundable") VALUES ('standard','Standard','Cancellation terms are subject to the hotel policy.',false);
ALTER TABLE "room_type_rates" ADD COLUMN "rate_plan_id" uuid REFERENCES "rate_plans"("id") ON DELETE RESTRICT;
UPDATE "room_type_rates" SET "rate_plan_id" = (SELECT "id" FROM "rate_plans" WHERE "code" = 'standard');
ALTER TABLE "room_type_rates" ALTER COLUMN "rate_plan_id" SET NOT NULL;
ALTER TABLE "room_type_rates" ALTER COLUMN "amount_naira" TYPE numeric(14,2) USING "amount_naira"::numeric(14,2);
ALTER TABLE "room_type_rates" RENAME COLUMN "amount_naira" TO "nightly_rate";
ALTER TABLE "room_type_rates" ADD COLUMN "currency_code" char(3) NOT NULL DEFAULT 'NGN';
ALTER TABLE "room_type_rates" DROP CONSTRAINT "room_type_rates_room_type_id_fkey";
ALTER TABLE "room_type_rates" ADD CONSTRAINT "room_rates_room_type_fk" FOREIGN KEY ("room_type_id") REFERENCES "room_types"("id") ON DELETE RESTRICT;
DROP INDEX "room_type_rates_dates_idx";
ALTER TABLE "room_type_rates" RENAME TO "room_rates";
ALTER TABLE "room_rates" ADD CONSTRAINT "room_rates_amount_valid" CHECK ("nightly_rate" >= 0);
ALTER TABLE "room_rates" ADD CONSTRAINT "room_rates_dates_valid" CHECK ("valid_to" > "valid_from");
ALTER TABLE "room_rates" ADD CONSTRAINT "room_rates_no_overlapping_periods" EXCLUDE USING gist ("room_type_id" WITH =, "rate_plan_id" WITH =, daterange("valid_from", "valid_to", '[)') WITH &&) WHERE ("is_active");
CREATE INDEX "room_rates_type_plan_dates_idx" ON "room_rates" ("room_type_id", "rate_plan_id", "valid_from", "valid_to");

DROP INDEX "guests_email_unique";
ALTER TABLE "guests" ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE "guests" ALTER COLUMN "phone" DROP NOT NULL;
ALTER TABLE "guests" ADD COLUMN "date_of_birth" date;
CREATE INDEX "guests_email_idx" ON "guests" (lower("email")) WHERE "email" IS NOT NULL;
CREATE INDEX "guests_phone_idx" ON "guests" ("phone") WHERE "phone" IS NOT NULL;
CREATE TABLE "guest_addresses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "guest_id" uuid NOT NULL REFERENCES "guests"("id") ON DELETE CASCADE,
  "address_type" varchar(24) NOT NULL DEFAULT 'home',
  "line_1" varchar(200) NOT NULL,
  "line_2" varchar(200),
  "city" varchar(120) NOT NULL,
  "region" varchar(120),
  "postal_code" varchar(20),
  "country_code" char(2) NOT NULL,
  "is_default" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "guest_addresses_guest_idx" ON "guest_addresses" ("guest_id");
CREATE UNIQUE INDEX "guest_addresses_one_default_idx" ON "guest_addresses" ("guest_id") WHERE "is_default";

CREATE TABLE "payment_gateway_configs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "provider_code" varchar(24) NOT NULL CHECK ("provider_code" IN ('paystack','flutterwave','globalpay','monnify')),
  "environment" varchar(8) NOT NULL CHECK ("environment" IN ('test','live')),
  "is_enabled" boolean NOT NULL DEFAULT false,
  "display_order" smallint NOT NULL DEFAULT 100,
  "public_key" text,
  "secret_key_ciphertext" text,
  "secret_key_nonce" text,
  "webhook_secret_ciphertext" text,
  "webhook_secret_nonce" text,
  "encryption_key_version" smallint NOT NULL DEFAULT 1 CHECK ("encryption_key_version" > 0),
  "credential_status" varchar(16) NOT NULL DEFAULT 'unconfigured' CHECK ("credential_status" IN ('unconfigured','unchecked','valid','invalid')),
  "last_validated_at" timestamptz,
  "configured_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("provider_code", "environment"),
  CHECK (NOT "is_enabled" OR ("secret_key_ciphertext" IS NOT NULL AND "secret_key_nonce" IS NOT NULL))
);

ALTER TABLE "staff" ADD COLUMN "user_id" uuid;
UPDATE "staff" s SET "user_id" = u."id" FROM "users" u WHERE lower(trim(s."email")) = u."email_normalized";
ALTER TABLE "staff" ALTER COLUMN "user_id" SET NOT NULL;
ALTER TABLE "staff" ADD CONSTRAINT "staff_user_id_unique" UNIQUE ("user_id");
ALTER TABLE "staff" ADD CONSTRAINT "staff_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT;
ALTER TABLE "staff" DROP COLUMN "email";
ALTER TABLE "staff" DROP COLUMN "phone";
ALTER TABLE "staff" DROP COLUMN "password_hash";
ALTER TABLE "staff" DROP COLUMN "is_active";
ALTER TABLE "staff" DROP COLUMN "last_login_at";
ALTER TABLE "staff" ADD COLUMN "employee_number" varchar(32);
ALTER TABLE "staff" ADD CONSTRAINT "staff_employee_number_unique" UNIQUE ("employee_number");
ALTER TABLE "staff" ADD COLUMN "job_title" varchar(100);
ALTER TABLE "staff" ADD COLUMN "department" varchar(80);
ALTER TABLE "staff" ADD COLUMN "employment_status" varchar(16) NOT NULL DEFAULT 'active' CHECK ("employment_status" IN ('active','on_leave','terminated'));
ALTER TABLE "staff" ADD COLUMN "hired_at" date;

ALTER TABLE "roles" DROP CONSTRAINT "roles_hotel_id_slug_key";
ALTER TABLE "roles" DROP COLUMN "hotel_id" CASCADE;
ALTER TABLE "roles" RENAME COLUMN "slug" TO "code";
ALTER TABLE "roles" ADD CONSTRAINT "roles_code_unique" UNIQUE ("code");
UPDATE "roles" SET "name" = 'General Manager', "code" = 'general_manager' WHERE "code" = 'administrator';
ALTER TABLE "permissions" RENAME COLUMN "key" TO "permission_key";
CREATE TABLE "role_permissions_new" (
  "role_id" uuid NOT NULL REFERENCES "roles"("id") ON DELETE CASCADE,
  "permission_id" uuid NOT NULL REFERENCES "permissions"("id") ON DELETE RESTRICT,
  PRIMARY KEY ("role_id", "permission_id")
);
CREATE TABLE "user_roles" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role_id" uuid NOT NULL REFERENCES "roles"("id") ON DELETE RESTRICT,
  "granted_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "granted_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz,
  PRIMARY KEY ("user_id", "role_id")
);
CREATE INDEX "user_roles_role_idx" ON "user_roles" ("role_id", "user_id");
INSERT INTO "user_roles" ("user_id", "role_id", "granted_at")
SELECT s."user_id", sr."role_id", sr."assigned_at" FROM "staff_roles" sr JOIN "staff" s ON s."id" = sr."staff_id"
ON CONFLICT DO NOTHING;
DROP TABLE "staff_roles";
DROP TABLE "role_permissions";
ALTER TABLE "role_permissions_new" RENAME TO "role_permissions";

INSERT INTO "permissions" ("permission_key", "description") VALUES
  ('bookings.read', 'View reservations'),
  ('bookings.manage', 'Create and update reservations'),
  ('bookings.check_in', 'Check guests in and out'),
  ('bookings.cancel', 'Manage reservation cancellations'),
  ('guests.read', 'View guest records'),
  ('guests.manage', 'Create and update guest records'),
  ('rooms.read', 'View room types and inventory'),
  ('rooms.manage', 'Manage room types, rates, amenities, and rooms'),
  ('housekeeping.read', 'View housekeeping tasks'),
  ('housekeeping.manage', 'Assign and complete housekeeping tasks'),
  ('maintenance.read', 'View maintenance requests'),
  ('maintenance.manage', 'Manage maintenance requests'),
  ('payments.read', 'View payment and refund records'),
  ('payments.manage', 'Record payments and manage refunds'),
  ('gateways.manage', 'Enable payment gateways and rotate credentials'),
  ('staff.manage', 'Manage staff accounts and role assignments'),
  ('settings.manage', 'Manage hotel profile and site settings')
ON CONFLICT ("permission_key") DO NOTHING;
INSERT INTO "roles" ("name", "code", "description") VALUES
  ('Receptionist', 'receptionist', 'Front desk and guest reservation operations'),
  ('Accountant', 'accountant', 'Payment and financial operations'),
  ('Housekeeping', 'housekeeping', 'Housekeeping task operations'),
  ('Maintenance', 'maintenance', 'Maintenance request operations')
ON CONFLICT ("code") DO NOTHING;
DELETE FROM "role_permissions";
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE (r."code" = 'general_manager' AND p."permission_key" IN ('bookings.read','bookings.manage','bookings.check_in','bookings.cancel','guests.read','guests.manage','rooms.read','rooms.manage','housekeeping.read','housekeeping.manage','maintenance.read','maintenance.manage','payments.read','payments.manage','staff.manage','settings.manage'))
   OR (r."code" = 'receptionist' AND p."permission_key" IN ('bookings.read','bookings.manage','bookings.check_in','bookings.cancel','guests.read','guests.manage','rooms.read'))
   OR (r."code" = 'accountant' AND p."permission_key" IN ('bookings.read','payments.read','payments.manage'))
   OR (r."code" = 'housekeeping' AND p."permission_key" IN ('housekeeping.read','housekeeping.manage','rooms.read'))
   OR (r."code" = 'maintenance' AND p."permission_key" IN ('maintenance.read','maintenance.manage','rooms.read'))
ON CONFLICT DO NOTHING;
CREATE TABLE "super_administrator" (
  "slot" smallint PRIMARY KEY DEFAULT 1 CHECK ("slot" = 1),
  "staff_id" uuid NOT NULL UNIQUE REFERENCES "staff"("id") ON DELETE RESTRICT,
  "appointed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "appointed_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE "auth_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "refresh_token_hash" text NOT NULL UNIQUE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL,
  "last_used_at" timestamptz,
  "revoked_at" timestamptz,
  "rotated_to_session_id" uuid REFERENCES "auth_sessions"("id") ON DELETE SET NULL,
  "ip_address" inet,
  "user_agent" text,
  CHECK ("expires_at" > "created_at")
);
CREATE INDEX "auth_sessions_user_expiry_idx" ON "auth_sessions" ("user_id", "expires_at");
CREATE TABLE "password_reset_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL UNIQUE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL,
  "used_at" timestamptz,
  "requested_ip" inet,
  CHECK ("expires_at" > "created_at")
);
CREATE INDEX "password_reset_user_expiry_idx" ON "password_reset_tokens" ("user_id", "expires_at");

-- Stage existing dependent records, then replace booking links without losing history.
ALTER TABLE "booking_rooms" RENAME TO "legacy_booking_room_assignments";
ALTER TABLE "booking_cancellations" RENAME TO "legacy_booking_cancellations";
ALTER TABLE "payments" RENAME TO "legacy_payments";
ALTER TABLE "bookings" RENAME TO "legacy_bookings";
CREATE TABLE "bookings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_reference" varchar(24) NOT NULL UNIQUE,
  "room_type_id" uuid NOT NULL REFERENCES "room_types"("id") ON DELETE RESTRICT,
  "guest_name" varchar(160) NOT NULL,
  "email" varchar(254) NOT NULL,
  "phone" varchar(32) NOT NULL,
  "check_in" date NOT NULL,
  "check_out" date NOT NULL,
  "room_count" smallint NOT NULL DEFAULT 1 CHECK ("room_count" > 0),
  "adult_count" smallint NOT NULL DEFAULT 1 CHECK ("adult_count" > 0),
  "child_count" smallint NOT NULL DEFAULT 0 CHECK ("child_count" >= 0),
  "source" varchar(24) NOT NULL DEFAULT 'website' CHECK ("source" IN ('website','walk_in','phone','staff','other')),
  "status" varchar(24) NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested','hold','pending_payment','confirmed','checked_in','checked_out','cancelled','expired','no_show')),
  "special_requests" text,
  "hold_expires_at" timestamptz,
  "checked_in_at" timestamptz,
  "checked_out_at" timestamptz,
  "cancelled_at" timestamptz,
  "cancellation_reason" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CHECK ("check_out" > "check_in"),
  CHECK (("status" IN ('hold','pending_payment') AND "hold_expires_at" IS NOT NULL) OR "status" NOT IN ('hold','pending_payment'))
);
INSERT INTO "bookings" ("id", "booking_reference", "room_type_id", "guest_name", "email", "phone", "check_in", "check_out", "room_count", "adult_count", "child_count", "source", "status", "checked_in_at", "checked_out_at", "cancelled_at", "cancellation_reason", "created_at", "updated_at")
SELECT b."id", 'RE-' || upper(substr(replace(b."id"::text,'-',''),1,16)), b."room_type_id", b."guest_name", b."email", b."phone", b."check_in", b."check_out", b."room_count", b."adults", b."children", 'website',
  CASE b."status" WHEN 'requested' THEN 'requested' WHEN 'confirmed' THEN 'confirmed' WHEN 'checked_in' THEN 'checked_in' WHEN 'checked_out' THEN 'checked_out' WHEN 'cancelled' THEN 'cancelled' WHEN 'no_show' THEN 'no_show' ELSE 'requested' END,
  b."checked_in_at", b."checked_out_at", b."cancelled_at", b."cancellation_reason", b."created_at", b."updated_at"
FROM "legacy_bookings" b;
CREATE INDEX "bookings_status_dates_idx" ON "bookings" ("status", "check_in", "check_out");
CREATE INDEX "bookings_created_at_idx" ON "bookings" ("created_at");

CREATE TABLE "booking_guests" (
  "booking_id" uuid NOT NULL REFERENCES "bookings"("id") ON DELETE CASCADE,
  "guest_id" uuid NOT NULL REFERENCES "guests"("id") ON DELETE RESTRICT,
  "guest_role" varchar(20) NOT NULL CHECK ("guest_role" IN ('primary','adult','child')),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("booking_id", "guest_id")
);
CREATE INDEX "booking_guests_guest_idx" ON "booking_guests" ("guest_id", "booking_id");
INSERT INTO "booking_guests" ("booking_id", "guest_id", "guest_role")
SELECT "id", "guest_id", 'primary' FROM "legacy_bookings" WHERE "guest_id" IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE TABLE "booking_rooms" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "room_id" uuid NOT NULL REFERENCES "rooms"("id") ON DELETE RESTRICT,
  "check_in" date NOT NULL,
  "check_out" date NOT NULL,
  "allocation_status" varchar(16) NOT NULL CHECK ("allocation_status" IN ('held','confirmed','checked_in','released')),
  "assigned_at" timestamptz NOT NULL DEFAULT now(),
  "released_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CHECK ("check_out" > "check_in"),
  UNIQUE ("booking_id", "room_id")
);
INSERT INTO "booking_rooms" ("booking_id", "room_id", "check_in", "check_out", "allocation_status", "assigned_at", "released_at")
SELECT old."booking_id", old."hotel_room_id", b."check_in", b."check_out",
  CASE b."status" WHEN 'confirmed' THEN 'confirmed' WHEN 'checked_in' THEN 'checked_in' ELSE 'released' END,
  old."assigned_at", CASE WHEN b."status" IN ('confirmed','checked_in') THEN NULL ELSE now() END
FROM "legacy_booking_room_assignments" old JOIN "bookings" b ON b."id" = old."booking_id";
ALTER TABLE "booking_rooms" ADD CONSTRAINT "booking_rooms_no_overlapping_active_stays" EXCLUDE USING gist ("room_id" WITH =, daterange("check_in", "check_out", '[)') WITH &&) WHERE ("allocation_status" IN ('held','confirmed','checked_in'));
CREATE INDEX "booking_rooms_booking_idx" ON "booking_rooms" ("booking_id");
CREATE INDEX "booking_rooms_room_dates_idx" ON "booking_rooms" ("room_id", "check_in", "check_out");

CREATE TABLE "booking_financials" (
  "booking_id" uuid PRIMARY KEY REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "currency_code" char(3) NOT NULL,
  "room_subtotal" numeric(14,2) NOT NULL CHECK ("room_subtotal" >= 0),
  "discount_total" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("discount_total" >= 0),
  "tax_total" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("tax_total" >= 0),
  "additional_charges_total" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("additional_charges_total" >= 0),
  "grand_total" numeric(14,2) NOT NULL CHECK ("grand_total" >= 0),
  "is_finalized" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE "booking_price_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "booking_room_id" uuid REFERENCES "booking_rooms"("id") ON DELETE RESTRICT,
  "charge_type" varchar(20) NOT NULL CHECK ("charge_type" IN ('room','tax','discount','fee','extra')),
  "description" varchar(180) NOT NULL,
  "service_date" date,
  "quantity" numeric(12,3) NOT NULL DEFAULT 1 CHECK ("quantity" > 0),
  "unit_amount" numeric(14,2) NOT NULL CHECK ("unit_amount" >= 0),
  "line_total" numeric(14,2) NOT NULL CHECK ("line_total" >= 0),
  "currency_code" char(3) NOT NULL,
  "tax_rate" numeric(7,4),
  "source_room_rate_id" uuid REFERENCES "room_rates"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "booking_price_lines_booking_idx" ON "booking_price_lines" ("booking_id");
CREATE INDEX "booking_price_lines_room_date_idx" ON "booking_price_lines" ("booking_room_id", "service_date");
INSERT INTO "booking_financials" ("booking_id", "currency_code", "room_subtotal", "grand_total", "is_finalized")
SELECT b."id", 'NGN', GREATEST(COALESCE(NULLIF(b."quoted_total_naira",0), b."estimated_total_naira"),0)::numeric(14,2),
  GREATEST(COALESCE(NULLIF(b."quoted_total_naira",0), b."estimated_total_naira"),0)::numeric(14,2), b."status" IN ('confirmed','checked_in','checked_out')
FROM "legacy_bookings" b;
INSERT INTO "booking_price_lines" ("booking_id", "charge_type", "description", "service_date", "quantity", "unit_amount", "line_total", "currency_code")
SELECT b."id", 'room', 'Imported legacy estimate (original price breakdown unavailable)', NULL, 1,
  GREATEST(COALESCE(NULLIF(b."quoted_total_naira",0), b."estimated_total_naira"),0)::numeric(14,2),
  GREATEST(COALESCE(NULLIF(b."quoted_total_naira",0), b."estimated_total_naira"),0)::numeric(14,2), 'NGN'
FROM "legacy_bookings" b
;

CREATE TABLE "payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "payment_reference" varchar(40) NOT NULL UNIQUE,
  "gateway_config_id" uuid REFERENCES "payment_gateway_configs"("id") ON DELETE RESTRICT,
  "provider_code" varchar(24),
  "amount" numeric(14,2) NOT NULL CHECK ("amount" > 0),
  "currency_code" char(3) NOT NULL DEFAULT 'NGN',
  "method" varchar(24) NOT NULL DEFAULT 'other' CHECK ("method" IN ('cash','bank_transfer','card','other')),
  "status" varchar(24) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','successful','failed','voided','partially_refunded','refunded')),
  "recorded_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "received_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "payments_booking_status_created_idx" ON "payments" ("booking_id", "status", "created_at");

CREATE TABLE "refunds" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL REFERENCES "payments"("id") ON DELETE RESTRICT,
  "refund_reference" varchar(40) NOT NULL UNIQUE,
  "idempotency_key" varchar(180) NOT NULL UNIQUE,
  "amount" numeric(14,2) NOT NULL CHECK ("amount" > 0),
  "currency_code" char(3) NOT NULL,
  "reason" text NOT NULL,
  "status" varchar(16) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','succeeded','failed')),
  "provider_reference" varchar(180),
  "initiated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "completed_at" timestamptz
);
CREATE UNIQUE INDEX "refund_provider_reference_unique" ON "refunds" ("provider_reference") WHERE "provider_reference" IS NOT NULL;

CREATE TABLE "payment_transactions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL REFERENCES "payments"("id") ON DELETE RESTRICT,
  "refund_id" uuid REFERENCES "refunds"("id") ON DELETE RESTRICT,
  "gateway_config_id" uuid REFERENCES "payment_gateway_configs"("id") ON DELETE RESTRICT,
  "transaction_type" varchar(16) NOT NULL CHECK ("transaction_type" IN ('authorize','capture','charge','void','refund')),
  "status" varchar(16) NOT NULL CHECK ("status" IN ('pending','succeeded','failed')),
  "provider_transaction_reference" varchar(180),
  "idempotency_key" varchar(180) NOT NULL UNIQUE,
  "amount" numeric(14,2) NOT NULL CHECK ("amount" > 0),
  "currency_code" char(3) NOT NULL,
  "request_metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "response_metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "processed_at" timestamptz
);
CREATE UNIQUE INDEX "payment_transaction_gateway_ref_unique" ON "payment_transactions" ("gateway_config_id", "provider_transaction_reference") WHERE "provider_transaction_reference" IS NOT NULL;
CREATE INDEX "payment_transactions_payment_created_idx" ON "payment_transactions" ("payment_id", "created_at");
CREATE TABLE "payment_webhook_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "gateway_config_id" uuid NOT NULL REFERENCES "payment_gateway_configs"("id") ON DELETE RESTRICT,
  "provider_event_id" varchar(180) NOT NULL,
  "signature_verified" boolean NOT NULL DEFAULT false,
  "payload_hash" char(64) NOT NULL,
  "payload" jsonb NOT NULL,
  "processing_status" varchar(16) NOT NULL DEFAULT 'received' CHECK ("processing_status" IN ('received','processed','failed')),
  "received_at" timestamptz NOT NULL DEFAULT now(),
  "processed_at" timestamptz,
  "linked_transaction_id" uuid REFERENCES "payment_transactions"("id") ON DELETE SET NULL,
  "error_summary" text,
  UNIQUE ("gateway_config_id", "provider_event_id")
);
CREATE INDEX "payment_webhook_status_received_idx" ON "payment_webhook_events" ("processing_status", "received_at");

INSERT INTO "payments" ("id", "booking_id", "payment_reference", "provider_code", "amount", "currency_code", "method", "status", "received_at", "created_at", "updated_at")
SELECT p."id", p."booking_id", 'PAY-' || upper(substr(replace(p."id"::text,'-',''),1,16)), p."provider", p."amount_minor"::numeric / 100, p."currency", COALESCE(p."method",'other'),
  CASE p."status" WHEN 'succeeded' THEN 'successful' WHEN 'processing' THEN 'pending' ELSE p."status" END, p."paid_at", p."created_at", p."updated_at"
FROM "legacy_payments" p JOIN "bookings" b ON b."id" = p."booking_id";
INSERT INTO "payment_transactions" ("payment_id", "gateway_config_id", "transaction_type", "status", "provider_transaction_reference", "idempotency_key", "amount", "currency_code", "request_metadata", "response_metadata", "created_at", "processed_at")
SELECT p."id", NULL, 'charge', CASE p."status" WHEN 'succeeded' THEN 'succeeded' WHEN 'failed' THEN 'failed' ELSE 'pending' END,
  p."provider_reference", 'legacy-' || replace(p."id"::text,'-',''), p."amount_minor"::numeric / 100, p."currency", '{}'::jsonb, COALESCE(p."metadata",'{}'::jsonb), p."created_at", p."paid_at"
FROM "legacy_payments" p JOIN "bookings" b ON b."id" = p."booking_id";
INSERT INTO "refunds" ("payment_id", "refund_reference", "idempotency_key", "amount", "currency_code", "reason", "status", "created_at", "completed_at")
SELECT p."id", 'REF-' || upper(substr(replace(p."id"::text,'-',''),1,16)), 'legacy-refund-' || replace(p."id"::text,'-',''),
  old."amount_minor"::numeric / 100,
  p."currency_code", 'Imported legacy refund amount', 'succeeded', old."created_at", old."refunded_at"
FROM "payments" p JOIN "legacy_payments" old ON old."id" = p."id"
WHERE old."status" = 'refunded';
UPDATE "payments" p SET "status" = 'refunded' WHERE EXISTS (SELECT 1 FROM "refunds" r WHERE r."payment_id" = p."id" AND r."status" = 'succeeded');

CREATE TABLE "booking_cancellations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "requested_by" varchar(20) NOT NULL DEFAULT 'guest' CHECK ("requested_by" IN ('guest','staff','system')),
  "reason" text NOT NULL,
  "status" varchar(24) NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested','approved','declined','completed')),
  "refund_amount" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("refund_amount" >= 0),
  "currency_code" char(3) NOT NULL DEFAULT 'NGN',
  "reviewed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "requested_at" timestamptz NOT NULL DEFAULT now(),
  "reviewed_at" timestamptz
);
INSERT INTO "booking_cancellations" ("id", "booking_id", "requested_by", "reason", "status", "refund_amount", "currency_code", "reviewed_by", "requested_at", "reviewed_at")
SELECT c."id", c."booking_id", c."requested_by", c."reason", c."status", c."refund_amount_minor"::numeric / 100, 'NGN', s."user_id", c."requested_at", c."reviewed_at"
FROM "legacy_booking_cancellations" c JOIN "bookings" b ON b."id" = c."booking_id"
LEFT JOIN "staff" s ON s."id" = c."reviewed_by";

CREATE TABLE "housekeeping_tasks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "room_id" uuid NOT NULL REFERENCES "rooms"("id") ON DELETE RESTRICT,
  "task_type" varchar(24) NOT NULL CHECK ("task_type" IN ('checkout_clean','stayover_clean','deep_clean','inspection','linen_change','other')),
  "priority" varchar(12) NOT NULL DEFAULT 'normal' CHECK ("priority" IN ('low','normal','high','urgent')),
  "status" varchar(16) NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','assigned','in_progress','completed','cancelled')),
  "assigned_staff_id" uuid REFERENCES "staff"("id") ON DELETE SET NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "scheduled_for" timestamptz,
  "started_at" timestamptz,
  "completed_at" timestamptz,
  "notes" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CHECK ("completed_at" IS NULL OR "started_at" IS NULL OR "completed_at" >= "started_at")
);
CREATE INDEX "housekeeping_status_schedule_idx" ON "housekeeping_tasks" ("status", "scheduled_for");
CREATE INDEX "housekeeping_staff_status_idx" ON "housekeeping_tasks" ("assigned_staff_id", "status");
CREATE INDEX "housekeeping_room_created_idx" ON "housekeeping_tasks" ("room_id", "created_at");

CREATE TABLE "maintenance_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "room_id" uuid REFERENCES "rooms"("id") ON DELETE RESTRICT,
  "location_description" varchar(180) NOT NULL,
  "category" varchar(40) NOT NULL,
  "priority" varchar(12) NOT NULL DEFAULT 'normal' CHECK ("priority" IN ('low','normal','high','urgent')),
  "status" varchar(16) NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','assigned','in_progress','resolved','cancelled')),
  "description" text NOT NULL,
  "reported_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "reported_by_guest_id" uuid REFERENCES "guests"("id") ON DELETE SET NULL,
  "assigned_staff_id" uuid REFERENCES "staff"("id") ON DELETE SET NULL,
  "reported_at" timestamptz NOT NULL DEFAULT now(),
  "due_at" timestamptz,
  "resolved_at" timestamptz,
  "resolution_notes" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "maintenance_status_priority_due_idx" ON "maintenance_requests" ("status", "priority", "due_at");
CREATE INDEX "maintenance_room_reported_idx" ON "maintenance_requests" ("room_id", "reported_at");
CREATE INDEX "maintenance_staff_status_idx" ON "maintenance_requests" ("assigned_staff_id", "status");

CREATE TABLE "room_status_history" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "room_id" uuid NOT NULL REFERENCES "rooms"("id") ON DELETE RESTRICT,
  "status_domain" varchar(20) NOT NULL CHECK ("status_domain" IN ('operational','housekeeping')),
  "old_status" varchar(24),
  "new_status" varchar(24) NOT NULL,
  "reason" text,
  "changed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "changed_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "room_status_history_room_time_idx" ON "room_status_history" ("room_id", "changed_at");
CREATE INDEX "room_status_history_actor_time_idx" ON "room_status_history" ("changed_by", "changed_at");

CREATE TABLE "booking_status_history" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL REFERENCES "bookings"("id") ON DELETE RESTRICT,
  "old_status" varchar(24),
  "new_status" varchar(24) NOT NULL,
  "reason" text,
  "changed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "changed_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "booking_status_history_booking_time_idx" ON "booking_status_history" ("booking_id", "changed_at");
CREATE INDEX "booking_status_history_actor_time_idx" ON "booking_status_history" ("changed_by", "changed_at");
INSERT INTO "booking_status_history" ("booking_id", "new_status", "reason", "changed_at")
SELECT "id", "status", 'Imported current legacy booking status', "updated_at" FROM "bookings";

CREATE TABLE "audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "action" varchar(100) NOT NULL,
  "entity_type" varchar(80) NOT NULL,
  "entity_id" uuid,
  "before_data" jsonb,
  "after_data" jsonb,
  "request_id" varchar(100),
  "ip_address" inet,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "audit_actor_time_idx" ON "audit_logs" ("actor_user_id", "created_at");
CREATE INDEX "audit_entity_time_idx" ON "audit_logs" ("entity_type", "entity_id", "created_at");
CREATE INDEX "audit_created_idx" ON "audit_logs" ("created_at");

-- Expired holds are released by this explicit, transaction-safe cleanup operation;
-- invoke it before availability checks and from a scheduled Worker task. No NOW() index.
CREATE FUNCTION "release_expired_booking_holds"(p_as_of timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE released_count integer;
BEGIN
  UPDATE "booking_rooms" br SET "allocation_status" = 'released', "released_at" = p_as_of
  FROM "bookings" b
  WHERE br."booking_id" = b."id" AND br."allocation_status" = 'held'
    AND b."status" IN ('hold','pending_payment') AND b."hold_expires_at" <= p_as_of;
  GET DIAGNOSTICS released_count = ROW_COUNT;
  UPDATE "bookings" SET "status" = 'expired', "updated_at" = p_as_of
  WHERE "status" IN ('hold','pending_payment') AND "hold_expires_at" <= p_as_of;
  RETURN released_count;
END;
$$;

-- Cross-check booking allocation date snapshots against their parent booking.
CREATE FUNCTION "enforce_booking_allocation_dates"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE booking_check_in date; booking_check_out date;
BEGIN
  IF TG_TABLE_NAME = 'booking_rooms' THEN
    SELECT "check_in", "check_out" INTO booking_check_in, booking_check_out FROM "bookings" WHERE "id" = NEW."booking_id";
    IF booking_check_in IS NULL OR NEW."check_in" <> booking_check_in OR NEW."check_out" <> booking_check_out THEN
      RAISE EXCEPTION 'Room allocation dates must match its booking';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM "booking_rooms" br WHERE br."booking_id" = NEW."id" AND (br."check_in" <> NEW."check_in" OR br."check_out" <> NEW."check_out")) THEN
    RAISE EXCEPTION 'Booking dates cannot change while allocated rooms exist';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "booking_rooms_dates_match_booking" BEFORE INSERT OR UPDATE ON "booking_rooms"
FOR EACH ROW EXECUTE FUNCTION "enforce_booking_allocation_dates"();
CREATE TRIGGER "booking_dates_match_allocations" BEFORE UPDATE OF "check_in", "check_out" ON "bookings"
FOR EACH ROW EXECUTE FUNCTION "enforce_booking_allocation_dates"();

-- Staff account identity/authentication now lives in users.
ALTER TABLE "staff" DROP COLUMN "hotel_id" CASCADE;
ALTER TABLE "staff" ALTER COLUMN "first_name" TYPE varchar(100);
ALTER TABLE "roles" DROP CONSTRAINT IF EXISTS "roles_hotel_id_slug_key";

-- Remove all legacy multi-hotel structures after their operational data was copied.
DROP TABLE "legacy_payments";
DROP TABLE "legacy_booking_cancellations";
DROP TABLE "legacy_booking_room_assignments";
DROP TABLE "legacy_bookings";
DROP TABLE "legacy_site_settings";
DROP TABLE "hotel_rooms";
DROP TABLE "legacy_room_catalog_stage";
DROP TABLE "hotels";
