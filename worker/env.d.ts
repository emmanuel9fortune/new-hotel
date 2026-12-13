/// <reference types="@cloudflare/workers-types" />

interface Env {
  HYPERDRIVE: Hyperdrive;
  ASSETS: Fetcher;
  MEDIA_BUCKET: R2Bucket;
  PAYMENT_CONFIG_KEK?: string;
}
