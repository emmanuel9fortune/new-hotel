CREATE TABLE "expenses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "expense_date" date NOT NULL DEFAULT CURRENT_DATE,
  "category" varchar(40) NOT NULL,
  "description" varchar(240) NOT NULL,
  "vendor" varchar(180),
  "amount" numeric(14,2) NOT NULL CHECK ("amount" > 0),
  "currency_code" char(3) NOT NULL DEFAULT 'NGN',
  "payment_status" varchar(16) NOT NULL DEFAULT 'paid' CHECK ("payment_status" IN ('paid','pending')),
  "payment_method" varchar(24) CHECK ("payment_method" IN ('cash','bank_transfer','card','cheque','other')),
  "reference" varchar(100),
  "notes" text,
  "recorded_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "paid_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "expenses_payment_state" CHECK (
    ("payment_status" = 'paid' AND "payment_method" IS NOT NULL AND "paid_at" IS NOT NULL) OR
    ("payment_status" = 'pending' AND "payment_method" IS NULL AND "paid_at" IS NULL)
  )
);
CREATE INDEX "expenses_date_category_idx" ON "expenses" ("expense_date", "category");
CREATE INDEX "expenses_status_date_idx" ON "expenses" ("payment_status", "expense_date");
