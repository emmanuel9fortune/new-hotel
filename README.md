# Regal Empire Luxury Hotel

A responsive hotel website inspired by [Regal Empire Luxury Hotel](https://regalempireluxuryhotel.com/), built with React, Vite, TypeScript, a Hono API Worker, PostgreSQL, and Cloudflare Hyperdrive.

## Local development

Requirements: Node.js 20.19+ or 22.12+, npm, and Docker Desktop (for the local PostgreSQL container).

1. Install dependencies: `npm install`
2. Start PostgreSQL: `docker compose up -d`
3. Copy `.env.example` to `.env`.
4. Apply the initial database schema and room catalog: `Get-Content drizzle/0000_initial.sql | docker compose exec -T postgres psql -U postgres -d regal_empire`
5. Start Vite and the local Cloudflare Worker: `npm run dev`

The Vite dev server runs the API Worker in Cloudflare's local runtime. Wrangler reads the local database URL from `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` in `.env`.

## PostgreSQL and Cloudflare

Create a PostgreSQL database with a provider reachable through Cloudflare Hyperdrive, then create a Hyperdrive configuration for its connection string. Replace `REPLACE_WITH_HYPERDRIVE_ID` in `wrangler.jsonc` with the created Hyperdrive ID. Keep credentials in Cloudflare secrets / Hyperdrive configuration, not in source control.

Deploy with `npm run deploy`. The Vite Cloudflare plugin builds the React client and Worker together; the Worker serves the static assets and `/api/*` routes. The room catalog and booking request tables are created by the SQL migration in `drizzle/0000_initial.sql`.

Bookings are saved with a `requested` status. Availability confirmation and payment are not wired up yet; the API intentionally tells guests that the hotel team will confirm the stay.

## API

- `GET /api/health` — Worker health check.
- `GET /api/rooms` — room catalog and rates.
- `POST /api/bookings` — validates and stores a booking request.
