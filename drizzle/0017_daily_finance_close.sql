CREATE TABLE "daily_finance_closes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_date" date NOT NULL UNIQUE,
  "status" varchar(16) NOT NULL DEFAULT 'open' CHECK ("status" IN ('open','closed')),
  "close_notes" text,
  "opened_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "closed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "opened_at" timestamptz NOT NULL DEFAULT now(),
  "closed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CHECK (("status" = 'open' AND "closed_at" IS NULL) OR ("status" = 'closed' AND "closed_at" IS NOT NULL))
);

CREATE INDEX "daily_finance_closes_status_date_idx" ON "daily_finance_closes" ("status", "business_date");

CREATE TABLE "daily_finance_close_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "close_id" uuid NOT NULL REFERENCES "daily_finance_closes"("id") ON DELETE CASCADE,
  "item_key" varchar(140) NOT NULL,
  "category" varchar(32) NOT NULL CHECK ("category" IN ('gateway_settlement','cash_bank_receipt','manual_refund','expense_payment','booking_total')),
  "source_code" varchar(40) NOT NULL DEFAULT '',
  "label" varchar(180) NOT NULL,
  "currency_code" char(3) NOT NULL,
  "direction" varchar(8) NOT NULL CHECK ("direction" IN ('inflow','outflow','info')),
  "requires_actual" boolean NOT NULL DEFAULT true,
  "record_count" integer NOT NULL DEFAULT 0 CHECK ("record_count" >= 0),
  "expected_amount" numeric(14,2) NOT NULL CHECK ("expected_amount" >= 0),
  "actual_amount" numeric(14,2) CHECK ("actual_amount" IS NULL OR "actual_amount" >= 0),
  "external_reference" varchar(180),
  "notes" text,
  "resolution_notes" text,
  "resolved_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "resolved_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("close_id", "item_key"),
  CHECK (("resolved_by" IS NULL AND "resolved_at" IS NULL) OR ("resolved_by" IS NOT NULL AND "resolved_at" IS NOT NULL AND NULLIF(btrim("resolution_notes"), '') IS NOT NULL))
);

CREATE INDEX "daily_finance_close_items_close_category_idx" ON "daily_finance_close_items" ("close_id", "category", "currency_code");
