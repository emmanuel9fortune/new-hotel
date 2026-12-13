ALTER TABLE "bookings" ADD COLUMN "room_count" integer DEFAULT 1 NOT NULL;
ALTER TABLE "bookings" ADD COLUMN "adults" integer DEFAULT 1 NOT NULL;
ALTER TABLE "bookings" ADD COLUMN "children" integer DEFAULT 0 NOT NULL;
ALTER TABLE "bookings" ADD COLUMN "estimated_total_naira" integer DEFAULT 0 NOT NULL;
