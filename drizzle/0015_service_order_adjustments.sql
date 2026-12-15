CREATE TABLE "service_orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "subtotal_amount" numeric(14,2) NOT NULL CHECK ("subtotal_amount" >= 0),
  "discount_amount" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("discount_amount" >= 0),
  "adjustment_amount" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("adjustment_amount" >= 0),
  "total_amount" numeric(14,2) NOT NULL CHECK ("total_amount" >= 0),
  "currency_code" char(3) NOT NULL DEFAULT 'NGN',
  "recorded_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "service_orders_amounts_consistent" CHECK (
    "discount_amount" <= "subtotal_amount" AND
    "total_amount" = "subtotal_amount" - "discount_amount" + "adjustment_amount"
  )
);

ALTER TABLE "service_sales"
  ADD COLUMN "service_order_id" uuid REFERENCES "service_orders"("id") ON DELETE RESTRICT,
  ADD COLUMN "discount_amount" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("discount_amount" >= 0),
  ADD COLUMN "adjustment_amount" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("adjustment_amount" >= 0);

ALTER TABLE "service_sales" DROP CONSTRAINT "service_sales_total_amount_check";
ALTER TABLE "service_sales" ADD CONSTRAINT "service_sales_amount_positive" CHECK (
  "quantity" > 0 AND "unit_amount" > 0 AND "total_amount" >= 0 AND
  "total_amount" = round("quantity" * "unit_amount", 2) - "discount_amount" + "adjustment_amount"
);
CREATE INDEX "service_sales_order_idx" ON "service_sales" ("service_order_id");

