-- Enforce the credentials required by each provider when it is enabled.
-- GlobalPay authenticates with an API key; other configured providers need a secret key.
ALTER TABLE "payment_gateway_configs"
  DROP CONSTRAINT "payment_gateway_configs_check";

ALTER TABLE "payment_gateway_configs"
  ADD CONSTRAINT "payment_gateway_configs_check"
  CHECK (
    NOT "is_enabled"
    OR (
      "provider_code" = 'globalpay'
      AND "api_key_ciphertext" IS NOT NULL
      AND "api_key_nonce" IS NOT NULL
    )
    OR (
      "provider_code" IN ('paystack', 'flutterwave')
      AND "secret_key_ciphertext" IS NOT NULL
      AND "secret_key_nonce" IS NOT NULL
    )
    OR (
      "provider_code" = 'monnify'
      AND "api_key_ciphertext" IS NOT NULL
      AND "api_key_nonce" IS NOT NULL
      AND "secret_key_ciphertext" IS NOT NULL
      AND "secret_key_nonce" IS NOT NULL
      AND NULLIF(btrim("contract_code"), '') IS NOT NULL
    )
  );
