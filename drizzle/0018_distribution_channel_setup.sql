CREATE TABLE "distribution_connections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "provider_code" varchar(48) NOT NULL,
  "environment" varchar(16) NOT NULL DEFAULT 'test' CHECK ("environment" IN ('test','production')),
  "status" varchar(20) NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft','pending_vendor','connected','paused','error')),
  "pms_code" varchar(120),
  "hotel_code" varchar(120),
  "rest_base_url" text,
  "soap_endpoint" text,
  "currency_code" char(3) NOT NULL DEFAULT 'NGN',
  "pricing_model" varchar(8) NOT NULL DEFAULT 'PDP' CHECK ("pricing_model" IN ('PDP','OBP')),
  "credential_ciphertext" text,
  "credential_nonce" varchar(64),
  "last_tested_at" timestamptz,
  "last_test_status" varchar(16) CHECK ("last_test_status" IS NULL OR "last_test_status" IN ('succeeded','failed')),
  "last_error" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("provider_code", "environment"),
  CHECK (("credential_ciphertext" IS NULL AND "credential_nonce" IS NULL) OR ("credential_ciphertext" IS NOT NULL AND "credential_nonce" IS NOT NULL)),
  CHECK ("pms_code" IS NULL OR length(btrim("pms_code")) > 0),
  CHECK ("hotel_code" IS NULL OR length(btrim("hotel_code")) > 0)
);

CREATE INDEX "distribution_connections_status_provider_idx" ON "distribution_connections" ("status", "provider_code");

CREATE TABLE "distribution_channel_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "connection_id" uuid NOT NULL REFERENCES "distribution_connections"("id") ON DELETE CASCADE,
  "channel_code" varchar(40) NOT NULL,
  "display_name" varchar(100) NOT NULL,
  "external_property_id" varchar(160),
  "setup_status" varchar(20) NOT NULL DEFAULT 'not_started' CHECK ("setup_status" IN ('not_started','pending_external','ready','paused','error')),
  "notes" text,
  "last_sync_at" timestamptz,
  "last_sync_status" varchar(16) CHECK ("last_sync_status" IS NULL OR "last_sync_status" IN ('succeeded','failed')),
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("connection_id", "channel_code")
);

CREATE INDEX "distribution_channel_accounts_connection_status_idx" ON "distribution_channel_accounts" ("connection_id", "setup_status");

CREATE TABLE "distribution_room_mappings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "connection_id" uuid NOT NULL REFERENCES "distribution_connections"("id") ON DELETE CASCADE,
  "external_room_type_code" varchar(120) NOT NULL,
  "external_rate_plan_code" varchar(120) NOT NULL DEFAULT '',
  "external_room_type_name" varchar(160) NOT NULL DEFAULT '',
  "external_rate_plan_name" varchar(160) NOT NULL DEFAULT '',
  "room_type_id" uuid REFERENCES "room_types"("id") ON DELETE RESTRICT,
  "rate_plan_id" uuid REFERENCES "rate_plans"("id") ON DELETE RESTRICT,
  "is_active" boolean NOT NULL DEFAULT true,
  "last_synced_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("connection_id", "external_room_type_code", "external_rate_plan_code"),
  UNIQUE ("connection_id", "room_type_id", "rate_plan_id"),
  CHECK (("room_type_id" IS NULL AND "rate_plan_id" IS NULL) OR ("room_type_id" IS NOT NULL AND "rate_plan_id" IS NOT NULL))
);

CREATE INDEX "distribution_room_mappings_connection_idx" ON "distribution_room_mappings" ("connection_id", "is_active");

CREATE TABLE "distribution_sync_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "connection_id" uuid NOT NULL REFERENCES "distribution_connections"("id") ON DELETE CASCADE,
  "channel_account_id" uuid REFERENCES "distribution_channel_accounts"("id") ON DELETE SET NULL,
  "direction" varchar(8) NOT NULL CHECK ("direction" IN ('inbound','outbound')),
  "event_type" varchar(48) NOT NULL,
  "status" varchar(16) NOT NULL CHECK ("status" IN ('succeeded','failed','ignored','pending')),
  "external_reference" varchar(180),
  "trace_token" varchar(80),
  "http_status" smallint,
  "summary" varchar(500) NOT NULL,
  "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX "distribution_sync_events_connection_time_idx" ON "distribution_sync_events" ("connection_id", "created_at" DESC);
CREATE INDEX "distribution_sync_events_status_time_idx" ON "distribution_sync_events" ("status", "created_at" DESC);

INSERT INTO "permissions" ("permission_key", "description") VALUES
  ('distribution.read', 'View external booking channel connections and sync activity'),
  ('distribution.manage', 'Manage external booking channel connections and room mappings')
ON CONFLICT ("permission_key") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."code" = 'general_manager' AND p."permission_key" IN ('distribution.read','distribution.manage')
ON CONFLICT DO NOTHING;
