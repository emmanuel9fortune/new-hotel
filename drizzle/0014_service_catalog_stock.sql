CREATE TABLE "service_catalog" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "department" varchar(24) NOT NULL CHECK ("department" IN ('restaurant','bar','spa','laundry','minibar','transport','other')),
  "name" varchar(140) NOT NULL,
  "sku" varchar(40) UNIQUE,
  "description" varchar(500) NOT NULL DEFAULT '',
  "unit_price" numeric(14,2) NOT NULL CHECK ("unit_price" > 0),
  "currency_code" char(3) NOT NULL DEFAULT 'NGN',
  "stock_tracked" boolean NOT NULL DEFAULT true,
  "stock_on_hand" numeric(12,3) NOT NULL DEFAULT 0 CHECK ("stock_on_hand" >= 0),
  "reorder_level" numeric(12,3) NOT NULL DEFAULT 0 CHECK ("reorder_level" >= 0),
  "is_active" boolean NOT NULL DEFAULT true,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "service_catalog_department_active_idx" ON "service_catalog" ("department", "is_active");

ALTER TABLE "service_sales" ADD COLUMN "catalog_item_id" uuid REFERENCES "service_catalog"("id") ON DELETE RESTRICT;
CREATE INDEX "service_sales_catalog_item_idx" ON "service_sales" ("catalog_item_id");

CREATE TABLE "service_stock_movements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "catalog_item_id" uuid NOT NULL REFERENCES "service_catalog"("id") ON DELETE RESTRICT,
  "sale_id" uuid REFERENCES "service_sales"("id") ON DELETE RESTRICT,
  "movement_type" varchar(16) NOT NULL CHECK ("movement_type" IN ('received','sale','adjustment','waste')),
  "quantity_delta" numeric(12,3) NOT NULL CHECK ("quantity_delta" <> 0),
  "note" varchar(240),
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "service_stock_item_time_idx" ON "service_stock_movements" ("catalog_item_id", "created_at");

INSERT INTO "permissions" ("permission_key", "description") VALUES
  ('service_catalog.read', 'View department services and stock levels'),
  ('service_catalog.manage', 'Create services and manage department stock')
ON CONFLICT ("permission_key") DO NOTHING;
INSERT INTO "roles" ("name", "code", "description") VALUES
  ('Bar', 'bar', 'Bar stock, sales and service operations')
ON CONFLICT ("code") DO NOTHING;
INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" r CROSS JOIN "permissions" p
WHERE (r."code" IN ('general_manager','restaurant','bar','spa','laundry','service_staff') AND p."permission_key" IN ('service_catalog.read','service_catalog.manage'))
ON CONFLICT DO NOTHING;
