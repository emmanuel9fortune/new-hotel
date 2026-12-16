import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import postgres from "postgres";

const migrationsDir = resolve("drizzle");
const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString) throw new Error("Set MIGRATION_DATABASE_URL in the ignored local .env file.");
const target = new URL(connectionString);
if (!["127.0.0.1", "localhost", "::1"].includes(target.hostname)
  || target.port !== "5433" || target.pathname !== "/regal_empire") {
  throw new Error("This migration runner is restricted to the isolated local database at 127.0.0.1:5433/regal_empire.");
}

const sql = postgres(connectionString, { max: 1, fetch_types: false, onnotice: () => {} });
try {
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS public.app_migrations (
      name text PRIMARY KEY,
      sha256 char(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const applied = await sql`SELECT name, sha256, applied_at FROM public.app_migrations ORDER BY name`;
  const statusOnly = process.argv.includes("--status");
  const verifyOnly = process.argv.includes("--verify");
  const onlyArg = process.argv.find((arg) => arg.startsWith("--only="));
  if (statusOnly) {
    for (const row of applied) console.log(`${row.name} applied ${new Date(row.applied_at).toISOString()}`);
    if (applied.length === 0) console.log("No application migrations applied.");
    process.exitCode = 0;
  } else if (verifyOnly) {
    const expectedTables = [
      "hotel_profile", "hotel_media", "site_settings", "room_types", "rooms", "room_images", "room_type_beds", "amenities",
      "room_type_amenities", "room_amenities", "rate_plans", "room_rates", "guests", "guest_addresses",
      "booking_groups", "bookings", "booking_guests", "booking_rooms", "booking_financials", "booking_price_lines", "booking_cancellations",
      "users", "auth_sessions", "password_reset_tokens", "staff", "roles", "permissions", "role_permissions",
      "user_roles", "super_administrator", "payment_gateway_configs", "payments", "refunds", "payment_transactions",
      "payment_webhook_events", "guest_folios", "folio_entries", "folio_payments", "folio_refunds", "folio_invoices",
      "housekeeping_tasks", "maintenance_requests", "room_status_history", "booking_status_history", "service_catalog", "service_orders", "service_sales", "expenses", "service_stock_movements", "audit_logs", "daily_finance_closes", "daily_finance_close_items", "distribution_connections", "distribution_channel_accounts", "distribution_room_mappings", "distribution_sync_events",
    ];
    const actualTables = await sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
    const tableNames = new Set(actualTables.map((row) => row.table_name));
    const missingTables = expectedTables.filter((name) => !tableNames.has(name));
    const legacyColumns = await sql`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'hotel_id'`;
    const legacyTables = ["hotels", "hotel_rooms", "room_type_rates"].filter((name) => tableNames.has(name));
    const singleProfile = await sql`SELECT count(*)::int AS count FROM public.hotel_profile`;
    const exclusions = await sql`SELECT conname FROM pg_constraint WHERE contype = 'x' AND conname IN ('booking_rooms_no_overlapping_active_stays', 'room_rates_no_overlapping_periods')`;
    const appliedNames = new Set(applied.map((row) => row.name));
    const freshBaseline = appliedNames.has("baseline_single_hotel.sql");
    const requiredMigrations = freshBaseline
      ? ["baseline_single_hotel.sql", "0006_multi_room_checkout.sql", "0007_release_expired_checkout_holds.sql", "0008_payment_gateway_contract_code.sql", "0009_encrypted_gateway_api_keys.sql", "0010_gateway_provider_credential_constraints.sql", "0011_fix_booking_group_status_sync.sql", "0012_guest_folios.sql", "0013_service_sales.sql", "0014_service_catalog_stock.sql", "0015_service_order_adjustments.sql", "0016_expenses.sql", "0017_daily_finance_close.sql", "0018_distribution_channel_setup.sql"]
      : ["0000_initial.sql", "0001_booking_checkout.sql", "0002_hotel_booking_domain.sql", "0003_single_hotel_management.sql", "0004_integrity_hardening.sql", "0006_multi_room_checkout.sql", "0007_release_expired_checkout_holds.sql", "0008_payment_gateway_contract_code.sql", "0009_encrypted_gateway_api_keys.sql", "0010_gateway_provider_credential_constraints.sql", "0011_fix_booking_group_status_sync.sql", "0012_guest_folios.sql", "0013_service_sales.sql", "0014_service_catalog_stock.sql", "0015_service_order_adjustments.sql", "0016_expenses.sql", "0017_daily_finance_close.sql", "0018_distribution_channel_setup.sql"];
    const missingMigrations = requiredMigrations.filter((name) => !appliedNames.has(name));
    if (missingTables.length || legacyColumns.length || legacyTables.length || singleProfile[0].count !== 1 || exclusions.length !== 2 || missingMigrations.length) {
      throw new Error(JSON.stringify({ missingTables, legacyColumns, legacyTables, hotelProfileRows: singleProfile[0].count, allocationExclusionConstraints: exclusions.map((row) => row.conname), missingMigrations }));
    }
    console.log(`Verified ${expectedTables.length} hotel tables, one hotel profile, no active multi-hotel columns/tables, both exclusion constraints, and ${applied.length} migration records${freshBaseline ? " (single-hotel baseline)" : " (legacy upgrade path)"}.`);
  } else if (onlyArg) {
    const name = onlyArg.slice("--only=".length);
    if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(name)) throw new Error("--only requires an exact numbered migration filename, for example --only=0012_guest_folios.sql.");
    const known = new Map(applied.map((row) => [row.name, row.sha256.trim()]));
    const contents = await readFile(resolve(migrationsDir, name), "utf8").catch(() => null);
    if (contents === null) throw new Error("Migration file " + name + " does not exist.");
    const checksum = createHash("sha256").update(contents).digest("hex");
    if (known.has(name)) {
      if (known.get(name) !== checksum) throw new Error("Applied migration " + name + " has changed; restore it and add a new forward migration.");
      console.log(name + " already applied");
    } else {
      const numberedApplied = applied.map((row) => Number(row.name.slice(0, 4))).filter(Number.isFinite);
      const latest = Math.max(0, ...numberedApplied);
      if (Number(name.slice(0, 4)) !== latest + 1) throw new Error("Targeted migration must be the next numbered migration after " + String(latest).padStart(4, "0") + ".");
      const requiredTables = ["bookings", "booking_financials", "booking_price_lines", "payments", "refunds", "permissions", "roles", "role_permissions"];
      const existing = await sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`;
      const available = new Set(existing.map((row) => row.table_name));
      const missing = requiredTables.filter((table) => !available.has(table));
      if (missing.length) throw new Error("Cannot apply " + name + "; required existing tables are missing: " + missing.join(", ") + ".");
      await sql.begin(async (transaction) => {
        await transaction.unsafe(contents);
        await transaction`INSERT INTO public.app_migrations (name, sha256) VALUES (${name}, ${checksum})`;
      });
      console.log(name + " applied as a targeted forward migration; prior migration files and records were left unchanged.");
    }
  } else {
    let known = new Map(applied.map((row) => [row.name, row.sha256.trim()]));
    let names = (await readdir(migrationsDir)).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
    const baselineName = "baseline_single_hotel.sql";
    const baselinePath = resolve(migrationsDir, baselineName);
    if (known.has(baselineName)) {
      const baselineContents = await readFile(baselinePath, "utf8");
      const currentChecksum = createHash("sha256").update(baselineContents).digest("hex");
      if (known.get(baselineName) !== currentChecksum) throw new Error("The applied single-hotel baseline has changed; restore it and add a forward migration.");
      names = names.filter((name) => Number(name.slice(0, 4)) >= 5);
    } else if (applied.length === 0) {
      const [row] = await sql`
        SELECT count(*)::int AS count FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'app_migrations'
      `;
      if (row.count !== 0) throw new Error("Database is not empty and has no migration ledger; refusing to adopt or modify it.");
      const contents = await readFile(baselinePath, "utf8");
      const checksum = createHash("sha256").update(contents).digest("hex");
      await sql.begin(async (transaction) => {
        await transaction.unsafe(contents);
        await transaction`INSERT INTO public.app_migrations (name, sha256) VALUES (${baselineName}, ${checksum})`;
      });
      known.set(baselineName, checksum);
      console.log(`${baselineName} applied (fresh single-hotel setup)`);
      names = names.filter((name) => Number(name.slice(0, 4)) >= 5);
    }
    for (const name of names) {
      const contents = await readFile(resolve(migrationsDir, name), "utf8");
      const checksum = createHash("sha256").update(contents).digest("hex");
      if (known.has(name)) {
        if (known.get(name) !== checksum) throw new Error(`Applied migration ${name} has changed; restore it and add a new forward migration.`);
        console.log(`${name} already applied`);
        continue;
      }
      await sql.begin(async (transaction) => {
        await transaction.unsafe(contents);
        await transaction`INSERT INTO public.app_migrations (name, sha256) VALUES (${name}, ${checksum})`;
      });
      console.log(`${name} applied`);
    }
  }
} finally {
  await sql.end({ timeout: 5 });
}
