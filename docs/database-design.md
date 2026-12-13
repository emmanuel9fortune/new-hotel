# Regal Empire database foundation

This is a single-property hotel system. It has one PostgreSQL database, one `hotel_profile` row, one physical room inventory, and one set of guests, bookings, payments, staff, and settings. There is no hotel registration, marketplace, tenant, or operational `hotel_id` model. `hotel_profile.id` is constrained to `1` and a trigger prevents deleting the profile. `site_settings` is global and has no foreign key to the profile.

## Tables

### Hotel and inventory

- `hotel_profile` stores the hotel's identity, address, locale, currency, contacts, website, and logo. A singleton key and delete guard keep one profile.
- `hotel_media` stores ordered active hero and gallery media for the profile.
- `site_settings` stores global site configuration values as JSONB, with the user who last changed each setting.
- `room_types` stores the public room category, capacity, display images, bookable flag, and default nightly price.
- `rooms` stores physical room numbers and operational and housekeeping state. It is the inventory used for room allocation.
- `room_type_beds` stores bed types and quantities by category.
- `amenities` is the shared amenity catalogue. `room_type_amenities` defines category defaults; `room_amenities` adds or excludes an amenity for a specific physical room.
- `rate_plans` stores rate plan labels and cancellation terms. `room_rates` stores dated prices for a room type and plan.

### Guests, reservations, and pricing

- `guests` stores reusable guest contact details; email and phone are indexed but are not unique because households can share contact details.
- `guest_addresses` stores one or more guest addresses and permits only one default address per guest.
- `bookings` stores the reservation lifecycle, dates, requested room count, guest counts, source, and check-in/out/cancellation timestamps. The booking reference is unique.
- `booking_guests` links guests to bookings and labels the primary guest, adult, or child.
- `booking_rooms` links a booking to each physical room with date and allocation status snapshots. A GiST exclusion constraint prevents overlapping active stays in the same room.
- `booking_financials` stores the immutable currency and booking totals: room subtotal, discount, tax, additional charges, and grand total.
- `booking_price_lines` stores each dated nightly price and every discount, tax, fee, or extra charge, including quantity, unit price, line total, currency, and the source rate where applicable.
- `booking_cancellations` stores cancellation requests, decisions, reasons, and requested refund amounts.
- `booking_status_history` records booking state transitions and their actor/reason.

### Payments

- `payment_gateway_configs` stores one configuration per provider and environment for Paystack, Flutterwave, GlobalPay, or Monnify. Public keys may be stored directly. Secret and webhook credentials are AES-GCM encrypted, with nonce and key version stored beside the ciphertext. The encryption key is a Cloudflare secret/local ignored `.env` value, never a database value or browser variable.
- `payments` stores the amount the hotel expects or receives for a booking and the payment's current financial status.
- `payment_transactions` stores each authorization, charge, capture, void, or refund attempt, its idempotency key, unique provider reference, state, and sanitized request/response metadata.
- `payment_webhook_events` stores the event ID and payload hash per gateway configuration. The unique gateway/event key makes webhook retries idempotent; only verified signatures should be processed by the API.
- `refunds` stores each refund and its provider reference. A trigger serializes refund amount checks against the payment and rejects cumulative non-failed refunds greater than the original payment. Completed refunds refresh the payment's refunded/partially-refunded status.

### Authentication and hotel operations

- `users` stores staff login identity, password hash, status, lockout/MFA fields, and timestamps. Passwords and reset/refresh tokens are never stored as plaintext.
- `auth_sessions` stores hashed refresh tokens, expiry, revocation, rotation, and request metadata.
- `password_reset_tokens` stores hashed, expiring, single-use reset tokens.
- `staff` stores the employee record and links it one-to-one to a user account.
- `roles`, `permissions`, `role_permissions`, and `user_roles` implement staff role-based access with optional assignment expiry.
- `super_administrator` has a checked singleton slot and a unique staff account reference. Its first account must be provisioned through a controlled bootstrap flow; the migration does not invent credentials.
- `housekeeping_tasks` supports room cleaning and inspection assignments.
- `maintenance_requests` supports room or shared-area repair tracking and assignment.
- `room_status_history` records physical room state changes.
- `audit_logs` records actor, action, entity, and optional before/after JSON for privileged operations.

`app_migrations` is infrastructure metadata for this project's checksum-protected SQL migration runner, not a hotel business table.

## Staff sign-in foundation

`POST /api/auth/login` checks the normalized account email and a PBKDF2-HMAC-SHA-256 password hash, then issues a random seven-day `HttpOnly`, `SameSite=Strict` cookie. Only a SHA-256 hash of the cookie token is stored in `auth_sessions`. `GET /api/auth/session` returns the staff identity, roles, permissions, and super-administrator flag; `POST /api/auth/logout` revokes the server-side session. Responses are private/no-store, browser mutations validate `Origin`, and failed account logins are locked for 15 minutes after five consecutive failures. Configure edge rate limiting for the login route before production exposure.

Create the first local super administrator by running `npm run admin:bootstrap` in an interactive terminal. It masks password input, hashes the password using 600,000 PBKDF2 iterations, and creates the linked user, staff, manager role, and singleton super-administrator row in one transaction. It refuses to overwrite an existing super administrator and is restricted to the isolated local database. A separate controlled production bootstrap procedure must be used for deployment; there is no default admin password or public registration route.

The 600,000 iteration PBKDF2-HMAC-SHA-256 setting follows OWASP's current recommendation. Cloudflare Workers Free allows 10 ms CPU per request, while Workers Paid defaults to 30 seconds; use a Paid Worker for this password verification path or select and benchmark a different authentication design before deploying on Free. See [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) and [Cloudflare Workers CPU limits](https://developers.cloudflare.com/workers/platform/limits/#cpu-time).

## Booking and availability rules

Room stays use half-open date ranges `[check_in, check_out)`, so a guest checking out on a date does not conflict with the next guest checking in on that same date. PostgreSQL's `btree_gist` extension backs an exclusion constraint on `booking_rooms(room_id, daterange(check_in, check_out, '[)'))` while allocation status is `held`, `confirmed`, or `checked_in`. Concurrent allocations for the same physical room and overlapping dates cannot both commit; PostgreSQL raises an exclusion-violation error for one transaction.

Temporary holds include an expiry timestamp on `bookings`. PostgreSQL cannot use `NOW()` in a partial-index predicate to make a hold disappear over time, so the exclusion constraint does not depend on a clock. Instead, `release_expired_booking_holds(as_of)` explicitly marks expired held allocations `released` and their bookings `expired`. Call it in a transaction before checking or creating allocations and run it from a scheduled Cloudflare Worker task. Until cleanup runs, the hold intentionally continues to reserve the room.

The current public form creates a `requested` booking only; it does not promise room availability or allocate physical inventory. The API writes the guest, booking, primary guest association, financial snapshot, price lines, and first status-history row in one database transaction. Before later adding hold/confirmation endpoints, the service must lock candidate inventory rows, release expired holds, validate bookable/operational state, insert allocation rows, and let the exclusion constraint arbitrate concurrent requests. On a conflict, roll back and return an availability response.

Booking financials and lines are saved in the same transaction as the booking. Deferred constraints require exactly one primary guest and one financial snapshot at commit, and require price lines to reconcile by category with the financial totals. A completed booking's line items are its historical price record; changing today's rates never rewrites them.

## Migrations and local development

The original `0000`–`0004` files remain immutable for databases that already used the earlier migration path. That path upgrades through `0003_single_hotel_management.sql`, which removes the legacy `hotels` table. A new empty database instead applies `baseline_single_hotel.sql` directly; it contains no `hotels` table or `hotel_id` column and does not run the old multi-hotel setup migrations. Future numbered migrations start at `0005`. Never edit a migration recorded in `app_migrations`; make a later forward migration instead.

`npm run db:status` and `npm run db:migrate` use `MIGRATION_DATABASE_URL` from the ignored `.env`. The runner is intentionally restricted to the isolated local database at `127.0.0.1:5433/regal_empire`, checks each file's SHA-256 before reuse, and refuses to adopt a non-empty database without its migration ledger. The existing PostgreSQL instance on port 5432 and any live database are outside this workflow.

The local Hyperdrive connection points at the isolated local PostgreSQL instance. For Cloudflare, supply PostgreSQL through Hyperdrive and provide `PAYMENT_CONFIG_KEK` using Wrangler/Cloudflare secrets. Never put gateway credentials, database passwords, or the KEK in source control or any `VITE_*` variable.

The local development migration includes no physical room numbers or initial staff credentials. Add the hotel's real room inventory and bootstrap the first super administrator in the next controlled setup step before using operational booking or staff workflows.

The retired draft payment table recorded a `partially_refunded` status but did not store the refunded amount. The migration preserves that payment status and does not invent a refund amount; a manual reconciliation is needed if such legacy records are ever imported.
