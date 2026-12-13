-- Monnify requires its contract code in addition to API credentials.
ALTER TABLE "payment_gateway_configs" ADD COLUMN "contract_code" varchar(80);
