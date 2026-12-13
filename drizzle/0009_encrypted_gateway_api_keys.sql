-- Encrypt provider API keys because server-side gateway calls must recover their plaintext.
ALTER TABLE "payment_gateway_configs" ADD COLUMN "api_key_ciphertext" text;
ALTER TABLE "payment_gateway_configs" ADD COLUMN "api_key_nonce" text;
