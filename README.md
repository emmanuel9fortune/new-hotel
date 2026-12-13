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

## Environment configuration

Copy `.env.example` to `.env` and adjust the shared hotel values there. `src/config.ts` is the single frontend config source for the canonical site URL, API and image base URLs, hotel contact details, map and social links, and policy URLs. `VITE_*` values are public build-time settings included in the browser bundle; never put credentials or payment secrets in them.

Database credentials stay in the local ignored `.env` for development and in Cloudflare Hyperdrive/secrets in production. Production Vite values should be set in the deployment build environment because client settings are compiled into the site. This project uses one hotel profile and one room inventory.

## PostgreSQL and Cloudflare

Create a PostgreSQL database with a provider reachable through Cloudflare Hyperdrive, then create a Hyperdrive configuration for its connection string. Replace `REPLACE_WITH_HYPERDRIVE_ID` in `wrangler.jsonc` with the created Hyperdrive ID. Keep credentials in Cloudflare secrets / Hyperdrive configuration, not in source control.

Room type images upload to the Cloudflare R2 bucket bound as `MEDIA_BUCKET` (`regal-empire-media`). Wrangler uses local R2 storage during development. Before deploying uploads, create the production bucket with `npx wrangler r2 bucket create regal-empire-media` using the connected Cloudflare account.

Deploy with `npm run deploy`. The Vite Cloudflare plugin builds the React client and Worker together; the Worker serves the static assets and `/api/*` routes. Apply SQL migrations in order from `drizzle/0000_initial.sql` through the latest numbered migration before deploying schema-dependent backend changes.

Bookings are saved with a `requested` status. Availability confirmation and payment are not wired up yet; the API intentionally tells guests that the hotel team will confirm the stay.

## API

- `GET /api/health` — Worker health check.
- `GET /api/rooms` — room catalog and rates.
- `POST /api/bookings` — validates and stores a booking request.
