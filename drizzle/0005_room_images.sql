CREATE TABLE "room_images" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "room_id" uuid NOT NULL REFERENCES "rooms"("id") ON DELETE CASCADE,
  "image_url" text NOT NULL,
  "alt_text" varchar(255) NOT NULL DEFAULT '',
  "sort_order" smallint NOT NULL DEFAULT 0,
  "is_primary" boolean NOT NULL DEFAULT false,
  "uploaded_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "room_images_sort_order_nonnegative" CHECK ("sort_order" >= 0)
);

CREATE UNIQUE INDEX "room_images_room_order_unique" ON "room_images" ("room_id", "sort_order");
CREATE UNIQUE INDEX "room_images_one_primary_per_room_idx" ON "room_images" ("room_id") WHERE "is_primary" = true;
