CREATE TABLE "service_sales" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "department" varchar(24) NOT NULL CHECK ("department" IN ('restaurant','bar','spa','laundry','minibar','transport','other')),
  "folio_id" uuid REFERENCES "guest_folios"("id") ON DELETE RESTRICT,
  "guest_name" varchar(180) NOT NULL,
  "room_number" varchar(24),
  "description" varchar(240) NOT NULL,
  "quantity" numeric(12,3) NOT NULL DEFAULT 1 CHECK ("quantity" > 0),
  "unit_amount" numeric(14,2) NOT NULL CHECK ("unit_amount" > 0),
  "total_amount" numeric(14,2) NOT NULL CHECK ("total_amount" > 0),
  "currency_code" char(3) NOT NULL DEFAULT 'NGN',
  "payment_status" varchar(16) NOT NULL DEFAULT 'unpaid' CHECK ("payment_status" IN ('paid','unpaid')),
  "payment_method" varchar(24) CHECK ("payment_method" IN ('cash','bank_transfer','card','other')),
  "recorded_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "paid_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CHECK (("payment_status" = 'paid' AND "payment_method" IS NOT NULL AND "paid_at" IS NOT NULL) OR ("payment_status" = 'unpaid' AND "payment_method" IS NULL AND "paid_at" IS NULL))
);
CREATE INDEX "service_sales_department_date_idx" ON "service_sales" ("department", "created_at" DESC);
CREATE INDEX "service_sales_folio_status_idx" ON "service_sales" ("folio_id", "payment_status");

INSERT INTO "permissions" ("permission_key", "description") VALUES
  ('service_sales.read', 'View department service sales and bills'),
  ('service_sales.manage', 'Record department service sales and payments')
ON CONFLICT ("permission_key") DO NOTHING;
INSERT INTO "roles" ("name", "code", "description") VALUES
  ('Restaurant', 'restaurant', 'Restaurant sales and service bills'),
  ('Spa', 'spa', 'Spa service sales and bills'),
  ('Laundry', 'laundry', 'Laundry service sales and bills'),
  ('Service staff', 'service_staff', 'Department service sales and bills')
ON CONFLICT ("code") DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE (r."code" IN ('general_manager','accountant') AND p."permission_key" IN ('service_sales.read','service_sales.manage'))
   OR (r."code" IN ('restaurant','spa','laundry','service_staff') AND p."permission_key" IN ('service_sales.read','service_sales.manage'))
ON CONFLICT DO NOTHING;
