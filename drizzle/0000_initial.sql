CREATE TABLE IF NOT EXISTS "rooms" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(120) NOT NULL UNIQUE,
  "price_naira" integer NOT NULL,
  "max_guests" integer DEFAULT 2 NOT NULL,
  "size_sqft" integer NOT NULL,
  "image_url" text NOT NULL,
  "description" text NOT NULL
);
CREATE TABLE IF NOT EXISTS "bookings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "room_id" uuid NOT NULL REFERENCES "rooms"("id"),
  "guest_name" varchar(160) NOT NULL,
  "email" varchar(254) NOT NULL,
  "phone" varchar(32) NOT NULL,
  "check_in" date NOT NULL,
  "check_out" date NOT NULL,
  "guests" integer DEFAULT 1 NOT NULL,
  "status" varchar(20) DEFAULT 'requested' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
INSERT INTO "rooms" ("id", "name", "price_naira", "max_guests", "size_sqft", "image_url", "description") VALUES
('10000000-0000-4000-8000-000000000001', 'Classic Room', 40000, 2, 456, 'https://regalempireluxuryhotel.com/wp-content/uploads/2026/05/IMG_1535-768x576.webp', 'Comfortable, practical, and budget-friendly, with all the essentials for a relaxing stay.'),
('10000000-0000-4000-8000-000000000002', 'Standard Room', 60000, 2, 456, 'https://regalempireluxuryhotel.com/wp-content/uploads/2023/05/IMG_1509-1-scaled.webp', 'Thoughtful modern comforts, cozy bedding, and a little more room to settle in.'),
('10000000-0000-4000-8000-000000000003', 'Deluxe Executive', 120000, 3, 560, 'https://regalempireluxuryhotel.com/wp-content/uploads/2023/05/IMG_3262-1-scaled.webp', 'Generous space, refined finishes, and a comfortable place to work or unwind.'),
('10000000-0000-4000-8000-000000000004', 'Diplomatic Suite', 150000, 3, 1162, 'https://regalempireluxuryhotel.com/wp-content/uploads/2023/05/IMG_1535-scaled.webp', 'A spacious apartment-style retreat with separate sitting and entertainment areas.')
ON CONFLICT ("name") DO NOTHING;
