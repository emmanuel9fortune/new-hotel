import { Hono, type Context } from "hono";
import { and, eq, gt, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { getDb } from "./db/client";
import {
  auditLogs, authSessions, bookingCancellations, bookingFinancials, bookingGuests, bookingPriceLines, bookingStatusHistory, bookings,
  bookingGroups, bookingRooms, dailyFinanceCloseItems, dailyFinanceCloses, distributionChannelAccounts, distributionConnections, distributionRoomMappings, distributionSyncEvents, expenses, folioEntries, folioInvoices, folioPayments, folioRefunds, guestFolios, guests, hotelMedia, hotelProfile, housekeepingTasks, maintenanceRequests, passwordResetTokens, paymentGatewayConfigs, paymentTransactions, payments, permissions, ratePlans, refunds, rolePermissions, roomImages, roomRates, roomStatusHistory, roomTypes as roomTypesTable, rooms, roles, serviceCatalog, serviceOrders, serviceSales, serviceStockMovements, siteSettings, staff, superAdministrator, userRoles, users,
} from "./db/schema";
import { hashOpaqueToken, hashPassword, newOpaqueToken, verifyPasswordOrDummy } from "./auth/crypto";
import { readSessionCookie, resolveSessionPrincipal, SESSION_DURATION_SECONDS, sessionCookie } from "./auth/session";
import { decryptGatewayCredential, encryptGatewayCredential } from "./db/credentialVault";

const app = new Hono<{ Bindings: Env }>().basePath("/api");

app.use("*", async (c, next) => {
  await next();
  const pathname = new URL(c.req.url).pathname.replace(/^\/api(?=\/)/, "");
  const method = c.req.method.toUpperCase();
  if (!pathname.startsWith("/admin/") || !["POST", "PUT", "PATCH", "DELETE"].includes(method)) return;
  const succeeded = c.res.status >= 200 && c.res.status < 300;
  const hasDetailedAudit =
    (method === "PATCH" && pathname === "/admin/site-settings")
    || (method === "POST" && ["/admin/site-media", "/admin/rooms", "/admin/room-types", "/admin/housekeeping-tasks", "/admin/maintenance-requests"].includes(pathname))
    || (method === "DELETE" && /^\/admin\/site-media\/[0-9a-f-]+$/i.test(pathname))
    || (method === "PUT" && /^\/admin\/payment-gateways\/[a-z0-9_-]+$/i.test(pathname))
    || (method === "PATCH" && /^\/admin\/(?:rooms|room-types|housekeeping-tasks|maintenance-requests)\/[0-9a-f-]+$/i.test(pathname))
    || (method === "POST" && /^\/admin\/bookings\/[0-9a-f-]+\/(?:confirm|cancel)$/i.test(pathname))
    || (method === "PATCH" && /^\/admin\/bookings\/[0-9a-f-]+\/rooms$/i.test(pathname))
    || (method === "POST" && pathname === "/admin/finance/daily-close")
    || (method === "POST" && /^\/admin\/finance\/daily-close\/[0-9a-f-]+\/(?:refresh|close)$/i.test(pathname))
    || (method === "PATCH" && /^\/admin\/finance\/daily-close\/[0-9a-f-]+\/items\/[0-9a-f-]+$/i.test(pathname))
    || (method === "POST" && /^\/admin\/payments\/[0-9a-f-]+\/refunds$/i.test(pathname))
    || (method === "POST" && /^\/admin\/refunds\/[0-9a-f-]+\/manual-outcome$/i.test(pathname))
    || (method === "POST" && /^\/admin\/folios\/[0-9a-f-]+\/(?:entries|payments|close)$/i.test(pathname))
    || (method === "POST" && ["/admin/access/staff", "/admin/access/roles"].includes(pathname))
    || (method === "PATCH" && /^\/admin\/access\/(?:staff|roles)\/[0-9a-f-]+$/i.test(pathname))
    || (method === "POST" && /^\/admin\/access\/staff\/[0-9a-f-]+\/invite$/i.test(pathname))
    || (method === "DELETE" && /^\/admin\/access\/staff\/[0-9a-f-]+$/i.test(pathname));
  if (succeeded && hasDetailedAudit) return;
  try {
    const principal = await resolveSessionPrincipal(c.env.HYPERDRIVE.connectionString, readSessionCookie(c.req.header("cookie")));
    if (!principal) return;
    const segments = pathname.split("/").filter(Boolean);
    const rootEntity = segments[1] ?? "admin";
    const entityType = ({ "site-settings": "hotel_profile", "site-media": "hotel_media", "payment-gateways": "payment_gateway", "room-types": "room_type", "housekeeping-tasks": "housekeeping_task", "maintenance-requests": "maintenance_request", "service-sales": "service_sale", "service-catalog": "service_catalog_item", "service-stock": "service_stock_movement", expenses: "expense", access: "staff_account", payments: "payment", bookings: "booking", rooms: "room", refunds: "refund", "daily-close": "daily_finance_close" } as Record<string, string>)[rootEntity] ?? rootEntity.replaceAll("-", "_");
    const entityId = segments.find((segment) => /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(segment)) ?? null;
    const requestId = c.req.header("cf-ray")?.slice(0, 100) || crypto.randomUUID();
    const ipAddress = c.req.header("cf-connecting-ip") ?? null;
    const db = getDb(c.env.HYPERDRIVE.connectionString);
    await db.insert(auditLogs).values({ actorUserId: principal.userId, action: `staff.${method.toLowerCase()}.${entityType}.${succeeded ? "succeeded" : "rejected"}`, entityType, entityId, requestId, ipAddress, afterData: { method, path: pathname, statusCode: c.res.status } });
  } catch (error) {
    console.error("Admin activity audit could not be recorded", error);
  }
});

function sameOriginRequest(c: Context<{ Bindings: Env }>) {
  const origin = c.req.header("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(c.req.url).origin; } catch { return false; }
}

function noStore(c: Context<{ Bindings: Env }>) {
  c.header("Cache-Control", "no-store, private");
  c.header("Pragma", "no-cache");
}

function guestBillingDatabaseError(error: unknown) {
  const candidate = error as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } };
  const code = String(candidate?.code ?? candidate?.cause?.code ?? "");
  const message = String(candidate?.message ?? candidate?.cause?.message ?? "");
  return code === "42P01" && /guest_folios|folio_entries|folio_payments|folio_refunds|folio_invoices/i.test(message)
    ? "Guest billing database setup is pending. Apply migration 0012_guest_folios.sql, then refresh this page."
    : null;
}

async function staffAccess(c: Context<{ Bindings: Env }>, permissionKey: string) {
  const principal = await resolveSessionPrincipal(c.env.HYPERDRIVE.connectionString, readSessionCookie(c.req.header("cookie")));
  if (!principal) return { principal: null, db: null, allowed: false };
  const db = getDb(c.env.HYPERDRIVE.connectionString);
  if (principal.isSuperAdministrator) return { principal, db, allowed: true };
  const grants = await db.select({ permission: permissions.permissionKey }).from(userRoles)
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
    .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(and(
      eq(userRoles.userId, principal.userId),
      eq(permissions.permissionKey, permissionKey),
      or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, new Date())),
    )).limit(1);
  return { principal, db, allowed: grants.length > 0 };
}

const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

function allocateMoneyCents(totalCents: number, weights: number[], capacities?: number[]): number[] {
  const allocated = weights.map(() => 0);
  let remaining = totalCents;
  while (remaining > 0) {
    const active = weights.map((_, i) => i).filter((i) => (capacities?.[i] ?? Number.MAX_SAFE_INTEGER) > allocated[i] && weights[i] > 0);
    if (!active.length) throw new Error("Unable to allocate order adjustment across service items.");
    const weightTotal = active.reduce((sum, i) => sum + weights[i], 0);
    const shares = active.map((i) => ({ i, exact: remaining * weights[i] / weightTotal }));
    let applied = 0;
    for (const { i, exact } of shares) {
      const capacity = (capacities?.[i] ?? Number.MAX_SAFE_INTEGER) - allocated[i];
      const cents = Math.min(capacity, Math.floor(exact));
      allocated[i] += cents;
      applied += cents;
    }
    remaining -= applied;
    if (!remaining) break;
    let pennyApplied = 0;
    for (const { i } of shares.sort((a, b) => (b.exact - Math.floor(b.exact)) - (a.exact - Math.floor(a.exact)))) {
      if (!remaining) break;
      if ((capacities?.[i] ?? Number.MAX_SAFE_INTEGER) <= allocated[i]) continue;
      allocated[i] += 1;
      remaining -= 1;
      pennyApplied += 1;
    }
    if (!applied && !pennyApplied) throw new Error("Unable to allocate order adjustment across service items.");
  }
  return allocated;
}
const roomOperationalStatuses = ["operational", "out_of_service", "maintenance"] as const;
const roomHousekeepingStatuses = ["clean", "dirty", "in_progress", "inspected"] as const;
const imageMimeTypes: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", mp4: "video/mp4", webm: "video/webm" };
function isValidRoomTypeImageUrl(value: string) {
  if (!value) return true;
  if (/^\/api\/media\/room-types\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}

app.get("/health", (c) => c.json({ status: "ok", service: "regal-empire-api" }));

app.get("/site-settings", async (c) => {
  try {
    const db = getDb(c.env.HYPERDRIVE.connectionString);
    const [profile] = await db.select().from(hotelProfile).where(eq(hotelProfile.id, 1)).limit(1);
    const [links] = await db.select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, "public_links")).limit(1);
    const [appearance] = await db.select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, "site_appearance")).limit(1);
    const media = await db.select({ id: hotelMedia.id, mediaType: hotelMedia.mediaType, url: hotelMedia.url, altText: hotelMedia.altText, sortOrder: hotelMedia.sortOrder })
      .from(hotelMedia).where(eq(hotelMedia.isActive, true)).orderBy(hotelMedia.sortOrder);
    return c.json({ profile: profile ?? null, links: links?.value ?? {}, appearance: appearance?.value ?? {}, media });
  } catch (error) {
    console.error("Public site settings load failed", error);
    return c.json({ error: "Public site settings are temporarily unavailable." }, 503);
  }
});

app.get("/admin/site-settings", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "settings.manage");
  if (!access.principal) return c.json({ error: "Sign in to manage site settings." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage site settings." }, 403);
  try {
    const [profile] = await access.db.select().from(hotelProfile).where(eq(hotelProfile.id, 1)).limit(1);
    const [links] = await access.db.select({ value: siteSettings.value, updatedAt: siteSettings.updatedAt }).from(siteSettings).where(eq(siteSettings.key, "public_links")).limit(1);
    const [appearance] = await access.db.select({ value: siteSettings.value, updatedAt: siteSettings.updatedAt }).from(siteSettings).where(eq(siteSettings.key, "site_appearance")).limit(1);
    const media = await access.db.select().from(hotelMedia).orderBy(hotelMedia.mediaType, hotelMedia.sortOrder, hotelMedia.createdAt);
    return c.json({ profile: profile ?? null, links: links?.value ?? {}, appearance: appearance?.value ?? {}, settingsUpdatedAt: links?.updatedAt ?? null, media });
  } catch (error) {
    console.error("Admin site settings load failed", error);
    return c.json({ error: "Site settings are temporarily unavailable." }, 503);
  }
});

app.patch("/admin/site-settings", async (c) => {
  const access = await staffAccess(c, "settings.manage");
  if (!access.principal) return c.json({ error: "Sign in to save site settings." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to save site settings." }, 403);
  const body = await c.req.raw.clone().json().catch(() => null) as Record<string, unknown> | null;
  const profile = body?.profile as Record<string, unknown> | null;
  const links = body?.links as Record<string, unknown> | null;
  const appearanceInput = body?.appearance as Record<string, unknown> | null;
  const stringField = (value: unknown) => typeof value === "string" ? value.trim() : "";
  if (!profile || !links || !appearanceInput) return c.json({ error: "Hotel profile, public links, and appearance are required." }, 400);
  const values = {
    name: stringField(profile.name), slug: stringField(profile.slug).toLowerCase(), description: stringField(profile.description),
    addressLine1: stringField(profile.addressLine1), addressLine2: stringField(profile.addressLine2) || null,
    city: stringField(profile.city), region: stringField(profile.region), postalCode: stringField(profile.postalCode) || null,
    countryCode: stringField(profile.countryCode).toUpperCase(), timezone: stringField(profile.timezone), currencyCode: stringField(profile.currencyCode).toUpperCase(),
    email: stringField(profile.email) || null, phone: stringField(profile.phone) || null,
    websiteUrl: stringField(profile.websiteUrl) || null, logoUrl: stringField(profile.logoUrl) || null,
  };
  const linkValues = Object.fromEntries(["maps", "mapEmbed", "facebook", "instagram", "tiktok", "privacy", "cancellation", "terms", "refunds"].map((key) => [key, stringField(links[key])]));
  const appearance = {
    accentColor: stringField(appearanceInput.accentColor), darkColor: stringField(appearanceInput.darkColor),
    seasonalDecorationsEnabled: appearanceInput.seasonalDecorationsEnabled === true,
    seasonalTheme: stringField(appearanceInput.seasonalTheme),
  };
  const safeWebUrl = (value: string) => { try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; } catch { return false; } };
  const safeLogoUrl = (value: string) => safeWebUrl(value) || /^\/api\/media\/site\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/i.test(value);
  if (values.name.length < 2 || values.name.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(values.slug) || values.slug.length > 180
    || values.description.length > 8000 || !values.addressLine1 || values.addressLine1.length > 200 || values.addressLine2 && values.addressLine2.length > 200
    || !values.city || values.city.length > 120 || !values.region || values.region.length > 120 || values.postalCode && values.postalCode.length > 20
    || !/^[A-Z]{2}$/.test(values.countryCode) || values.timezone.length < 3 || values.timezone.length > 64 || !/^[A-Z]{3}$/.test(values.currencyCode)
    || values.email && (!/^\S+@\S+\.\S+$/.test(values.email) || values.email.length > 254) || values.phone && values.phone.length > 32
    || values.websiteUrl && !safeWebUrl(values.websiteUrl) || values.logoUrl && !safeLogoUrl(values.logoUrl)
    || Object.values(linkValues).some((value) => value.length > 1000 || (value && !safeWebUrl(value)))
    || !/^#[0-9a-f]{6}$/i.test(appearance.accentColor) || !/^#[0-9a-f]{6}$/i.test(appearance.darkColor)
    || !["christmas", "easter", "salah", "valentines", "halloween"].includes(appearance.seasonalTheme)) return c.json({ error: "Check the hotel details, public links, colors, and seasonal appearance." }, 400);
  try {
    await access.db.transaction(async (tx) => {
      await tx.update(hotelProfile).set({ ...values, updatedAt: new Date() }).where(eq(hotelProfile.id, 1));
      await tx.insert(siteSettings).values({ key: "public_links", value: linkValues, updatedBy: access.principal!.userId, updatedAt: new Date() })
        .onConflictDoUpdate({ target: siteSettings.key, set: { value: linkValues, updatedBy: access.principal!.userId, updatedAt: new Date() } });
      await tx.insert(siteSettings).values({ key: "site_appearance", value: appearance, updatedBy: access.principal!.userId, updatedAt: new Date() })
        .onConflictDoUpdate({ target: siteSettings.key, set: { value: appearance, updatedBy: access.principal!.userId, updatedAt: new Date() } });
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "site_settings.updated", entityType: "hotel_profile", afterData: { name: values.name, slug: values.slug, websiteUrl: values.websiteUrl } });
    });
    return c.json({ message: "Hotel profile and public links saved." });
  } catch (error) {
    console.error("Site settings save failed", error);
    return c.json({ error: "Site settings could not be saved." }, 503);
  }
});

app.post("/admin/site-media", async (c) => {
  const access = await staffAccess(c, "settings.manage");
  if (!access.principal) return c.json({ error: "Sign in to add site media." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage site media." }, 403);
  const body = await c.req.raw.clone().json().catch(() => null) as Record<string, unknown> | null;
  const mediaType = body?.mediaType;
  const url = typeof body?.url === "string" ? body.url.trim() : "";
  const altText = typeof body?.altText === "string" ? body.altText.trim() : "";
  const sortOrder = Number(body?.sortOrder ?? 0);
  if (!(["hero", "gallery"].includes(String(mediaType))) || !/^\/api\/media\/site\/[0-9a-f-]{36}\.(?:jpg|png|webp|mp4|webm)$/.test(url)
    || altText.length > 500 || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10000) return c.json({ error: "Choose a valid uploaded image, media type, alt text, and order." }, 400);
  try {
    const [item] = await access.db.insert(hotelMedia).values({ mediaType: mediaType as string, url, altText, sortOrder }).returning({ id: hotelMedia.id });
    await access.db.insert(auditLogs).values({ actorUserId: access.principal.userId, action: "site_media.created", entityType: "hotel_media", entityId: item.id, afterData: { mediaType, url, sortOrder } });
    return c.json({ id: item.id, message: "Site image added." }, 201);
  } catch (error) {
    console.error("Site media creation failed", error);
    return c.json({ error: "Site image could not be saved." }, 503);
  }
});

app.delete("/admin/site-media/:id", async (c) => {
  const access = await staffAccess(c, "settings.manage");
  if (!access.principal) return c.json({ error: "Sign in to remove site media." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage site media." }, 403);
  const mediaId = c.req.param("id");
  if (!isUuid(mediaId)) return c.json({ error: "Invalid site image." }, 400);
  try {
    const [item] = await access.db.delete(hotelMedia).where(eq(hotelMedia.id, mediaId)).returning({ url: hotelMedia.url });
    if (!item) return c.json({ error: "Site image not found." }, 404);
    if (item.url.startsWith("/api/media/site/")) {
      try { await c.env.MEDIA_BUCKET.delete(item.url.replace("/api/media/", "")); } catch (error) { console.error("Site image object cleanup failed", error); }
    }
    await access.db.insert(auditLogs).values({ actorUserId: access.principal.userId, action: "site_media.deleted", entityType: "hotel_media", entityId: mediaId });
    return c.json({ message: "Site image removed." });
  } catch (error) {
    console.error("Site media removal failed", error);
    return c.json({ error: "Site image could not be removed." }, 503);
  }
});

app.get("/payment-methods", async (c) => {
  try {
    const db = getDb(c.env.HYPERDRIVE.connectionString);
    const enabled = await db.select({ providerCode: paymentGatewayConfigs.providerCode, environment: paymentGatewayConfigs.environment, displayOrder: paymentGatewayConfigs.displayOrder })
      .from(paymentGatewayConfigs).where(and(eq(paymentGatewayConfigs.isEnabled, true), eq(paymentGatewayConfigs.credentialStatus, "valid")))
      .orderBy(paymentGatewayConfigs.displayOrder);
    const configured = new Set(enabled.map((gateway) => gateway.providerCode));
    const methods = [
      { code: "paystack", name: "Paystack", available: configured.has("paystack") },
      { code: "flutterwave", name: "Flutterwave", available: configured.has("flutterwave") },
      { code: "globalpay", name: "GlobalPay", available: configured.has("globalpay") },
      { code: "monnify", name: "Monnify", available: configured.has("monnify") },
    ];
    return c.json({ methods });
  } catch (error) {
    console.error("Payment method list failed", error);
    return c.json({ error: "Payment options are temporarily unavailable." }, 503);
  }
});

app.get("/admin/payment-gateways", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "gateways.manage");
  if (!access.principal) return c.json({ error: "Sign in to manage payment gateways." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage payment gateways." }, 403);
  try {
    const configs = await access.db.select({ id: paymentGatewayConfigs.id, providerCode: paymentGatewayConfigs.providerCode, environment: paymentGatewayConfigs.environment,
      isEnabled: paymentGatewayConfigs.isEnabled, credentialStatus: paymentGatewayConfigs.credentialStatus, displayOrder: paymentGatewayConfigs.displayOrder,
      hasSecret: paymentGatewayConfigs.secretKeyCiphertext, hasApiKey: paymentGatewayConfigs.apiKeyCiphertext, contractCode: paymentGatewayConfigs.contractCode,
      updatedAt: paymentGatewayConfigs.updatedAt,
    }).from(paymentGatewayConfigs).orderBy(paymentGatewayConfigs.displayOrder, paymentGatewayConfigs.providerCode, paymentGatewayConfigs.environment);
    return c.json({ gateways: configs.map(({ hasSecret, hasApiKey, ...config }) => ({ ...config, hasSecret: Boolean(hasSecret), hasApiKey: Boolean(hasApiKey) })) });
  } catch (error) {
    console.error("Payment gateway settings load failed", error);
    return c.json({ error: "Payment gateway settings are temporarily unavailable." }, 503);
  }
});

app.put("/admin/payment-gateways/:providerCode", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "gateways.manage");
  if (!access.principal) return c.json({ error: "Sign in to manage payment gateways." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage payment gateways." }, 403);
  const providerCode = c.req.param("providerCode");
  if (!["paystack", "flutterwave", "globalpay", "monnify"].includes(providerCode)) return c.json({ error: "Payment provider is not supported." }, 400);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const environment = body?.environment === "live" ? "live" : body?.environment === "test" ? "test" : "";
  const isEnabled = body?.isEnabled === true;
  const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
  const secretKey = typeof body?.secretKey === "string" ? body.secretKey.trim() : "";
  const contractCode = typeof body?.contractCode === "string" ? body.contractCode.trim() : "";
  if (!environment || apiKey.length > 4000 || secretKey.length > 4000 || contractCode.length > 80) return c.json({ error: "Enter valid payment gateway settings." }, 400);
  try {
    const [existing] = await access.db.select().from(paymentGatewayConfigs).where(and(eq(paymentGatewayConfigs.providerCode, providerCode), eq(paymentGatewayConfigs.environment, environment))).limit(1);
    const apiParts = apiKey ? await encryptGatewayCredential(apiKey, c.env.PAYMENT_CONFIG_KEK)
      : !existing?.apiKeyCiphertext && existing?.publicKey ? await encryptGatewayCredential(existing.publicKey, c.env.PAYMENT_CONFIG_KEK) : null;
    const secretParts = secretKey ? await encryptGatewayCredential(secretKey, c.env.PAYMENT_CONFIG_KEK) : null;
    const hasApiKey = Boolean(apiParts?.ciphertext || existing?.apiKeyCiphertext || existing?.publicKey);
    const hasSecret = Boolean(secretParts?.ciphertext || existing?.secretKeyCiphertext);
    const requiresApiKey = ["globalpay", "monnify"].includes(providerCode);
    const requiresSecret = providerCode !== "globalpay";
    if (isEnabled && ((requiresApiKey && !hasApiKey) || (requiresSecret && !hasSecret) || (providerCode === "monnify" && !(contractCode || existing?.contractCode)))) {
      return c.json({ error: providerCode === "monnify" ? "Add the encrypted API key, secret key, and contract code before enabling Monnify." : providerCode === "globalpay" ? "Add the API key before enabling GlobalPay." : `Add the secret key before enabling ${providerCode}.` }, 400);
    }
    const values = {
      isEnabled, publicKey: null, contractCode: contractCode || existing?.contractCode || null,
      ...(apiParts ? { apiKeyCiphertext: apiParts.ciphertext, apiKeyNonce: apiParts.nonce, encryptionKeyVersion: apiParts.keyVersion } : {}),
      ...(secretParts ? { secretKeyCiphertext: secretParts.ciphertext, secretKeyNonce: secretParts.nonce, encryptionKeyVersion: secretParts.keyVersion } : {}),
      credentialStatus: (!requiresApiKey || hasApiKey) && (!requiresSecret || hasSecret) ? "valid" : "unconfigured", configuredBy: existing?.configuredBy ?? access.principal.userId,
      updatedBy: access.principal.userId, updatedAt: new Date(),
    };
    const [saved] = existing
      ? await access.db.update(paymentGatewayConfigs).set(values).where(eq(paymentGatewayConfigs.id, existing.id)).returning({ id: paymentGatewayConfigs.id, providerCode: paymentGatewayConfigs.providerCode, environment: paymentGatewayConfigs.environment, isEnabled: paymentGatewayConfigs.isEnabled, credentialStatus: paymentGatewayConfigs.credentialStatus })
      : await access.db.insert(paymentGatewayConfigs).values({ providerCode, environment, displayOrder: ["paystack", "flutterwave", "globalpay", "monnify"].indexOf(providerCode) + 1, ...values }).returning({ id: paymentGatewayConfigs.id, providerCode: paymentGatewayConfigs.providerCode, environment: paymentGatewayConfigs.environment, isEnabled: paymentGatewayConfigs.isEnabled, credentialStatus: paymentGatewayConfigs.credentialStatus });
    await access.db.insert(auditLogs).values({ actorUserId: access.principal.userId, action: "payment_gateway.updated", entityType: "payment_gateway", entityId: saved.id, afterData: { providerCode, environment, isEnabled, credentialsRotated: Boolean(secretParts || apiParts) } });
    const gatewayName: Record<string, string> = { paystack: "Paystack", flutterwave: "Flutterwave", globalpay: "GlobalPay", monnify: "Monnify" };
    return c.json({ gateway: saved, message: `${gatewayName[providerCode]} ${isEnabled ? "enabled" : "disabled"} for ${environment}.` });
  } catch (error) {
    console.error("Payment gateway settings update failed", error);
    return c.json({ error: "Payment gateway settings could not be saved." }, 503);
  }
});

type GatewayJson = { data?: Record<string, unknown>; responseBody?: Record<string, unknown>; responseCode?: string; requestSuccessful?: boolean; isSuccessful?: boolean; error?: unknown; successMessage?: string; responseDescription?: string; status?: string | boolean; message?: string; reference?: string; authorization_url?: string; link?: string; checkoutUrl?: string; transactionReference?: string; paymentReference?: string };
const gatewayRequest = (input: string, init: RequestInit = {}) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) });
function paymentApiBase(providerCode: string, environment: string) {
  const test = environment !== "live";
  if (providerCode === "paystack") return "https://api.paystack.co";
  if (providerCode === "flutterwave") return "https://api.flutterwave.com/v3";
  if (providerCode === "globalpay") return "https://paygw.globalpay.com.ng/globalpay-paymentgateway/api";
  if (providerCode === "monnify") return test ? "https://sandbox.monnify.com" : "https://api.monnify.com";
  throw new Error("Unsupported payment gateway.");
}

async function monnifyAccessToken(baseUrl: string, apiKey: string, secretKey: string) {
  const response = await gatewayRequest(`${baseUrl}/api/v1/auth/login`, { method: "POST", headers: { Authorization: `Basic ${btoa(`${apiKey}:${secretKey}`)}`, "Content-Type": "application/json" } });
  const result = await response.json() as { requestSuccessful?: boolean; responseBody?: { accessToken?: string } };
  if (!response.ok || !result.requestSuccessful || !result.responseBody?.accessToken) throw new Error("The Monnify credentials could not authorize a payment.");
  return result.responseBody.accessToken;
}

async function initializeHostedPayment(providerCode: string, environment: string, publicKey: string, secretKey: string, contractCode: string, amount: number, currency: string, email: string, guestName: string, phone: string, paymentReference: string, callbackUrl: string): Promise<{ checkoutUrl: string; providerTransactionReference: string | null; response: GatewayJson }> {
  const baseUrl = paymentApiBase(providerCode, environment);
  let response: Response;
  if (providerCode === "paystack") {
    response = await gatewayRequest(`${baseUrl}/transaction/initialize`, { method: "POST", headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ email, amount: String(Math.round(amount * 100)), currency, reference: paymentReference, callback_url: callbackUrl, metadata: { booking_reference: paymentReference } }) });
  } else if (providerCode === "flutterwave") {
    const [firstName, ...rest] = guestName.split(/\s+/);
    response = await gatewayRequest(`${baseUrl}/payments`, { method: "POST", headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ tx_ref: paymentReference, amount, currency, redirect_url: callbackUrl, customer: { email, name: guestName, phonenumber: phone }, meta: { booking_reference: paymentReference }, customizations: { title: "Regal Empire Luxury Hotel", description: `Hotel reservation ${paymentReference}` }, ...(firstName ? { customer: { email, name: guestName, phonenumber: phone, firstname: firstName, lastname: rest.join(" ") } } : {}) }) });
  } else if (providerCode === "globalpay") {
    const [firstName, ...rest] = guestName.split(/\s+/);
    response = await gatewayRequest(`${baseUrl}/paymentgateway/generate-payment-link`, { method: "POST", headers: { apikey: publicKey || secretKey, language: "en", "Content-Type": "application/json" }, body: JSON.stringify({ amount, merchantTransactionReference: paymentReference, redirectUrl: callbackUrl, customer: { firstName, lastName: rest.join(" "), currency, phoneNumber: phone, emailAddress: email } }) });
  } else {
    const token = await monnifyAccessToken(baseUrl, publicKey, secretKey);
    response = await gatewayRequest(`${baseUrl}/api/v1/merchant/transactions/init-transaction`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ amount, customerName: guestName, customerEmail: email, paymentReference, paymentDescription: `Regal Empire hotel reservation ${paymentReference}`, currencyCode: currency, contractCode: contractCode || publicKey, redirectUrl: callbackUrl, paymentMethods: ["CARD", "ACCOUNT_TRANSFER"] }) });
  }
  const result = await response.json().catch(() => ({})) as GatewayJson;
  const gatewayError = typeof result.error === "string" ? result.error : typeof result.message === "string" ? result.message : typeof result.responseDescription === "string" ? result.responseDescription : "The selected payment gateway could not start checkout.";
  if (!response.ok || providerCode === "globalpay" && result.isSuccessful === false) throw new Error(gatewayError);
  const rawPayload = result.data ?? result.responseBody ?? result;
  const payload = (Array.isArray(rawPayload) ? rawPayload[0] ?? {} : rawPayload) as Record<string, unknown>;
  const checkoutUrl = [payload.authorization_url, payload.link, payload.checkoutUrl].find((value): value is string => typeof value === "string" && /^https:\/\//.test(value));
  if (!checkoutUrl) throw new Error("The selected payment gateway returned no secure checkout link.");
  const providerTransactionReference = [payload.reference, payload.transactionReference].find((value): value is string => typeof value === "string") ?? null;
  return { checkoutUrl, providerTransactionReference, response: result };
}

async function verifyHostedPayment(providerCode: string, environment: string, publicKey: string, secretKey: string, providerReference: string, merchantReference: string, amount: number, currency: string) {
  const baseUrl = paymentApiBase(providerCode, environment);
  let response: Response;
  if (providerCode === "paystack") {
    response = await gatewayRequest(`${baseUrl}/transaction/verify/${encodeURIComponent(merchantReference)}`, { headers: { Authorization: `Bearer ${secretKey}` } });
  } else if (providerCode === "flutterwave") {
    if (!/^\d+$/.test(providerReference)) throw new Error("Flutterwave did not return a valid transaction ID.");
    response = await gatewayRequest(`${baseUrl}/transactions/${encodeURIComponent(providerReference)}/verify`, { headers: { Authorization: `Bearer ${secretKey}` } });
  } else if (providerCode === "globalpay") {
    response = await gatewayRequest(`${baseUrl}/paymentgateway/query-single-transaction-by-merchant-reference/${encodeURIComponent(merchantReference)}`, { method: "GET", headers: { apikey: publicKey || secretKey, transactionreference: providerReference || merchantReference } });
  } else {
    const token = await monnifyAccessToken(baseUrl, publicKey, secretKey);
    response = await gatewayRequest(`${baseUrl}/api/v2/transactions/${encodeURIComponent(providerReference)}?paymentReference=${encodeURIComponent(merchantReference)}`, { headers: { Authorization: `Bearer ${token}` } });
  }
  const result = await response.json().catch(() => ({})) as GatewayJson;
  if (!response.ok) throw new Error("Payment status could not be verified with the gateway.");
  const rawPayload = result.data ?? result.responseBody ?? result;
  const payload = (Array.isArray(rawPayload) ? rawPayload[0] ?? {} : rawPayload) as Record<string, unknown>;
  const status = String(payload.status ?? payload.paymentStatus ?? payload.transactionStatus ?? "").toLowerCase();
  const receivedAmountRaw = payload.amount ?? payload.amountPaid ?? payload.amountFromMerchant;
  const receivedCurrency = String(payload.currency ?? payload.currencyCode ?? currency).toUpperCase();
  const receivedReference = String(payload.reference ?? payload.tx_ref ?? payload.paymentReference ?? payload.merchantTransactionReference ?? merchantReference);
  const receivedAmount = Number(receivedAmountRaw);
  const paid = ["success", "successful", "paid"].includes(status)
    && (providerCode === "paystack" ? receivedAmount === Math.round(amount * 100) : Math.abs(receivedAmount - amount) < 0.01)
    && receivedCurrency === currency.toUpperCase()
    && (receivedReference === merchantReference || providerCode === "globalpay");
  const failed = ["failed", "failure", "cancelled", "canceled", "abandoned", "expired", "declined", "reversed"].includes(status);
  return { paid, failed: !paid && failed, response: result, providerTransactionReference: String(payload.id ?? payload.transactionReference ?? payload.transRef ?? providerReference ?? "") };
}

app.get("/media/:category/:filename", async (c) => {
  const category = c.req.param("category");
  const filename = c.req.param("filename");
  if (!/^(?:room-types|rooms|site)$/.test(category) || !/^[0-9a-f-]{36}\.(?:jpg|png|webp|mp4|webm)$/.test(filename)) return c.json({ error: "Media not found." }, 404);
  const key = `${category}/${filename}`;
  try {
    const object = await c.env.MEDIA_BUCKET.get(key);
    if (!object) return c.json({ error: "Media not found." }, 404);
    const extension = filename.slice(filename.lastIndexOf(".") + 1);
    const headers = new Headers({ "Content-Type": imageMimeTypes[extension], "Cache-Control": "public, max-age=31536000, immutable", ETag: object.httpEtag, "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes" });
    const requestedRange = c.req.header("range");
    if ((extension === "mp4" || extension === "webm") && requestedRange) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(requestedRange);
      if (!match) { headers.set("Content-Range", `bytes */${object.size}`); return new Response(null, { status: 416, headers }); }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), object.size - 1) : object.size - 1;
      if (start >= object.size || end < start) { headers.set("Content-Range", `bytes */${object.size}`); return new Response(null, { status: 416, headers }); }
      const length = end - start + 1;
      const rangedObject = await c.env.MEDIA_BUCKET.get(key, { range: { offset: start, length } });
      if (!rangedObject) return c.json({ error: "Media not found." }, 404);
      headers.set("Content-Range", `bytes ${start}-${end}/${object.size}`);
      headers.set("Content-Length", String(length));
      return new Response(rangedObject.body, { status: 206, headers });
    }
    headers.set("Content-Length", String(object.size));
    return new Response(object.body, { headers });
  } catch (error) {
    console.error("Site media load failed", error);
    return c.json({ error: "Media storage is temporarily unavailable." }, 503);
  }
});

app.post("/admin/media/:category", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const contentType = c.req.header("content-type")?.toLowerCase() ?? "";
  const category = c.req.param("category");
  if (category !== "rooms" && category !== "room-types" && category !== "site") return c.json({ error: "Choose a valid image category." }, 400);
  const mimeToExtension: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", ...(category === "site" ? { "video/mp4": "mp4", "video/webm": "webm" } : {}) };
  const mimeType = contentType.split(";")[0].trim();
  const extension = mimeToExtension[mimeType];
  const contentLength = Number(c.req.header("content-length") ?? 0);
  const isVideo = extension === "mp4" || extension === "webm";
  const maximumBytes = isVideo ? 90 * 1024 * 1024 : 8 * 1024 * 1024;
  if (!extension) return c.json({ error: category === "site" ? "Upload an MP4, WebM, JPEG, PNG, or WebP file." : "Upload a JPEG, PNG, or WebP image." }, 415);
  if (isVideo && (!contentLength || contentLength > maximumBytes)) return c.json({ error: "Hero videos must be under 90 MB." }, 413);
  if (!isVideo && contentLength > maximumBytes) return c.json({ error: "Images must be 8 MB or smaller." }, 413);
  try {
    const access = await staffAccess(c, category === "site" ? "settings.manage" : "rooms.manage");
    if (!access.principal) return c.json({ error: "Sign in to upload hotel images." }, 401);
    if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to upload hotel images." }, 403);
    const key = `${category}/${crypto.randomUUID()}.${extension}`;
    if (isVideo) {
      const stream = c.req.raw.body;
      if (!stream) return c.json({ error: "Choose a video to upload." }, 400);
      await c.env.MEDIA_BUCKET.put(key, stream, { httpMetadata: { contentType: mimeType, cacheControl: "public, max-age=31536000, immutable" } });
      return c.json({ imageUrl: `/api/media/${key}` }, 201);
    }
    const reader = c.req.raw.body?.getReader();
    if (!reader) return c.json({ error: "Choose an image to upload." }, 400);
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > 8 * 1024 * 1024) {
        await reader.cancel();
        return c.json({ error: "Images must be 8 MB or smaller." }, 413);
      }
      chunks.push(value);
    }
    if (!totalBytes) return c.json({ error: "Choose an image to upload." }, 400);
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const jpeg = extension === "jpg" && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const png = extension === "png" && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const webp = extension === "webp" && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
    if (!jpeg && !png && !webp) return c.json({ error: "The file contents do not match a supported image type." }, 415);
    await c.env.MEDIA_BUCKET.put(key, bytes, { httpMetadata: { contentType: contentType.split(";")[0].trim(), cacheControl: "public, max-age=31536000, immutable" } });
    return c.json({ imageUrl: `/api/media/${key}` }, 201);
  } catch (error) {
    console.error("Room image upload failed", error);
    return c.json({ error: "The image could not be uploaded. Check that media storage is configured." }, 503);
  }
});

app.post("/auth/login", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) return c.json({ field: "email", error: "Enter a valid email address." }, 400);
  if (!password || password.length > 128 || new TextEncoder().encode(password).length > 1024) return c.json({ field: "password", error: "Enter a password up to 128 characters long." }, 400);

  const db = getDb(c.env.HYPERDRIVE.connectionString);
  try {
    // Credential reads must bypass any Hyperdrive SELECT cache after password resets.
    const [user] = await db.select().from(users).where(eq(users.emailNormalized, email)).for("update").limit(1);
    const validPassword = await verifyPasswordOrDummy(password, user?.passwordHash);
    const currentlyLocked = Boolean(user?.lockedUntil && user.lockedUntil.getTime() > Date.now());
    if (!user) return c.json({ field: "email", error: "No staff account uses this email address." }, 401);
    if (!validPassword) {
      if (user.accountStatus === "active" && !currentlyLocked) {
        const [updated] = await db.update(users).set({
          failedLoginCount: sql`CASE WHEN ${users.lockedUntil} IS NOT NULL AND ${users.lockedUntil} <= now() THEN 1 ELSE ${users.failedLoginCount} + 1 END`,
          lockedUntil: sql`CASE WHEN ${users.lockedUntil} IS NOT NULL AND ${users.lockedUntil} > now() THEN ${users.lockedUntil} WHEN ${users.failedLoginCount} >= 4 THEN now() + interval '15 minutes' ELSE NULL END`,
          updatedAt: new Date(),
        }).where(and(eq(users.id, user.id), or(isNull(users.lockedUntil), lte(users.lockedUntil, new Date())))).returning({ lockedUntil: users.lockedUntil });
        if (updated?.lockedUntil && updated.lockedUntil.getTime() > Date.now()) {
          return c.json({ field: "account", error: "Too many incorrect passwords. This account is temporarily locked for 15 minutes." }, 423);
        }
      }
      return c.json({ field: "password", error: "This password doesn’t match the email address." }, 401);
    }
    if (user.accountStatus !== "active") {
      return c.json({ field: "account", error: "This staff account is not active. Contact the hotel administrator." }, 403);
    }
    if (currentlyLocked) {
      return c.json({ field: "account", error: "This account is temporarily locked. Please try again later." }, 423);
    }

    const token = newOpaqueToken();
    const expiresAt = new Date(Date.now() + SESSION_DURATION_SECONDS * 1000);
    const ipAddress = c.req.header("cf-connecting-ip") ?? null;
    const userAgent = (c.req.header("user-agent") ?? "").slice(0, 500) || null;
    await db.transaction(async (tx) => {
      await tx.update(users).set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(users.id, user.id));
      const [createdSession] = await tx.insert(authSessions).values({
        userId: user.id, refreshTokenHash: await hashOpaqueToken(token), expiresAt,
        lastUsedAt: new Date(), ipAddress, userAgent,
      }).returning({ id: authSessions.id });
      await tx.insert(auditLogs).values({ actorUserId: user.id, action: "staff.session.login.succeeded", entityType: "staff_session", entityId: createdSession.id, ipAddress, requestId: c.req.header("cf-ray")?.slice(0, 100) ?? null, afterData: { userAgent } });
    });
    c.header("Set-Cookie", sessionCookie(token, new URL(c.req.url).protocol === "https:"), { append: true });
    return c.json({ authenticated: true });
  } catch (error) {
    console.error("Staff login failed", error);
    return c.json({ error: "Sign-in is temporarily unavailable." }, 503);
  }
});

app.get("/auth/session", async (c) => {
  noStore(c);
  try {
    const token = readSessionCookie(c.req.header("cookie"));
    const principal = await resolveSessionPrincipal(c.env.HYPERDRIVE.connectionString, token);
    if (!principal) return c.json({ authenticated: false }, 401);
    const db = getDb(c.env.HYPERDRIVE.connectionString);
    const assignments = await db.select({ role: roles.code, permission: permissions.permissionKey })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(and(eq(userRoles.userId, principal.userId), or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, new Date()))));
    const roleCodes = [...new Set(assignments.map((row) => row.role))];
    const permissionKeys = [...new Set(assignments.map((row) => row.permission))];
    return c.json({ authenticated: true, user: {
      id: principal.userId, email: principal.email, firstName: principal.firstName, lastName: principal.lastName,
      isSuperAdministrator: principal.isSuperAdministrator, roles: roleCodes, permissions: permissionKeys,
    } });
  } catch (error) {
    console.error("Session lookup failed", error);
    return c.json({ error: "Session is temporarily unavailable." }, 503);
  }
});

app.post("/auth/logout", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const token = readSessionCookie(c.req.header("cookie"));
  try {
    if (token) {
      const db = getDb(c.env.HYPERDRIVE.connectionString);
      const principal = await resolveSessionPrincipal(c.env.HYPERDRIVE.connectionString, token);
      const ipAddress = c.req.header("cf-connecting-ip") ?? null;
      const userAgent = (c.req.header("user-agent") ?? "").slice(0, 500) || null;
      await db.transaction(async (tx) => {
        const [revokedSession] = await tx.update(authSessions).set({ revokedAt: new Date() }).where(and(
          eq(authSessions.refreshTokenHash, await hashOpaqueToken(token)), isNull(authSessions.revokedAt),
        )).returning({ id: authSessions.id });
        if (principal && revokedSession) await tx.insert(auditLogs).values({ actorUserId: principal.userId, action: "staff.session.logout.succeeded", entityType: "staff_session", entityId: revokedSession.id, ipAddress, requestId: c.req.header("cf-ray")?.slice(0, 100) ?? null, afterData: { userAgent } });
      });
    }
    c.header("Set-Cookie", sessionCookie("", new URL(c.req.url).protocol === "https:", 0), { append: true });
    return c.json({ authenticated: false });
  } catch (error) {
    console.error("Session logout failed", error);
    return c.json({ error: "Sign-out is temporarily unavailable." }, 503);
  }
});

app.post("/auth/change-password", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const token = readSessionCookie(c.req.header("cookie"));
  const principal = await resolveSessionPrincipal(c.env.HYPERDRIVE.connectionString, token);
  if (!principal || !token) return c.json({ error: "Sign in again to change your password." }, 401);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
  if (!currentPassword || currentPassword.length > 128) return c.json({ error: "Enter your current password." }, 400);
  if (newPassword.length < 12 || newPassword.length > 128 || new TextEncoder().encode(newPassword).length > 1024) return c.json({ error: "Choose a password between 12 and 128 characters." }, 400);
  const db = getDb(c.env.HYPERDRIVE.connectionString);
  try {
    const [account] = await db.select({ passwordHash: users.passwordHash, accountStatus: users.accountStatus }).from(users).where(eq(users.id, principal.userId)).limit(1);
    if (!account || account.accountStatus !== "active") return c.json({ error: "This account cannot change its password right now." }, 403);
    if (!await verifyPasswordOrDummy(currentPassword, account.passwordHash)) return c.json({ error: "Your current password does not match." }, 400);
    if (await verifyPasswordOrDummy(newPassword, account.passwordHash)) return c.json({ error: "Choose a password you have not used for this account." }, 400);
    const passwordHash = await hashPassword(newPassword);
    const currentTokenHash = await hashOpaqueToken(token);
    await db.transaction(async (tx) => {
      const [locked] = await tx.select({ passwordHash: users.passwordHash, accountStatus: users.accountStatus }).from(users).where(eq(users.id, principal.userId)).for("update").limit(1);
      if (!locked || locked.accountStatus !== "active" || locked.passwordHash !== account.passwordHash) throw new Error("ACCOUNT_CHANGED");
      await tx.update(users).set({ passwordHash, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null, updatedAt: new Date() }).where(eq(users.id, principal.userId));
      await tx.update(authSessions).set({ revokedAt: new Date() }).where(and(eq(authSessions.userId, principal.userId), sql`${authSessions.refreshTokenHash} <> ${currentTokenHash}`, isNull(authSessions.revokedAt)));
      await tx.insert(auditLogs).values({ actorUserId: principal.userId, action: "staff.password.changed", entityType: "staff_account", entityId: principal.userId, afterData: { otherSessionsRevoked: true } });
    });
    return c.json({ message: "Password changed. Other active sessions have been signed out." });
  } catch (error) {
    if (error instanceof Error && error.message === "ACCOUNT_CHANGED") return c.json({ error: "Your account changed during this request. Sign in again and retry." }, 409);
    console.error("Staff password change failed", error);
    return c.json({ error: "Your password could not be changed right now." }, 503);
  }
});

app.post("/auth/accept-invite", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const token = typeof body?.token === "string" ? body.token : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return c.json({ error: "This staff invitation link is invalid or has expired." }, 400);
  if (password.length < 12 || password.length > 128 || new TextEncoder().encode(password).length > 1024) return c.json({ error: "Choose a password between 12 and 128 characters." }, 400);
  try {
    const passwordHash = await hashPassword(password);
    const db = getDb(c.env.HYPERDRIVE.connectionString);
    const outcome = await db.transaction(async (tx) => {
      const [invite] = await tx.select({ id: passwordResetTokens.id, userId: passwordResetTokens.userId }).from(passwordResetTokens)
        .where(and(eq(passwordResetTokens.tokenHash, await hashOpaqueToken(token)), isNull(passwordResetTokens.usedAt), gt(passwordResetTokens.expiresAt, new Date())))
        .for("update").limit(1);
      if (!invite) return { error: "This staff invitation link is invalid or has expired." };
      const [account] = await tx.select({ accountStatus: users.accountStatus }).from(users).where(eq(users.id, invite.userId)).for("update").limit(1);
      if (!account || account.accountStatus !== "invited") return { error: "This account is no longer awaiting an invitation." };
      const now = new Date();
      await tx.update(passwordResetTokens).set({ usedAt: now }).where(and(eq(passwordResetTokens.userId, invite.userId), isNull(passwordResetTokens.usedAt)));
      await tx.update(users).set({ passwordHash, accountStatus: "active", emailVerifiedAt: now, passwordChangedAt: now, failedLoginCount: 0, lockedUntil: null, updatedAt: now }).where(eq(users.id, invite.userId));
      await tx.insert(auditLogs).values({ actorUserId: invite.userId, action: "staff.invitation.accepted", entityType: "staff_account", entityId: invite.userId });
      return { ok: true };
    });
    if ("error" in outcome) return c.json({ error: outcome.error }, 400);
    return c.json({ message: "Your staff account is ready. Sign in with your email and new password." });
  } catch (error) {
    console.error("Staff invitation acceptance failed", error);
    return c.json({ error: "The invitation could not be accepted. Please try again." }, 503);
  }
});

app.post("/auth/reset-password", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const token = typeof body?.token === "string" ? body.token : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return c.json({ error: "This password recovery link is invalid or has expired." }, 400);
  if (password.length < 12 || password.length > 128 || new TextEncoder().encode(password).length > 1024) return c.json({ error: "Choose a password between 12 and 128 characters." }, 400);
  let recoveryStage = "prepare-password";
  try {
    const db = getDb(c.env.HYPERDRIVE.connectionString);
    const passwordHash = await hashPassword(password);
    recoveryStage = "lock-token";
    const outcome = await db.transaction(async (tx) => {
      const [reset] = await tx.select({ id: passwordResetTokens.id, userId: passwordResetTokens.userId })
        .from(passwordResetTokens)
        .where(and(eq(passwordResetTokens.tokenHash, await hashOpaqueToken(token)), isNull(passwordResetTokens.usedAt), gt(passwordResetTokens.expiresAt, new Date())))
        .for("update").limit(1);
      if (!reset) return { error: "This password recovery link is invalid or has expired." };
      recoveryStage = "lock-account";
      const [account] = await tx.select({ id: users.id, accountStatus: users.accountStatus })
        .from(users).where(eq(users.id, reset.userId)).for("update").limit(1);
      if (!account || account.accountStatus !== "active") return { error: "This Super Admin account is unavailable. Contact your database administrator." };
      const [admin] = await tx.select({ staffId: superAdministrator.staffId })
        .from(superAdministrator).innerJoin(staff, eq(superAdministrator.staffId, staff.id))
        .where(and(eq(superAdministrator.slot, 1), eq(staff.userId, reset.userId))).limit(1);
      if (!admin) return { error: "This recovery link is not for the Super Admin account." };
      const now = new Date();
      recoveryStage = "consume-token";
      await tx.update(passwordResetTokens).set({ usedAt: now }).where(and(eq(passwordResetTokens.userId, reset.userId), isNull(passwordResetTokens.usedAt)));
      recoveryStage = "update-account";
      await tx.update(users).set({ passwordHash, passwordChangedAt: now, failedLoginCount: 0, lockedUntil: null, updatedAt: now }).where(eq(users.id, reset.userId));
      recoveryStage = "revoke-sessions";
      await tx.update(authSessions).set({ revokedAt: now }).where(and(eq(authSessions.userId, reset.userId), isNull(authSessions.revokedAt)));
      recoveryStage = "write-audit";
      await tx.insert(auditLogs).values({ actorUserId: reset.userId, action: "staff.password.recovered", entityType: "staff_account", entityId: reset.userId, afterData: { allSessionsRevoked: true } });
      return { ok: true };
    });
    if ("error" in outcome) return c.json({ error: outcome.error }, 400);
    return c.json({ message: "Password reset complete. Sign in with your new password." });
  } catch (error) {
    const code = (error as { code?: unknown; cause?: { code?: unknown } } | null)?.code ?? (error as { cause?: { code?: unknown } } | null)?.cause?.code;
    const safeCode = typeof code === "string" && /^[A-Z0-9_]{1,20}$/.test(code) ? code : "UNCLASSIFIED";
    console.error("Super Admin password recovery failed", { recoveryStage, safeCode, errorName: error instanceof Error ? error.name : "UnknownError" });
    return c.json({ error: "Password recovery could not be completed.", recoveryStage, diagnosticCode: safeCode }, 503);
  }
});

app.get("/admin/access", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "staff.manage");
  if (!access.principal) return c.json({ error: "Sign in to manage staff access." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage staff access." }, 403);
  try {
    const db = access.db;
    const [staffRows, roleRows, permissionRows, grantRows] = await Promise.all([
      db.select({ id: staff.id, userId: staff.userId, employeeNumber: staff.employeeNumber, firstName: staff.firstName, lastName: staff.lastName, jobTitle: staff.jobTitle, department: staff.department, employmentStatus: staff.employmentStatus, email: users.email, accountStatus: users.accountStatus, lastLoginAt: users.lastLoginAt, createdAt: users.createdAt, isSuperAdministrator: superAdministrator.staffId })
        .from(staff).innerJoin(users, eq(users.id, staff.userId)).leftJoin(superAdministrator, eq(superAdministrator.staffId, staff.id)).orderBy(staff.firstName, staff.lastName).limit(500),
      db.select({ id: roles.id, name: roles.name, code: roles.code, description: roles.description }).from(roles).orderBy(roles.name),
      db.select({ id: permissions.id, permissionKey: permissions.permissionKey, description: permissions.description }).from(permissions).orderBy(permissions.permissionKey),
      db.select({ userId: userRoles.userId, roleId: roles.id, roleName: roles.name, roleCode: roles.code, permissionKey: permissions.permissionKey })
        .from(userRoles).innerJoin(roles, eq(roles.id, userRoles.roleId)).leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id)).leftJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
        .where(or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, new Date()))),
    ]);
    const byUser = new Map<string, { roles: Array<{ id: string; name: string; code: string }>; permissions: string[] }>();
    const byRole = new Map<string, string[]>();
    for (const grant of grantRows) {
      const user = byUser.get(grant.userId) ?? { roles: [], permissions: [] };
      if (!user.roles.some((role) => role.id === grant.roleId)) user.roles.push({ id: grant.roleId, name: grant.roleName, code: grant.roleCode });
      if (grant.permissionKey && !user.permissions.includes(grant.permissionKey)) user.permissions.push(grant.permissionKey);
      byUser.set(grant.userId, user);
      if (grant.permissionKey) {
        const rolePermissionsList = byRole.get(grant.roleId) ?? [];
        if (!rolePermissionsList.includes(grant.permissionKey)) rolePermissionsList.push(grant.permissionKey);
        byRole.set(grant.roleId, rolePermissionsList);
      }
    }
    const canManageRoles = access.principal.isSuperAdministrator;
    const actorPermissions = byUser.get(access.principal.userId)?.permissions ?? [];
    const safeRoles = roleRows.map((role) => ({ ...role, permissions: byRole.get(role.id) ?? [] }));
    return c.json({ staff: staffRows.map((row) => ({ ...row, isDeleted: row.email.endsWith("@deleted.invalid"), isSuperAdministrator: Boolean(row.isSuperAdministrator), ...(byUser.get(row.userId) ?? { roles: [], permissions: [] }) })), roles: safeRoles, permissions: permissionRows, canManageRoles, actorPermissions });
  } catch (error) {
    console.error("Staff access roster failed", error);
    return c.json({ error: "Staff access records are temporarily unavailable." }, 503);
  }
});

app.get("/admin/access/staff-activity", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "staff.manage");
  if (!access.principal) return c.json({ error: "Sign in to view staff activity." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to monitor staff activity." }, 403);
  try {
    const db = access.db;
    const now = new Date();
    const staffId = c.req.query("staffId") ?? "";
    const eventType = c.req.query("event") ?? "all";
    const startDate = c.req.query("startDate") ?? "";
    const endDate = c.req.query("endDate") ?? "";
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const validDate = (value: string) => datePattern.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    if ((staffId && !isUuid(staffId)) || !["all","login","logout"].includes(eventType) || (startDate && !validDate(startDate)) || (endDate && !validDate(endDate)) || (startDate && endDate && startDate > endDate)) return c.json({ error: "Choose a valid staff member, event type, and date range." }, 400);
    const [staffOptions, activeSessions] = await Promise.all([
      db.select({ id: users.id, firstName: staff.firstName, lastName: staff.lastName, email: users.email, department: staff.department }).from(staff).innerJoin(users, eq(users.id, staff.userId)).orderBy(staff.firstName, staff.lastName).limit(500),
      db.select({ sessionId: authSessions.id, userId: users.id, firstName: staff.firstName, lastName: staff.lastName, email: users.email, department: staff.department, accountStatus: users.accountStatus, signedInAt: authSessions.createdAt, lastActiveAt: authSessions.lastUsedAt, expiresAt: authSessions.expiresAt, ipAddress: authSessions.ipAddress, userAgent: authSessions.userAgent })
        .from(authSessions).innerJoin(users, eq(users.id, authSessions.userId)).leftJoin(staff, eq(staff.userId, users.id))
        .where(and(isNull(authSessions.revokedAt), gt(authSessions.expiresAt, now), eq(users.accountStatus, "active"), ...(staffId ? [eq(authSessions.userId, staffId)] : [])))
        .orderBy(sql`${authSessions.lastUsedAt} DESC NULLS LAST`).limit(200),
    ]);
    const eventConditions = [
      inArray(auditLogs.action, eventType === "login" ? ["staff.session.login.succeeded"] : eventType === "logout" ? ["staff.session.logout.succeeded"] : ["staff.session.login.succeeded", "staff.session.logout.succeeded"]),
      ...(staffId ? [eq(auditLogs.actorUserId, staffId)] : []),
      ...(startDate ? [gte(auditLogs.createdAt, new Date(`${startDate}T00:00:00+01:00`))] : []),
      ...(endDate ? [lt(auditLogs.createdAt, new Date(new Date(`${endDate}T00:00:00+01:00`).getTime() + 24 * 60 * 60 * 1000))] : []),
    ];
    const events = await db.select({ id: auditLogs.id, action: auditLogs.action, createdAt: auditLogs.createdAt, ipAddress: auditLogs.ipAddress, userAgent: sql<string | null>`${auditLogs.afterData}->>'userAgent'`, firstName: staff.firstName, lastName: staff.lastName, email: users.email, department: staff.department })
      .from(auditLogs).leftJoin(users, eq(users.id, auditLogs.actorUserId)).leftJoin(staff, eq(staff.userId, auditLogs.actorUserId))
      .where(and(...eventConditions)).orderBy(sql`${auditLogs.createdAt} DESC`).limit(500);
    return c.json({ activeSessions, events, staff: staffOptions });
  } catch (error) {
    console.error("Staff activity could not be loaded", error);
    return c.json({ error: "Staff sign-in activity is temporarily unavailable." }, 503);
  }
});

app.post("/admin/access/staff", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "staff.manage");
  if (!access.principal) return c.json({ error: "Sign in to add staff." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to add staff." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const firstName = typeof body?.firstName === "string" ? body.firstName.trim() : "";
  const lastName = typeof body?.lastName === "string" ? body.lastName.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const jobTitle = typeof body?.jobTitle === "string" ? body.jobTitle.trim() || null : null;
  const department = typeof body?.department === "string" ? body.department.trim() || null : null;
  const employeeNumber = typeof body?.employeeNumber === "string" ? body.employeeNumber.trim() || null : null;
  const roleIds = Array.isArray(body?.roleIds) ? [...new Set(body.roleIds.filter((id): id is string => typeof id === "string"))] : [];
  if (!firstName || firstName.length > 100 || !lastName || lastName.length > 100 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 254 || (employeeNumber && employeeNumber.length > 32) || (jobTitle && jobTitle.length > 100) || (department && department.length > 80) || !roleIds.length || roleIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) return c.json({ error: "Enter valid staff details and select at least one role." }, 400);
  try {
    const db = access.db;
    const selectedRoles = await db.select({ id: roles.id }).from(roles).where(inArray(roles.id, roleIds));
    if (selectedRoles.length !== roleIds.length) return c.json({ error: "One or more selected roles no longer exist." }, 400);
    if (!access.principal.isSuperAdministrator) {
      const actor = await db.select({ permission: permissions.permissionKey }).from(userRoles).innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId)).innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId)).where(and(eq(userRoles.userId, access.principal.userId), or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, new Date()))));
      const requested = await db.select({ permission: permissions.permissionKey }).from(rolePermissions).innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId)).where(inArray(rolePermissions.roleId, roleIds));
      const ceiling = new Set(actor.map((row) => row.permission));
      if (requested.some((row) => !ceiling.has(row.permission))) return c.json({ error: "You cannot assign a role with permissions beyond your own access." }, 403);
    }
    const [emailExists] = await db.select({ id: users.id }).from(users).where(eq(users.emailNormalized, email)).limit(1);
    if (emailExists) return c.json({ error: "An account with this email address already exists." }, 409);
    const rawToken = newOpaqueToken();
    const userId = crypto.randomUUID();
    const staffId = crypto.randomUUID();
    const now = new Date();
    const passwordHash = await hashPassword(newOpaqueToken() + newOpaqueToken());
    await db.transaction(async (tx) => {
      await tx.insert(users).values({ id: userId, email, emailNormalized: email, passwordHash, accountStatus: "invited" });
      await tx.insert(staff).values({ id: staffId, userId, firstName, lastName, jobTitle, department, employeeNumber });
      await tx.insert(userRoles).values(roleIds.map((roleId) => ({ userId, roleId, grantedBy: access.principal!.userId })));
      await tx.insert(passwordResetTokens).values({ userId, tokenHash: await hashOpaqueToken(rawToken), expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000) });
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "staff.account.created", entityType: "staff_account", entityId: userId, afterData: { staffId, roleIds, accountStatus: "invited" }, requestId: c.req.header("cf-ray")?.slice(0, 100) ?? crypto.randomUUID(), ipAddress: c.req.header("cf-connecting-ip") ?? null });
    });
    const url = new URL("/admin/accept-invite/", c.req.url); url.searchParams.set("token", rawToken);
    return c.json({ message: "Staff account created. Share the one-time setup link securely with the staff member.", staffId, inviteUrl: url.toString(), expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString() }, 201);
  } catch (error) {
    console.error("Staff account creation failed", error);
    return c.json({ error: "The staff account could not be created." }, 503);
  }
});

app.patch("/admin/access/staff/:id", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "staff.manage");
  if (!access.principal) return c.json({ error: "Sign in to manage staff." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage staff." }, 403);
  const targetId = c.req.param("id");
  if (!/^[0-9a-f-]{36}$/i.test(targetId)) return c.json({ error: "Staff account not found." }, 404);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  try {
    const [target] = await access.db.select({ id: staff.id, userId: staff.userId, accountStatus: users.accountStatus, email: users.email, firstName: staff.firstName, lastName: staff.lastName, jobTitle: staff.jobTitle, department: staff.department, employeeNumber: staff.employeeNumber, isSuperAdministrator: superAdministrator.staffId })
      .from(staff).innerJoin(users, eq(users.id, staff.userId)).leftJoin(superAdministrator, eq(superAdministrator.staffId, staff.id)).where(eq(staff.id, targetId)).limit(1);
    if (!target) return c.json({ error: "Staff account not found." }, 404);
    const isSuperAdministratorTarget = Boolean(target.isSuperAdministrator);
    if (isSuperAdministratorTarget && (!access.principal.isSuperAdministrator || body?.accountStatus !== undefined || Array.isArray(body?.roleIds))) return c.json({ error: "The super administrator profile can be edited, but its role and account status are protected." }, 403);
    const isSelf = target.userId === access.principal.userId;
    const accountStatus = body?.accountStatus;
    if (isSelf && (accountStatus === "disabled" || accountStatus === "invited" || Array.isArray(body?.roleIds))) return c.json({ error: "You cannot deactivate yourself or change your own roles here." }, 400);
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : target.email;
    const firstName = typeof body?.firstName === "string" ? body.firstName.trim() : target.firstName;
    const lastName = typeof body?.lastName === "string" ? body.lastName.trim() : target.lastName;
    const jobTitle = typeof body?.jobTitle === "string" ? body.jobTitle.trim() || null : target.jobTitle;
    const department = typeof body?.department === "string" ? body.department.trim() || null : target.department;
    const employeeNumber = typeof body?.employeeNumber === "string" ? body.employeeNumber.trim() || null : target.employeeNumber;
    if (!firstName || firstName.length > 100 || !lastName || lastName.length > 100 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 254 || (jobTitle && jobTitle.length > 100) || (department && department.length > 80) || (employeeNumber && employeeNumber.length > 32)) return c.json({ error: "Check the staff details and try again." }, 400);
    if (accountStatus !== undefined && !["active", "disabled"].includes(String(accountStatus))) return c.json({ error: "Only active or disabled account status can be set here." }, 400);
    if (accountStatus === "active" && target.accountStatus === "invited") return c.json({ error: "The staff member must accept their invitation before activation." }, 400);
    const roleIds = Array.isArray(body?.roleIds) ? [...new Set(body.roleIds.filter((id): id is string => typeof id === "string"))] : null;
    if (email !== target.email) {
      const [emailExists] = await access.db.select({ id: users.id }).from(users).where(eq(users.emailNormalized, email)).limit(1);
      if (emailExists && emailExists.id !== target.userId) return c.json({ error: "Another account already uses this email address." }, 409);
    }
    if (roleIds) {
      if (!roleIds.length || roleIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) return c.json({ error: "Select at least one valid role." }, 400);
      const selectedRoles = await access.db.select({ id: roles.id }).from(roles).where(inArray(roles.id, roleIds));
      if (selectedRoles.length !== roleIds.length) return c.json({ error: "One or more selected roles no longer exist." }, 400);
      if (!access.principal.isSuperAdministrator) {
        const [actorRows, requested] = await Promise.all([
          access.db.select({ permission: permissions.permissionKey }).from(userRoles).innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId)).innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId)).where(and(eq(userRoles.userId, access.principal.userId), or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, new Date())))),
          access.db.select({ permission: permissions.permissionKey }).from(rolePermissions).innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId)).where(inArray(rolePermissions.roleId, roleIds)),
        ]);
        const ceiling = new Set(actorRows.map((row) => row.permission));
        if (requested.some((row) => !ceiling.has(row.permission))) return c.json({ error: "You cannot assign a role with permissions beyond your own access." }, 403);
      }
    }
    await access.db.transaction(async (tx) => {
      await tx.update(staff).set({ firstName, lastName, jobTitle, department, employeeNumber, updatedAt: new Date() }).where(eq(staff.id, targetId));
      if (email !== target.email) {
        await tx.update(users).set({ email, emailNormalized: email, updatedAt: new Date() }).where(eq(users.id, target.userId));
        await tx.update(authSessions).set({ revokedAt: new Date() }).where(and(eq(authSessions.userId, target.userId), isNull(authSessions.revokedAt)));
      }
      if (accountStatus) {
        await tx.update(users).set({ accountStatus: String(accountStatus), updatedAt: new Date() }).where(eq(users.id, target.userId));
        if (accountStatus === "disabled") await tx.update(authSessions).set({ revokedAt: new Date() }).where(and(eq(authSessions.userId, target.userId), isNull(authSessions.revokedAt)));
      }
      if (roleIds) {
        await tx.delete(userRoles).where(eq(userRoles.userId, target.userId));
        await tx.insert(userRoles).values(roleIds.map((roleId) => ({ userId: target.userId, roleId, grantedBy: access.principal!.userId })));
      }
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: email !== target.email ? "staff.profile.updated" : accountStatus === "disabled" ? "staff.account.deactivated" : accountStatus === "active" ? "staff.account.activated" : roleIds ? "staff.roles.updated" : "staff.profile.updated", entityType: "staff_account", entityId: target.userId, beforeData: { accountStatus: target.accountStatus, jobTitle: target.jobTitle, department: target.department }, afterData: { accountStatus: accountStatus ?? target.accountStatus, roleIds, emailChanged: email !== target.email, jobTitle, department }, requestId: c.req.header("cf-ray")?.slice(0, 100) ?? crypto.randomUUID() });
    });
    return c.json({ message: accountStatus === "disabled" ? "Staff account deactivated; active sessions were revoked." : accountStatus === "active" ? "Staff account activated." : "Staff access updated." });
  } catch (error) {
    console.error("Staff account update failed", error);
    return c.json({ error: "Staff access could not be updated." }, 503);
  }
});

app.post("/admin/access/staff/:id/invite", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "staff.manage");
  if (!access.principal) return c.json({ error: "Sign in to resend invitations." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to resend invitations." }, 403);
  try {
    const [target] = await access.db.select({ userId: staff.userId, accountStatus: users.accountStatus }).from(staff).innerJoin(users, eq(users.id, staff.userId)).where(eq(staff.id, c.req.param("id"))).limit(1);
    if (!target || target.accountStatus !== "invited") return c.json({ error: "Only accounts awaiting an invitation can receive a new link." }, 400);
    const token = newOpaqueToken(); const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await access.db.transaction(async (tx) => {
      await tx.update(passwordResetTokens).set({ usedAt: new Date() }).where(and(eq(passwordResetTokens.userId, target.userId), isNull(passwordResetTokens.usedAt)));
      await tx.insert(passwordResetTokens).values({ userId: target.userId, tokenHash: await hashOpaqueToken(token), expiresAt });
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "staff.invitation.resent", entityType: "staff_account", entityId: target.userId });
    });
    const url = new URL("/admin/accept-invite/", c.req.url); url.searchParams.set("token", token);
    return c.json({ message: "New invitation link created. Share it securely with the staff member.", inviteUrl: url.toString(), expiresAt: expiresAt.toISOString() });
  } catch (error) {
    console.error("Staff invitation resend failed", error);
    return c.json({ error: "The invitation could not be recreated." }, 503);
  }
});

app.delete("/admin/access/staff/:id", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "staff.manage");
  if (!access.principal) return c.json({ error: "Sign in to remove staff access." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to remove staff." }, 403);
  try {
    const [target] = await access.db.select({ id: staff.id, userId: staff.userId, email: users.email, isSuperAdministrator: superAdministrator.staffId }).from(staff).innerJoin(users, eq(users.id, staff.userId)).leftJoin(superAdministrator, eq(superAdministrator.staffId, staff.id)).where(eq(staff.id, c.req.param("id"))).limit(1);
    if (!target) return c.json({ error: "Staff account not found." }, 404);
    if (target.isSuperAdministrator) return c.json({ error: "The super administrator account cannot be removed." }, 403);
    if (target.userId === access.principal.userId) return c.json({ error: "You cannot remove your own staff account." }, 400);
    if (target.email.endsWith("@deleted.invalid")) return c.json({ error: "This staff account has already been removed." }, 409);
    const tombstoneEmail = `deleted-${target.userId}@deleted.invalid`;
    await access.db.transaction(async (tx) => {
      await tx.update(users).set({ email: tombstoneEmail, emailNormalized: tombstoneEmail, passwordHash: await hashPassword(newOpaqueToken() + newOpaqueToken()), accountStatus: "disabled", mfaEnabled: false, mfaSecretEncrypted: null, updatedAt: new Date() }).where(eq(users.id, target.userId));
      await tx.update(staff).set({ firstName: "Deleted", lastName: "Staff", employeeNumber: null, jobTitle: null, department: null, employmentStatus: "terminated", updatedAt: new Date() }).where(eq(staff.id, target.id));
      await tx.delete(userRoles).where(eq(userRoles.userId, target.userId));
      await tx.update(authSessions).set({ revokedAt: new Date() }).where(and(eq(authSessions.userId, target.userId), isNull(authSessions.revokedAt)));
      await tx.update(passwordResetTokens).set({ usedAt: new Date() }).where(and(eq(passwordResetTokens.userId, target.userId), isNull(passwordResetTokens.usedAt)));
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "staff.account.anonymized", entityType: "staff_account", entityId: target.userId, afterData: { accountStatus: "disabled", employmentStatus: "terminated" } });
    });
    return c.json({ message: "Staff account removed. Personal details were anonymized, access revoked, and historical records preserved." });
  } catch (error) {
    console.error("Staff account removal failed", error);
    return c.json({ error: "The staff account could not be removed." }, 503);
  }
});

app.post("/admin/access/roles", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "staff.manage");
  if (!access.principal) return c.json({ error: "Sign in to create roles." }, 401);
  if (!access.principal.isSuperAdministrator || !access.db) return c.json({ error: "Only the super administrator can define roles." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const permissionIds = Array.isArray(body?.permissionIds) ? [...new Set(body.permissionIds.filter((id): id is string => typeof id === "string"))] : [];
  if (!name || name.length > 80 || description.length > 2000 || permissionIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) return c.json({ error: "Enter a role name and valid permissions." }, 400);
  const code = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 80);
  if (!code) return c.json({ error: "The role name must include a letter or number." }, 400);
  try {
    const available = permissionIds.length ? await access.db.select({ id: permissions.id }).from(permissions).where(inArray(permissions.id, permissionIds)) : [];
    if (available.length !== permissionIds.length) return c.json({ error: "One or more permissions are invalid." }, 400);
    const roleId = crypto.randomUUID();
    await access.db.transaction(async (tx) => {
      await tx.insert(roles).values({ id: roleId, name, code, description });
      if (permissionIds.length) await tx.insert(rolePermissions).values(permissionIds.map((permissionId) => ({ roleId, permissionId })));
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "staff.role.created", entityType: "role", entityId: roleId, afterData: { name, code, permissionIds } });
    });
    return c.json({ message: "Role created.", roleId }, 201);
  } catch (error) {
    console.error("Role creation failed", error);
    return c.json({ error: "The role could not be created. Check that its name is unique." }, 503);
  }
});

app.patch("/admin/access/roles/:id", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "staff.manage");
  if (!access.principal) return c.json({ error: "Sign in to change roles." }, 401);
  if (!access.principal.isSuperAdministrator || !access.db) return c.json({ error: "Only the super administrator can define roles." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const permissionIds = Array.isArray(body?.permissionIds) ? [...new Set(body.permissionIds.filter((id): id is string => typeof id === "string"))] : [];
  if (!name || name.length > 80 || description.length > 2000 || permissionIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) return c.json({ error: "Enter a role name and valid permissions." }, 400);
  const roleId = c.req.param("id");
  const code = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 80);
  try {
    const available = permissionIds.length ? await access.db.select({ id: permissions.id }).from(permissions).where(inArray(permissions.id, permissionIds)) : [];
    if (available.length !== permissionIds.length) return c.json({ error: "One or more permissions are invalid." }, 400);
    const [existing] = await access.db.select({ id: roles.id, name: roles.name, description: roles.description }).from(roles).where(eq(roles.id, roleId)).limit(1);
    if (!existing) return c.json({ error: "Role not found." }, 404);
    await access.db.transaction(async (tx) => {
      await tx.update(roles).set({ name, code, description }).where(eq(roles.id, roleId));
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
      if (permissionIds.length) await tx.insert(rolePermissions).values(permissionIds.map((permissionId) => ({ roleId, permissionId })));
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "staff.role.updated", entityType: "role", entityId: roleId, beforeData: existing, afterData: { name, code, description, permissionIds } });
    });
    return c.json({ message: "Role updated." });
  } catch (error) {
    console.error("Role update failed", error);
    return c.json({ error: "The role could not be updated. Check that its name is unique." }, 503);
  }
});

app.get("/admin/inventory", async (c) => {
  noStore(c);
  try {
    const access = await staffAccess(c, "rooms.read");
    if (!access.principal) return c.json({ error: "Sign in to view hotel inventory." }, 401);
    if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view hotel inventory." }, 403);
    const roomTypes = await access.db.select().from(roomTypesTable).orderBy(roomTypesTable.name);
    const physicalRooms = await access.db.select({
      id: rooms.id, roomTypeId: rooms.roomTypeId, roomTypeName: roomTypesTable.name, roomNumber: rooms.roomNumber,
      baseNightlyRate: roomTypesTable.defaultNightlyRate, currencyCode: roomTypesTable.currencyCode,
      floor: rooms.floor, operationalStatus: rooms.operationalStatus, housekeepingStatus: rooms.housekeepingStatus,
      notes: rooms.notes, createdAt: rooms.createdAt, updatedAt: rooms.updatedAt,
    }).from(rooms).innerJoin(roomTypesTable, eq(rooms.roomTypeId, roomTypesTable.id)).orderBy(rooms.roomNumber);
    const dateParts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map((part) => [part.type, part.value]));
    const hotelToday = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
    const activeStays = await access.db.select({ roomId: bookingRooms.roomId, bookingStatus: bookings.status })
      .from(bookingRooms).innerJoin(bookings, eq(bookingRooms.bookingId, bookings.id)).where(and(
        or(eq(bookings.status, "checked_in"), and(eq(bookings.status, "confirmed"), lte(bookingRooms.checkIn, hotelToday), gt(bookingRooms.checkOut, hotelToday))),
        inArray(bookingRooms.allocationStatus, ["confirmed", "checked_in"]),
        inArray(bookings.status, ["confirmed", "checked_in"]),
      ));
    const occupancyByRoom = new Map(activeStays.map((stay) => [stay.roomId, stay.bookingStatus === "checked_in" ? "occupied" : "reserved"]));
    const images = await access.db.select().from(roomImages).orderBy(roomImages.sortOrder);
    const imageUrlsByRoom = new Map<string, string[]>();
    for (const image of images) imageUrlsByRoom.set(image.roomId, [...(imageUrlsByRoom.get(image.roomId) ?? []), image.imageUrl]);
    const management = access.principal.isSuperAdministrator ? true : (await staffAccess(c, "rooms.manage")).allowed;
    return c.json({ canManage: management, roomTypes, rooms: physicalRooms.map((room) => ({
      ...room, occupancyStatus: room.operationalStatus === "maintenance" ? "maintenance" : room.operationalStatus === "out_of_service" ? "out_of_service" : occupancyByRoom.get(room.id) ?? "available",
      imageUrls: imageUrlsByRoom.get(room.id) ?? [],
    })) });
  } catch (error) {
    console.error("Inventory load failed", error);
    return c.json({ error: "Room inventory is temporarily unavailable." }, 503);
  }
});

app.post("/admin/rooms", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const roomNumber = typeof body?.roomNumber === "string" ? body.roomNumber.trim() : "";
  const floor = typeof body?.floor === "string" ? body.floor.trim() : "";
  const notes = typeof body?.notes === "string" ? body.notes.trim() : "";
  const operationalStatus = body?.operationalStatus ?? "operational";
  const housekeepingStatus = body?.housekeepingStatus ?? "dirty";
  const imageUrls = body?.imageUrls === undefined ? [] : body.imageUrls;
  if (!roomNumber || roomNumber.length > 32 || !isUuid(body?.roomTypeId) || (floor && floor.length > 32)
    || (notes && notes.length > 2000) || !roomOperationalStatuses.includes(operationalStatus as typeof roomOperationalStatuses[number])
    || !roomHousekeepingStatuses.includes(housekeepingStatus as typeof roomHousekeepingStatuses[number])
    || !Array.isArray(imageUrls) || imageUrls.length > 6 || !imageUrls.every((url) => typeof url === "string" && /^\/api\/media\/rooms\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/.test(url))) {
    return c.json({ error: "Enter a room number, room type, and valid room statuses." }, 400);
  }
  const roomTypeId = body!.roomTypeId as string;
  const validOperationalStatus = operationalStatus as typeof roomOperationalStatuses[number];
  const validHousekeepingStatus = housekeepingStatus as typeof roomHousekeepingStatuses[number];
  try {
    const access = await staffAccess(c, "rooms.manage");
    if (!access.principal) return c.json({ error: "Sign in to add rooms." }, 401);
    if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage rooms." }, 403);
    for (const imageUrl of imageUrls as string[]) {
      const key = imageUrl.replace("/api/media/", "");
      if (!await c.env.MEDIA_BUCKET.head(key)) return c.json({ error: "One of the selected room images is missing. Upload it again." }, 400);
    }
    const created = await access.db.transaction(async (tx) => {
      const [room] = await tx.insert(rooms).values({
        roomTypeId, roomNumber, floor: floor || null, notes: notes || null,
        operationalStatus: validOperationalStatus, housekeepingStatus: validHousekeepingStatus,
      }).returning();
      await tx.insert(roomStatusHistory).values([
        { roomId: room.id, statusDomain: "operational", oldStatus: null, newStatus: validOperationalStatus, reason: "Room added to inventory", changedBy: access.principal!.userId },
        { roomId: room.id, statusDomain: "housekeeping", oldStatus: null, newStatus: validHousekeepingStatus, reason: "Room added to inventory", changedBy: access.principal!.userId },
      ]);
      if (imageUrls.length) await tx.insert(roomImages).values((imageUrls as string[]).map((imageUrl, sortOrder) => ({ roomId: room.id, imageUrl, altText: `Room ${roomNumber}`, sortOrder, isPrimary: sortOrder === 0, uploadedBy: access.principal!.userId })));
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "room.created", entityType: "room", entityId: room.id, afterData: { roomNumber, roomTypeId: body.roomTypeId, floor: floor || null, imageCount: imageUrls.length } });
      return room;
    });
    return c.json({ room: created }, 201);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return c.json({ error: "A room with this number already exists." }, 409);
    if ((error as { code?: string }).code === "23503") return c.json({ error: "Select an existing room type." }, 400);
    console.error("Room creation failed", error);
    return c.json({ error: "The room could not be added. Please try again." }, 503);
  }
});

app.patch("/admin/rooms/:id", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const roomId = c.req.param("id");
  if (!isUuid(roomId)) return c.json({ error: "Invalid room ID." }, 400);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return c.json({ error: "Invalid room details." }, 400);
  const hasImageChanges = Object.hasOwn(body, "imageUrls");
  const imageUrls = body.imageUrls;
  if (hasImageChanges && (!Array.isArray(imageUrls) || imageUrls.length > 6 || !imageUrls.every((url) => typeof url === "string" && /^\/api\/media\/rooms\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/.test(url)))) return c.json({ error: "Room images must be uploaded first (up to 6 images)." }, 400);
  const values: Record<string, unknown> = { updatedAt: new Date() };
  if (Object.hasOwn(body, "roomNumber")) {
    if (typeof body.roomNumber !== "string" || !body.roomNumber.trim() || body.roomNumber.trim().length > 32) return c.json({ error: "Enter a valid room number." }, 400);
    values.roomNumber = body.roomNumber.trim();
  }
  if (Object.hasOwn(body, "roomTypeId")) {
    if (!isUuid(body.roomTypeId)) return c.json({ error: "Select a valid room type." }, 400);
    values.roomTypeId = body.roomTypeId;
  }
  if (Object.hasOwn(body, "floor")) {
    if (body.floor !== null && (typeof body.floor !== "string" || body.floor.trim().length > 32)) return c.json({ error: "Floor must be 32 characters or fewer." }, 400);
    values.floor = typeof body.floor === "string" ? body.floor.trim() || null : null;
  }
  if (Object.hasOwn(body, "notes")) {
    if (body.notes !== null && (typeof body.notes !== "string" || body.notes.trim().length > 2000)) return c.json({ error: "Notes must be 2,000 characters or fewer." }, 400);
    values.notes = typeof body.notes === "string" ? body.notes.trim() || null : null;
  }
  for (const [field, allowed, column] of [
    ["operationalStatus", roomOperationalStatuses, "operationalStatus"],
    ["housekeepingStatus", roomHousekeepingStatuses, "housekeepingStatus"],
  ] as const) {
    if (Object.hasOwn(body, field)) {
      if (!allowed.includes(body[field] as never)) return c.json({ error: `Invalid ${field === "operationalStatus" ? "operational" : "housekeeping"} status.` }, 400);
      values[column] = body[field];
    }
  }
  if (Object.keys(values).length === 1 && !hasImageChanges) return c.json({ error: "There are no room changes to save." }, 400);
  try {
    const access = await staffAccess(c, "rooms.manage");
    if (!access.principal) return c.json({ error: "Sign in to update rooms." }, 401);
    if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage rooms." }, 403);
    if (hasImageChanges) for (const imageUrl of imageUrls as string[]) {
      const key = imageUrl.replace("/api/media/", "");
      if (!await c.env.MEDIA_BUCKET.head(key)) return c.json({ error: "One of the selected room images is missing. Upload it again." }, 400);
    }
    const updated = await access.db.transaction(async (tx) => {
      const [current] = await tx.select().from(rooms).where(eq(rooms.id, roomId)).for("update");
      if (!current) return null;
      const previousImages = hasImageChanges
        ? await tx.select({ imageUrl: roomImages.imageUrl }).from(roomImages).where(eq(roomImages.roomId, roomId)).for("update")
        : [];
      const [room] = await tx.update(rooms).set(values).where(eq(rooms.id, roomId)).returning();
      if (hasImageChanges) {
        await tx.delete(roomImages).where(eq(roomImages.roomId, roomId));
        if ((imageUrls as string[]).length) await tx.insert(roomImages).values((imageUrls as string[]).map((imageUrl, sortOrder) => ({ roomId, imageUrl, altText: `Room ${room.roomNumber}`, sortOrder, isPrimary: sortOrder === 0, uploadedBy: access.principal!.userId })));
      }
      const history = [];
      if (values.operationalStatus && values.operationalStatus !== current.operationalStatus) history.push({ roomId, statusDomain: "operational", oldStatus: current.operationalStatus, newStatus: values.operationalStatus as string, changedBy: access.principal!.userId });
      if (values.housekeepingStatus && values.housekeepingStatus !== current.housekeepingStatus) history.push({ roomId, statusDomain: "housekeeping", oldStatus: current.housekeepingStatus, newStatus: values.housekeepingStatus as string, changedBy: access.principal!.userId });
      if (history.length) await tx.insert(roomStatusHistory).values(history);
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "room.updated", entityType: "room", entityId: room.id, beforeData: { roomNumber: current.roomNumber, floor: current.floor, operationalStatus: current.operationalStatus, housekeepingStatus: current.housekeepingStatus }, afterData: { ...values, ...(hasImageChanges ? { imageCount: (imageUrls as string[]).length } : {}) } });
      const nextUrls = hasImageChanges ? new Set(imageUrls as string[]) : null;
      return { room, removedImageUrls: nextUrls ? previousImages.map((image) => image.imageUrl).filter((url) => !nextUrls.has(url)) : [] };
    });
    if (!updated) return c.json({ error: "Room not found." }, 404);
    for (const imageUrl of updated.removedImageUrls) {
      const stillUsed = await access.db.select({ id: roomImages.id }).from(roomImages).where(eq(roomImages.imageUrl, imageUrl)).limit(1);
      if (!stillUsed.length) {
        try { await c.env.MEDIA_BUCKET.delete(imageUrl.replace("/api/media/", "")); }
        catch (error) { console.error("Replaced room image cleanup failed", error); }
      }
    }
    return c.json({ room: updated.room });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return c.json({ error: "A room with this number already exists." }, 409);
    if ((error as { code?: string }).code === "23503") return c.json({ error: "Select an existing room type." }, 400);
    console.error("Room update failed", error);
    return c.json({ error: "Room changes could not be saved. Please try again." }, 503);
  }
});

app.post("/admin/room-types", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const maxAdults = Number(body?.maxAdults ?? 2);
  const maxChildren = Number(body?.maxChildren ?? 0);
  const maxOccupancy = Number(body?.maxOccupancy ?? maxAdults + maxChildren);
  const rate = Number(body?.defaultNightlyRate);
  const size = body?.sizeSqft === undefined || body.sizeSqft === null || body.sizeSqft === "" ? null : Number(body.sizeSqft);
  const slug = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const imageUrl = typeof body?.imageUrl === "string" ? body.imageUrl.trim() : "";
  if (!name || name.length > 120 || !slug || description.length > 5000 || !Number.isInteger(maxAdults) || maxAdults < 1 || maxAdults > 20
    || !Number.isInteger(maxChildren) || maxChildren < 0 || maxChildren > 20 || !Number.isInteger(maxOccupancy) || maxOccupancy < maxAdults || maxOccupancy > 30
    || !Number.isFinite(rate) || rate <= 0 || rate > 999_999_999_999 || size === null || !Number.isInteger(size) || size < 1 || size > 100_000 || imageUrl.length > 2048 || !isValidRoomTypeImageUrl(imageUrl)) {
    return c.json({ error: "Room size and nightly price are required, and all room type details must be valid." }, 400);
  }
  try {
    const access = await staffAccess(c, "rooms.manage");
    if (!access.principal) return c.json({ error: "Sign in to manage room types." }, 401);
    if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage room types." }, 403);
    const [roomType] = await access.db.insert(roomTypesTable).values({
      name, slug, description, maxAdults, maxChildren, maxOccupancy, sizeSqft: size,
      defaultNightlyRate: rate.toFixed(2), currencyCode: "NGN", imageUrl, galleryImages: [], isBookable: true,
    }).returning();
    await access.db.insert(auditLogs).values({ actorUserId: access.principal.userId, action: "room_type.created", entityType: "room_type", entityId: roomType.id, afterData: { name, slug, maxOccupancy, defaultNightlyRate: rate } });
    return c.json({ roomType }, 201);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return c.json({ error: "A room type with this name already exists." }, 409);
    console.error("Room type creation failed", error);
    return c.json({ error: "The room type could not be added. Please try again." }, 503);
  }
});

app.patch("/admin/room-types/:id", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const roomTypeId = c.req.param("id");
  if (!isUuid(roomTypeId)) return c.json({ error: "Invalid room type ID." }, 400);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return c.json({ error: "Invalid room type details." }, 400);
  const values: Record<string, unknown> = { updatedAt: new Date() };
  if (Object.hasOwn(body, "name")) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const slug = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!name || name.length > 120 || !slug) return c.json({ error: "Enter a valid room type name." }, 400);
    values.name = name;
    values.slug = slug;
  }
  if (Object.hasOwn(body, "description")) {
    if (typeof body.description !== "string" || body.description.length > 5000) return c.json({ error: "Description must be 5,000 characters or fewer." }, 400);
    values.description = body.description.trim();
  }
  for (const field of ["maxAdults", "maxChildren", "maxOccupancy", "sizeSqft"] as const) {
    if (Object.hasOwn(body, field)) {
      const number = body[field] === null || body[field] === "" ? null : Number(body[field]);
      const minimum = field === "maxAdults" || field === "sizeSqft" ? 1 : 0;
      const maximum = field === "sizeSqft" ? 100_000 : field === "maxOccupancy" ? 30 : 20;
      if (number !== null && (!Number.isInteger(number) || number < minimum || number > maximum)) return c.json({ error: `Enter a valid ${field}.` }, 400);
      if (number === null) return c.json({ error: `Enter a valid ${field}.` }, 400);
      values[field] = number;
    }
  }
  if (Object.hasOwn(body, "defaultNightlyRate")) {
    const rate = Number(body.defaultNightlyRate);
    if (!Number.isFinite(rate) || rate <= 0 || rate > 999_999_999_999) return c.json({ error: "Enter a nightly rate greater than zero." }, 400);
    values.defaultNightlyRate = rate.toFixed(2);
  }
  if (Object.hasOwn(body, "imageUrl")) {
    if (typeof body.imageUrl !== "string" || body.imageUrl.length > 2048) return c.json({ error: "Image URL must be 2,048 characters or fewer." }, 400);
    const imageUrl = body.imageUrl.trim();
    if (!isValidRoomTypeImageUrl(imageUrl)) return c.json({ error: "Use an HTTPS image URL or upload an image." }, 400);
    values.imageUrl = imageUrl;
  }
  if (Object.hasOwn(body, "isBookable")) {
    if (typeof body.isBookable !== "boolean") return c.json({ error: "Choose whether this room type is bookable." }, 400);
    values.isBookable = body.isBookable;
  }
  if (Object.keys(values).length === 1) return c.json({ error: "There are no room type changes to save." }, 400);
  try {
    const access = await staffAccess(c, "rooms.manage");
    if (!access.principal) return c.json({ error: "Sign in to manage room types." }, 401);
    if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage room types." }, 403);
    const [roomType] = await access.db.update(roomTypesTable).set(values).where(eq(roomTypesTable.id, roomTypeId)).returning();
    if (!roomType) return c.json({ error: "Room type not found." }, 404);
    await access.db.insert(auditLogs).values({ actorUserId: access.principal.userId, action: "room_type.updated", entityType: "room_type", entityId: roomType.id, afterData: values });
    return c.json({ roomType });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return c.json({ error: "A room type with this name already exists." }, 409);
    if ((error as { code?: string }).code === "23514") return c.json({ error: "Guest capacity is inconsistent. Maximum occupancy must cover adult capacity." }, 400);
    console.error("Room type update failed", error);
    return c.json({ error: "Room type changes could not be saved. Please try again." }, 503);
  }
});

app.get("/rooms", async (c) => {
  const db = getDb(c.env.HYPERDRIVE.connectionString);
  try {
    const rows = await db.select().from(roomTypesTable).where(eq(roomTypesTable.isBookable, true)).orderBy(roomTypesTable.defaultNightlyRate);
    const physicalRooms = await db.select({ id: rooms.id, roomTypeId: rooms.roomTypeId }).from(rooms).orderBy(rooms.roomNumber);
    const uploadedImages = await db.select({ roomTypeId: rooms.roomTypeId, imageUrl: roomImages.imageUrl })
      .from(roomImages).innerJoin(rooms, eq(roomImages.roomId, rooms.id)).orderBy(rooms.roomNumber, roomImages.sortOrder);
    const imagesByType = new Map<string, string[]>();
    for (const image of uploadedImages) imagesByType.set(image.roomTypeId, [...(imagesByType.get(image.roomTypeId) ?? []), image.imageUrl]);
    return c.json(rows.map((room) => ({
      id: room.id,
      slug: room.slug,
      name: room.name,
      priceNaira: Number(room.defaultNightlyRate),
      maxGuests: room.maxOccupancy,
      sizeSqft: room.sizeSqft,
      imageUrls: [...new Set([...(imagesByType.get(room.id) ?? []), ...room.galleryImages, room.imageUrl].filter(Boolean))],
      imageUrl: imagesByType.get(room.id)?.[0] ?? room.galleryImages[0] ?? room.imageUrl,
      physicalRoomCount: physicalRooms.filter((physicalRoom) => physicalRoom.roomTypeId === room.id).length,
      description: room.description,
    })));
  } catch (error) {
    console.error("Room listing failed", error);
    return c.json({ error: "Room listings are temporarily unavailable." }, 503);
  }
});

const validStayDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

async function countAvailableRooms(db: ReturnType<typeof getDb>, roomTypeId: string, checkIn: string, checkOut: string) {
  const inventory = await db.select({ id: rooms.id }).from(rooms).where(and(
    eq(rooms.roomTypeId, roomTypeId), eq(rooms.operationalStatus, "operational"),
  ));
  if (!inventory.length) return { availableRooms: 0, totalRooms: 0 };
  const allocations = await db.select({
    roomId: bookingRooms.roomId, allocationStatus: bookingRooms.allocationStatus,
    bookingStatus: bookings.status, holdExpiresAt: bookings.holdExpiresAt,
  }).from(bookingRooms).innerJoin(bookings, eq(bookingRooms.bookingId, bookings.id)).where(and(
    inArray(bookingRooms.roomId, inventory.map((room) => room.id)),
    or(and(gt(bookingRooms.checkOut, checkIn), lt(bookingRooms.checkIn, checkOut)), eq(bookingRooms.allocationStatus, "checked_in")),
  ));
  const now = Date.now();
  const occupiedRoomIds = new Set(allocations.filter((allocation) => {
    if (!["held", "confirmed", "checked_in"].includes(allocation.allocationStatus)) return false;
    if (!["hold", "pending_payment", "confirmed", "checked_in"].includes(allocation.bookingStatus)) return false;
    if (["hold", "pending_payment"].includes(allocation.bookingStatus)) {
      return Boolean(allocation.holdExpiresAt && allocation.holdExpiresAt.getTime() > now);
    }
    return true;
  }).map((allocation) => allocation.roomId));
  return { availableRooms: inventory.length - occupiedRoomIds.size, totalRooms: inventory.length };
}

app.get("/availability", async (c) => {
  const checkIn = c.req.query("checkIn") ?? "";
  const checkOut = c.req.query("checkOut") ?? "";
  const adults = Number(c.req.query("adults") ?? 1);
  const children = Number(c.req.query("children") ?? 0);
  const requestedRooms = Number(c.req.query("rooms") ?? 1);
  if (!validStayDate(checkIn) || !validStayDate(checkOut) || checkOut <= checkIn
    || !Number.isInteger(adults) || adults < 1 || !Number.isInteger(children) || children < 0
    || !Number.isInteger(requestedRooms) || requestedRooms < 1 || requestedRooms > 10) {
    return c.json({ error: "Choose valid travel dates and guest counts." }, 400);
  }
  try {
    const db = getDb(c.env.HYPERDRIVE.connectionString);
    const roomTypes = await db.select({ id: roomTypesTable.id, name: roomTypesTable.name, maxOccupancy: roomTypesTable.maxOccupancy })
      .from(roomTypesTable).where(eq(roomTypesTable.isBookable, true)).orderBy(roomTypesTable.defaultNightlyRate);
    const guestTotal = adults + children;
    const results = await Promise.all(roomTypes.map(async (roomType) => {
      const { availableRooms, totalRooms } = await countAvailableRooms(db, roomType.id, checkIn, checkOut);
      const fitsGuestCount = guestTotal <= roomType.maxOccupancy * requestedRooms;
      const available = fitsGuestCount && availableRooms >= requestedRooms;
      const reason = available ? null : totalRooms === 0 ? "no_inventory" : !fitsGuestCount ? "guest_capacity" : "fully_booked";
      return { roomTypeId: roomType.id, roomTypeName: roomType.name, availableRooms, totalRooms, requestedRooms, fitsGuestCount, available, reason };
    }));
    return c.json({ checkIn, checkOut, results });
  } catch (error) {
    console.error("Room availability check failed", error);
    return c.json({ error: "Room availability is temporarily unavailable. Please try again." }, 503);
  }
});

app.post("/checkout", async (c) => {
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const adults = Number(body?.adults);
  const children = Number(body?.children ?? 0);
  const roomTypeIds = Array.isArray(body?.roomTypeIds) ? [...new Set(body.roomTypeIds.filter((id): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)))] : [];
  const roomGuests: Array<{ roomTypeId: string; name: string; email: string; phone: string; checkIn: string; checkOut: string; adults: number; children: number }> = [];
  if (Array.isArray(body?.roomGuests)) for (const value of body.roomGuests) {
    if (!value || typeof value !== "object") continue;
    const item = value as Record<string, unknown>;
    roomGuests.push({
      roomTypeId: typeof item.roomTypeId === "string" ? item.roomTypeId : "",
      name: typeof item.name === "string" ? item.name.trim() : "",
      email: typeof item.email === "string" ? item.email.trim().toLowerCase() : "",
      phone: typeof item.phone === "string" ? item.phone.trim() : "",
      checkIn: typeof item.checkIn === "string" ? item.checkIn : "",
      checkOut: typeof item.checkOut === "string" ? item.checkOut : "",
      adults: Number(item.adults),
      children: Number(item.children),
    });
  }
  const roomGuestsByType = new Map(roomGuests.map((guest) => [guest.roomTypeId, guest]));
  const primaryGuestDetails = roomTypeIds.length ? roomGuestsByType.get(roomTypeIds[0]) : undefined;
  const guestName = primaryGuestDetails?.name ?? "";
  const email = primaryGuestDetails?.email ?? "";
  const phone = primaryGuestDetails?.phone ?? "";
  const guestsAdultTotal = roomGuests.reduce((sum, guest) => sum + guest.adults, 0);
  const guestsChildTotal = roomGuests.reduce((sum, guest) => sum + guest.children, 0);
  const providerCode = typeof body?.providerCode === "string" ? body.providerCode : "";
  const idempotencyKey = typeof body?.idempotencyKey === "string" ? body.idempotencyKey : "";
  if (!guestName || guestName.length > 160 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 254 || !phone || phone.length > 32
    || !Number.isInteger(adults) || adults < 1
    || !Number.isInteger(children) || children < 0 || roomTypeIds.length < 1 || roomTypeIds.length > 10
    || typeof body?.roomTypeIds !== "undefined" && (body.roomTypeIds as unknown[]).length !== roomTypeIds.length
    || roomGuests.length !== roomTypeIds.length || roomGuestsByType.size !== roomTypeIds.length
    || adults !== guestsAdultTotal || children !== guestsChildTotal
    || roomTypeIds.some((roomTypeId) => { const guest = roomGuestsByType.get(roomTypeId); return !guest || !guest.name || guest.name.length > 160 || !/^\S+@\S+\.\S+$/.test(guest.email) || guest.email.length > 254 || !guest.phone || guest.phone.length > 32 || !validStayDate(guest.checkIn) || !validStayDate(guest.checkOut) || guest.checkOut <= guest.checkIn || !Number.isInteger(guest.adults) || guest.adults < 1 || !Number.isInteger(guest.children) || guest.children < 0; })
    || !["paystack", "flutterwave", "globalpay", "monnify"].includes(providerCode) || !/^[\w-]{16,180}$/.test(idempotencyKey)) {
    return c.json({ error: "Please review each room's guest, traveler, and visiting details, room selection, and payment provider." }, 400);
  }
  const groupCheckIn = roomGuests.reduce((earliest, guest) => guest.checkIn < earliest ? guest.checkIn : earliest, roomGuests[0].checkIn);
  const groupCheckOut = roomGuests.reduce((latest, guest) => guest.checkOut > latest ? guest.checkOut : latest, roomGuests[0].checkOut);
  const db = getDb(c.env.HYPERDRIVE.connectionString);
  const [gateway] = await db.select().from(paymentGatewayConfigs).where(and(
    eq(paymentGatewayConfigs.providerCode, providerCode), eq(paymentGatewayConfigs.isEnabled, true), eq(paymentGatewayConfigs.credentialStatus, "valid"),
  )).limit(1);
  const needsApiKey = ["globalpay", "monnify"].includes(providerCode);
  const needsSecret = providerCode !== "globalpay";
  if (!gateway || (needsSecret && (!gateway.secretKeyCiphertext || !gateway.secretKeyNonce)) || (needsApiKey && (!gateway.apiKeyCiphertext || !gateway.apiKeyNonce))) return c.json({ error: "That payment option is not currently enabled. Please choose another provider." }, 409);
  let secretKey = "";
  let apiKey = "";
  try {
    if (gateway.secretKeyCiphertext && gateway.secretKeyNonce) secretKey = await decryptGatewayCredential(gateway.secretKeyCiphertext, gateway.secretKeyNonce, c.env.PAYMENT_CONFIG_KEK);
    if (gateway.apiKeyCiphertext && gateway.apiKeyNonce) apiKey = await decryptGatewayCredential(gateway.apiKeyCiphertext, gateway.apiKeyNonce, c.env.PAYMENT_CONFIG_KEK);
  }
  catch (error) { console.error("Gateway secret could not be decrypted", error); return c.json({ error: "The selected payment option is not configured correctly." }, 503); }
  const checkoutReference = `RE-${crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
  const paymentReference = `PAY-${crypto.randomUUID().replaceAll("-", "").slice(0, 24).toUpperCase()}`;
  const now = new Date();
  const holdExpiresAt = new Date(now.getTime() + 20 * 60_000);
  let createdGroupId: string | null = null;
  try {
    const prepared = await db.transaction(async (tx) => {
      const expiredGroups = await tx.select({ id: bookingGroups.id }).from(bookingGroups).where(and(eq(bookingGroups.status, "pending_payment"), lte(bookingGroups.holdExpiresAt, now)));
      if (expiredGroups.length) {
        const expiredIds = expiredGroups.map((group) => group.id);
        const childBookings = await tx.select({ id: bookings.id }).from(bookings).where(and(inArray(bookings.bookingGroupId, expiredIds), inArray(bookings.status, ["pending_payment", "hold"])));
        if (childBookings.length) await tx.update(bookingRooms).set({ allocationStatus: "released", releasedAt: now }).where(and(inArray(bookingRooms.bookingId, childBookings.map((booking) => booking.id)), eq(bookingRooms.allocationStatus, "held")));
        await tx.update(bookingGroups).set({ status: "expired", updatedAt: now }).where(inArray(bookingGroups.id, expiredIds));
      }
      // A fresh checkout from this guest supersedes their earlier pending checkout holds.
      // Keep the payment attempt rows for reconciliation if a gateway settles late.
      const previousGroups = await tx.select({ id: bookingGroups.id }).from(bookingGroups)
        .where(and(eq(bookingGroups.status, "pending_payment"), sql`lower(${bookingGroups.email}) = lower(${email})`))
        .for("update");
      if (previousGroups.length) {
        const previousGroupIds = previousGroups.map((group) => group.id);
        const previousBookings = await tx.select({ id: bookings.id }).from(bookings)
          .where(and(inArray(bookings.bookingGroupId, previousGroupIds), inArray(bookings.status, ["pending_payment", "hold"])));
        if (previousBookings.length) await tx.update(bookingRooms).set({ allocationStatus: "released", releasedAt: now })
          .where(and(inArray(bookingRooms.bookingId, previousBookings.map((booking) => booking.id)), eq(bookingRooms.allocationStatus, "held")));
        await tx.update(bookingGroups).set({ status: "expired", holdExpiresAt: null, updatedAt: now })
          .where(inArray(bookingGroups.id, previousGroupIds));
      }
      const selectedTypes = await tx.select().from(roomTypesTable).where(and(eq(roomTypesTable.isBookable, true), inArray(roomTypesTable.id, roomTypeIds)));
      if (selectedTypes.length !== roomTypeIds.length) throw Object.assign(new Error("One or more selected room types are no longer bookable."), { code: "INVALID_ROOM" });
      const guestLimitRoom = selectedTypes.find((roomType) => {
        const roomGuest = roomGuestsByType.get(roomType.id)!;
        return roomGuest.adults + roomGuest.children > roomType.maxOccupancy;
      });
      if (guestLimitRoom) throw Object.assign(new Error(`${guestLimitRoom.name} accommodates up to ${guestLimitRoom.maxOccupancy} travelers.`), { code: "CAPACITY" });
      const candidates = await tx.select({ id: rooms.id, roomTypeId: rooms.roomTypeId, roomNumber: rooms.roomNumber }).from(rooms).where(and(inArray(rooms.roomTypeId, roomTypeIds), eq(rooms.operationalStatus, "operational"))).orderBy(rooms.roomTypeId, rooms.roomNumber).for("update", { skipLocked: true });
      const overlaps = candidates.length ? await tx.select({ roomId: bookingRooms.roomId, status: bookings.status, allocationStatus: bookingRooms.allocationStatus, holdExpiresAt: bookings.holdExpiresAt, checkIn: bookingRooms.checkIn, checkOut: bookingRooms.checkOut })
        .from(bookingRooms).innerJoin(bookings, eq(bookingRooms.bookingId, bookings.id)).where(inArray(bookingRooms.roomId, candidates.map((room) => room.id))) : [];
      const assigned = roomTypeIds.map((roomTypeId) => {
        const visit = roomGuestsByType.get(roomTypeId)!;
        return candidates.find((room) => room.roomTypeId === roomTypeId && !overlaps.some((allocation) => allocation.roomId === room.id
          && ["held", "confirmed", "checked_in"].includes(allocation.allocationStatus)
          && ["hold", "pending_payment", "confirmed", "checked_in"].includes(allocation.status)
          && (!["hold", "pending_payment"].includes(allocation.status) || Boolean(allocation.holdExpiresAt && allocation.holdExpiresAt.getTime() > now.getTime()))
          && (allocation.allocationStatus === "checked_in" || allocation.checkOut > visit.checkIn && allocation.checkIn < visit.checkOut)));
      }).filter((room) => room !== undefined);
      if (assigned.length !== roomTypeIds.length) {
        const unavailableTypeId = roomTypeIds.find((roomTypeId) => !assigned.some((room) => room.roomTypeId === roomTypeId));
        const unavailableType = selectedTypes.find((roomType) => roomType.id === unavailableTypeId);
        const visit = unavailableTypeId ? roomGuestsByType.get(unavailableTypeId) : undefined;
        const roomLabel = unavailableType?.name ?? "One selected room";
        const stayLabel = visit ? ` for ${visit.checkIn} to ${visit.checkOut}` : " for those dates";
        throw Object.assign(new Error(`${roomLabel} is unavailable${stayLabel}. It may already be reserved or held for another checkout. Choose different dates or another room type.`), { code: "NO_AVAILABILITY" });
      }

      const prices = new Map<string, number[]>();
      const standard = await tx.select({ id: ratePlans.id }).from(ratePlans).where(eq(ratePlans.code, "standard")).limit(1);
      for (const roomType of selectedTypes) {
        const visit = roomGuestsByType.get(roomType.id)!;
        const nights = (Date.parse(`${visit.checkOut}T00:00:00Z`) - Date.parse(`${visit.checkIn}T00:00:00Z`)) / 86_400_000;
        const nightly: number[] = [];
        for (let offset = 0; offset < nights; offset += 1) {
          const serviceDate = new Date(Date.parse(`${visit.checkIn}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
          const dated = standard[0] ? await tx.select({ amount: roomRates.nightlyRate }).from(roomRates).where(and(eq(roomRates.roomTypeId, roomType.id), eq(roomRates.ratePlanId, standard[0].id), eq(roomRates.isActive, true), lte(roomRates.validFrom, serviceDate), gt(roomRates.validTo, serviceDate))).limit(1) : [];
          nightly.push(Number(dated[0]?.amount ?? roomType.defaultNightlyRate));
        }
        prices.set(roomType.id, nightly);
      }
      const subtotal = [...prices.values()].flat().reduce((sum, amount) => sum + amount, 0);
      if (!Number.isSafeInteger(subtotal) || subtotal <= 0) throw Object.assign(new Error("The stay total is invalid. Please choose different dates."), { code: "PRICE" });
      const [guest] = await tx.select().from(guests).where(and(eq(guests.email, email), eq(guests.phone, phone))).limit(1);
      let primaryGuest = guest;
      const [firstName, ...lastName] = guestName.split(/\s+/);
      if (primaryGuest) [primaryGuest] = await tx.update(guests).set({ firstName: firstName || guestName, lastName: lastName.join(" "), updatedAt: now }).where(eq(guests.id, primaryGuest.id)).returning();
      else [primaryGuest] = await tx.insert(guests).values({ firstName: firstName || guestName, lastName: lastName.join(" "), email, phone }).returning();
      const [group] = await tx.insert(bookingGroups).values({ bookingReference: checkoutReference, guestName, email, phone, checkIn: groupCheckIn, checkOut: groupCheckOut, roomCount: roomTypeIds.length, adultCount: adults, childCount: children, source: "website", status: "pending_payment", holdExpiresAt, currencyCode: "NGN", roomSubtotal: subtotal.toFixed(2), discountTotal: "0.00", taxTotal: "0.00", additionalChargesTotal: "0.00", grandTotal: subtotal.toFixed(2) }).returning({ id: bookingGroups.id });
      const roomNumbers: string[] = [];
      let primaryBookingId = "";
      for (const roomType of selectedTypes) {
        const room = assigned.find((candidate) => candidate.roomTypeId === roomType.id)!;
        roomNumbers.push(room.roomNumber);
        const roomGuest = roomGuestsByType.get(roomType.id)!;
        let bookingGuestProfile = primaryGuest;
        if (roomGuest.email !== email || roomGuest.phone !== phone) {
          const [matchedGuest] = await tx.select().from(guests).where(and(eq(guests.email, roomGuest.email), eq(guests.phone, roomGuest.phone))).limit(1);
          if (matchedGuest) {
            const [first, ...last] = roomGuest.name.split(/\s+/);
            [bookingGuestProfile] = await tx.update(guests).set({ firstName: first || roomGuest.name, lastName: last.join(" "), updatedAt: now }).where(eq(guests.id, matchedGuest.id)).returning();
          } else {
            const [first, ...last] = roomGuest.name.split(/\s+/);
            [bookingGuestProfile] = await tx.insert(guests).values({ firstName: first || roomGuest.name, lastName: last.join(" "), email: roomGuest.email, phone: roomGuest.phone }).returning();
          }
        } else if (roomGuest.name !== guestName) {
          const [first, ...last] = roomGuest.name.split(/\s+/);
          [bookingGuestProfile] = await tx.update(guests).set({ firstName: first || roomGuest.name, lastName: last.join(" "), updatedAt: now }).where(eq(guests.id, primaryGuest.id)).returning();
        }
        const roomRatesForType = prices.get(roomType.id)!;
        const roomTotal = roomRatesForType.reduce((sum, amount) => sum + amount, 0);
        const visit = roomGuestsByType.get(roomType.id)!;
        const bookingReference = `RE-${crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
        const [booking] = await tx.insert(bookings).values({ bookingGroupId: group.id, bookingReference, roomTypeId: roomType.id, guestName: roomGuest.name, email: roomGuest.email, phone: roomGuest.phone, checkIn: visit.checkIn, checkOut: visit.checkOut, roomCount: 1, adultCount: roomGuest.adults, childCount: roomGuest.children, source: "website", status: "pending_payment", holdExpiresAt }).returning({ id: bookings.id });
        if (!primaryBookingId) primaryBookingId = booking.id;
        await tx.insert(bookingRooms).values({ bookingId: booking.id, roomId: room.id, checkIn: visit.checkIn, checkOut: visit.checkOut, allocationStatus: "held" });
        await tx.insert(bookingGuests).values({ bookingId: booking.id, guestId: bookingGuestProfile.id, guestRole: "primary" });
        await tx.insert(bookingFinancials).values({ bookingId: booking.id, currencyCode: roomType.currencyCode, roomSubtotal: roomTotal.toFixed(2), discountTotal: "0.00", taxTotal: "0.00", additionalChargesTotal: "0.00", grandTotal: roomTotal.toFixed(2), isFinalized: false });
        await tx.insert(bookingPriceLines).values(roomRatesForType.map((amount, offset) => ({ bookingId: booking.id, chargeType: "room", description: `${roomType.name} nightly rate`, serviceDate: new Date(Date.parse(`${visit.checkIn}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10), quantity: "1", unitAmount: amount.toFixed(2), lineTotal: amount.toFixed(2), currencyCode: roomType.currencyCode })));
        await tx.insert(bookingStatusHistory).values({ bookingId: booking.id, newStatus: "pending_payment", reason: `Online checkout hold through ${holdExpiresAt.toISOString()}` });
      }
      const [payment] = await tx.insert(payments).values({ bookingId: primaryBookingId, bookingGroupId: group.id, paymentReference, gatewayConfigId: gateway.id, providerCode, amount: subtotal.toFixed(2), currencyCode: "NGN", method: "other", status: "pending" }).returning({ id: payments.id });
      await tx.insert(paymentTransactions).values({ paymentId: payment.id, gatewayConfigId: gateway.id, transactionType: "charge", status: "pending", idempotencyKey, amount: subtotal.toFixed(2), currencyCode: "NGN", requestMetadata: { providerCode, bookingReference: checkoutReference } });
      return { groupId: group.id, paymentId: payment.id, subtotal, roomNumbers };
    });
    createdGroupId = prepared.groupId;
    const origin = new URL(c.req.url).origin;
    const callbackUrl = new URL("/checkout/", origin);
    callbackUrl.searchParams.set("gateway", providerCode);
    callbackUrl.searchParams.set("reference", paymentReference);
    const initialized = await initializeHostedPayment(providerCode, gateway.environment, apiKey, secretKey, gateway.contractCode ?? "", prepared.subtotal, "NGN", email, guestName, phone, paymentReference, callbackUrl.toString());
    await db.update(paymentTransactions).set({ providerTransactionReference: initialized.providerTransactionReference, responseMetadata: { checkoutUrl: initialized.checkoutUrl, gateway: initialized.response } }).where(and(eq(paymentTransactions.paymentId, prepared.paymentId), eq(paymentTransactions.idempotencyKey, idempotencyKey)));
    return c.json({ checkoutUrl: initialized.checkoutUrl, bookingReference: checkoutReference, paymentReference, holdExpiresAt: holdExpiresAt.toISOString(), assignedRoomNumbers: prepared.roomNumbers }, 201);
  } catch (error) {
    if (createdGroupId) {
      try {
        const heldBookings = await db.select({ id: bookings.id }).from(bookings).where(eq(bookings.bookingGroupId, createdGroupId));
        const releasedAt = new Date();
        if (heldBookings.length) await db.update(bookingRooms).set({ allocationStatus: "released", releasedAt }).where(and(inArray(bookingRooms.bookingId, heldBookings.map((booking) => booking.id)), eq(bookingRooms.allocationStatus, "held")));
        await db.update(bookingGroups).set({ status: "expired", updatedAt: releasedAt }).where(and(eq(bookingGroups.id, createdGroupId), eq(bookingGroups.status, "pending_payment")));
      } catch (cleanupError) { console.error("Failed to release rooms after gateway initialization error", cleanupError); }
    }
    if (["INVALID_ROOM", "CAPACITY", "NO_AVAILABILITY", "PRICE"].includes((error as { code?: string }).code ?? "")) return c.json({ error: (error as Error).message }, (error as { code?: string }).code === "NO_AVAILABILITY" ? 409 : 400);
    console.error("Checkout initialization failed", error);
    const failureMessage = error instanceof Error ? error.message : String(error);
    if (/network connection failed|failed to fetch|network error|socket/i.test(failureMessage)) {
      const providerName: Record<string, string> = { paystack: "Paystack", flutterwave: "Flutterwave", globalpay: "GlobalPay", monnify: "Monnify" };
      return c.json({ error: `The local server could not connect to ${providerName[providerCode] ?? "the payment gateway"}. No payment was started; please try again when server network access is available.` }, 503);
    }
    return c.json({ error: "Secure checkout could not be started. Your cart is unchanged; please try again." }, 503);
  }
});

async function loadVerifiedCheckoutReceipt(db: ReturnType<typeof getDb>, bookingGroupId: string, paymentId: string) {
  const [[group], [payment]] = await Promise.all([
    db.select({ bookingReference: bookingGroups.bookingReference, guestName: bookingGroups.guestName, email: bookingGroups.email, phone: bookingGroups.phone, roomCount: bookingGroups.roomCount, currencyCode: bookingGroups.currencyCode, roomSubtotal: bookingGroups.roomSubtotal, discountTotal: bookingGroups.discountTotal, taxTotal: bookingGroups.taxTotal, additionalChargesTotal: bookingGroups.additionalChargesTotal, grandTotal: bookingGroups.grandTotal, createdAt: bookingGroups.createdAt, status: bookingGroups.status }).from(bookingGroups).where(eq(bookingGroups.id, bookingGroupId)).limit(1),
    db.select({ paymentReference: payments.paymentReference, amount: payments.amount, currencyCode: payments.currencyCode, providerCode: payments.providerCode, status: payments.status, receivedAt: payments.receivedAt }).from(payments).where(eq(payments.id, paymentId)).limit(1),
  ]);
  if (!group || group.status !== "confirmed" || !payment || payment.status !== "successful") return null;
  const roomsInStay = await db.select({ bookingId: bookings.id, bookingReference: bookings.bookingReference, guestName: bookings.guestName, email: bookings.email, phone: bookings.phone, roomTypeName: roomTypesTable.name, checkIn: bookings.checkIn, checkOut: bookings.checkOut, adultCount: bookings.adultCount, childCount: bookings.childCount, roomNumber: rooms.roomNumber, currencyCode: bookingFinancials.currencyCode, roomSubtotal: bookingFinancials.roomSubtotal, discountTotal: bookingFinancials.discountTotal, taxTotal: bookingFinancials.taxTotal, additionalChargesTotal: bookingFinancials.additionalChargesTotal, grandTotal: bookingFinancials.grandTotal })
    .from(bookings).innerJoin(roomTypesTable, eq(roomTypesTable.id, bookings.roomTypeId)).innerJoin(bookingFinancials, eq(bookingFinancials.bookingId, bookings.id))
    .leftJoin(bookingRooms, and(eq(bookingRooms.bookingId, bookings.id), eq(bookingRooms.allocationStatus, "confirmed"))).leftJoin(rooms, eq(rooms.id, bookingRooms.roomId))
    .where(eq(bookings.bookingGroupId, bookingGroupId)).orderBy(bookings.createdAt);
  const bookingIds = roomsInStay.map((room) => room.bookingId);
  const priceLines = bookingIds.length ? await db.select({ bookingId: bookingPriceLines.bookingId, description: bookingPriceLines.description, quantity: bookingPriceLines.quantity, unitAmount: bookingPriceLines.unitAmount, lineTotal: bookingPriceLines.lineTotal, currencyCode: bookingPriceLines.currencyCode })
    .from(bookingPriceLines).where(inArray(bookingPriceLines.bookingId, bookingIds)).orderBy(bookingPriceLines.serviceDate) : [];
  return { ...group, payment: { ...payment, currencyCode: payment.currencyCode.trim() }, rooms: roomsInStay.map((room) => ({ ...room, currencyCode: room.currencyCode.trim(), priceLines: priceLines.filter((line) => line.bookingId === room.bookingId).map(({ bookingId: _bookingId, ...line }) => line) })) };
}

async function maybeLoadVerifiedCheckoutReceipt(db: ReturnType<typeof getDb>, bookingGroupId: string, paymentId: string) {
  try { return await loadVerifiedCheckoutReceipt(db, bookingGroupId, paymentId); }
  catch (error) { console.error("Verified booking receipt could not be loaded", error); return null; }
}

app.post("/checkout/verify", async (c) => {
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const providerCode = typeof body?.providerCode === "string" ? body.providerCode : "";
  const paymentReference = typeof body?.paymentReference === "string" ? body.paymentReference : "";
  const providerReference = typeof body?.providerReference === "string" ? body.providerReference : "";
  const abandon = body?.abandon === true;
  if (!paymentReference || !["paystack", "flutterwave", "globalpay", "monnify"].includes(providerCode)) return c.json({ error: "Payment reference is invalid." }, 400);
  const db = getDb(c.env.HYPERDRIVE.connectionString);
  let checkoutContext: { paymentId: string; bookingGroupId: string } | null = null;
  try {
    const [payment] = await db.select({ paymentId: payments.id, groupId: payments.bookingGroupId, amount: payments.amount, currency: payments.currencyCode, reference: payments.paymentReference, provider: payments.providerCode, gatewayId: payments.gatewayConfigId, status: payments.status })
      .from(payments).where(eq(payments.paymentReference, paymentReference)).limit(1);
    if (!payment || !payment.groupId || payment.provider !== providerCode) return c.json({ error: "Checkout payment could not be found." }, 404);
    const bookingGroupId = payment.groupId;
    checkoutContext = { paymentId: payment.paymentId, bookingGroupId };
    if (payment.status === "successful") {
      const [group] = await db.select({ status: bookingGroups.status, reference: bookingGroups.bookingReference }).from(bookingGroups).where(eq(bookingGroups.id, bookingGroupId)).limit(1);
      return group?.status === "confirmed"
        ? c.json({ status: "confirmed", bookingReference: group.reference, receipt: await maybeLoadVerifiedCheckoutReceipt(db, bookingGroupId, payment.paymentId) })
        : c.json({ status: "review_required", message: "Payment was received after the room hold ended. The room is not reserved; contact the hotel to resolve the payment." }, 200);
    }
    const [gateway] = payment.gatewayId ? await db.select().from(paymentGatewayConfigs).where(eq(paymentGatewayConfigs.id, payment.gatewayId)).limit(1) : [];
    if (!gateway || (providerCode !== "globalpay" && (!gateway.secretKeyCiphertext || !gateway.secretKeyNonce)) || (["globalpay", "monnify"].includes(providerCode) && (!gateway.apiKeyCiphertext || !gateway.apiKeyNonce))) {
      if (abandon) throw new Error("Payment gateway verification is unavailable during checkout cancellation.");
      return c.json({ error: "Payment verification is unavailable." }, 503);
    }
    const secretKey = gateway.secretKeyCiphertext && gateway.secretKeyNonce ? await decryptGatewayCredential(gateway.secretKeyCiphertext, gateway.secretKeyNonce, c.env.PAYMENT_CONFIG_KEK) : "";
    const apiKey = gateway.apiKeyCiphertext && gateway.apiKeyNonce ? await decryptGatewayCredential(gateway.apiKeyCiphertext, gateway.apiKeyNonce, c.env.PAYMENT_CONFIG_KEK) : "";
    const [attempt] = await db.select().from(paymentTransactions).where(eq(paymentTransactions.paymentId, payment.paymentId)).orderBy(sql`${paymentTransactions.createdAt} DESC`).limit(1);
    const gatewayReference = providerReference || attempt?.providerTransactionReference || paymentReference;
    const verified = await verifyHostedPayment(providerCode, gateway.environment, apiKey, secretKey, gatewayReference, paymentReference, Number(payment.amount), payment.currency.trim());
    if (verified.failed) {
      // Gateway status can briefly report failed while its settlement is still completing.
      // Keep the checkout hold available for a later successful verification; a new checkout
      // replaces this hold, and an explicit browser-back cancellation releases it below.
      if (!abandon) return c.json({ status: "failed", message: "The gateway has not confirmed this payment. No reservation is confirmed. You can retry; starting another checkout will replace this hold with a fresh 20-minute hold." }, 200);
      const now = new Date();
      await db.transaction(async (tx) => {
        const [currentPayment] = await tx.select({ status: payments.status }).from(payments).where(eq(payments.id, payment.paymentId)).for("update").limit(1);
        if (!currentPayment || currentPayment.status === "successful") return;
        await tx.update(payments).set({ status: "failed", updatedAt: now }).where(and(eq(payments.id, payment.paymentId), eq(payments.status, "pending")));
        if (attempt) await tx.update(paymentTransactions).set({ status: "failed", responseMetadata: verified.response, processedAt: now }).where(eq(paymentTransactions.id, attempt.id));
        const children = await tx.select({ id: bookings.id, status: bookings.status }).from(bookings).where(eq(bookings.bookingGroupId, bookingGroupId));
        await tx.update(bookingGroups).set({ status: "expired", holdExpiresAt: null, updatedAt: now }).where(and(eq(bookingGroups.id, bookingGroupId), eq(bookingGroups.status, "pending_payment")));
        if (children.length) {
          await tx.update(bookingRooms).set({ allocationStatus: "released", releasedAt: now }).where(and(inArray(bookingRooms.bookingId, children.map((child) => child.id)), eq(bookingRooms.allocationStatus, "held")));
          for (const child of children) if (child.status === "pending_payment") await tx.insert(bookingStatusHistory).values({ bookingId: child.id, oldStatus: "pending_payment", newStatus: "expired", reason: "Payment provider confirmed the attempt failed or was cancelled" });
        }
      });
      return c.json({ status: "failed", message: "Payment was not completed. The reservation is not confirmed and its temporary room hold has been released. You can try again." }, 200);
    }
    if (!verified.paid) {
      const now = new Date();
      const state = await db.transaction(async (tx) => {
        const [currentPayment] = await tx.select({ status: payments.status }).from(payments).where(eq(payments.id, payment.paymentId)).for("update").limit(1);
        if (!currentPayment) return "expired" as const;
        if (currentPayment.status === "successful") {
          const [currentGroup] = await tx.select({ status: bookingGroups.status }).from(bookingGroups).where(eq(bookingGroups.id, bookingGroupId)).limit(1);
          return currentGroup?.status === "confirmed" ? "confirmed" as const : "review_required" as const;
        }
        const [currentGroup] = await tx.select({ status: bookingGroups.status, holdExpiresAt: bookingGroups.holdExpiresAt }).from(bookingGroups).where(eq(bookingGroups.id, bookingGroupId)).for("update").limit(1);
        if (!abandon && currentGroup?.status === "pending_payment" && currentGroup.holdExpiresAt && currentGroup.holdExpiresAt > now) return "held" as const;
        const children = await tx.select({ id: bookings.id, status: bookings.status }).from(bookings).where(eq(bookings.bookingGroupId, bookingGroupId));
        await tx.update(bookingGroups).set({ status: "expired", holdExpiresAt: null, updatedAt: now }).where(and(eq(bookingGroups.id, bookingGroupId), eq(bookingGroups.status, "pending_payment")));
        if (children.length) {
          await tx.update(bookingRooms).set({ allocationStatus: "released", releasedAt: now }).where(and(inArray(bookingRooms.bookingId, children.map((child) => child.id)), eq(bookingRooms.allocationStatus, "held")));
          for (const child of children) if (child.status === "pending_payment") await tx.insert(bookingStatusHistory).values({ bookingId: child.id, oldStatus: "pending_payment", newStatus: "expired", reason: abandon ? "Guest returned to the site before confirming payment; temporary room hold released" : "Payment was still unconfirmed when the temporary room hold expired" });
        }
        if (abandon) {
          await tx.update(payments).set({ status: "failed", updatedAt: now }).where(and(eq(payments.id, payment.paymentId), eq(payments.status, "pending")));
          if (attempt) await tx.update(paymentTransactions).set({ status: "failed", responseMetadata: verified.response, processedAt: now }).where(eq(paymentTransactions.id, attempt.id));
        }
        return abandon ? "abandoned" as const : "expired" as const;
      });
      if (state === "confirmed") return c.json({ status: "confirmed", bookingReference: (await db.select({ reference: bookingGroups.bookingReference }).from(bookingGroups).where(eq(bookingGroups.id, bookingGroupId)).limit(1))[0]?.reference, receipt: await maybeLoadVerifiedCheckoutReceipt(db, bookingGroupId, payment.paymentId), message: "Payment received. Your reservation is confirmed." }, 200);
      if (state === "review_required") return c.json({ status: "review_required", message: "Payment was received after the room hold ended. The room is not reserved; contact the hotel to resolve the payment." }, 200);
      if (state === "abandoned") return c.json({ status: "failed", message: "Checkout cancelled. Payment was not confirmed and the room hold has been released. You can return to rooms and book again." }, 200);
      return c.json({ status: "pending", message: state === "held"
        ? "Payment is not confirmed yet, so the reservation is not confirmed. The room is only on a temporary hold while payment is checked; check the status before retrying."
        : "Payment is not confirmed and the temporary room hold has expired. The room is available again; check payment status before trying another payment." }, 200);
    }
    const now = new Date();
    const outcome = await db.transaction(async (tx) => {
      const [currentPayment] = await tx.select({ status: payments.status }).from(payments).where(eq(payments.id, payment.paymentId)).for("update").limit(1);
      const [currentGroup] = await tx.select({ status: bookingGroups.status, holdExpiresAt: bookingGroups.holdExpiresAt }).from(bookingGroups).where(eq(bookingGroups.id, bookingGroupId)).for("update").limit(1);
      if (currentPayment?.status === "successful") return { kind: currentGroup?.status === "confirmed" ? "confirmed" as const : "review_required" as const, bookingReference: undefined };
      if (!currentGroup || currentGroup.status !== "pending_payment" || !currentGroup.holdExpiresAt || currentGroup.holdExpiresAt <= now) {
        await tx.update(payments).set({ status: "successful", receivedAt: now, updatedAt: now }).where(eq(payments.id, payment.paymentId));
        if (attempt) await tx.update(paymentTransactions).set({ status: "succeeded", providerTransactionReference: verified.providerTransactionReference || gatewayReference, responseMetadata: verified.response, processedAt: now }).where(eq(paymentTransactions.id, attempt.id));
        if (currentGroup?.status === "pending_payment") {
          const children = await tx.select({ id: bookings.id, status: bookings.status }).from(bookings).where(eq(bookings.bookingGroupId, bookingGroupId));
          await tx.update(bookingGroups).set({ status: "expired", holdExpiresAt: null, updatedAt: now }).where(eq(bookingGroups.id, bookingGroupId));
          if (children.length) {
            await tx.update(bookingRooms).set({ allocationStatus: "released", releasedAt: now }).where(and(inArray(bookingRooms.bookingId, children.map((child) => child.id)), eq(bookingRooms.allocationStatus, "held")));
            for (const child of children) if (child.status === "pending_payment") await tx.insert(bookingStatusHistory).values({ bookingId: child.id, oldStatus: "pending_payment", newStatus: "expired", reason: "Payment was verified after the temporary room hold ended" });
          }
        }
        return { kind: "review_required" as const, bookingReference: undefined };
      }
      await tx.update(payments).set({ status: "successful", receivedAt: now, updatedAt: now }).where(eq(payments.id, payment.paymentId));
      if (attempt) await tx.update(paymentTransactions).set({ status: "succeeded", providerTransactionReference: verified.providerTransactionReference || gatewayReference, responseMetadata: verified.response, processedAt: now }).where(eq(paymentTransactions.id, attempt.id));
      const [updatedGroup] = await tx.update(bookingGroups).set({ status: "confirmed", holdExpiresAt: null, updatedAt: now }).where(eq(bookingGroups.id, bookingGroupId)).returning({ id: bookingGroups.id, bookingReference: bookingGroups.bookingReference });
      const children = await tx.select({ id: bookings.id, total: bookingFinancials.grandTotal }).from(bookings).innerJoin(bookingFinancials, eq(bookingFinancials.bookingId, bookings.id)).where(eq(bookings.bookingGroupId, bookingGroupId)).orderBy(bookings.id);
      if (children.length) await tx.update(bookingRooms).set({ allocationStatus: "confirmed" }).where(and(inArray(bookingRooms.bookingId, children.map((booking) => booking.id)), eq(bookingRooms.allocationStatus, "held")));
      for (const child of children) await tx.insert(bookingStatusHistory).values({ bookingId: child.id, oldStatus: "pending_payment", newStatus: "confirmed", reason: "Payment verified by provider" });
      let remainingCents = Math.round(Number(payment.amount) * 100);
      const childTotal = children.reduce((sum, child) => sum + Math.round(Number(child.total) * 100), 0);
      for (let index = 0; index < children.length; index += 1) {
        const child = children[index];
        const cents = index === children.length - 1 ? remainingCents : Math.min(remainingCents, Math.round(Number(payment.amount) * 100 * Math.round(Number(child.total) * 100) / Math.max(1, childTotal)));
        remainingCents -= cents;
        const [folio] = await tx.select({ id: guestFolios.id }).from(guestFolios).where(eq(guestFolios.bookingId, child.id)).limit(1);
        if (folio && cents > 0) await tx.insert(folioPayments).values({ folioId: folio.id, paymentId: payment.paymentId, amount: (cents / 100).toFixed(2), currencyCode: payment.currency.trim() }).onConflictDoNothing();
      }
      return { kind: "confirmed" as const, bookingReference: updatedGroup?.bookingReference };
    });
    if (outcome.kind === "review_required") return c.json({ status: "review_required", message: "Payment was received after the room hold ended. The room is not reserved; contact the hotel to resolve the payment." }, 200);
    return c.json({ status: "confirmed", bookingReference: outcome.bookingReference, receipt: await maybeLoadVerifiedCheckoutReceipt(db, bookingGroupId, payment.paymentId), message: "Payment received. Your reservation is confirmed." });
  } catch (error) {
    console.error("Checkout payment verification failed", error);
    if (abandon && checkoutContext) {
      try {
        const now = new Date();
        await db.transaction(async (tx) => {
          const [currentPayment] = await tx.select({ status: payments.status }).from(payments).where(eq(payments.id, checkoutContext!.paymentId)).for("update").limit(1);
          if (!currentPayment || currentPayment.status === "successful") return;
          const children = await tx.select({ id: bookings.id, status: bookings.status }).from(bookings).where(eq(bookings.bookingGroupId, checkoutContext!.bookingGroupId));
          await tx.update(bookingGroups).set({ status: "expired", holdExpiresAt: null, updatedAt: now }).where(and(eq(bookingGroups.id, checkoutContext!.bookingGroupId), eq(bookingGroups.status, "pending_payment")));
          if (children.length) {
            await tx.update(bookingRooms).set({ allocationStatus: "released", releasedAt: now }).where(and(inArray(bookingRooms.bookingId, children.map((child) => child.id)), eq(bookingRooms.allocationStatus, "held")));
            for (const child of children) if (child.status === "pending_payment") await tx.insert(bookingStatusHistory).values({ bookingId: child.id, oldStatus: "pending_payment", newStatus: "expired", reason: "Guest returned before payment could be verified; temporary room hold released" });
          }
          await tx.update(payments).set({ status: "failed", updatedAt: now }).where(and(eq(payments.id, checkoutContext!.paymentId), eq(payments.status, "pending")));
        });
      } catch (releaseError) { console.error("Failed to release abandoned checkout hold", releaseError); }
      return c.json({ status: "failed", message: "Checkout was cancelled and the room hold has been released. Payment could not be confirmed; check with the hotel before attempting another payment." }, 200);
    }
    const message = error instanceof Error ? error.message : String(error);
    const timedOut = /abort|timeout|timed out|network|socket/i.test(message);
    return c.json({ error: timedOut ? "The payment gateway could not be reached to verify payment. No reservation is confirmed; the temporary room hold remains until it expires. Check payment status before trying another payment." : "Payment verification could not be completed. No reservation is confirmed; the temporary room hold remains until it expires. Check payment status again shortly." }, 503);
  }
});

async function createConfirmedBooking(c: Context<{ Bindings: Env }>, staffBooking?: { source: "walk_in" | "phone" | "staff"; userId: string }) {
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const guestName = typeof body?.guestName === "string" ? body.guestName.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
  const roomId = typeof body?.roomId === "string" ? body.roomId : "";
  const roomName = typeof body?.roomName === "string" ? body.roomName.trim() : "";
  const checkIn = typeof body?.checkIn === "string" ? body.checkIn : "";
  const checkOut = typeof body?.checkOut === "string" ? body.checkOut : "";
  const totalGuests = Number(body?.guests);
  const roomCount = Number(body?.roomCount ?? 1);
  const adults = Number(body?.adults ?? totalGuests);
  const children = Number(body?.children ?? 0);
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!guestName || guestName.length > 160 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 254
    || !phone || phone.length > 32 || (!roomName && !uuidPattern.test(roomId))
    || !validStayDate(checkIn) || !validStayDate(checkOut) || checkOut <= checkIn
    || !Number.isInteger(totalGuests) || totalGuests < 1 || totalGuests > 10
    || !Number.isInteger(roomCount) || roomCount < 1 || roomCount > 10
    || !Number.isInteger(adults) || adults < 1 || !Number.isInteger(children) || children < 0
    || adults + children !== totalGuests) {
    return c.json({ error: "Please check your contact details, room, guest count and travel dates." }, 400);
  }

  const nights = (Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86_400_000;
  const db = getDb(c.env.HYPERDRIVE.connectionString);
  try {
    const [roomType] = await db.select().from(roomTypesTable).where(and(
      eq(roomTypesTable.isBookable, true),
      roomName ? or(eq(roomTypesTable.id, roomId), eq(roomTypesTable.name, roomName)) : eq(roomTypesTable.id, roomId),
    )).limit(1);
    if (!roomType) return c.json({ error: "Please select a valid room type." }, 404);
    if (totalGuests > roomType.maxOccupancy * roomCount) {
      return c.json({ error: `This room type accommodates up to ${roomType.maxOccupancy} guests per room.` }, 400);
    }
    const { availableRooms } = await countAvailableRooms(db, roomType.id, checkIn, checkOut);
    if (availableRooms < roomCount) {
      return c.json({ error: availableRooms === 0 ? "This room type is unavailable for those dates. Please choose another stay." : `Only ${availableRooms} room${availableRooms === 1 ? " is" : "s are"} available for those dates.`, availableRooms }, 409);
    }

    const standardPlan = await db.select({ id: ratePlans.id }).from(ratePlans).where(eq(ratePlans.code, "standard")).limit(1);
    const nightlyPrices: number[] = [];
    for (let offset = 0; offset < nights; offset += 1) {
      const serviceDate = new Date(Date.parse(`${checkIn}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
      const dated = standardPlan[0] ? await db.select({ amount: roomRates.nightlyRate }).from(roomRates).where(and(
        eq(roomRates.roomTypeId, roomType.id), eq(roomRates.ratePlanId, standardPlan[0].id), eq(roomRates.isActive, true),
        lte(roomRates.validFrom, serviceDate), gt(roomRates.validTo, serviceDate),
      )).limit(1) : [];
      const dateRate = dated[0];
      nightlyPrices.push(Number(dateRate?.amount ?? roomType.defaultNightlyRate));
    }
    const roomSubtotal = nightlyPrices.reduce((sum, amount) => sum + amount * roomCount, 0);
    if (!Number.isSafeInteger(roomSubtotal)) return c.json({ error: "Please choose a shorter stay." }, 400);

    const inserted = await db.transaction(async (tx) => {
      const now = new Date();
      const expiredHolds = await tx.select({ id: bookings.id }).from(bookings).where(and(
        inArray(bookings.status, ["hold", "pending_payment"]), lte(bookings.holdExpiresAt, now),
      ));
      if (expiredHolds.length) {
        const expiredIds = expiredHolds.map((booking) => booking.id);
        await tx.update(bookingRooms).set({ allocationStatus: "released", releasedAt: now }).where(and(
          inArray(bookingRooms.bookingId, expiredIds), inArray(bookingRooms.allocationStatus, ["held", "confirmed"]),
        ));
        await tx.update(bookings).set({ status: "expired", updatedAt: now }).where(inArray(bookings.id, expiredIds));
      }
      // Lock the candidate inventory rows so simultaneous website and front-desk bookings
      // cannot both allocate the same room for overlapping dates.
      const candidates = await tx.select({ id: rooms.id, roomNumber: rooms.roomNumber }).from(rooms).where(and(
        eq(rooms.roomTypeId, roomType.id), eq(rooms.operationalStatus, "operational"),
      )).orderBy(rooms.roomNumber).for("update", { skipLocked: true });
      const overlapping = candidates.length ? await tx.select({
        roomId: bookingRooms.roomId, allocationStatus: bookingRooms.allocationStatus,
        bookingStatus: bookings.status, holdExpiresAt: bookings.holdExpiresAt,
      }).from(bookingRooms).innerJoin(bookings, eq(bookingRooms.bookingId, bookings.id)).where(and(
        inArray(bookingRooms.roomId, candidates.map((room) => room.id)),
        or(and(gt(bookingRooms.checkOut, checkIn), lt(bookingRooms.checkIn, checkOut)), eq(bookingRooms.allocationStatus, "checked_in")),
      )) : [];
      const occupiedIds = new Set(overlapping.filter((allocation) =>
        ["held", "confirmed", "checked_in"].includes(allocation.allocationStatus)
        && ["hold", "pending_payment", "confirmed", "checked_in"].includes(allocation.bookingStatus)
        && (!["hold", "pending_payment"].includes(allocation.bookingStatus)
          || Boolean(allocation.holdExpiresAt && allocation.holdExpiresAt.getTime() > now.getTime())),
      ).map((allocation) => allocation.roomId));
      const assignedRooms = candidates.filter((room) => !occupiedIds.has(room.id)).slice(0, roomCount);
      if (assignedRooms.length < roomCount) {
        throw Object.assign(new Error(`Only ${assignedRooms.length} room${assignedRooms.length === 1 ? " is" : "s are"} available for those dates.`), { code: "NO_AVAILABILITY", availableRooms: assignedRooms.length });
      }

      const parts = guestName.split(/\s+/);
      let [guest] = await tx.select().from(guests).where(and(eq(guests.email, email), eq(guests.phone, phone))).limit(1);
      if (guest) {
        [guest] = await tx.update(guests).set({ firstName: parts[0] || guestName, lastName: parts.slice(1).join(" "), updatedAt: new Date() }).where(eq(guests.id, guest.id)).returning();
      } else {
        [guest] = await tx.insert(guests).values({ firstName: parts[0] || guestName, lastName: parts.slice(1).join(" "), email, phone }).returning();
      }

      const bookingReference = `RE-${crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`;
      const [booking] = await tx.insert(bookings).values({
        bookingReference, roomTypeId: roomType.id, guestName, email, phone, checkIn, checkOut,
        roomCount, adultCount: adults, childCount: children, source: staffBooking?.source ?? "website", status: "confirmed", createdBy: staffBooking?.userId,
      }).returning({ id: bookings.id, bookingReference: bookings.bookingReference });
      await tx.insert(bookingRooms).values(assignedRooms.map((room) => ({
        bookingId: booking.id, roomId: room.id, checkIn, checkOut, allocationStatus: "confirmed",
      })));
      await tx.insert(bookingGuests).values({ bookingId: booking.id, guestId: guest.id, guestRole: "primary" });
      await tx.insert(bookingFinancials).values({
        bookingId: booking.id, currencyCode: roomType.currencyCode, roomSubtotal: roomSubtotal.toFixed(2),
        discountTotal: "0.00", taxTotal: "0.00", additionalChargesTotal: "0.00", grandTotal: roomSubtotal.toFixed(2), isFinalized: false,
      });
      await tx.insert(bookingPriceLines).values(nightlyPrices.map((amount, offset) => ({
        bookingId: booking.id, chargeType: "room", description: `${roomType.name} nightly rate`,
        serviceDate: new Date(Date.parse(`${checkIn}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10),
        quantity: String(roomCount), unitAmount: amount.toFixed(2), lineTotal: (amount * roomCount).toFixed(2), currencyCode: roomType.currencyCode,
      })));
      await tx.insert(bookingStatusHistory).values({ bookingId: booking.id, newStatus: "confirmed", changedBy: staffBooking?.userId, reason: staffBooking ? "Confirmed at the front desk" : "Automatically confirmed by the booking platform" });
      return { ...booking, assignedRoomNumbers: assignedRooms.map((room) => room.roomNumber) };
    });

    return c.json({ id: inserted.id, bookingReference: inserted.bookingReference, status: "confirmed", assignedRoomNumbers: inserted.assignedRoomNumbers, message: `Your reservation is confirmed. Reference ${inserted.bookingReference}. ${nights} night${nights === 1 ? "" : "s"}; total ₦${roomSubtotal.toLocaleString("en-NG")}.` }, 201);
  } catch (error) {
    if ((error as { code?: string }).code === "NO_AVAILABILITY") {
      return c.json({ error: (error as Error).message, availableRooms: (error as { availableRooms?: number }).availableRooms ?? 0 }, 409);
    }
    if ((error as { code?: string }).code === "23P01") {
      return c.json({ error: "That room was just booked. Please select another room or dates." }, 409);
    }
    console.error("Booking request failed", error);
    return c.json({ error: "We could not save your request. Please try again shortly." }, 503);
  }
}

app.post("/bookings", (c) => createConfirmedBooking(c));

app.post("/admin/bookings", async (c) => {
  const access = await staffAccess(c, "bookings.manage");
  if (!access.principal) return c.json({ error: "Sign in to create a front-desk reservation." }, 401);
  if (!access.allowed) return c.json({ error: "You do not have permission to create reservations." }, 403);
  const body = await c.req.raw.clone().json().catch(() => null) as Record<string, unknown> | null;
  const requestedSource = body?.source;
  const source = requestedSource === "phone" || requestedSource === "staff" ? requestedSource : "walk_in";
  return createConfirmedBooking(c, { source, userId: access.principal.userId });
});

app.get("/admin/operations", async (c) => {
  noStore(c);
  const housekeepingAccess = await staffAccess(c, "housekeeping.read");
  const maintenanceAccess = await staffAccess(c, "maintenance.read");
  const principal = housekeepingAccess.principal ?? maintenanceAccess.principal;
  const db = housekeepingAccess.db ?? maintenanceAccess.db;
  if (!principal) return c.json({ error: "Sign in to view hotel operations." }, 401);
  const canReadHousekeeping = housekeepingAccess.allowed;
  const canReadMaintenance = maintenanceAccess.allowed;
  if (!db || (!canReadHousekeeping && !canReadMaintenance)) return c.json({ error: "You do not have permission to view hotel operations." }, 403);
  try {
    const [roomRows, staffRows, taskRows, maintenanceRows] = await Promise.all([
      db.select({ id: rooms.id, roomNumber: rooms.roomNumber, roomTypeName: roomTypesTable.name, operationalStatus: rooms.operationalStatus, housekeepingStatus: rooms.housekeepingStatus })
        .from(rooms).innerJoin(roomTypesTable, eq(rooms.roomTypeId, roomTypesTable.id)).orderBy(rooms.roomNumber),
      db.select({ id: staff.id, firstName: staff.firstName, lastName: staff.lastName, jobTitle: staff.jobTitle, department: staff.department })
        .from(staff).where(eq(staff.employmentStatus, "active")).orderBy(staff.firstName, staff.lastName),
      canReadHousekeeping ? db.select({ id: housekeepingTasks.id, roomId: housekeepingTasks.roomId, roomNumber: rooms.roomNumber, roomTypeName: roomTypesTable.name, taskType: housekeepingTasks.taskType, priority: housekeepingTasks.priority, status: housekeepingTasks.status, assignedStaffId: housekeepingTasks.assignedStaffId, assignedFirstName: staff.firstName, assignedLastName: staff.lastName, scheduledFor: housekeepingTasks.scheduledFor, startedAt: housekeepingTasks.startedAt, completedAt: housekeepingTasks.completedAt, notes: housekeepingTasks.notes, createdAt: housekeepingTasks.createdAt })
        .from(housekeepingTasks).innerJoin(rooms, eq(housekeepingTasks.roomId, rooms.id)).innerJoin(roomTypesTable, eq(rooms.roomTypeId, roomTypesTable.id)).leftJoin(staff, eq(housekeepingTasks.assignedStaffId, staff.id)).orderBy(sql`${housekeepingTasks.scheduledFor} ASC NULLS LAST`, sql`${housekeepingTasks.createdAt} DESC`).limit(250) : Promise.resolve([]),
      canReadMaintenance ? db.select({ id: maintenanceRequests.id, roomId: maintenanceRequests.roomId, roomNumber: rooms.roomNumber, locationDescription: maintenanceRequests.locationDescription, category: maintenanceRequests.category, priority: maintenanceRequests.priority, status: maintenanceRequests.status, description: maintenanceRequests.description, assignedStaffId: maintenanceRequests.assignedStaffId, assignedFirstName: staff.firstName, assignedLastName: staff.lastName, reportedAt: maintenanceRequests.reportedAt, dueAt: maintenanceRequests.dueAt, resolvedAt: maintenanceRequests.resolvedAt, resolutionNotes: maintenanceRequests.resolutionNotes })
        .from(maintenanceRequests).leftJoin(rooms, eq(maintenanceRequests.roomId, rooms.id)).leftJoin(staff, eq(maintenanceRequests.assignedStaffId, staff.id)).orderBy(sql`${maintenanceRequests.reportedAt} DESC`).limit(250) : Promise.resolve([]),
    ]);
    return c.json({ canReadHousekeeping, canManageHousekeeping: principal.isSuperAdministrator || (await staffAccess(c, "housekeeping.manage")).allowed,
      canReadMaintenance, canManageMaintenance: principal.isSuperAdministrator || (await staffAccess(c, "maintenance.manage")).allowed,
      rooms: roomRows, staff: staffRows, housekeepingTasks: taskRows, maintenanceRequests: maintenanceRows });
  } catch (error) {
    console.error("Hotel operations load failed", error);
    return c.json({ error: "Hotel operations are temporarily unavailable." }, 503);
  }
});

app.post("/admin/housekeeping-tasks", async (c) => {
  const access = await staffAccess(c, "housekeeping.manage");
  if (!access.principal) return c.json({ error: "Sign in to create a housekeeping task." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage housekeeping." }, 403);
  const body = await c.req.raw.clone().json().catch(() => null) as Record<string, unknown> | null;
  const roomId = body?.roomId;
  const taskType = typeof body?.taskType === "string" ? body.taskType : "";
  const priority = typeof body?.priority === "string" ? body.priority : "normal";
  const rawAssignedStaffId = body?.assignedStaffId;
  const assignedStaffId = typeof rawAssignedStaffId === "string" && rawAssignedStaffId ? rawAssignedStaffId : null;
  const notes = typeof body?.notes === "string" ? body.notes.trim() : "";
  const scheduledFor = typeof body?.scheduledFor === "string" && body.scheduledFor ? new Date(body.scheduledFor) : null;
  if (!isUuid(roomId) || !["checkout_clean", "stayover_clean", "deep_clean", "inspection", "linen_change", "other"].includes(taskType)
    || !["low", "normal", "high", "urgent"].includes(priority) || (rawAssignedStaffId !== undefined && rawAssignedStaffId !== null && rawAssignedStaffId !== "" && !isUuid(rawAssignedStaffId))
    || (scheduledFor && !Number.isFinite(scheduledFor.getTime())) || notes.length > 4000) return c.json({ error: "Check the room, task type, priority, schedule, and notes." }, 400);
  try {
    const [room] = await access.db.select({ id: rooms.id }).from(rooms).where(eq(rooms.id, roomId)).limit(1);
    if (!room) return c.json({ error: "Choose a room from the hotel inventory." }, 400);
    if (assignedStaffId) {
      const [assignee] = await access.db.select({ id: staff.id }).from(staff).where(and(eq(staff.id, assignedStaffId), eq(staff.employmentStatus, "active"))).limit(1);
      if (!assignee) return c.json({ error: "Choose an active staff member." }, 400);
    }
    const [task] = await access.db.insert(housekeepingTasks).values({ roomId, taskType, priority, status: assignedStaffId ? "assigned" : "open", assignedStaffId, createdBy: access.principal.userId, scheduledFor, notes: notes || null }).returning({ id: housekeepingTasks.id });
    await access.db.insert(auditLogs).values({ actorUserId: access.principal.userId, action: "housekeeping_task.created", entityType: "housekeeping_task", entityId: task.id, afterData: { roomId, taskType, priority, assignedStaffId, scheduledFor: scheduledFor?.toISOString() ?? null } });
    return c.json({ id: task.id, message: "Housekeeping task created." }, 201);
  } catch (error) {
    console.error("Housekeeping task creation failed", error);
    return c.json({ error: "Housekeeping task could not be created." }, 503);
  }
});

app.patch("/admin/housekeeping-tasks/:id", async (c) => {
  const access = await staffAccess(c, "housekeeping.manage");
  if (!access.principal) return c.json({ error: "Sign in to update this task." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage housekeeping." }, 403);
  const taskId = c.req.param("id");
  const body = await c.req.raw.clone().json().catch(() => null) as Record<string, unknown> | null;
  const status = body?.status;
  const assignedStaffId = body?.assignedStaffId === "" ? null : body?.assignedStaffId;
  if (!isUuid(taskId) || !["open", "assigned", "in_progress", "completed", "cancelled"].includes(String(status))
    || (assignedStaffId !== undefined && assignedStaffId !== null && !isUuid(assignedStaffId))) return c.json({ error: "Choose a valid task status and staff member." }, 400);
  try {
    if (assignedStaffId) {
      const [assignee] = await access.db.select({ id: staff.id }).from(staff).where(and(eq(staff.id, assignedStaffId as string), eq(staff.employmentStatus, "active"))).limit(1);
      if (!assignee) return c.json({ error: "Choose an active staff member." }, 400);
    }
    const result = await access.db.transaction(async (tx) => {
      const [task] = await tx.select().from(housekeepingTasks).where(eq(housekeepingTasks.id, taskId)).for("update").limit(1);
      if (!task) return { error: "Housekeeping task not found.", status: 404 };
      const now = new Date();
      const nextStatus = String(status);
      const assignee = assignedStaffId === undefined ? task.assignedStaffId : assignedStaffId as string | null;
      const [updated] = await tx.update(housekeepingTasks).set({ status: nextStatus, assignedStaffId: assignee,
        startedAt: nextStatus === "in_progress" ? task.startedAt ?? now : task.startedAt,
        completedAt: nextStatus === "completed" ? task.completedAt ?? now : nextStatus === "cancelled" ? task.completedAt : null,
        updatedAt: now }).where(eq(housekeepingTasks.id, taskId)).returning();
      if (["in_progress", "completed"].includes(nextStatus)) {
        const nextRoomStatus = nextStatus === "completed" ? "clean" : "in_progress";
        const [room] = await tx.select({ housekeepingStatus: rooms.housekeepingStatus }).from(rooms).where(eq(rooms.id, task.roomId)).for("update").limit(1);
        if (room && room.housekeepingStatus !== nextRoomStatus) {
          await tx.update(rooms).set({ housekeepingStatus: nextRoomStatus, updatedAt: now }).where(eq(rooms.id, task.roomId));
          await tx.insert(roomStatusHistory).values({ roomId: task.roomId, statusDomain: "housekeeping", oldStatus: room.housekeepingStatus, newStatus: nextRoomStatus, reason: `Housekeeping task ${nextStatus}`, changedBy: access.principal!.userId });
        }
      }
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "housekeeping_task.updated", entityType: "housekeeping_task", entityId: taskId, beforeData: { status: task.status, assignedStaffId: task.assignedStaffId }, afterData: { status: updated.status, assignedStaffId: updated.assignedStaffId } });
      return { task: updated };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status as 404);
    return c.json({ message: "Housekeeping task updated." });
  } catch (error) {
    console.error("Housekeeping task update failed", error);
    return c.json({ error: "Housekeeping task could not be updated." }, 503);
  }
});

app.post("/admin/maintenance-requests", async (c) => {
  const access = await staffAccess(c, "maintenance.manage");
  if (!access.principal) return c.json({ error: "Sign in to report a maintenance issue." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage maintenance requests." }, 403);
  const body = await c.req.raw.clone().json().catch(() => null) as Record<string, unknown> | null;
  const roomId = body?.roomId === "" ? null : body?.roomId ?? null;
  const locationDescription = typeof body?.locationDescription === "string" ? body.locationDescription.trim() : "";
  const category = typeof body?.category === "string" ? body.category.trim() : "";
  const priority = typeof body?.priority === "string" ? body.priority : "normal";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  if ((roomId !== null && !isUuid(roomId)) || locationDescription.length < 2 || locationDescription.length > 180
    || category.length < 2 || category.length > 40 || !["low", "normal", "high", "urgent"].includes(priority)
    || description.length < 5 || description.length > 5000) return c.json({ error: "Enter the location, category, priority, and a clear issue description." }, 400);
  try {
    if (roomId) {
      const [room] = await access.db.select({ id: rooms.id }).from(rooms).where(eq(rooms.id, roomId)).limit(1);
      if (!room) return c.json({ error: "Choose a room from the hotel inventory." }, 400);
    }
    const [request] = await access.db.insert(maintenanceRequests).values({ roomId, locationDescription, category, priority, description, reportedByUserId: access.principal.userId }).returning({ id: maintenanceRequests.id });
    await access.db.insert(auditLogs).values({ actorUserId: access.principal.userId, action: "maintenance_request.created", entityType: "maintenance_request", entityId: request.id, afterData: { roomId, locationDescription, category, priority } });
    return c.json({ id: request.id, message: "Maintenance request submitted." }, 201);
  } catch (error) {
    console.error("Maintenance request creation failed", error);
    return c.json({ error: "Maintenance request could not be submitted." }, 503);
  }
});

app.patch("/admin/maintenance-requests/:id", async (c) => {
  const access = await staffAccess(c, "maintenance.manage");
  if (!access.principal) return c.json({ error: "Sign in to update this maintenance request." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage maintenance requests." }, 403);
  const requestId = c.req.param("id");
  const body = await c.req.raw.clone().json().catch(() => null) as Record<string, unknown> | null;
  const status = body?.status;
  const assignedStaffId = body?.assignedStaffId === "" ? null : body?.assignedStaffId;
  const resolutionNotes = typeof body?.resolutionNotes === "string" ? body.resolutionNotes.trim() : undefined;
  if (!isUuid(requestId) || !["open", "assigned", "in_progress", "resolved", "cancelled"].includes(String(status))
    || (assignedStaffId !== undefined && assignedStaffId !== null && !isUuid(assignedStaffId))
    || (resolutionNotes !== undefined && resolutionNotes.length > 4000)) return c.json({ error: "Choose a valid request status, staff member, and resolution note." }, 400);
  try {
    if (assignedStaffId) {
      const [assignee] = await access.db.select({ id: staff.id }).from(staff).where(and(eq(staff.id, assignedStaffId as string), eq(staff.employmentStatus, "active"))).limit(1);
      if (!assignee) return c.json({ error: "Choose an active staff member." }, 400);
    }
    const [request] = await access.db.select().from(maintenanceRequests).where(eq(maintenanceRequests.id, requestId)).limit(1);
    if (!request) return c.json({ error: "Maintenance request not found." }, 404);
    const nextStatus = String(status);
    await access.db.update(maintenanceRequests).set({ status: nextStatus, assignedStaffId: assignedStaffId === undefined ? request.assignedStaffId : assignedStaffId as string | null,
      resolvedAt: nextStatus === "resolved" ? request.resolvedAt ?? new Date() : null,
      resolutionNotes: resolutionNotes === undefined ? request.resolutionNotes : resolutionNotes || null, updatedAt: new Date() }).where(eq(maintenanceRequests.id, requestId));
    await access.db.insert(auditLogs).values({ actorUserId: access.principal.userId, action: "maintenance_request.updated", entityType: "maintenance_request", entityId: requestId, beforeData: { status: request.status, assignedStaffId: request.assignedStaffId }, afterData: { status: nextStatus, assignedStaffId: assignedStaffId === undefined ? request.assignedStaffId : assignedStaffId, resolutionNotes } });
    return c.json({ message: "Maintenance request updated." });
  } catch (error) {
    console.error("Maintenance request update failed", error);
    return c.json({ error: "Maintenance request could not be updated." }, 503);
  }
});

app.get("/admin/guests", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "guests.read");
  if (!access.principal) return c.json({ error: "Sign in to view guest records." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view guest records." }, 403);
  try {
    const profiles = await access.db.select({
      id: guests.id, firstName: guests.firstName, lastName: guests.lastName, email: guests.email,
      phone: guests.phone, createdAt: guests.createdAt,
    }).from(guests).orderBy(sql`${guests.createdAt} DESC`).limit(1000);
    const bookingRows = profiles.length ? await access.db.select({
      guestId: bookingGuests.guestId, id: bookings.id, bookingReference: bookings.bookingReference,
      guestName: bookings.guestName, checkIn: bookings.checkIn, checkOut: bookings.checkOut,
      status: bookings.status, source: bookings.source, roomTypeName: roomTypesTable.name,
      createdAt: bookings.createdAt,
    }).from(bookingGuests).innerJoin(bookings, eq(bookingGuests.bookingId, bookings.id))
      .innerJoin(roomTypesTable, eq(bookings.roomTypeId, roomTypesTable.id))
      .where(inArray(bookingGuests.guestId, profiles.map((guest) => guest.id)))
      .orderBy(sql`${bookings.createdAt} DESC`) : [];
    const hotelDateParts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map((part) => [part.type, part.value]));
    const hotelToday = `${hotelDateParts.year}-${hotelDateParts.month}-${hotelDateParts.day}`;
    const activeRoomStays = await access.db.select({
      roomId: bookingRooms.roomId, bookingStatus: bookings.status,
      operationalStatus: rooms.operationalStatus,
    }).from(bookingRooms).innerJoin(bookings, eq(bookingRooms.bookingId, bookings.id))
      .innerJoin(rooms, eq(bookingRooms.roomId, rooms.id)).where(and(
        inArray(bookingRooms.allocationStatus, ["confirmed", "checked_in"]),
        inArray(bookings.status, ["confirmed", "checked_in"]),
        or(eq(bookings.status, "checked_in"), and(eq(bookings.status, "confirmed"), gt(bookings.checkOut, hotelToday))),
      ));
    const roomOccupancy = new Map(activeRoomStays.map((stay) => [stay.roomId,
      stay.operationalStatus === "maintenance" ? "maintenance" : stay.operationalStatus === "out_of_service" ? "out_of_service" : stay.bookingStatus === "checked_in" ? "occupied" : "reserved"]));
    const allocations = bookingRows.length ? await access.db.select({
      roomId: rooms.id,
      bookingId: bookingRooms.bookingId, roomNumber: rooms.roomNumber,
      allocationStatus: bookingRooms.allocationStatus, operationalStatus: rooms.operationalStatus,
      housekeepingStatus: rooms.housekeepingStatus,
    }).from(bookingRooms).innerJoin(rooms, eq(bookingRooms.roomId, rooms.id))
      .where(inArray(bookingRooms.bookingId, bookingRows.map((booking) => booking.id))) : [];
    const roomsByBooking = new Map<string, (typeof allocations[number] & { roomStatus: string })[]>();
    for (const allocation of allocations) roomsByBooking.set(allocation.bookingId, [...(roomsByBooking.get(allocation.bookingId) ?? []), {
      ...allocation, roomStatus: roomOccupancy.get(allocation.roomId) ?? (allocation.operationalStatus === "maintenance" ? "maintenance" : allocation.operationalStatus === "out_of_service" ? "out_of_service" : "available"),
    }]);
    const staysByGuest = new Map<string, (typeof bookingRows[number] & { rooms: (typeof allocations[number] & { roomStatus: string })[] })[]>();
    for (const row of bookingRows) staysByGuest.set(row.guestId, [...(staysByGuest.get(row.guestId) ?? []), { ...row, rooms: roomsByBooking.get(row.id) ?? [] }]);
    return c.json({ guests: profiles.map((guest) => ({ ...guest, stays: staysByGuest.get(guest.id) ?? [] })) });
  } catch (error) {
    console.error("Guest records failed", error);
    return c.json({ error: "Guest records are temporarily unavailable." }, 503);
  }
});

app.get("/admin/bookings", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "bookings.read");
  if (!access.principal) return c.json({ error: "Sign in to view reservations." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view reservations." }, 403);
  try {
    const bookingRows = await access.db.select({
      id: bookings.id, bookingGroupId: bookings.bookingGroupId, bookingReference: bookings.bookingReference, roomTypeId: bookings.roomTypeId,
      roomTypeName: roomTypesTable.name, guestName: bookings.guestName, email: bookings.email, phone: bookings.phone,
      checkIn: bookings.checkIn, checkOut: bookings.checkOut, roomCount: bookings.roomCount, adultCount: bookings.adultCount,
      childCount: bookings.childCount, source: bookings.source, status: bookings.status, createdAt: bookings.createdAt,
    }).from(bookings).innerJoin(roomTypesTable, eq(bookings.roomTypeId, roomTypesTable.id)).orderBy(sql`${bookings.createdAt} DESC`).limit(250);
    const ids = bookingRows.map((booking) => booking.id);
    const allocations = ids.length ? await access.db.select({ bookingId: bookingRooms.bookingId, roomId: bookingRooms.roomId, roomNumber: rooms.roomNumber })
      .from(bookingRooms).innerJoin(rooms, eq(bookingRooms.roomId, rooms.id)).where(and(inArray(bookingRooms.bookingId, ids), inArray(bookingRooms.allocationStatus, ["held", "confirmed", "checked_in"]))) : [];
    const financials = ids.length ? await access.db.select({ bookingId: bookingFinancials.bookingId, grandTotal: bookingFinancials.grandTotal, currencyCode: bookingFinancials.currencyCode })
      .from(bookingFinancials).where(inArray(bookingFinancials.bookingId, ids)) : [];
    const groupIds = [...new Set(bookingRows.map((booking) => booking.bookingGroupId).filter((id): id is string => Boolean(id)))];
    const paymentRows = ids.length ? await access.db.select({
      bookingId: payments.bookingId, bookingGroupId: payments.bookingGroupId, providerCode: payments.providerCode,
      amount: payments.amount, currencyCode: payments.currencyCode, method: payments.method, status: payments.status,
      receivedAt: payments.receivedAt, createdAt: payments.createdAt,
    }).from(payments).where(or(inArray(payments.bookingId, ids), ...(groupIds.length ? [inArray(payments.bookingGroupId, groupIds)] : []))).orderBy(sql`${payments.createdAt} DESC`) : [];
    const allocatedByBooking = new Map<string, typeof allocations>();
    allocations.forEach((allocation) => allocatedByBooking.set(allocation.bookingId, [...(allocatedByBooking.get(allocation.bookingId) ?? []), allocation]));
    const totalByBooking = new Map(financials.map((financial) => [financial.bookingId, financial]));
    const paymentByBooking = new Map<string, typeof paymentRows[number]>();
    for (const payment of paymentRows) {
      const key = payment.bookingGroupId ?? payment.bookingId;
      if (key && !paymentByBooking.has(key)) paymentByBooking.set(key, payment);
    }
    return c.json({ bookings: bookingRows.map((booking) => ({
      ...booking, roomNumbers: (allocatedByBooking.get(booking.id) ?? []).map((room) => room.roomNumber), roomAllocations: allocatedByBooking.get(booking.id) ?? [], financial: totalByBooking.get(booking.id) ?? null,
      payment: paymentByBooking.get(booking.bookingGroupId ?? booking.id) ?? null,
    })) });
  } catch (error) {
    console.error("Reservation list failed", error);
    return c.json({ error: "Reservations are temporarily unavailable." }, 503);
  }
});

app.get("/admin/bookings/:id/room-options", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "bookings.manage");
  if (!access.principal) return c.json({ error: "Sign in to manage room assignments." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to assign or move rooms." }, 403);
  const bookingId = c.req.param("id");
  if (!isUuid(bookingId)) return c.json({ error: "Invalid reservation." }, 400);
  try {
    const [booking] = await access.db.select({ id: bookings.id, roomTypeId: bookings.roomTypeId, checkIn: bookings.checkIn, checkOut: bookings.checkOut, roomCount: bookings.roomCount, status: bookings.status }).from(bookings).where(eq(bookings.id, bookingId)).limit(1);
    if (!booking) return c.json({ error: "Reservation not found." }, 404);
    if (!["confirmed", "checked_in"].includes(booking.status)) return c.json({ error: "Only confirmed reservations can be assigned or moved." }, 409);
    const [inventory, existing] = await Promise.all([
      access.db.select({ id: rooms.id, roomNumber: rooms.roomNumber, floor: rooms.floor, operationalStatus: rooms.operationalStatus, housekeepingStatus: rooms.housekeepingStatus })
        .from(rooms).where(eq(rooms.roomTypeId, booking.roomTypeId)).orderBy(rooms.roomNumber),
      access.db.select({ roomId: bookingRooms.roomId, allocationStatus: bookingRooms.allocationStatus }).from(bookingRooms).where(eq(bookingRooms.bookingId, bookingId)),
    ]);
    const roomIds = inventory.map((room) => room.id);
    const allocations = roomIds.length ? await access.db.select({ roomId: bookingRooms.roomId, bookingId: bookingRooms.bookingId, allocationStatus: bookingRooms.allocationStatus, bookingStatus: bookings.status, holdExpiresAt: bookings.holdExpiresAt })
      .from(bookingRooms).innerJoin(bookings, eq(bookings.id, bookingRooms.bookingId)).where(and(
        inArray(bookingRooms.roomId, roomIds),
        or(and(gt(bookingRooms.checkOut, booking.checkIn), lt(bookingRooms.checkIn, booking.checkOut)), eq(bookingRooms.allocationStatus, "checked_in")),
      )) : [];
    const now = new Date();
    const blocked = new Set(allocations.filter((row) => row.bookingId !== bookingId
      && ["held", "confirmed", "checked_in"].includes(row.allocationStatus)
      && ["hold", "pending_payment", "confirmed", "checked_in"].includes(row.bookingStatus)
      && (!["hold", "pending_payment"].includes(row.bookingStatus) || Boolean(row.holdExpiresAt && row.holdExpiresAt > now))).map((row) => row.roomId));
    const assigned = new Set(existing.filter((row) => ["held", "confirmed", "checked_in"].includes(row.allocationStatus)).map((row) => row.roomId));
    return c.json({ roomCount: booking.roomCount, status: booking.status, rooms: inventory.map((room) => ({
      ...room, assigned: assigned.has(room.id), available: !blocked.has(room.id) && room.operationalStatus === "operational"
        && (booking.status !== "checked_in" || ["clean", "inspected"].includes(room.housekeepingStatus)),
    })) });
  } catch (error) {
    console.error("Room assignment options failed", error);
    return c.json({ error: "Room assignment options are temporarily unavailable." }, 503);
  }
});

app.patch("/admin/bookings/:id/rooms", async (c) => {
  const access = await staffAccess(c, "bookings.manage");
  if (!access.principal) return c.json({ error: "Sign in to assign or move rooms." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to assign or move rooms." }, 403);
  const bookingId = c.req.param("id");
  const body = await c.req.raw.clone().json().catch(() => null) as { roomIds?: unknown } | null;
  const roomIds = Array.isArray(body?.roomIds) && body.roomIds.every(isUuid) ? body.roomIds as string[] : [];
  if (!isUuid(bookingId) || !roomIds.length || new Set(roomIds).size !== roomIds.length) return c.json({ error: "Select a unique room for every room in this reservation." }, 400);
  try {
    const result = await access.db.transaction(async (tx) => {
      const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for("update").limit(1);
      if (!booking) return { error: "Reservation not found.", status: 404 };
      if (!["confirmed", "checked_in"].includes(booking.status)) return { error: "Only confirmed reservations can be assigned or moved.", status: 409 };
      if (roomIds.length !== booking.roomCount) return { error: `Select exactly ${booking.roomCount} room${booking.roomCount === 1 ? "" : "s"} for this reservation.`, status: 400 };
      const selectedRooms = await tx.select({ id: rooms.id, roomNumber: rooms.roomNumber, roomTypeId: rooms.roomTypeId, operationalStatus: rooms.operationalStatus, housekeepingStatus: rooms.housekeepingStatus })
        .from(rooms).where(inArray(rooms.id, roomIds)).orderBy(rooms.roomNumber).for("update");
      if (selectedRooms.length !== roomIds.length || selectedRooms.some((room) => room.roomTypeId !== booking.roomTypeId || room.operationalStatus !== "operational")) return { error: "Choose operational rooms of the same room type as the reservation.", status: 409 };
      if (booking.status === "checked_in" && selectedRooms.some((room) => !["clean", "inspected"].includes(room.housekeepingStatus))) return { error: "Guests can only be moved into a room marked clean or inspected.", status: 409 };
      const activeStates = ["held", "confirmed", "checked_in"];
      const currentRows = await tx.select().from(bookingRooms).where(eq(bookingRooms.bookingId, bookingId)).for("update");
      const now = new Date();
      const conflicts = await tx.select({ id: bookingRooms.id, roomId: bookingRooms.roomId, bookingId: bookingRooms.bookingId, allocationStatus: bookingRooms.allocationStatus, bookingStatus: bookings.status, holdExpiresAt: bookings.holdExpiresAt })
        .from(bookingRooms).innerJoin(bookings, eq(bookings.id, bookingRooms.bookingId)).where(and(
          inArray(bookingRooms.roomId, roomIds),
          or(and(gt(bookingRooms.checkOut, booking.checkIn), lt(bookingRooms.checkIn, booking.checkOut)), eq(bookingRooms.allocationStatus, "checked_in")),
        ));
      const staleAllocations = conflicts.filter((row) => activeStates.includes(row.allocationStatus)
        && (!["hold", "pending_payment", "confirmed", "checked_in"].includes(row.bookingStatus)
          || (["hold", "pending_payment"].includes(row.bookingStatus) && (!row.holdExpiresAt || row.holdExpiresAt <= now))));
      if (staleAllocations.length) await tx.update(bookingRooms).set({ allocationStatus: "released", releasedAt: now })
        .where(inArray(bookingRooms.id, staleAllocations.map((row) => row.id)));
      const blocked = conflicts.find((row) => row.bookingId !== bookingId && activeStates.includes(row.allocationStatus)
        && !staleAllocations.some((stale) => stale.id === row.id)
        && ["hold", "pending_payment", "confirmed", "checked_in"].includes(row.bookingStatus)
        && (!["hold", "pending_payment"].includes(row.bookingStatus) || Boolean(row.holdExpiresAt && row.holdExpiresAt > now)));
      if (blocked) return { error: "One of those rooms is no longer available for the selected dates. Refresh and choose another room.", status: 409 };
      const allocationStatus = booking.status === "checked_in" ? "checked_in" : "confirmed";
      const targets = new Set(roomIds);
      for (const current of currentRows) if (activeStates.includes(current.allocationStatus) && !targets.has(current.roomId)) {
        await tx.update(bookingRooms).set({ allocationStatus: "released", releasedAt: now }).where(eq(bookingRooms.id, current.id));
        if (booking.status === "checked_in") {
          const [room] = await tx.select({ roomNumber: rooms.roomNumber, housekeepingStatus: rooms.housekeepingStatus }).from(rooms).where(eq(rooms.id, current.roomId)).limit(1);
          if (room && room.housekeepingStatus !== "dirty") {
            await tx.update(rooms).set({ housekeepingStatus: "dirty", updatedAt: now }).where(eq(rooms.id, current.roomId));
            await tx.insert(roomStatusHistory).values({ roomId: current.roomId, statusDomain: "housekeeping", oldStatus: room.housekeepingStatus, newStatus: "dirty", reason: `Guest moved to another room; room ${room.roomNumber} needs cleaning`, changedBy: access.principal!.userId });
          }
          await tx.insert(housekeepingTasks).values({ roomId: current.roomId, taskType: "checkout_clean", priority: "normal", status: "open", createdBy: access.principal!.userId, notes: `Room ${room?.roomNumber ?? ""} was vacated during a room move for reservation ${booking.bookingReference}.` });
        }
      }
      for (const roomId of roomIds) {
        const existing = currentRows.find((row) => row.roomId === roomId);
        if (existing) await tx.update(bookingRooms).set({ checkIn: booking.checkIn, checkOut: booking.checkOut, allocationStatus, releasedAt: null, assignedAt: now }).where(eq(bookingRooms.id, existing.id));
        else await tx.insert(bookingRooms).values({ bookingId, roomId, checkIn: booking.checkIn, checkOut: booking.checkOut, allocationStatus, assignedAt: now });
      }
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "booking.rooms.assigned", entityType: "booking", entityId: bookingId, requestId: c.req.header("cf-ray")?.slice(0, 100) ?? crypto.randomUUID(), beforeData: { roomIds: currentRows.filter((row) => activeStates.includes(row.allocationStatus)).map((row) => row.roomId) }, afterData: { roomIds, bookingStatus: booking.status } });
      return { roomNumbers: selectedRooms.sort((left, right) => left.roomNumber.localeCompare(right.roomNumber, undefined, { numeric: true })).map((room) => room.roomNumber) };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status as 400 | 404 | 409);
    return c.json({ roomNumbers: result.roomNumbers, message: `Room assignment saved: ${result.roomNumbers.join(", ")}.` });
  } catch (error) {
    if ((error as { code?: string }).code === "23P01") return c.json({ error: "That room was just assigned to another stay. Refresh and choose another room." }, 409);
    console.error("Room assignment update failed", error);
    return c.json({ error: "Room assignment could not be saved." }, 503);
  }
});

app.post("/admin/bookings/:id/confirm", async (c) => {
  const access = await staffAccess(c, "bookings.manage");
  if (!access.principal) return c.json({ error: "Sign in to confirm this reservation." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to confirm reservations." }, 403);
  const bookingId = c.req.param("id");
  try {
    const result = await access.db.transaction(async (tx) => {
      const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for("update").limit(1);
      if (!booking) return { error: "Reservation not found.", status: 404 };
      if (!["expired", "pending_payment"].includes(booking.status)) return { error: "Only an expired or pending reservation with a successful payment can be confirmed here.", status: 409 };
      const groupId = booking.bookingGroupId;
      const paidRows = await tx.select({ id: payments.id, status: payments.status, amount: payments.amount, currencyCode: payments.currencyCode, bookingGroupId: payments.bookingGroupId }).from(payments)
        .where(groupId ? eq(payments.bookingGroupId, groupId) : eq(payments.bookingId, booking.id)).for("update");
      if (!paidRows.some((payment) => payment.status === "successful")) return { error: "A successful payment could not be verified for this reservation.", status: 409 };
      const childBookings = groupId
        ? await tx.select({ id: bookings.id, status: bookings.status, bookingReference: bookings.bookingReference }).from(bookings).where(eq(bookings.bookingGroupId, groupId)).orderBy(bookings.id).for("update")
        : [{ id: booking.id, status: booking.status, bookingReference: booking.bookingReference }];
      if (childBookings.some((child) => !["expired", "pending_payment"].includes(child.status))) return { error: "Another stay in this booking group is no longer eligible for payment reconciliation.", status: 409 };
      const childIds = childBookings.map((child) => child.id);
      const allocations = await tx.update(bookingRooms).set({ allocationStatus: "confirmed", releasedAt: null })
        .where(and(inArray(bookingRooms.bookingId, childIds), inArray(bookingRooms.allocationStatus, ["held", "released"])))
        .returning({ bookingId: bookingRooms.bookingId });
      if (new Set(allocations.map((row) => row.bookingId)).size !== childIds.length) return { error: "The original room assignment is missing. Review the inventory before confirming this payment.", status: 409 };
      const now = new Date();
      if (groupId) await tx.update(bookingGroups).set({ status: "confirmed", holdExpiresAt: null, updatedAt: now }).where(eq(bookingGroups.id, groupId));
      else await tx.update(bookings).set({ status: "confirmed", holdExpiresAt: null, updatedAt: now }).where(eq(bookings.id, booking.id));
      await tx.update(bookings).set({ status: "confirmed", holdExpiresAt: null, updatedAt: now }).where(inArray(bookings.id, childIds));
      for (const child of childBookings) await tx.insert(bookingStatusHistory).values({ bookingId: child.id, oldStatus: child.status, newStatus: "confirmed", changedBy: access.principal!.userId, reason: "Staff reconciled successful payment and rechecked room availability" });
      const childTotals = await tx.select({ bookingId: bookingFinancials.bookingId, total: bookingFinancials.grandTotal, currencyCode: bookingFinancials.currencyCode }).from(bookingFinancials).where(inArray(bookingFinancials.bookingId, childIds));
      const totalCents = childTotals.reduce((sum, child) => sum + Math.round(Number(child.total) * 100), 0);
      for (const payment of paidRows.filter((row) => row.status === "successful")) {
        let remainingCents = Math.round(Number(payment.amount) * 100);
        for (let index = 0; index < childTotals.length; index += 1) {
          const child = childTotals[index];
          const cents = index === childTotals.length - 1 ? remainingCents : Math.min(remainingCents, Math.round(Number(payment.amount) * 100 * Math.round(Number(child.total) * 100) / Math.max(1, totalCents)));
          remainingCents -= cents;
          const [folio] = await tx.select({ id: guestFolios.id }).from(guestFolios).where(eq(guestFolios.bookingId, child.bookingId)).limit(1);
          if (folio && cents > 0) await tx.insert(folioPayments).values({ folioId: folio.id, paymentId: payment.id, amount: (cents / 100).toFixed(2), currencyCode: child.currencyCode, allocatedBy: access.principal!.userId }).onConflictDoNothing();
        }
      }
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "booking.confirmed_after_payment_review", entityType: "booking", entityId: booking.id, beforeData: { status: booking.status }, afterData: { status: "confirmed", bookingGroupId: groupId } });
      return { bookingReference: booking.bookingReference, count: childBookings.length };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status as 404 | 409);
    return c.json({ message: result.count > 1 ? `${result.count} stays confirmed after payment and room availability were checked.` : `Reservation ${result.bookingReference} confirmed after payment and room availability were checked.` });
  } catch (error) {
    console.error("Payment review confirmation failed", error);
    const message = String((error as { code?: unknown }).code ?? "");
    return message === "23P01" ? c.json({ error: "The original room is no longer available for these dates. Choose another room assignment before confirming." }, 409) : c.json({ error: "The reservation could not be confirmed. Refresh the booking and try again." }, 503);
  }
});

app.post("/admin/bookings/:id/cancel", async (c) => {
  const access = await staffAccess(c, "bookings.cancel");
  if (!access.principal) return c.json({ error: "Sign in to cancel this reservation." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to cancel reservations." }, 403);
  const bookingId = c.req.param("id");
  try {
    const result = await access.db.transaction(async (tx) => {
      const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for("update").limit(1);
      if (!booking) return { error: "Reservation not found.", status: 404 };
      if (booking.status !== "confirmed") return { error: "Only a confirmed reservation can be cancelled from this action.", status: 409 };
      const groupId = booking.bookingGroupId;
      const paidRows = await tx.select({ id: payments.id, status: payments.status, currencyCode: payments.currencyCode })
        .from(payments).where(groupId ? eq(payments.bookingGroupId, groupId) : eq(payments.bookingId, booking.id)).for("update");
      const successfulPayments = paidRows.filter((payment) => payment.status === "successful");
      if (!successfulPayments.length) return { error: "A successful payment is required to cancel this confirmed reservation here.", status: 409 };
      const childBookings = groupId
        ? await tx.select({ id: bookings.id, status: bookings.status }).from(bookings).where(eq(bookings.bookingGroupId, groupId)).orderBy(bookings.id).for("update")
        : [{ id: booking.id, status: booking.status }];
      if (childBookings.some((child) => child.status !== "confirmed")) return { error: "Every stay in this booking group must be confirmed before cancelling the group.", status: 409 };
      const now = new Date();
      const reason = "Reservation cancelled by hotel staff";
      for (const child of childBookings) {
        await tx.insert(bookingCancellations).values({ bookingId: child.id, requestedBy: "staff", reason, status: "approved", refundAmount: "0.00", currencyCode: successfulPayments[0].currencyCode.trim(), reviewedBy: access.principal!.userId, requestedAt: now, reviewedAt: now });
        await tx.insert(bookingStatusHistory).values({ bookingId: child.id, oldStatus: "confirmed", newStatus: "cancelled", changedBy: access.principal!.userId, reason });
      }
      if (groupId) await tx.update(bookingGroups).set({ status: "cancelled", holdExpiresAt: null, updatedAt: now }).where(eq(bookingGroups.id, groupId));
      else await tx.update(bookings).set({ status: "cancelled", cancelledAt: now, cancellationReason: reason, updatedAt: now }).where(eq(bookings.id, booking.id));
      await tx.update(bookings).set({ cancelledAt: now, cancellationReason: reason, updatedAt: now }).where(inArray(bookings.id, childBookings.map((child) => child.id)));
      await tx.update(bookingRooms).set({ allocationStatus: "released", releasedAt: now })
        .where(and(inArray(bookingRooms.bookingId, childBookings.map((child) => child.id)), inArray(bookingRooms.allocationStatus, ["confirmed", "held"])));
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "booking.cancelled", entityType: "booking", entityId: booking.id, beforeData: { status: "confirmed" }, afterData: { status: "cancelled", bookingGroupId: groupId, refundAmount: "0.00" } });
      return { count: childBookings.length };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status as 404 | 409);
    return c.json({ message: result.count > 1 ? `${result.count} reservations cancelled and their rooms released. Payment remains recorded; no refund was issued.` : "Reservation cancelled and its room released. Payment remains recorded; no refund was issued." });
  } catch (error) {
    console.error("Reservation cancellation failed", error);
    return c.json({ error: "The reservation could not be cancelled. Refresh the booking and try again." }, 503);
  }
});

app.get("/admin/refunds", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "payments.read");
  if (!access.principal) return c.json({ error: "Sign in to view refunds." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view refunds." }, 403);
  try {
    const paymentRows = await access.db.select({
      id: payments.id, bookingId: payments.bookingId, bookingGroupId: payments.bookingGroupId,
      paymentReference: payments.paymentReference, providerCode: payments.providerCode, amount: payments.amount,
      currencyCode: payments.currencyCode, status: payments.status, receivedAt: payments.receivedAt,
      createdAt: payments.createdAt, bookingReference: sql<string>`COALESCE(${bookingGroups.bookingReference}, ${bookings.bookingReference})`,
      guestName: bookings.guestName, email: bookings.email, phone: bookings.phone, checkIn: bookings.checkIn, checkOut: bookings.checkOut,
      roomTypeName: roomTypesTable.name,
    }).from(payments).leftJoin(bookings, eq(payments.bookingId, bookings.id))
      .leftJoin(bookingGroups, eq(payments.bookingGroupId, bookingGroups.id))
      .leftJoin(roomTypesTable, eq(bookings.roomTypeId, roomTypesTable.id))
      .orderBy(sql`${payments.createdAt} DESC`).limit(250);
    const paymentIds = paymentRows.map((payment) => payment.id);
    const refundRows = paymentIds.length ? await access.db.select({
      id: refunds.id, paymentId: refunds.paymentId, refundReference: refunds.refundReference,
      amount: refunds.amount, currencyCode: refunds.currencyCode, reason: refunds.reason,
      status: refunds.status, transferReference: refunds.providerReference, createdAt: refunds.createdAt,
      completedAt: refunds.completedAt,
    }).from(refunds).where(inArray(refunds.paymentId, paymentIds)).orderBy(sql`${refunds.createdAt} DESC`) : [];
    const refundIds = refundRows.map((refund) => refund.id);
    const refundDetailRows = refundIds.length ? await access.db.select({ refundId: paymentTransactions.refundId, requestMetadata: paymentTransactions.requestMetadata })
      .from(paymentTransactions).where(and(inArray(paymentTransactions.refundId, refundIds), eq(paymentTransactions.transactionType, "refund"))) : [];
    const detailsAvailable = new Set<string>();
    for (const row of refundDetailRows) {
      const encrypted = row.requestMetadata.manualRefundPayout as { ciphertext?: unknown; nonce?: unknown } | undefined;
      if (row.refundId && typeof encrypted?.ciphertext === "string" && typeof encrypted.nonce === "string") detailsAvailable.add(row.refundId);
    }
    const transactionRows = paymentIds.length ? await access.db.select({
      paymentId: paymentTransactions.paymentId, providerTransactionReference: paymentTransactions.providerTransactionReference,
      status: paymentTransactions.status,
    }).from(paymentTransactions).where(and(inArray(paymentTransactions.paymentId, paymentIds), eq(paymentTransactions.transactionType, "charge"))) : [];
    const refundsByPayment = new Map<string, typeof refundRows>();
    refundRows.forEach((refund) => refundsByPayment.set(refund.paymentId, [...(refundsByPayment.get(refund.paymentId) ?? []), refund]));
    const chargeByPayment = new Map<string, typeof transactionRows[number]>();
    transactionRows.forEach((transaction) => { if (transaction.status === "succeeded" && !chargeByPayment.has(transaction.paymentId)) chargeByPayment.set(transaction.paymentId, transaction); });
    return c.json({ payments: paymentRows.map((payment) => ({
      ...payment,
      providerTransactionReference: chargeByPayment.get(payment.id)?.providerTransactionReference ?? null,
       refunds: (refundsByPayment.get(payment.id) ?? []).map((refund) => ({ ...refund, detailsAvailable: detailsAvailable.has(refund.id) })),
      refundedAmount: (refundsByPayment.get(payment.id) ?? []).filter((refund) => refund.status !== "failed").reduce((sum, refund) => sum + Number(refund.amount), 0).toFixed(2),
    })) });
  } catch (error) {
    console.error("Refund register failed", error);
    return c.json({ error: "Refund records are temporarily unavailable." }, 503);
  }
});

app.get("/admin/service-catalog", async (c) => {
  noStore(c);
  let access = await staffAccess(c, "service_catalog.read");
  if (access.principal && !access.allowed) access = await staffAccess(c, "service_sales.read");
  if (!access.principal) return c.json({ error: "Sign in to view the service catalog." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view the service catalog." }, 403);
  try {
    let departmentScope: string | null = null;
    if (!access.principal.isSuperAdministrator) {
      const [member] = await access.db.select({ department: staff.department }).from(staff).where(eq(staff.userId, access.principal.userId)).limit(1);
      const source = member?.department?.toLowerCase() ?? "";
      if (source) departmentScope = ["restaurant","bar","spa","laundry","minibar","transport","other"].find((name) => source.includes(name)) ?? null;
    }
    const department = c.req.query("department");
    if (departmentScope && department && department !== departmentScope) return c.json({ error: "This account can only access its assigned service department." }, 403);
    const filters = departmentScope ? [eq(serviceCatalog.department, departmentScope)] : department && ["restaurant","bar","spa","laundry","minibar","transport","other"].includes(department) ? [eq(serviceCatalog.department, department)] : [];
    const items = await access.db.select().from(serviceCatalog).where(filters.length ? and(...filters) : undefined).orderBy(serviceCatalog.department, serviceCatalog.name).limit(500);
    return c.json({ items, departmentScope });
  } catch (error) { console.error("Service catalog load failed", error); return c.json({ error: "Service catalog is unavailable. Apply migration 0014_service_catalog_stock.sql, then refresh." }, 503); }
});

app.post("/admin/service-catalog", async (c) => {
  const access = await staffAccess(c, "service_catalog.manage");
  if (!access.principal) return c.json({ error: "Sign in to create a service." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage the service catalog." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const department = typeof body?.department === "string" ? body.department : "";
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const sku = typeof body?.sku === "string" ? body.sku.trim().toUpperCase() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const unitPrice = Number(body?.unitPrice), openingStock = Number(body?.openingStock ?? 0), reorderLevel = Number(body?.reorderLevel ?? 0);
  const stockTracked = body?.stockTracked !== false;
  if (!["restaurant","bar","spa","laundry","minibar","transport","other"].includes(department) || !name || name.length > 140 || sku.length > 40 || description.length > 500 || !Number.isFinite(unitPrice) || unitPrice <= 0 || Math.round(unitPrice * 100) !== unitPrice * 100 || !Number.isFinite(openingStock) || openingStock < 0 || openingStock > 999999 || !Number.isFinite(reorderLevel) || reorderLevel < 0 || reorderLevel > 999999 || (!stockTracked && openingStock !== 0)) return c.json({ error: "Enter a valid department, service name, price, and non-negative stock values." }, 400);
  try {
    if (!access.principal.isSuperAdministrator) {
      const [member] = await access.db.select({ department: staff.department }).from(staff).where(eq(staff.userId, access.principal.userId)).limit(1);
      const source = member?.department?.toLowerCase() ?? "";
      const scope = source ? ["restaurant","bar","spa","laundry","minibar","transport","other"].find((value) => source.includes(value)) ?? null : null;
      if (scope && department !== scope) return c.json({ error: "This account can only create services for its assigned department." }, 403);
    }
    const result = await access.db.transaction(async (tx) => {
      const [item] = await tx.insert(serviceCatalog).values({ department, name, sku: sku || null, description, unitPrice: unitPrice.toFixed(2), stockTracked, stockOnHand: stockTracked ? openingStock.toFixed(3) : "0", reorderLevel: stockTracked ? reorderLevel.toFixed(3) : "0", createdBy: access.principal!.userId }).returning();
      if (stockTracked && openingStock > 0) await tx.insert(serviceStockMovements).values({ catalogItemId: item.id, movementType: "received", quantityDelta: openingStock.toFixed(3), note: "Opening stock", createdBy: access.principal!.userId });
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "service_catalog.item.created", entityType: "service_catalog_item", entityId: item.id, afterData: { department, name, sku: sku || null, unitPrice: unitPrice.toFixed(2), openingStock } });
      return item;
    });
    return c.json({ item: result }, 201);
  } catch (error) { console.error("Service catalog create failed", error); return c.json({ error: "The service could not be created. Check whether its SKU is already in use." }, 503); }
});

app.patch("/admin/service-catalog/:id", async (c) => {
  const access = await staffAccess(c, "service_catalog.manage");
  if (!access.principal) return c.json({ error: "Sign in to edit a service." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage the service catalog." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const department = typeof body?.department === "string" ? body.department : "";
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const sku = typeof body?.sku === "string" ? body.sku.trim().toUpperCase() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const unitPrice = Number(body?.unitPrice), reorderLevel = Number(body?.reorderLevel ?? 0);
  const stockTracked = body?.stockTracked !== false, isActive = body?.isActive !== false;
  if (!isUuid(c.req.param("id")) || !["restaurant","bar","spa","laundry","minibar","transport","other"].includes(department) || !name || name.length > 140 || sku.length > 40 || description.length > 500 || !Number.isFinite(unitPrice) || unitPrice <= 0 || Math.round(unitPrice * 100) !== unitPrice * 100 || !Number.isFinite(reorderLevel) || reorderLevel < 0 || reorderLevel > 999999) return c.json({ error: "Enter valid service details, price, and stock alert values." }, 400);
  try {
    if (!access.principal.isSuperAdministrator) {
      const [member] = await access.db.select({ department: staff.department }).from(staff).where(eq(staff.userId, access.principal.userId)).limit(1);
      const source = member?.department?.toLowerCase() ?? "";
      const scope = source ? ["restaurant","bar","spa","laundry","minibar","transport","other"].find((value) => source.includes(value)) ?? null : null;
      if (scope && department !== scope) return c.json({ error: "This account can only edit services for its assigned department." }, 403);
    }
    const result = await access.db.transaction(async (tx) => {
      const [item] = await tx.select().from(serviceCatalog).where(eq(serviceCatalog.id, c.req.param("id"))).for("update").limit(1);
      if (!item) return { error: "Service item not found.", status: 404 as const };
      if (!access.principal!.isSuperAdministrator) {
        const [member] = await tx.select({ department: staff.department }).from(staff).where(eq(staff.userId, access.principal!.userId)).limit(1);
        const source = member?.department?.toLowerCase() ?? "";
        const scope = source ? ["restaurant","bar","spa","laundry","minibar","transport","other"].find((value) => source.includes(value)) ?? null : null;
        if (scope && item.department !== scope) return { error: "This account can only edit services for its assigned department.", status: 403 as const };
      }
      const [updated] = await tx.update(serviceCatalog).set({ department, name, sku: sku || null, description, unitPrice: unitPrice.toFixed(2), stockTracked, reorderLevel: stockTracked ? reorderLevel.toFixed(3) : "0", isActive, updatedAt: new Date() }).where(eq(serviceCatalog.id, item.id)).returning();
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "service_catalog.item.updated", entityType: "service_catalog_item", entityId: item.id, beforeData: { department: item.department, name: item.name, sku: item.sku, unitPrice: item.unitPrice, stockTracked: item.stockTracked, reorderLevel: item.reorderLevel, isActive: item.isActive }, afterData: { department, name, sku: sku || null, unitPrice: unitPrice.toFixed(2), stockTracked, reorderLevel: stockTracked ? reorderLevel.toFixed(3) : "0", isActive } });
      return { item: updated };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status);
    return c.json(result);
  } catch (error) { console.error("Service catalog update failed", error); return c.json({ error: "The service could not be updated. Check whether its SKU is already in use." }, 503); }
});

app.post("/admin/service-catalog/:id/stock", async (c) => {
  const access = await staffAccess(c, "service_catalog.manage");
  if (!access.principal) return c.json({ error: "Sign in to update stock." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage service stock." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const quantity = Number(body?.quantity), note = typeof body?.note === "string" ? body.note.trim() : "";
  const movementType = typeof body?.movementType === "string" ? body.movementType : "received";
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 999999 || Math.round(quantity * 1000) !== quantity * 1000 || !["received","waste","adjustment"].includes(movementType) || note.length > 240) return c.json({ error: "Enter a valid stock quantity and movement reason." }, 400);
  const delta = movementType === "waste" ? -quantity : quantity;
  try {
    if (!access.principal.isSuperAdministrator) {
      const [member] = await access.db.select({ department: staff.department }).from(staff).where(eq(staff.userId, access.principal.userId)).limit(1);
      const source = member?.department?.toLowerCase() ?? "";
      const scope = source ? ["restaurant","bar","spa","laundry","minibar","transport","other"].find((value) => source.includes(value)) ?? null : null;
      if (scope) {
        const [target] = await access.db.select({ department: serviceCatalog.department }).from(serviceCatalog).where(eq(serviceCatalog.id, c.req.param("id"))).limit(1);
        if (!target || target.department !== scope) return c.json({ error: "This account can only update stock for its assigned department." }, 403);
      }
    }
    const outcome = await access.db.transaction(async (tx) => {
      const [item] = await tx.select().from(serviceCatalog).where(eq(serviceCatalog.id, c.req.param("id"))).for("update").limit(1);
      if (!item) return { error: "Service item not found.", status: 404 as const };
      if (!item.stockTracked) return { error: "Stock tracking is not enabled for this service.", status: 409 as const };
      const nextStock = Number(item.stockOnHand) + delta;
      if (nextStock < 0) return { error: "Stock cannot be reduced below zero.", status: 409 as const };
      const [updated] = await tx.update(serviceCatalog).set({ stockOnHand: nextStock.toFixed(3), updatedAt: new Date() }).where(eq(serviceCatalog.id, item.id)).returning();
      const [movement] = await tx.insert(serviceStockMovements).values({ catalogItemId: item.id, movementType, quantityDelta: delta.toFixed(3), note: note || null, createdBy: access.principal!.userId }).returning();
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: `service_stock.${movementType}`, entityType: "service_catalog_item", entityId: item.id, afterData: { movementId: movement.id, quantityDelta: delta.toFixed(3), stockOnHand: nextStock.toFixed(3), note: note || null } });
      return { item: updated };
    });
    if ("error" in outcome) return c.json({ error: outcome.error }, outcome.status);
    return c.json({ item: outcome.item });
  } catch (error) { console.error("Service stock update failed", error); return c.json({ error: "Service stock could not be updated." }, 503); }
});

app.get("/admin/service-sales", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "service_sales.read");
  if (!access.principal) return c.json({ error: "Sign in to view service sales." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view service sales." }, 403);
  try {
    let departmentScope: string | null = null;
    if (!access.principal.isSuperAdministrator) {
      const [member] = await access.db.select({ department: staff.department }).from(staff).where(eq(staff.userId, access.principal.userId)).limit(1);
      const source = member?.department?.toLowerCase() ?? "";
      if (source) departmentScope = ["restaurant","bar","spa","laundry","minibar","transport","other"].find((name) => source.includes(name)) ?? null;
    }
    const department = c.req.query("department");
    if (departmentScope && department && department !== departmentScope) return c.json({ error: "This account can only access its assigned service department." }, 403);
    const filters = departmentScope ? [eq(serviceSales.department, departmentScope)] : department && ["restaurant","bar","spa","laundry","minibar","transport","other"].includes(department) ? [eq(serviceSales.department, department)] : [];
    const sales = await access.db.select().from(serviceSales).where(filters.length ? and(...filters) : undefined).orderBy(sql`${serviceSales.createdAt} DESC`).limit(300);
    return c.json({ sales, departmentScope });
  } catch (error) { console.error("Service sales list failed", error); return c.json({ error: "Service sales are temporarily unavailable. Apply migration 0013_service_sales.sql, then refresh." }, 503); }
});

app.post("/admin/service-sales", async (c) => {
  const access = await staffAccess(c, "service_sales.manage");
  if (!access.principal) return c.json({ error: "Sign in to record a service bill." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to record service bills." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const guestNameInput = typeof body?.guestName === "string" ? body.guestName.trim() : "";
  const paymentStatus = body?.paymentStatus === "paid" ? "paid" : body?.paymentStatus === "unpaid" ? "unpaid" : "";
  const paymentMethod = typeof body?.paymentMethod === "string" ? body.paymentMethod : "";
  const discountAmount = Number(body?.discountAmount ?? 0), adjustmentAmount = Number(body?.adjustmentAmount ?? 0);
  const folioId = typeof body?.folioId === "string" && isUuid(body.folioId) ? body.folioId : null;
  const rawItems = Array.isArray(body?.items) ? body.items : body ? [body] : [];
  const orderItems = rawItems.map((value) => {
    const line = value as Record<string, unknown>;
    return { catalogItemId: typeof line?.catalogItemId === "string" && isUuid(line.catalogItemId) ? line.catalogItemId : "", quantity: Number(line?.quantity) };
  });
  if (!guestNameInput || guestNameInput.length > 180 || !orderItems.length || orderItems.length > 40 || orderItems.some((line) => !line.catalogItemId || !Number.isFinite(line.quantity) || line.quantity <= 0 || line.quantity > 9999 || Math.round(line.quantity * 1000) !== line.quantity * 1000) || new Set(orderItems.map((line) => line.catalogItemId)).size !== orderItems.length || !paymentStatus || !Number.isFinite(discountAmount) || discountAmount < 0 || Math.round(discountAmount * 100) !== discountAmount * 100 || !Number.isFinite(adjustmentAmount) || adjustmentAmount < 0 || adjustmentAmount > 999999999 || Math.round(adjustmentAmount * 100) !== adjustmentAmount * 100 || (paymentStatus === "paid" && !["cash","bank_transfer","card","other"].includes(paymentMethod))) return c.json({ error: "Enter a guest name, valid order adjustments, one or more different catalog items with valid quantities, and select the payment status." }, 400);
  try {
    const outcome = await access.db.transaction(async (tx) => {
      const catalogItems = new Map<string, typeof serviceCatalog.$inferSelect>();
      for (const line of [...orderItems].sort((a, b) => a.catalogItemId.localeCompare(b.catalogItemId))) {
        const [item] = await tx.select().from(serviceCatalog).where(eq(serviceCatalog.id, line.catalogItemId)).for("update").limit(1);
        if (!item || !item.isActive) return { error: "One of the selected services is unavailable. Refresh the list and try again.", status: 409 as const };
        catalogItems.set(item.id, item);
      }
      const items = orderItems.map((line) => ({ ...line, item: catalogItems.get(line.catalogItemId)! }));
      if (!access.principal!.isSuperAdministrator) {
        const [member] = await tx.select({ department: staff.department }).from(staff).where(eq(staff.userId, access.principal!.userId)).limit(1);
        const source = member?.department?.toLowerCase() ?? "";
        const scope = source ? ["restaurant","bar","spa","laundry","minibar","transport","other"].find((value) => source.includes(value)) ?? null : null;
        if (scope && items.some((line) => line.item.department !== scope)) return { error: "This account can only record bills for its assigned service department.", status: 403 as const };
      }
      for (const line of items) {
        if (line.item.stockTracked && Number(line.item.stockOnHand) < line.quantity) return { error: "Insufficient stock for " + line.item.name + ". Available: " + Number(line.item.stockOnHand) + ".", status: 409 as const };
      }
      const currencyCode = items[0].item.currencyCode.trim();
      if (items.some((line) => line.item.currencyCode.trim() !== currencyCode)) return { error: "All items in an order must use the same currency.", status: 409 as const };
      let guestName = guestNameInput, roomNumber: string | null = null;
      if (folioId) {
        const [stay] = await tx.select({ guestName: bookings.guestName, roomNumber: rooms.roomNumber, currencyCode: guestFolios.currencyCode })
          .from(guestFolios).innerJoin(bookings, eq(bookings.id, guestFolios.bookingId)).leftJoin(bookingRooms, eq(bookingRooms.bookingId, bookings.id)).leftJoin(rooms, eq(rooms.id, bookingRooms.roomId))
          .where(and(eq(guestFolios.id, folioId), eq(guestFolios.status, "open"), eq(bookings.status, "checked_in"))).limit(1);
        if (!stay) return { error: "Select a guest who is currently checked in, or clear the room selection for a walk-in bill.", status: 409 as const };
        if (stay.currencyCode.trim() !== currencyCode) return { error: "The catalog price currency does not match this guest folio.", status: 409 as const };
        guestName = stay.guestName; roomNumber = stay.roomNumber;
      }
      const now = new Date();
      const grossCents = items.map((line) => Math.round(line.quantity * Number(line.item.unitPrice) * 100));
      if (grossCents.some((amount) => !Number.isFinite(amount) || amount <= 0)) return { error: "A catalog price is invalid for the selected quantity.", status: 409 as const };
      const subtotalCents = grossCents.reduce((sum, amount) => sum + amount, 0);
      const discountCents = Math.round(discountAmount * 100), adjustmentCents = Math.round(adjustmentAmount * 100);
      if (discountCents > subtotalCents) return { error: "The order discount cannot be greater than the item subtotal.", status: 400 as const };
      const discountAllocations = allocateMoneyCents(discountCents, grossCents, grossCents);
      const adjustmentAllocations = allocateMoneyCents(adjustmentCents, grossCents);
      const lineTotalsCents = grossCents.map((amount, i) => amount - discountAllocations[i] + adjustmentAllocations[i]);
      const totalCents = lineTotalsCents.reduce((sum, amount) => sum + amount, 0);
      const [order] = await tx.insert(serviceOrders).values({ subtotalAmount: (subtotalCents / 100).toFixed(2), discountAmount: (discountCents / 100).toFixed(2), adjustmentAmount: (adjustmentCents / 100).toFixed(2), totalAmount: (totalCents / 100).toFixed(2), currencyCode, recordedBy: access.principal!.userId }).returning();
      const sales = [];
      for (const [index, line] of items.entries()) {
        const lineDiscount = discountAllocations[index], lineAdjustment = adjustmentAllocations[index];
        const [sale] = await tx.insert(serviceSales).values({ serviceOrderId: order.id, department: line.item.department, catalogItemId: line.item.id, folioId, guestName, roomNumber, description: line.item.name, quantity: line.quantity.toFixed(3), unitAmount: line.item.unitPrice, discountAmount: (lineDiscount / 100).toFixed(2), adjustmentAmount: (lineAdjustment / 100).toFixed(2), totalAmount: (lineTotalsCents[index] / 100).toFixed(2), currencyCode, paymentStatus, paymentMethod: paymentStatus === "paid" ? paymentMethod : null, recordedBy: access.principal!.userId, paidAt: paymentStatus === "paid" ? now : null }).returning();
        sales.push(sale);
        if (line.item.stockTracked) {
          const remaining = (Number(line.item.stockOnHand) - line.quantity).toFixed(3);
          await tx.update(serviceCatalog).set({ stockOnHand: remaining, updatedAt: now }).where(eq(serviceCatalog.id, line.item.id));
          await tx.insert(serviceStockMovements).values({ catalogItemId: line.item.id, saleId: sale.id, movementType: "sale", quantityDelta: (-line.quantity).toFixed(3), note: "Service order " + order.id, createdBy: access.principal!.userId });
        }
      }
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "service_sale.order.recorded", entityType: "service_order", entityId: order.id, afterData: { orderId: order.id, saleIds: sales.map((sale) => sale.id), departments: [...new Set(items.map((line) => line.item.department))], guestName, roomNumber, itemCount: sales.length, subtotalAmount: order.subtotalAmount, discountAmount: order.discountAmount, adjustmentAmount: order.adjustmentAmount, totalAmount: order.totalAmount, currencyCode, paymentStatus, paymentMethod: paymentStatus === "paid" ? paymentMethod : null } });
      return { sales, order };
    });
    if ("error" in outcome) return c.json({ error: outcome.error }, outcome.status);
    return c.json({ sales: outcome.sales, order: outcome.order, subtotalAmount: outcome.order.subtotalAmount, discountAmount: outcome.order.discountAmount, adjustmentAmount: outcome.order.adjustmentAmount, totalAmount: outcome.order.totalAmount }, 201);
  } catch (error) { console.error("Service order recording failed", error); return c.json({ error: "The service order could not be recorded. Refresh the items and check stock." }, 503); }
});
app.post("/admin/service-sales/:id/collect", async (c) => {
  const access = await staffAccess(c, "service_sales.manage");
  if (!access.principal) return c.json({ error: "Sign in to record a service payment." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to collect service payments." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const method = typeof body?.method === "string" ? body.method : "";
  if (!["cash","bank_transfer","card","other"].includes(method)) return c.json({ error: "Choose a valid payment method." }, 400);
  try {
    let departmentScope: string | null = null;
    if (!access.principal.isSuperAdministrator) {
      const [member] = await access.db.select({ department: staff.department }).from(staff).where(eq(staff.userId, access.principal.userId)).limit(1);
      const source = member?.department?.toLowerCase() ?? "";
      if (source) departmentScope = ["restaurant","bar","spa","laundry","minibar","transport","other"].find((name) => source.includes(name)) ?? null;
    }
    const [sale] = await access.db.update(serviceSales).set({ paymentStatus: "paid", paymentMethod: method, paidAt: new Date() })
      .where(and(eq(serviceSales.id, c.req.param("id")), eq(serviceSales.paymentStatus, "unpaid"), ...(departmentScope ? [eq(serviceSales.department, departmentScope)] : []))).returning();
    if (!sale) return c.json({ error: "This service bill is already paid or could not be found." }, 409);
    await access.db.insert(auditLogs).values({ actorUserId: access.principal.userId, action: "service_sale.payment.recorded", entityType: "service_sale", entityId: sale.id, afterData: { amount: sale.totalAmount, method } });
    return c.json({ sale });
  } catch (error) { console.error("Service payment recording failed", error); return c.json({ error: "The service payment could not be recorded." }, 503); }
});

app.get("/admin/service-sales/occupied-guests", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "service_sales.read");
  if (!access.principal) return c.json({ error: "Sign in to view occupied guests." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view occupied guests." }, 403);
  const stays = await access.db.select({ folioId: guestFolios.id, guestName: bookings.guestName, roomNumber: rooms.roomNumber, bookingReference: bookings.bookingReference, currencyCode: guestFolios.currencyCode }).from(guestFolios).innerJoin(bookings, eq(bookings.id, guestFolios.bookingId)).innerJoin(bookingRooms, eq(bookingRooms.bookingId, bookings.id)).innerJoin(rooms, eq(rooms.id, bookingRooms.roomId)).where(and(eq(guestFolios.status, "open"), eq(bookings.status, "checked_in"))).orderBy(rooms.roomNumber);
  return c.json({ stays });
});

app.get("/admin/folios", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "folios.read");
  if (!access.principal) return c.json({ error: "Sign in to view guest bills." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view guest bills." }, 403);
  try {
    const rows = await access.db.select({ id: guestFolios.id, bookingId: bookings.id, bookingReference: bookings.bookingReference,
      guestName: bookings.guestName, email: bookings.email, phone: bookings.phone, checkIn: bookings.checkIn, checkOut: bookings.checkOut,
      bookingStatus: bookings.status, folioNumber: guestFolios.folioNumber, folioStatus: guestFolios.status, currencyCode: guestFolios.currencyCode,
      roomTypeName: roomTypesTable.name, roomNumber: rooms.roomNumber,
    }).from(guestFolios).innerJoin(bookings, eq(bookings.id, guestFolios.bookingId))
      .innerJoin(roomTypesTable, eq(roomTypesTable.id, bookings.roomTypeId))
      .leftJoin(bookingRooms, eq(bookingRooms.bookingId, bookings.id)).leftJoin(rooms, eq(rooms.id, bookingRooms.roomId))
      .orderBy(sql`${guestFolios.openedAt} DESC`).limit(300);
    const ids = [...new Set(rows.map((row) => row.id))];
    const entries = ids.length ? await access.db.select({ folioId: folioEntries.folioId, amount: folioEntries.amount }).from(folioEntries).where(inArray(folioEntries.folioId, ids)) : [];
    const allocated = ids.length ? await access.db.select({ folioId: folioPayments.folioId, amount: folioPayments.amount }).from(folioPayments).innerJoin(payments, eq(payments.id, folioPayments.paymentId)).where(and(inArray(folioPayments.folioId, ids), eq(payments.status, "successful"))) : [];
    const returned = ids.length ? await access.db.select({ folioId: folioRefunds.folioId, amount: folioRefunds.amount }).from(folioRefunds).innerJoin(refunds, eq(refunds.id, folioRefunds.refundId)).where(and(inArray(folioRefunds.folioId, ids), eq(refunds.status, "succeeded"))) : [];
    const money = (items: Array<{folioId:string;amount:string}>) => { const map = new Map<string,number>(); items.forEach((item) => map.set(item.folioId, (map.get(item.folioId) ?? 0) + Number(item.amount))); return map; };
    const chargeMap = money(entries), paidMap = money(allocated), refundMap = money(returned);
    const folios = rows.map((row) => { const charges = chargeMap.get(row.id) ?? 0, paid = paidMap.get(row.id) ?? 0, refunded = refundMap.get(row.id) ?? 0; return {
      ...row, chargesTotal: charges.toFixed(2), amountPaid: paid.toFixed(2), refundsTotal: refunded.toFixed(2), balanceDue: (charges - paid + refunded).toFixed(2),
    }; });
    const unique = new Map<string, typeof folios[number]>(); folios.forEach((row) => { const prev = unique.get(row.id); unique.set(row.id, prev ? { ...prev, roomNumber: [prev.roomNumber,row.roomNumber].filter(Boolean).join(", ") } : row); });
    return c.json({ folios: [...unique.values()] });
  } catch (error) { console.error("Guest folio register failed", error); return c.json({ error: guestBillingDatabaseError(error) ?? "Guest bills are temporarily unavailable." }, 503); }
});

app.get("/admin/folios/:id", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "folios.read");
  if (!access.principal) return c.json({ error: "Sign in to view this guest bill." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view guest bills." }, 403);
  try {
    const [folio] = await access.db.select({ id: guestFolios.id, folioNumber: guestFolios.folioNumber, status: guestFolios.status, currencyCode: guestFolios.currencyCode,
      bookingId: bookings.id, bookingReference: bookings.bookingReference, guestName: bookings.guestName, email: bookings.email, phone: bookings.phone,
      checkIn: bookings.checkIn, checkOut: bookings.checkOut, bookingStatus: bookings.status, roomTypeName: roomTypesTable.name,
      openedAt: guestFolios.openedAt, closedAt: guestFolios.closedAt,
    }).from(guestFolios).innerJoin(bookings, eq(bookings.id, guestFolios.bookingId)).innerJoin(roomTypesTable, eq(roomTypesTable.id, bookings.roomTypeId))
      .where(eq(guestFolios.id, c.req.param("id"))).limit(1);
    if (!folio) return c.json({ error: "Guest bill not found." }, 404);
    const [roomsForStay, entries, allocations, refundAllocations, invoice, hotel] = await Promise.all([
      access.db.select({ roomNumber: rooms.roomNumber }).from(bookingRooms).innerJoin(rooms, eq(rooms.id, bookingRooms.roomId)).where(eq(bookingRooms.bookingId, folio.bookingId)),
      access.db.select().from(folioEntries).where(eq(folioEntries.folioId, folio.id)).orderBy(folioEntries.serviceDate, folioEntries.createdAt),
      access.db.select({ amount: folioPayments.amount, currencyCode: folioPayments.currencyCode, paymentReference: payments.paymentReference, method: payments.method, status: payments.status, receivedAt: payments.receivedAt }).from(folioPayments).innerJoin(payments, eq(payments.id, folioPayments.paymentId)).where(eq(folioPayments.folioId, folio.id)).orderBy(folioPayments.createdAt),
      access.db.select({ amount: folioRefunds.amount, currencyCode: folioRefunds.currencyCode, refundReference: refunds.refundReference, status: refunds.status, completedAt: refunds.completedAt }).from(folioRefunds).innerJoin(refunds, eq(refunds.id, folioRefunds.refundId)).where(eq(folioRefunds.folioId, folio.id)).orderBy(folioRefunds.createdAt),
      access.db.select().from(folioInvoices).where(eq(folioInvoices.folioId, folio.id)).limit(1),
      access.db.select({ name: hotelProfile.name, addressLine1: hotelProfile.addressLine1, addressLine2: hotelProfile.addressLine2, city: hotelProfile.city, region: hotelProfile.region, countryCode: hotelProfile.countryCode, phone: hotelProfile.phone, email: hotelProfile.email, logoUrl: hotelProfile.logoUrl }).from(hotelProfile).where(eq(hotelProfile.id, 1)).limit(1),
    ]);
    const chargesTotal = entries.reduce((sum, entry) => sum + Number(entry.amount), 0);
    const amountPaid = allocations.filter((row) => row.status === "successful").reduce((sum, row) => sum + Number(row.amount), 0);
    const refundsTotal = refundAllocations.filter((row) => row.status === "succeeded").reduce((sum, row) => sum + Number(row.amount), 0);
    return c.json({ folio: { ...folio, hotel: hotel[0] ?? null, roomNumbers: roomsForStay.map((row) => row.roomNumber), entries, payments: allocations, refunds: refundAllocations,
      chargesTotal: chargesTotal.toFixed(2), amountPaid: amountPaid.toFixed(2), refundsTotal: refundsTotal.toFixed(2), balanceDue: (chargesTotal - amountPaid + refundsTotal).toFixed(2), invoice: invoice[0] ?? null } });
  } catch (error) { console.error("Guest folio detail failed", error); return c.json({ error: guestBillingDatabaseError(error) ?? "This guest bill is temporarily unavailable." }, 503); }
});

app.post("/admin/folios/:id/entries", async (c) => {
  const access = await staffAccess(c, "folios.manage");
  if (!access.principal) return c.json({ error: "Sign in to post a charge." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage guest bills." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const entryType = typeof body?.entryType === "string" ? body.entryType : "";
  const category = typeof body?.category === "string" ? body.category : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  const amount = Number(body?.amount), quantity = Number(body?.quantity ?? 1);
  const serviceDate = typeof body?.serviceDate === "string" ? body.serviceDate : new Date().toISOString().slice(0,10);
  if (!(["in_house_charge","tax","discount","adjustment"].includes(entryType)) || !(["restaurant","bar","spa","laundry","minibar","transport","other","tax","discount","adjustment"].includes(category))
    || !description || description.length > 240 || !Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 999999999999 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001
    || (entryType !== "discount" && entryType !== "adjustment" && amount < 0) || !Number.isFinite(quantity) || quantity <= 0 || quantity > 999999 || !validStayDate(serviceDate)
    || ((entryType === "discount" || entryType === "adjustment") && !reason)) return c.json({ error: "Enter a valid amount, date, category, description, and a reason for discounts or adjustments." }, 400);
  const signedAmount = entryType === "discount" ? -Math.abs(amount) : amount;
  try {
    const result = await access.db.transaction(async (tx) => {
      const [folio] = await tx.select().from(guestFolios).where(eq(guestFolios.id, c.req.param("id"))).for("update").limit(1);
      if (!folio) return { error: "Guest bill not found.", status: 404 as const };
      if (folio.status !== "open") return { error: "This invoice is closed. Reopen is not allowed; use an authorized correction workflow.", status: 409 as const };
      const [booking] = await tx.select({ status: bookings.status }).from(bookings).where(eq(bookings.id, folio.bookingId)).limit(1);
      if (!booking || !["confirmed","checked_in","checked_out"].includes(booking.status)) return { error: "Charges can only be added to a confirmed guest stay with an open folio.", status: 409 as const };
      const [entry] = await tx.insert(folioEntries).values({ folioId: folio.id, entryType, category, description, reason: reason || undefined, serviceDate, quantity: quantity.toFixed(3), unitAmount: (Math.abs(signedAmount) / quantity).toFixed(2), amount: signedAmount.toFixed(2), currencyCode: folio.currencyCode, createdBy: access.principal!.userId }).returning();
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: `folio.${entryType}.posted`, entityType: "guest_folio", entityId: folio.id, afterData: { entryId: entry.id, category, description, amount: signedAmount.toFixed(2), reason: reason || null } });
      return { entry };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status);
    return c.json({ entry: result.entry }, 201);
  } catch (error) { console.error("Folio charge posting failed", error); return c.json({ error: guestBillingDatabaseError(error) ?? "The charge could not be posted. Refresh the folio and try again." }, 503); }
});

app.post("/admin/folios/:id/payments", async (c) => {
  const access = await staffAccess(c, "folios.manage");
  if (!access.principal) return c.json({ error: "Sign in to record a payment." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage guest bills." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const amount = Number(body?.amount), method = typeof body?.method === "string" ? body.method : "";
  if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001 || !["cash","bank_transfer","card","other"].includes(method)) return c.json({ error: "Enter a positive payment amount (up to two decimal places) and choose a payment method." }, 400);
  try {
    const result = await access.db.transaction(async (tx) => {
      const [folio] = await tx.select().from(guestFolios).where(eq(guestFolios.id, c.req.param("id"))).for("update").limit(1);
      if (!folio) return { error: "Guest bill not found.", status: 404 as const };
      if (folio.status !== "open") return { error: "This invoice is closed and cannot accept payments.", status: 409 as const };
      const entries = await tx.select({ amount: folioEntries.amount }).from(folioEntries).where(eq(folioEntries.folioId, folio.id));
      const allocations = await tx.select({ amount: folioPayments.amount }).from(folioPayments).innerJoin(payments, eq(payments.id, folioPayments.paymentId)).where(and(eq(folioPayments.folioId, folio.id), eq(payments.status, "successful")));
      const refundsForFolio = await tx.select({ amount: folioRefunds.amount }).from(folioRefunds).innerJoin(refunds, eq(refunds.id, folioRefunds.refundId)).where(and(eq(folioRefunds.folioId, folio.id), eq(refunds.status, "succeeded")));
      const outstanding = entries.reduce((sum, row) => sum + Number(row.amount), 0) - allocations.reduce((sum, row) => sum + Number(row.amount), 0) + refundsForFolio.reduce((sum, row) => sum + Number(row.amount), 0);
      if (amount - outstanding > 0.005) return { error: "Payment exceeds the current balance due.", status: 409 as const };
      const [booking] = await tx.select({ id: bookings.id }).from(bookings).where(eq(bookings.id, folio.bookingId)).limit(1);
      const reference = `FOL-${crypto.randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`;
      const [payment] = await tx.insert(payments).values({ bookingId: booking.id, paymentReference: reference, amount: amount.toFixed(2), currencyCode: folio.currencyCode, method, status: "successful", recordedBy: access.principal!.userId, receivedAt: new Date() }).returning();
      await tx.insert(paymentTransactions).values({ paymentId: payment.id, transactionType: "charge", status: "succeeded", idempotencyKey: `folio-payment-${payment.id}`, amount: amount.toFixed(2), currencyCode: folio.currencyCode, requestMetadata: { source: "guest_folio", method }, responseMetadata: { recordedBy: access.principal!.userId }, processedAt: new Date() });
      await tx.insert(folioPayments).values({ folioId: folio.id, paymentId: payment.id, amount: amount.toFixed(2), currencyCode: folio.currencyCode, allocatedBy: access.principal!.userId });
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "folio.payment.recorded", entityType: "guest_folio", entityId: folio.id, afterData: { paymentReference: reference, amount: amount.toFixed(2), method } });
      return { paymentReference: reference };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status);
    return c.json({ paymentReference: result.paymentReference }, 201);
  } catch (error) { console.error("Folio payment recording failed", error); return c.json({ error: guestBillingDatabaseError(error) ?? "The payment could not be recorded. Refresh the folio and try again." }, 503); }
});

app.post("/admin/folios/:id/close", async (c) => {
  const access = await staffAccess(c, "folios.manage");
  if (!access.principal) return c.json({ error: "Sign in to finalize this invoice." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to finalize invoices." }, 403);
  try {
    const result = await access.db.transaction(async (tx) => {
      const [folio] = await tx.select().from(guestFolios).where(eq(guestFolios.id, c.req.param("id"))).for("update").limit(1);
      if (!folio) return { error: "Guest bill not found.", status: 404 as const };
      const [existing] = await tx.select().from(folioInvoices).where(eq(folioInvoices.folioId, folio.id)).limit(1);
      if (existing) return { invoice: existing };
      if (folio.status !== "open") return { error: "This folio is already closed but has no invoice. Contact an administrator.", status: 409 as const };
      const [booking] = await tx.select().from(bookings).where(eq(bookings.id, folio.bookingId)).limit(1);
      if (booking?.status !== "checked_out") return { error: "Check the guest out before issuing the final invoice.", status: 409 as const };
      const entries = await tx.select().from(folioEntries).where(eq(folioEntries.folioId, folio.id)).orderBy(folioEntries.serviceDate, folioEntries.createdAt);
      const paymentRows = await tx.select({ amount: folioPayments.amount }).from(folioPayments).innerJoin(payments, eq(payments.id, folioPayments.paymentId)).where(and(eq(folioPayments.folioId, folio.id), eq(payments.status, "successful")));
      const refundRows = await tx.select({ amount: folioRefunds.amount }).from(folioRefunds).innerJoin(refunds, eq(refunds.id, folioRefunds.refundId)).where(and(eq(folioRefunds.folioId, folio.id), eq(refunds.status, "succeeded")));
      const charges = entries.filter((row) => Number(row.amount) > 0).reduce((sum, row) => sum + Number(row.amount), 0);
      const credits = Math.abs(entries.filter((row) => Number(row.amount) < 0).reduce((sum, row) => sum + Number(row.amount), 0));
      const paid = paymentRows.reduce((sum, row) => sum + Number(row.amount), 0), refunded = refundRows.reduce((sum, row) => sum + Number(row.amount), 0);
      const total = charges - credits, balance = total - paid + refunded;
      const [invoice] = await tx.insert(folioInvoices).values({ folioId: folio.id, invoiceNumber: `INV-${crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`, currencyCode: folio.currencyCode,
        chargesTotal: charges.toFixed(2), creditsTotal: credits.toFixed(2), totalAmount: total.toFixed(2), amountPaid: paid.toFixed(2), refundsTotal: refunded.toFixed(2), balanceDue: balance.toFixed(2),
        snapshot: { folioNumber: folio.folioNumber, bookingReference: booking?.bookingReference, guestName: booking?.guestName, email: booking?.email, phone: booking?.phone, checkIn: booking?.checkIn, checkOut: booking?.checkOut, entries }, issuedBy: access.principal!.userId }).returning();
      const now = new Date();
      await tx.update(guestFolios).set({ status: "closed", closedBy: access.principal!.userId, closedAt: now, updatedAt: now }).where(eq(guestFolios.id, folio.id));
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "folio.invoice.finalized", entityType: "guest_folio", entityId: folio.id, afterData: { invoiceNumber: invoice.invoiceNumber, totalAmount: total.toFixed(2), balanceDue: balance.toFixed(2) } });
      return { invoice };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status);
    return c.json({ invoice: result.invoice });
  } catch (error) { console.error("Folio invoice finalization failed", error); return c.json({ error: guestBillingDatabaseError(error) ?? "The invoice could not be finalized. Refresh and try again." }, 503); }
});

app.get("/admin/finance/expenses", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "payments.read");
  if (!access.principal) return c.json({ error: "Sign in to view expenses." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view expenses." }, 403);
  const page = Math.max(1, Math.min(10000, Number.parseInt(c.req.query("page") ?? "1", 10) || 1));
  const limit = 50;
  const startDate = c.req.query("startDate")?.trim() ?? "";
  const endDate = c.req.query("endDate")?.trim() ?? "";
  const category = c.req.query("category")?.trim() ?? "all";
  const status = c.req.query("status")?.trim() ?? "all";
  const search = c.req.query("search")?.trim().slice(0, 100) ?? "";
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  const categories = ["food_supplies","beverages","utilities","maintenance","housekeeping","payroll","marketing","transport","taxes","technology","other"];
  if ((startDate && !validDate(startDate)) || (endDate && !validDate(endDate)) || (startDate && endDate && startDate > endDate) || (status !== "all" && !["paid","pending"].includes(status)) || (category !== "all" && !categories.includes(category))) return c.json({ error: "Choose valid expense filters and dates." }, 400);
  try {
    const conditions = [
      ...(startDate ? [gte(expenses.expenseDate, startDate)] : []), ...(endDate ? [lte(expenses.expenseDate, endDate)] : []),
      ...(status !== "all" ? [eq(expenses.paymentStatus, status)] : []), ...(category !== "all" ? [eq(expenses.category, category)] : []),
      ...(search ? [or(sql`${expenses.description} ILIKE ${`%${search}%`}`, sql`${expenses.vendor} ILIKE ${`%${search}%`}`, sql`${expenses.reference} ILIKE ${`%${search}%`}`)!] : []),
    ];
    const where = conditions.length ? and(...conditions) : undefined;
    const rows = await access.db.select({ id: expenses.id, expenseDate: expenses.expenseDate, category: expenses.category, description: expenses.description, vendor: expenses.vendor, amount: expenses.amount, currencyCode: expenses.currencyCode, paymentStatus: expenses.paymentStatus, paymentMethod: expenses.paymentMethod, reference: expenses.reference, notes: expenses.notes, paidAt: expenses.paidAt, createdAt: expenses.createdAt, recordedByName: sql<string | null>`NULLIF(concat_ws(' ', ${staff.firstName}, ${staff.lastName}), '')`, recordedByEmail: users.email })
      .from(expenses).leftJoin(users, eq(users.id, expenses.recordedBy)).leftJoin(staff, eq(staff.userId, users.id)).where(where)
      .orderBy(sql`${expenses.expenseDate} DESC`, sql`${expenses.createdAt} DESC`).limit(limit).offset((page - 1) * limit);
    const [total] = await access.db.select({ count: sql<number>`count(*)::int` }).from(expenses).where(where);
    return c.json({ expenses: rows, page, pageSize: limit, total: total?.count ?? 0 });
  } catch (error) { console.error("Expense register load failed", error); return c.json({ error: "Expense records are temporarily unavailable. Apply migration 0016_expenses.sql, then refresh." }, 503); }
});

app.post("/admin/finance/expenses", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "payments.manage");
  if (!access.principal) return c.json({ error: "Sign in to record an expense." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to record expenses." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const expenseDate = typeof body?.expenseDate === "string" ? body.expenseDate.trim() : "";
  const category = typeof body?.category === "string" ? body.category.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const vendor = typeof body?.vendor === "string" ? body.vendor.trim() : "";
  const amount = Number(body?.amount);
  const currencyCode = typeof body?.currencyCode === "string" ? body.currencyCode.trim().toUpperCase() : "NGN";
  const paymentStatus = body?.paymentStatus === "pending" ? "pending" : body?.paymentStatus === "paid" ? "paid" : "";
  const paymentMethod = typeof body?.paymentMethod === "string" ? body.paymentMethod : "";
  const reference = typeof body?.reference === "string" ? body.reference.trim() : "";
  const notes = typeof body?.notes === "string" ? body.notes.trim() : "";
  const categories = ["food_supplies","beverages","utilities","maintenance","housekeeping","payroll","marketing","transport","taxes","technology","other"];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDate) || Number.isNaN(new Date(`${expenseDate}T00:00:00Z`).getTime()) || new Date(`${expenseDate}T00:00:00Z`).toISOString().slice(0, 10) !== expenseDate || !categories.includes(category) || !description || description.length > 240 || vendor.length > 180 || !Number.isFinite(amount) || amount <= 0 || amount > 999999999999 || Math.round(amount * 100) !== amount * 100 || !/^[A-Z]{3}$/.test(currencyCode) || !paymentStatus || (paymentStatus === "paid" && !["cash","bank_transfer","card","cheque","other"].includes(paymentMethod)) || (paymentStatus === "pending" && paymentMethod) || reference.length > 100 || notes.length > 4000) return c.json({ error: "Check the expense date, category, description, amount, currency, and payment status." }, 400);
  try {
    const [expense] = await access.db.transaction(async (tx) => {
      const [row] = await tx.insert(expenses).values({ expenseDate, category, description, vendor: vendor || null, amount: amount.toFixed(2), currencyCode, paymentStatus, paymentMethod: paymentStatus === "paid" ? paymentMethod : null, reference: reference || null, notes: notes || null, recordedBy: access.principal!.userId, paidAt: paymentStatus === "paid" ? new Date() : null }).returning();
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "finance.expense.recorded", entityType: "expense", entityId: row.id, afterData: { expenseDate, category, description, vendor: vendor || null, amount: row.amount, currencyCode, paymentStatus, paymentMethod: row.paymentMethod, reference: reference || null } });
      return [row];
    });
    return c.json({ expense, message: "Expense recorded." }, 201);
  } catch (error) { console.error("Expense record failed", error); return c.json({ error: "The expense could not be recorded. Please review the details and try again." }, 503); }
});

app.post("/admin/finance/expenses/:id/pay", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "payments.manage");
  if (!access.principal) return c.json({ error: "Sign in to settle an expense." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to settle expenses." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const method = typeof body?.paymentMethod === "string" ? body.paymentMethod : "";
  if (!isUuid(c.req.param("id")) || !["cash","bank_transfer","card","cheque","other"].includes(method)) return c.json({ error: "Choose a valid expense and payment method." }, 400);
  try {
    const result = await access.db.transaction(async (tx) => {
      const [expense] = await tx.select().from(expenses).where(eq(expenses.id, c.req.param("id"))).for("update").limit(1);
      if (!expense) return { error: "Expense record not found.", status: 404 as const };
      if (expense.paymentStatus === "paid") return { error: "This expense has already been marked paid.", status: 409 as const };
      const paidAt = new Date();
      const [updated] = await tx.update(expenses).set({ paymentStatus: "paid", paymentMethod: method, paidAt }).where(eq(expenses.id, expense.id)).returning();
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "finance.expense.paid", entityType: "expense", entityId: expense.id, beforeData: { paymentStatus: expense.paymentStatus }, afterData: { paymentStatus: "paid", paymentMethod: method, amount: expense.amount, currencyCode: expense.currencyCode } });
      return { expense: updated };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status);
    return c.json({ expense: result.expense, message: "Expense marked as paid." });
  } catch (error) { console.error("Expense payment record failed", error); return c.json({ error: "The expense payment could not be recorded." }, 503); }
});

const siteminderTestBaseUrl = "https://tpi-pmsx.preprod.siteminderlabs.com";
function validSiteMinderUrl(value: unknown) {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password
      && (parsed.hostname === "siteminder.com" || parsed.hostname.endsWith(".siteminder.com") || parsed.hostname === "siteminderlabs.com" || parsed.hostname.endsWith(".siteminderlabs.com"));
  } catch { return false; }
}
function safeDistributionConnection(row: typeof distributionConnections.$inferSelect) {
  return {
    id: row.id, providerCode: row.providerCode, environment: row.environment, status: row.status,
    pmsCode: row.pmsCode, hotelCode: row.hotelCode, restBaseUrl: row.restBaseUrl, soapEndpoint: row.soapEndpoint,
    currencyCode: row.currencyCode.trim(), pricingModel: row.pricingModel,
    hasCredentials: Boolean(row.credentialCiphertext && row.credentialNonce),
    lastTestedAt: row.lastTestedAt, lastTestStatus: row.lastTestStatus, lastError: row.lastError, updatedAt: row.updatedAt,
  };
}

app.get("/admin/distribution", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "distribution.read");
  if (!access.principal) return c.json({ error: "Sign in to review channel connections." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view channel connections." }, 403);
  try {
    const [connections, roomTypes, ratePlanRows] = await Promise.all([
      access.db.select().from(distributionConnections).orderBy(distributionConnections.providerCode, distributionConnections.environment),
      access.db.select({ id: roomTypesTable.id, name: roomTypesTable.name, maxOccupancy: roomTypesTable.maxOccupancy }).from(roomTypesTable).where(eq(roomTypesTable.isBookable, true)).orderBy(roomTypesTable.name),
      access.db.select({ id: ratePlans.id, name: ratePlans.name, code: ratePlans.code }).from(ratePlans).where(eq(ratePlans.isActive, true)).orderBy(ratePlans.name),
    ]);
    const ids = connections.map((row) => row.id);
    const [channels, mappings, events] = ids.length ? await Promise.all([
      access.db.select().from(distributionChannelAccounts).where(inArray(distributionChannelAccounts.connectionId, ids)).orderBy(distributionChannelAccounts.displayName),
      access.db.select().from(distributionRoomMappings).where(inArray(distributionRoomMappings.connectionId, ids)).orderBy(distributionRoomMappings.externalRoomTypeName, distributionRoomMappings.externalRatePlanName),
      access.db.select().from(distributionSyncEvents).where(inArray(distributionSyncEvents.connectionId, ids)).orderBy(sql`${distributionSyncEvents.createdAt} DESC`).limit(30),
    ]) : [[], [], []];
    return c.json({ connections: connections.map(safeDistributionConnection), channels, mappings, events, roomTypes, ratePlans: ratePlanRows, canManage: access.principal.isSuperAdministrator || (await staffAccess(c, "distribution.manage")).allowed });
  } catch (error) {
    console.error("Distribution setup load failed", error);
    return c.json({ error: "Channel connection records are unavailable. Apply migration 0018_distribution_channel_setup.sql, then refresh." }, 503);
  }
});

app.put("/admin/distribution/siteminder", async (c) => {
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "distribution.manage");
  if (!access.principal) return c.json({ error: "Sign in to configure SiteMinder." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to configure channel connections." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Enter the SiteMinder connection details." }, 400);
  const environment = body.environment === "production" ? "production" : body.environment === "test" ? "test" : "";
  const pmsCode = typeof body.pmsCode === "string" ? body.pmsCode.trim() : "";
  const hotelCode = typeof body.hotelCode === "string" ? body.hotelCode.trim() : "";
  const currencyCode = typeof body.currencyCode === "string" ? body.currencyCode.trim().toUpperCase() : "NGN";
  const pricingModel = body.pricingModel === "OBP" ? "OBP" : body.pricingModel === "PDP" ? "PDP" : "";
  const restBaseUrl = environment === "test" ? siteminderTestBaseUrl : typeof body.restBaseUrl === "string" ? body.restBaseUrl.trim().replace(/\/$/, "") : "";
  const soapEndpoint = environment === "test" ? `${siteminderTestBaseUrl}/webservices/${encodeURIComponent(typeof body.requestorId === "string" ? body.requestorId.trim() : pmsCode)}` : typeof body.soapEndpoint === "string" ? body.soapEndpoint.trim() : "";
  if (!environment || !pmsCode || pmsCode.length > 120 || !hotelCode || hotelCode.length > 120 || !/^[A-Z]{3}$/.test(currencyCode) || !pricingModel)
    return c.json({ error: "Choose an environment, PMS code, hotel code, currency, and pricing model." }, 400);
  if (!validSiteMinderUrl(restBaseUrl) || !validSiteMinderUrl(soapEndpoint)) return c.json({ error: "Use HTTPS SiteMinder endpoints supplied by the SiteMinder integration team." }, 400);
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (username.length > 254 || password.length > 500) return c.json({ error: "Check the SiteMinder credential lengths." }, 400);
  try {
    const [existing] = await access.db.select().from(distributionConnections).where(and(eq(distributionConnections.providerCode, "siteminder_pmsxchange"), eq(distributionConnections.environment, environment))).limit(1);
    let credentials = existing?.credentialCiphertext && existing.credentialNonce
      ? JSON.parse(await decryptGatewayCredential(existing.credentialCiphertext, existing.credentialNonce, c.env.PAYMENT_CONFIG_KEK)) as { username: string; password: string }
      : { username: "", password: "" };
    if (username) credentials.username = username;
    if (password) credentials.password = password;
    if (!credentials.username || !credentials.password) return c.json({ error: "Enter the SiteMinder PMS-level username and password." }, 400);
    const encrypted = await encryptGatewayCredential(JSON.stringify(credentials), c.env.PAYMENT_CONFIG_KEK);
    const [connection] = await access.db.insert(distributionConnections).values({
      providerCode: "siteminder_pmsxchange", environment, status: "draft", pmsCode, hotelCode, restBaseUrl, soapEndpoint,
      currencyCode, pricingModel, credentialCiphertext: encrypted.ciphertext, credentialNonce: encrypted.nonce,
      createdBy: access.principal.userId, updatedBy: access.principal.userId,
    }).onConflictDoUpdate({ target: [distributionConnections.providerCode, distributionConnections.environment], set: {
      status: "draft", pmsCode, hotelCode, restBaseUrl, soapEndpoint, currencyCode, pricingModel,
      credentialCiphertext: encrypted.ciphertext, credentialNonce: encrypted.nonce, lastError: null, updatedBy: access.principal.userId, updatedAt: new Date(),
    } }).returning();
    for (const [channelCode, displayName] of [["booking_com", "Booking.com"], ["expedia", "Expedia"]] as const) {
      await access.db.insert(distributionChannelAccounts).values({ connectionId: connection.id, channelCode, displayName, createdBy: access.principal.userId, updatedBy: access.principal.userId }).onConflictDoNothing();
    }
    return c.json({ connection: safeDistributionConnection(connection), message: "SiteMinder settings saved securely. Test the connection to load the room and rate mappings." });
  } catch (error) {
    console.error("SiteMinder connection save failed", error);
    return c.json({ error: "SiteMinder settings could not be saved. Check that migration 0018_distribution_channel_setup.sql is applied and the encryption key is configured." }, 503);
  }
});

app.post("/admin/distribution/siteminder/test", async (c) => {
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "distribution.manage");
  if (!access.principal) return c.json({ error: "Sign in to test SiteMinder." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to test channel connections." }, 403);
  const body = await c.req.json().catch(() => null) as { environment?: unknown } | null;
  const environment = body?.environment === "production" ? "production" : "test";
  try {
    const [connection] = await access.db.select().from(distributionConnections).where(and(eq(distributionConnections.providerCode, "siteminder_pmsxchange"), eq(distributionConnections.environment, environment))).limit(1);
    if (!connection || !connection.credentialCiphertext || !connection.credentialNonce || !connection.pmsCode || !connection.hotelCode || !connection.restBaseUrl)
      return c.json({ error: "Save the SiteMinder account details before testing the connection." }, 409);
    const credentials = JSON.parse(await decryptGatewayCredential(connection.credentialCiphertext, connection.credentialNonce, c.env.PAYMENT_CONFIG_KEK)) as { username: string; password: string };
    const traceToken = crypto.randomUUID();
    const endpoint = `${connection.restBaseUrl}/core-api/pmses/${encodeURIComponent(connection.pmsCode)}/hotels/${encodeURIComponent(connection.hotelCode)}/room-rates`;
    const response = await fetch(endpoint, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Basic ${btoa(`${credentials.username}:${credentials.password}`)}`, "X-SM-TRACE-TOKEN": traceToken, Accept: "application/json" },
    });
    const payload = await response.json().catch(() => null) as unknown;
    if (!response.ok || !Array.isArray(payload)) {
      const summary = response.status === 401 ? "SiteMinder rejected the credentials." : response.status === 404 ? "SiteMinder could not find this PMS or hotel code." : response.status === 429 ? "SiteMinder rate limited the request. Wait briefly, then retry." : !response.ok ? `SiteMinder returned HTTP ${response.status}.` : "SiteMinder returned an unexpected room and rate response.";
      await access.db.transaction(async (tx) => {
        await tx.update(distributionConnections).set({ status: "error", lastTestedAt: new Date(), lastTestStatus: "failed", lastError: summary, updatedAt: new Date() }).where(eq(distributionConnections.id, connection.id));
        await tx.insert(distributionSyncEvents).values({ connectionId: connection.id, direction: "outbound", eventType: "connection_test", status: "failed", traceToken, httpStatus: response.status, summary });
      });
      return c.json({ error: summary }, 502);
    }
    const mappings = payload.slice(0, 1000).flatMap((raw) => {
      if (!raw || typeof raw !== "object") return [];
      const row = raw as Record<string, unknown>;
      const roomCode = typeof row.roomTypeCode === "string" ? row.roomTypeCode.trim() : "";
      if (!roomCode) return [];
      return [{ roomCode, rateCode: typeof row.ratePlanCode === "string" ? row.ratePlanCode.trim() : "", roomName: typeof row.roomTypeName === "string" ? row.roomTypeName.trim().slice(0, 160) : roomCode, rateName: typeof row.ratePlanName === "string" ? row.ratePlanName.trim().slice(0, 160) : "" }];
    });
    await access.db.transaction(async (tx) => {
      for (const row of mappings) {
        const [existing] = await tx.select({ id: distributionRoomMappings.id }).from(distributionRoomMappings).where(and(eq(distributionRoomMappings.connectionId, connection.id), eq(distributionRoomMappings.externalRoomTypeCode, row.roomCode), eq(distributionRoomMappings.externalRatePlanCode, row.rateCode))).limit(1);
        if (existing) await tx.update(distributionRoomMappings).set({ externalRoomTypeName: row.roomName, externalRatePlanName: row.rateName, lastSyncedAt: new Date(), updatedAt: new Date() }).where(eq(distributionRoomMappings.id, existing.id));
        else await tx.insert(distributionRoomMappings).values({ connectionId: connection.id, externalRoomTypeCode: row.roomCode, externalRatePlanCode: row.rateCode, externalRoomTypeName: row.roomName, externalRatePlanName: row.rateName, lastSyncedAt: new Date() });
      }
      await tx.update(distributionConnections).set({ status: "connected", lastTestedAt: new Date(), lastTestStatus: "succeeded", lastError: null, updatedAt: new Date() }).where(eq(distributionConnections.id, connection.id));
      await tx.insert(distributionSyncEvents).values({ connectionId: connection.id, direction: "outbound", eventType: "connection_test", status: "succeeded", traceToken, httpStatus: response.status, summary: `SiteMinder connection verified; ${mappings.length} room and rate mappings retrieved.` });
    });
    return c.json({ message: `Connection verified. Retrieved ${mappings.length} SiteMinder room and rate mappings.`, mappingCount: mappings.length });
  } catch (error) {
    console.error("SiteMinder connection test failed", error);
    return c.json({ error: error instanceof Error && error.name === "TimeoutError" ? "SiteMinder did not respond within 15 seconds. Try again later." : "SiteMinder could not be reached. Check the environment and connection settings." }, 502);
  }
});

app.patch("/admin/distribution/siteminder/:id/mappings", async (c) => {
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "distribution.manage");
  if (!access.principal) return c.json({ error: "Sign in to map the SiteMinder room and rate plans." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage room mappings." }, 403);
  const connectionId = c.req.param("id");
  const body = await c.req.json().catch(() => null) as { mappings?: unknown } | null;
  if (!isUuid(connectionId) || !Array.isArray(body?.mappings) || body.mappings.length > 1000) return c.json({ error: "Provide valid room mappings." }, 400);
  const mapped = body.mappings as Array<{ id?: unknown; roomTypeId?: unknown; ratePlanId?: unknown; isActive?: unknown }>;
  if (mapped.some((row) => !isUuid(row.id) || row.roomTypeId !== null && !isUuid(row.roomTypeId) || row.ratePlanId !== null && !isUuid(row.ratePlanId) || Boolean(row.roomTypeId) !== Boolean(row.ratePlanId) || typeof row.isActive !== "boolean")) return c.json({ error: "Choose both a room type and rate plan for each completed mapping." }, 400);
  try {
    const result = await access.db.transaction(async (tx) => {
      const [connection] = await tx.select({ id: distributionConnections.id }).from(distributionConnections).where(eq(distributionConnections.id, connectionId)).for("update").limit(1);
      if (!connection) return { error: "Channel manager connection not found.", status: 404 as const };
      const allowedIds = mapped.map((row) => row.id as string);
      const rows = allowedIds.length ? await tx.select({ id: distributionRoomMappings.id, connectionId: distributionRoomMappings.connectionId }).from(distributionRoomMappings).where(inArray(distributionRoomMappings.id, allowedIds)) : [];
      if (rows.length !== allowedIds.length || rows.some((row) => row.connectionId !== connectionId)) return { error: "One or more room mappings no longer exist. Refresh and try again.", status: 409 as const };
      for (const row of mapped) await tx.update(distributionRoomMappings).set({ roomTypeId: row.roomTypeId as string | null, ratePlanId: row.ratePlanId as string | null, isActive: row.isActive as boolean, updatedAt: new Date() }).where(eq(distributionRoomMappings.id, row.id as string));
      await tx.insert(distributionSyncEvents).values({ connectionId, direction: "outbound", eventType: "room_mapping_update", status: "succeeded", summary: `Saved ${mapped.length} room and rate mappings.` });
      return { saved: mapped.length };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status);
    return c.json({ message: `${result.saved} room and rate mappings saved.` });
  } catch (error) {
    console.error("Distribution room mapping update failed", error);
    return c.json({ error: (error as { code?: string }).code === "23505" ? "A room and rate plan are already linked. Each PMS room/rate pair can only be mapped once." : "Room and rate mappings could not be saved." }, 409);
  }
});

app.patch("/admin/distribution/siteminder/:id/channels/:channelCode", async (c) => {
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "distribution.manage");
  if (!access.principal) return c.json({ error: "Sign in to update channel setup." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to update channel setup." }, 403);
  const connectionId = c.req.param("id"), channelCode = c.req.param("channelCode");
  if (!isUuid(connectionId) || !["booking_com", "expedia"].includes(channelCode)) return c.json({ error: "Choose a supported channel." }, 400);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const externalPropertyId = typeof body?.externalPropertyId === "string" ? body.externalPropertyId.trim() : "";
  const notes = typeof body?.notes === "string" ? body.notes.trim() : "";
  const setupStatus = ["not_started", "pending_external", "ready", "paused", "error"].includes(String(body?.setupStatus)) ? String(body?.setupStatus) : "";
  if (externalPropertyId.length > 160 || notes.length > 2000 || !setupStatus) return c.json({ error: "Enter a valid channel property ID, setup status, and notes." }, 400);
  try {
    const [updated] = await access.db.update(distributionChannelAccounts).set({ externalPropertyId: externalPropertyId || null, notes: notes || null, setupStatus, updatedBy: access.principal.userId, updatedAt: new Date() }).where(and(eq(distributionChannelAccounts.connectionId, connectionId), eq(distributionChannelAccounts.channelCode, channelCode))).returning();
    if (!updated) return c.json({ error: "Set up the SiteMinder API connection first." }, 409);
    await access.db.insert(distributionSyncEvents).values({ connectionId, channelAccountId: updated.id, direction: "outbound", eventType: "channel_setup_update", status: "succeeded", summary: `${updated.displayName} setup status changed to ${setupStatus.replaceAll("_", " ")}.` });
    return c.json({ channel: updated, message: `${updated.displayName} setup details saved.` });
  } catch (error) {
    console.error("Distribution channel setup update failed", error);
    return c.json({ error: "Channel setup details could not be saved." }, 503);
  }
});

type DailyClosePreviewItem = {
  itemKey: string; category: "gateway_settlement" | "cash_bank_receipt" | "manual_refund" | "expense_payment" | "booking_total";
  sourceCode: string; label: string; currencyCode: string; direction: "inflow" | "outflow" | "info";
  requiresActual: boolean; recordCount: number; expectedAmount: string;
};

async function buildDailyClosePreview(db: ReturnType<typeof getDb>, businessDate: string): Promise<DailyClosePreviewItem[]> {
  const start = new Date(`${businessDate}T00:00:00.000+01:00`);
  const end = new Date(start.getTime() + 86400000);
  const lineMap = new Map<string, DailyClosePreviewItem>();
  const addLine = (line: DailyClosePreviewItem) => {
    const existing = lineMap.get(line.itemKey);
    if (existing) {
      existing.expectedAmount = (Number(existing.expectedAmount) + Number(line.expectedAmount)).toFixed(2);
      existing.recordCount += line.recordCount;
    } else lineMap.set(line.itemKey, line);
  };
  const [bookingPayments, serviceReceipts, refundTotals, expensePayments, bookingTotals] = await Promise.all([
    db.select({ providerCode: payments.providerCode, method: payments.method, currencyCode: payments.currencyCode, amount: sql<string>`coalesce(sum(${payments.amount}), 0)::text`, count: sql<number>`count(*)::int` })
      .from(payments).where(and(inArray(payments.status, ["successful", "partially_refunded", "refunded"]), gte(payments.receivedAt, start), lt(payments.receivedAt, end)))
      .groupBy(payments.providerCode, payments.method, payments.currencyCode),
    db.select({ method: serviceSales.paymentMethod, currencyCode: serviceSales.currencyCode, amount: sql<string>`coalesce(sum(${serviceSales.totalAmount}), 0)::text`, count: sql<number>`count(*)::int` })
      .from(serviceSales).where(and(eq(serviceSales.paymentStatus, "paid"), gte(serviceSales.paidAt, start), lt(serviceSales.paidAt, end)))
      .groupBy(serviceSales.paymentMethod, serviceSales.currencyCode),
    db.select({ currencyCode: refunds.currencyCode, amount: sql<string>`coalesce(sum(${refunds.amount}), 0)::text`, count: sql<number>`count(*)::int` })
      .from(refunds).where(and(eq(refunds.status, "succeeded"), gte(refunds.completedAt, start), lt(refunds.completedAt, end))).groupBy(refunds.currencyCode),
    db.select({ method: expenses.paymentMethod, currencyCode: expenses.currencyCode, amount: sql<string>`coalesce(sum(${expenses.amount}), 0)::text`, count: sql<number>`count(*)::int` })
      .from(expenses).where(and(eq(expenses.paymentStatus, "paid"), gte(expenses.paidAt, start), lt(expenses.paidAt, end))).groupBy(expenses.paymentMethod, expenses.currencyCode),
    db.select({ currencyCode: bookingFinancials.currencyCode, amount: sql<string>`coalesce(sum(${bookingFinancials.grandTotal}), 0)::text`, count: sql<number>`count(*)::int` })
      .from(bookingFinancials).innerJoin(bookings, eq(bookings.id, bookingFinancials.bookingId))
      .where(and(inArray(bookings.status, ["confirmed", "checked_in", "checked_out"]), gte(bookings.createdAt, start), lt(bookings.createdAt, end)))
      .groupBy(bookingFinancials.currencyCode),
  ]);
  for (const row of bookingPayments) {
    const currency = row.currencyCode.trim();
    if (row.providerCode) {
      const provider = row.providerCode.toLowerCase();
      addLine({ itemKey: `gateway:${provider}:${currency}`, category: "gateway_settlement", sourceCode: provider, label: `Gateway settlement · ${provider.replaceAll("_", " ")}`, currencyCode: currency, direction: "inflow", requiresActual: true, recordCount: row.count, expectedAmount: Number(row.amount).toFixed(2) });
    } else {
      const method = (row.method || "other").toLowerCase();
      addLine({ itemKey: `receipt:${method}:${currency}`, category: "cash_bank_receipt", sourceCode: method, label: `Recorded receipts · ${method.replaceAll("_", " ")}`, currencyCode: currency, direction: "inflow", requiresActual: true, recordCount: row.count, expectedAmount: Number(row.amount).toFixed(2) });
    }
  }
  for (const row of serviceReceipts) {
    const method = (row.method || "other").toLowerCase(), currency = row.currencyCode.trim();
    addLine({ itemKey: `receipt:${method}:${currency}`, category: "cash_bank_receipt", sourceCode: method, label: `Recorded receipts · ${method.replaceAll("_", " ")}`, currencyCode: currency, direction: "inflow", requiresActual: true, recordCount: row.count, expectedAmount: Number(row.amount).toFixed(2) });
  }
  for (const row of refundTotals) {
    const currency = row.currencyCode.trim();
    addLine({ itemKey: `refund:manual:${currency}`, category: "manual_refund", sourceCode: "manual", label: "Manual refund transfers", currencyCode: currency, direction: "outflow", requiresActual: true, recordCount: row.count, expectedAmount: Number(row.amount).toFixed(2) });
  }
  for (const row of expensePayments) {
    const method = (row.method || "other").toLowerCase(), currency = row.currencyCode.trim();
    addLine({ itemKey: `expense:${method}:${currency}`, category: "expense_payment", sourceCode: method, label: `Paid expenses · ${method.replaceAll("_", " ")}`, currencyCode: currency, direction: "outflow", requiresActual: true, recordCount: row.count, expectedAmount: Number(row.amount).toFixed(2) });
  }
  for (const row of bookingTotals) {
    const currency = row.currencyCode.trim();
    addLine({ itemKey: `booking-total:${currency}`, category: "booking_total", sourceCode: "bookings", label: "Confirmed booking value created", currencyCode: currency, direction: "info", requiresActual: false, recordCount: row.count, expectedAmount: Number(row.amount).toFixed(2) });
  }
  return [...lineMap.values()].sort((left, right) => left.currencyCode.localeCompare(right.currencyCode) || left.category.localeCompare(right.category) || left.sourceCode.localeCompare(right.sourceCode));
}

function dailyCloseItemView(item: typeof dailyFinanceCloseItems.$inferSelect) {
  const expected = Number(item.expectedAmount), actual = item.actualAmount === null ? null : Number(item.actualAmount);
  const variance = actual === null ? null : Math.round((actual - expected) * 100) / 100;
  const state = !item.requiresActual ? "informational" : actual === null ? "missing" : Math.abs(variance ?? 0) <= 0.01 ? "matched" : item.resolvedBy && item.resolvedAt && item.resolutionNotes ? "resolved" : "mismatch";
  return { ...item, expectedAmount: item.expectedAmount, actualAmount: item.actualAmount, variance, state };
}

app.get("/admin/finance/daily-close", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "payments.read");
  if (!access.principal) return c.json({ error: "Sign in to review the daily close." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to review daily finance." }, 403);
  const businessDate = c.req.query("businessDate") ?? "";
  if (!validStayDate(businessDate)) return c.json({ error: "Choose a valid business date." }, 400);
  try {
    const [close] = await access.db.select().from(dailyFinanceCloses).where(eq(dailyFinanceCloses.businessDate, businessDate)).limit(1);
    if (!close) {
      const preview = await buildDailyClosePreview(access.db, businessDate);
      return c.json({ close: null, items: preview.map((item) => ({ ...item, id: `preview:${item.itemKey}`, actualAmount: null, externalReference: null, notes: null, resolutionNotes: null, resolvedBy: null, resolvedAt: null, variance: null, state: item.requiresActual ? "missing" : "informational" })), canManage: access.principal.isSuperAdministrator || (await staffAccess(c, "payments.manage")).allowed });
    }
    const items = await access.db.select().from(dailyFinanceCloseItems).where(eq(dailyFinanceCloseItems.closeId, close.id))
      .orderBy(dailyFinanceCloseItems.currencyCode, dailyFinanceCloseItems.category, dailyFinanceCloseItems.sourceCode);
    return c.json({ close, items: items.map(dailyCloseItemView), canManage: access.principal.isSuperAdministrator || (await staffAccess(c, "payments.manage")).allowed });
  } catch (error) {
    console.error("Daily finance close load failed", error);
    return c.json({ error: "Daily close records are unavailable. Apply migration 0017_daily_finance_close.sql, then refresh." }, 503);
  }
});

app.post("/admin/finance/daily-close", async (c) => {
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "payments.manage");
  if (!access.principal) return c.json({ error: "Sign in to start the daily close." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage the daily close." }, 403);
  const body = await c.req.json().catch(() => null) as { businessDate?: unknown } | null;
  const businessDate = typeof body?.businessDate === "string" ? body.businessDate : "";
  if (!validStayDate(businessDate)) return c.json({ error: "Choose a valid business date." }, 400);
  try {
    const preview = await buildDailyClosePreview(access.db, businessDate);
    const result = await access.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(dailyFinanceCloses).where(eq(dailyFinanceCloses.businessDate, businessDate)).for("update").limit(1);
      if (existing) return { close: existing, created: false };
      const [close] = await tx.insert(dailyFinanceCloses).values({ businessDate, openedBy: access.principal!.userId }).returning();
      if (preview.length) await tx.insert(dailyFinanceCloseItems).values(preview.map((item) => ({ ...item, closeId: close.id })));
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "finance.daily_close.opened", entityType: "daily_finance_close", entityId: close.id, afterData: { businessDate, itemCount: preview.length } });
      return { close, created: true };
    });
    if (!result.created) return c.json({ close: result.close, message: "A close already exists for this date. Refresh its expected totals to continue." }, 409);
    return c.json({ close: result.close, message: "Daily close started. Review each payment source and enter the actual statement or counted amount." }, 201);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return c.json({ error: "A daily close for this date was opened by another staff member. Refresh the page." }, 409);
    console.error("Daily finance close start failed", error);
    return c.json({ error: "The daily close could not be started. Apply migration 0017_daily_finance_close.sql, then refresh." }, 503);
  }
});

app.post("/admin/finance/daily-close/:id/refresh", async (c) => {
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "payments.manage");
  if (!access.principal) return c.json({ error: "Sign in to refresh this close." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to refresh finance records." }, 403);
  const closeId = c.req.param("id");
  if (!isUuid(closeId)) return c.json({ error: "Invalid daily close." }, 400);
  try {
    const [existingClose] = await access.db.select().from(dailyFinanceCloses).where(eq(dailyFinanceCloses.id, closeId)).limit(1);
    if (!existingClose) return c.json({ error: "Daily close not found." }, 404);
    if (existingClose.status !== "open") return c.json({ error: "A closed date cannot be refreshed or altered." }, 409);
    const preview = await buildDailyClosePreview(access.db, existingClose.businessDate);
    await access.db.transaction(async (tx) => {
      const [close] = await tx.select().from(dailyFinanceCloses).where(eq(dailyFinanceCloses.id, closeId)).for("update").limit(1);
      if (!close || close.status !== "open") throw new Error("CLOSE_LOCKED");
      const current = await tx.select().from(dailyFinanceCloseItems).where(eq(dailyFinanceCloseItems.closeId, closeId)).for("update");
      const existing = new Map(current.map((item) => [item.itemKey, item]));
      const seen = new Set<string>();
      for (const item of preview) {
        seen.add(item.itemKey);
        const previous = existing.get(item.itemKey);
        if (!previous) {
          await tx.insert(dailyFinanceCloseItems).values({ ...item, closeId });
          continue;
        }
        const changed = Math.abs(Number(previous.expectedAmount) - Number(item.expectedAmount)) > 0.001;
        await tx.update(dailyFinanceCloseItems).set({ label: item.label, category: item.category, sourceCode: item.sourceCode, direction: item.direction, requiresActual: item.requiresActual, recordCount: item.recordCount, expectedAmount: item.expectedAmount, ...(changed ? { resolvedBy: null, resolvedAt: null, resolutionNotes: null } : {}), updatedAt: new Date() }).where(eq(dailyFinanceCloseItems.id, previous.id));
      }
      for (const item of current) if (!seen.has(item.itemKey) && Number(item.expectedAmount) !== 0) {
        await tx.update(dailyFinanceCloseItems).set({ expectedAmount: "0.00", recordCount: 0, resolvedBy: null, resolvedAt: null, resolutionNotes: null, updatedAt: new Date() }).where(eq(dailyFinanceCloseItems.id, item.id));
      }
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "finance.daily_close.refreshed", entityType: "daily_finance_close", entityId: closeId, afterData: { businessDate: close.businessDate, currentSourceCount: preview.length } });
    });
    return c.json({ message: "Expected totals refreshed. Existing counts, references, and notes were kept; any variance affected by changed totals must be reviewed again." });
  } catch (error) {
    if (error instanceof Error && error.message === "CLOSE_LOCKED") return c.json({ error: "This close is no longer open." }, 409);
    console.error("Daily finance close refresh failed", error);
    return c.json({ error: "Expected totals could not be refreshed." }, 503);
  }
});

app.patch("/admin/finance/daily-close/:id/items/:itemId", async (c) => {
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "payments.manage");
  if (!access.principal) return c.json({ error: "Sign in to update this reconciliation." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to reconcile daily finance." }, 403);
  const closeId = c.req.param("id"), itemId = c.req.param("itemId");
  if (!isUuid(closeId) || !isUuid(itemId)) return c.json({ error: "Invalid close item." }, 400);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || (body.actualAmount !== undefined && body.actualAmount !== null && body.actualAmount !== "" && (!Number.isFinite(Number(body.actualAmount)) || Number(body.actualAmount) < 0 || Number(body.actualAmount) > 999999999999 || Math.round(Number(body.actualAmount) * 100) !== Number(body.actualAmount) * 100)))
    return c.json({ error: "Enter a valid non-negative actual amount." }, 400);
  const externalReference = typeof body.externalReference === "string" ? body.externalReference.trim() : "";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const resolutionNotes = typeof body.resolutionNotes === "string" ? body.resolutionNotes.trim() : "";
  const resolveVariance = body.resolveVariance === true;
  if (externalReference.length > 180 || notes.length > 2000 || resolutionNotes.length > 1200) return c.json({ error: "Check the reference and note lengths." }, 400);
  try {
    const result = await access.db.transaction(async (tx) => {
      const [close] = await tx.select().from(dailyFinanceCloses).where(eq(dailyFinanceCloses.id, closeId)).for("update").limit(1);
      if (!close) return { error: "Daily close not found.", status: 404 as const };
      if (close.status !== "open") return { error: "This date is closed and its records are locked.", status: 409 as const };
      const [item] = await tx.select().from(dailyFinanceCloseItems).where(and(eq(dailyFinanceCloseItems.id, itemId), eq(dailyFinanceCloseItems.closeId, closeId))).for("update").limit(1);
      if (!item) return { error: "Reconciliation line not found.", status: 404 as const };
      const actualValue = body.actualAmount === undefined ? item.actualAmount === null ? null : Number(item.actualAmount) : body.actualAmount === null || body.actualAmount === "" ? null : Number(body.actualAmount);
      const variance = actualValue === null ? null : Math.round((actualValue - Number(item.expectedAmount)) * 100) / 100;
      const isMismatch = variance !== null && Math.abs(variance) > 0.01;
      if (resolveVariance && (!isMismatch || !resolutionNotes)) return { error: "Enter a reason for the difference before resolving it." , status: 400 as const };
      const [updated] = await tx.update(dailyFinanceCloseItems).set({
        actualAmount: actualValue === null ? null : actualValue.toFixed(2),
        externalReference: externalReference || null, notes: notes || null,
        resolutionNotes: resolveVariance ? resolutionNotes : null,
        resolvedBy: resolveVariance ? access.principal!.userId : null,
        resolvedAt: resolveVariance ? new Date() : null, updatedAt: new Date(),
      }).where(eq(dailyFinanceCloseItems.id, itemId)).returning();
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: resolveVariance ? "finance.daily_close.variance_resolved" : "finance.daily_close.item_updated", entityType: "daily_finance_close_item", entityId: itemId, beforeData: { actualAmount: item.actualAmount, externalReference: item.externalReference, notes: item.notes, resolutionNotes: item.resolutionNotes }, afterData: { actualAmount: updated.actualAmount, externalReference: updated.externalReference, notes: updated.notes, resolutionNotes: updated.resolutionNotes, variance } });
      return { item: dailyCloseItemView(updated) };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status);
    return c.json({ item: result.item, message: result.item.state === "resolved" ? "Difference documented and resolved." : result.item.state === "matched" ? "Line reconciled." : "Reconciliation entry saved." });
  } catch (error) {
    console.error("Daily finance close item update failed", error);
    return c.json({ error: "The reconciliation entry could not be saved." }, 503);
  }
});

app.post("/admin/finance/daily-close/:id/close", async (c) => {
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "payments.manage");
  if (!access.principal) return c.json({ error: "Sign in to close the business day." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to close daily finance." }, 403);
  const closeId = c.req.param("id");
  const body = await c.req.json().catch(() => null) as { closeNotes?: unknown } | null;
  const closeNotes = typeof body?.closeNotes === "string" ? body.closeNotes.trim() : "";
  if (!isUuid(closeId) || closeNotes.length > 3000) return c.json({ error: "Check the close record and notes." }, 400);
  try {
    const result = await access.db.transaction(async (tx) => {
      const [close] = await tx.select().from(dailyFinanceCloses).where(eq(dailyFinanceCloses.id, closeId)).for("update").limit(1);
      if (!close) return { error: "Daily close not found.", status: 404 as const };
      if (close.status === "closed") return { close, alreadyClosed: true as const };
      const rows = await tx.select().from(dailyFinanceCloseItems).where(eq(dailyFinanceCloseItems.closeId, closeId)).for("update");
      const pending = rows.filter((item) => item.requiresActual && item.actualAmount === null);
      const mismatched = rows.filter((item) => {
        if (!item.requiresActual || item.actualAmount === null) return false;
        const variance = Math.round((Number(item.actualAmount) - Number(item.expectedAmount)) * 100) / 100;
        return Math.abs(variance) > 0.01 && !(item.resolvedBy && item.resolvedAt && item.resolutionNotes?.trim());
      });
      if (pending.length || mismatched.length) return { error: `Resolve every line before closing. ${pending.length} actual amount${pending.length === 1 ? " is" : "s are"} missing and ${mismatched.length} difference${mismatched.length === 1 ? " remains" : "s remain"} unresolved.`, status: 409 as const };
      const now = new Date();
      const [updated] = await tx.update(dailyFinanceCloses).set({ status: "closed", closeNotes: closeNotes || null, closedBy: access.principal!.userId, closedAt: now, updatedAt: now }).where(eq(dailyFinanceCloses.id, closeId)).returning();
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "finance.daily_close.closed", entityType: "daily_finance_close", entityId: closeId, beforeData: { status: close.status }, afterData: { status: "closed", businessDate: close.businessDate, itemCount: rows.length, closeNotes: closeNotes || null } });
      return { close: updated, alreadyClosed: false as const };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status);
    return c.json({ close: result.close, message: result.alreadyClosed ? "This business day is already closed." : "Daily close completed. The reconciliation is now locked." });
  } catch (error) {
    console.error("Daily finance close finalization failed", error);
    return c.json({ error: "The business day could not be closed." }, 503);
  }
});

app.get("/admin/finance/analytics", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "payments.read");
  if (!access.principal) return c.json({ error: "Sign in to view financial analytics." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view financial analytics." }, 403);
  const requestedPeriod = c.req.query("period");
  const period = requestedPeriod === "daily" || requestedPeriod === "weekly" || requestedPeriod === "monthly" || requestedPeriod === "yearly" ? requestedPeriod : "daily";
  const parseDate = (value: string | undefined) => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? null : parsed;
  };
  if ((c.req.query("startDate") && !parseDate(c.req.query("startDate"))) || (c.req.query("endDate") && !parseDate(c.req.query("endDate")))) {
    return c.json({ error: "Choose valid start and end dates." }, 400);
  }
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const startOfPeriod = parseDate(c.req.query("startDate")) ?? new Date(today.getTime() - 29 * 86400000);
  const selectedEndDate = parseDate(c.req.query("endDate")) ?? today;
  if (selectedEndDate < startOfPeriod) return c.json({ error: "The end date must be on or after the start date." }, 400);
  if (selectedEndDate.getTime() - startOfPeriod.getTime() > 3660 * 86400000) return c.json({ error: "Choose a reporting range of ten years or less." }, 400);
  const endExclusive = new Date(selectedEndDate.getTime() + 86400000);
  try {
    const paymentsInRange = await access.db.select({
      currencyCode: payments.currencyCode, total: sql<string>`coalesce(sum(${payments.amount}), 0)::text`,
      count: sql<number>`count(*)::int`,
    }).from(payments).where(and(inArray(payments.status, ["successful", "partially_refunded", "refunded"]), gte(payments.receivedAt, startOfPeriod), lt(payments.receivedAt, endExclusive))).groupBy(payments.currencyCode);
    const serviceSalesInRange = await access.db.select({
      currencyCode: serviceSales.currencyCode, total: sql<string>`coalesce(sum(${serviceSales.totalAmount}), 0)::text`, count: sql<number>`count(*)::int`,
    }).from(serviceSales).where(and(eq(serviceSales.paymentStatus, "paid"), gte(serviceSales.paidAt, startOfPeriod), lt(serviceSales.paidAt, endExclusive))).groupBy(serviceSales.currencyCode);
    const refundsInRange = await access.db.select({
      currencyCode: refunds.currencyCode, total: sql<string>`coalesce(sum(${refunds.amount}), 0)::text`,
      count: sql<number>`count(*)::int`,
    }).from(refunds).where(and(eq(refunds.status, "succeeded"), gte(refunds.completedAt, startOfPeriod), lt(refunds.completedAt, endExclusive))).groupBy(refunds.currencyCode);
    const expensesInRange = await access.db.select({
      currencyCode: expenses.currencyCode, total: sql<string>`coalesce(sum(${expenses.amount}), 0)::text`,
      paid: sql<string>`coalesce(sum(${expenses.amount}) FILTER (WHERE ${expenses.paymentStatus} = 'paid'), 0)::text`,
      pending: sql<string>`coalesce(sum(${expenses.amount}) FILTER (WHERE ${expenses.paymentStatus} = 'pending'), 0)::text`,
    }).from(expenses).where(and(gte(expenses.expenseDate, startOfPeriod.toISOString().slice(0, 10)), lt(expenses.expenseDate, endExclusive.toISOString().slice(0, 10)))).groupBy(expenses.currencyCode);
    const bucketUnit = sql.raw(period === "daily" ? "'day'" : period === "weekly" ? "'week'" : period === "monthly" ? "'month'" : "'year'");
    const bucketFormat = sql.raw(period === "yearly" ? "'YYYY'" : "'YYYY-MM-DD'");
    const bucket = sql`date_trunc(${bucketUnit}, ${payments.receivedAt})`;
    const paymentTrend = await access.db.select({
      bucket: sql<string>`to_char(${bucket}, ${bucketFormat})`, currencyCode: payments.currencyCode,
      total: sql<string>`coalesce(sum(${payments.amount}), 0)::text`, count: sql<number>`count(*)::int`,
    }).from(payments).where(and(inArray(payments.status, ["successful", "partially_refunded", "refunded"]), gte(payments.receivedAt, startOfPeriod), lt(payments.receivedAt, endExclusive))).groupBy(bucket, payments.currencyCode).orderBy(bucket);
    const serviceBucket = sql`date_trunc(${bucketUnit}, ${serviceSales.paidAt})`;
    const serviceSalesTrend = await access.db.select({
      bucket: sql<string>`to_char(${serviceBucket}, ${bucketFormat})`, currencyCode: serviceSales.currencyCode,
      total: sql<string>`coalesce(sum(${serviceSales.totalAmount}), 0)::text`, count: sql<number>`count(*)::int`,
    }).from(serviceSales).where(and(eq(serviceSales.paymentStatus, "paid"), gte(serviceSales.paidAt, startOfPeriod), lt(serviceSales.paidAt, endExclusive))).groupBy(serviceBucket, serviceSales.currencyCode).orderBy(serviceBucket);
    const refundBucket = sql`date_trunc(${bucketUnit}, ${refunds.completedAt})`;
    const refundTrend = await access.db.select({
      bucket: sql<string>`to_char(${refundBucket}, ${bucketFormat})`, currencyCode: refunds.currencyCode,
      total: sql<string>`coalesce(sum(${refunds.amount}), 0)::text`, count: sql<number>`count(*)::int`,
    }).from(refunds).where(and(eq(refunds.status, "succeeded"), gte(refunds.completedAt, startOfPeriod), lt(refunds.completedAt, endExclusive))).groupBy(refundBucket, refunds.currencyCode).orderBy(refundBucket);
    const expenseBucket = sql`date_trunc(${bucketUnit}, ${expenses.expenseDate})`;
    const expenseTrend = await access.db.select({
      bucket: sql<string>`to_char(${expenseBucket}, ${bucketFormat})`, currencyCode: expenses.currencyCode,
      total: sql<string>`coalesce(sum(${expenses.amount}), 0)::text`, count: sql<number>`count(*)::int`,
    }).from(expenses).where(and(gte(expenses.expenseDate, startOfPeriod.toISOString().slice(0, 10)), lt(expenses.expenseDate, endExclusive.toISOString().slice(0, 10)))).groupBy(expenseBucket, expenses.currencyCode).orderBy(expenseBucket);
    const [openRefunds] = await access.db.select({ count: sql<number>`count(*)::int` }).from(refunds).where(eq(refunds.status, "pending"));
    const [failedPayments] = await access.db.select({ count: sql<number>`count(*)::int` }).from(payments).where(and(eq(payments.status, "failed"), gte(payments.createdAt, startOfPeriod), lt(payments.createdAt, endExclusive)));
    const currencies = [...new Set([...paymentsInRange, ...serviceSalesInRange, ...refundsInRange, ...expensesInRange].map((row) => row.currencyCode.trim()))];
    const summary = currencies.map((currencyCode) => {
      const gross = Number(paymentsInRange.find((row) => row.currencyCode.trim() === currencyCode)?.total ?? 0) + Number(serviceSalesInRange.find((row) => row.currencyCode.trim() === currencyCode)?.total ?? 0);
      const paymentCount = Number(paymentsInRange.find((row) => row.currencyCode.trim() === currencyCode)?.count ?? 0) + Number(serviceSalesInRange.find((row) => row.currencyCode.trim() === currencyCode)?.count ?? 0);
      const refunded = Number(refundsInRange.find((row) => row.currencyCode.trim() === currencyCode)?.total ?? 0);
      const refundsCount = Number(refundsInRange.find((row) => row.currencyCode.trim() === currencyCode)?.count ?? 0);
      const expense = expensesInRange.find((row) => row.currencyCode.trim() === currencyCode);
      const totalExpenses = Number(expense?.total ?? 0);
      return { currencyCode, grossRevenue: gross.toFixed(2), refunds: refunded.toFixed(2), netRevenue: (gross - refunded).toFixed(2), expenses: totalExpenses.toFixed(2), paidExpenses: Number(expense?.paid ?? 0).toFixed(2), pendingExpenses: Number(expense?.pending ?? 0).toFixed(2), netAfterExpenses: (gross - refunded - totalExpenses).toFixed(2), successfulPayments: paymentCount, completedRefunds: refundsCount, averagePayment: paymentCount ? (gross / paymentCount).toFixed(2) : "0.00" };
    });
    const trendMap = new Map<string, { bucket: string; currencyCode: string; gross: number; refunds: number; expenses: number; payments: number; refundCount: number; expenseCount: number }>();
    for (const row of paymentTrend) {
      const currencyCode = row.currencyCode.trim(); const key = `${row.bucket}:${currencyCode}`;
      trendMap.set(key, { bucket: row.bucket, currencyCode, gross: Number(row.total), refunds: 0, expenses: 0, payments: Number(row.count), refundCount: 0, expenseCount: 0 });
    }
    for (const row of serviceSalesTrend) {
      const currencyCode = row.currencyCode.trim(); const key = `${row.bucket}:${currencyCode}`;
      const point = trendMap.get(key) ?? { bucket: row.bucket, currencyCode, gross: 0, refunds: 0, expenses: 0, payments: 0, refundCount: 0, expenseCount: 0 };
      point.gross += Number(row.total); point.payments += Number(row.count); trendMap.set(key, point);
    }
    for (const row of refundTrend) {
      const currencyCode = row.currencyCode.trim(); const key = `${row.bucket}:${currencyCode}`;
      const point = trendMap.get(key) ?? { bucket: row.bucket, currencyCode, gross: 0, refunds: 0, expenses: 0, payments: 0, refundCount: 0, expenseCount: 0 };
      point.refunds = Number(row.total); point.refundCount = Number(row.count); trendMap.set(key, point);
    }
    for (const row of expenseTrend) {
      const currencyCode = row.currencyCode.trim(); const key = `${row.bucket}:${currencyCode}`;
      const point = trendMap.get(key) ?? { bucket: row.bucket, currencyCode, gross: 0, refunds: 0, expenses: 0, payments: 0, refundCount: 0, expenseCount: 0 };
      point.expenses = Number(row.total); point.expenseCount = Number(row.count); trendMap.set(key, point);
    }
    return c.json({ period, startDate: startOfPeriod.toISOString().slice(0, 10), endDate: selectedEndDate.toISOString().slice(0, 10), summary, trend: [...trendMap.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)), pendingRefunds: openRefunds?.count ?? 0, failedPayments: failedPayments?.count ?? 0 });
  } catch (error) {
    console.error("Finance analytics load failed", error);
    return c.json({ error: "Financial analytics are temporarily unavailable." }, 503);
  }
});

app.get("/admin/finance/transactions", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "payments.read");
  if (!access.principal) return c.json({ error: "Sign in to view financial transactions." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view financial transactions." }, 403);
  const page = Math.max(1, Math.min(100000, Number.parseInt(c.req.query("page") ?? "1", 10) || 1));
  const limit = 50;
  const status = c.req.query("status")?.trim();
  const search = c.req.query("search")?.trim().slice(0, 100);
  const recordType = c.req.query("recordType")?.trim() ?? "all";
  const startDate = c.req.query("startDate")?.trim() ?? "";
  const endDate = c.req.query("endDate")?.trim() ?? "";
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (! ["all","bookings","services","expenses","refunds"].includes(recordType) || (startDate && !validDate(startDate)) || (endDate && !validDate(endDate)) || (startDate && endDate && startDate > endDate)) return c.json({ error: "Choose a valid financial record type and date range." }, 400);
  try {
    const conditions = [
      ...(recordType === "services" || recordType === "expenses" ? [sql`false`] : recordType === "refunds" ? [eq(paymentTransactions.transactionType, "refund")] : recordType === "bookings" ? [sql`${paymentTransactions.transactionType} <> 'refund'`] : []),
      ...(status && status !== "all" ? [eq(paymentTransactions.status, status)] : []),
      ...(startDate ? [gte(paymentTransactions.createdAt, new Date(`${startDate}T00:00:00Z`))] : []),
      ...(endDate ? [lt(paymentTransactions.createdAt, new Date(new Date(`${endDate}T00:00:00Z`).getTime() + 86400000))] : []),
      ...(search ? [or(sql`${paymentTransactions.providerTransactionReference} ILIKE ${`%${search}%`}`, sql`${payments.paymentReference} ILIKE ${`%${search}%`}`, sql`${bookingGroups.bookingReference} ILIKE ${`%${search}%`}`, sql`${bookings.bookingReference} ILIKE ${`%${search}%`}`, sql`${bookings.guestName} ILIKE ${`%${search}%`}`)!] : []),
    ];
    const where = conditions.length ? and(...conditions) : undefined;
    const rows = await access.db.select({ id: paymentTransactions.id, type: paymentTransactions.transactionType, status: paymentTransactions.status,
      transactionReference: paymentTransactions.providerTransactionReference, createdAt: paymentTransactions.createdAt, processedAt: paymentTransactions.processedAt,
      amount: paymentTransactions.amount, currencyCode: paymentTransactions.currencyCode, paymentReference: payments.paymentReference,
      providerCode: payments.providerCode, paymentStatus: payments.status, bookingReference: sql<string>`COALESCE(${bookingGroups.bookingReference}, ${bookings.bookingReference})`,
      guestName: bookings.guestName, refundReference: refunds.refundReference,
    }).from(paymentTransactions).innerJoin(payments, eq(paymentTransactions.paymentId, payments.id))
      .leftJoin(bookings, eq(payments.bookingId, bookings.id)).leftJoin(bookingGroups, eq(payments.bookingGroupId, bookingGroups.id))
      .leftJoin(refunds, eq(paymentTransactions.refundId, refunds.id)).where(where)
      .orderBy(sql`${paymentTransactions.createdAt} DESC`).limit((page - 1) * limit + limit);
    const [total] = await access.db.select({ count: sql<number>`count(*)::int` }).from(paymentTransactions).innerJoin(payments, eq(paymentTransactions.paymentId, payments.id))
      .leftJoin(bookings, eq(payments.bookingId, bookings.id)).leftJoin(bookingGroups, eq(payments.bookingGroupId, bookingGroups.id)).where(where);
    const serviceConditions = [
      ...(recordType === "bookings" || recordType === "expenses" || recordType === "refunds" ? [sql`false`] : []),
      ...(status === "succeeded" ? [eq(serviceSales.paymentStatus, "paid")] : status === "pending" ? [eq(serviceSales.paymentStatus, "unpaid")] : status && status !== "all" ? [sql`false`] : []),
      ...(startDate ? [gte(serviceSales.createdAt, new Date(`${startDate}T00:00:00Z`))] : []),
      ...(endDate ? [lt(serviceSales.createdAt, new Date(new Date(`${endDate}T00:00:00Z`).getTime() + 86400000))] : []),
      ...(search ? [or(sql`${serviceSales.description} ILIKE ${`%${search}%`}`, sql`${serviceSales.department} ILIKE ${`%${search}%`}`, sql`${serviceSales.guestName} ILIKE ${`%${search}%`}`, sql`${serviceSales.roomNumber} ILIKE ${`%${search}%`}`, sql`${bookings.bookingReference} ILIKE ${`%${search}%`}`)!] : []),
    ];
    const serviceWhere = serviceConditions.length ? and(...serviceConditions) : undefined;
    const serviceRows = await access.db.select({ id: serviceSales.id, department: serviceSales.department, description: serviceSales.description,
      status: serviceSales.paymentStatus, transactionReference: serviceSales.roomNumber, createdAt: serviceSales.createdAt, processedAt: serviceSales.paidAt,
      amount: serviceSales.totalAmount, currencyCode: serviceSales.currencyCode, paymentReference: serviceSales.id,
      providerCode: serviceSales.paymentMethod, bookingReference: bookings.bookingReference, guestName: serviceSales.guestName,
    }).from(serviceSales).leftJoin(guestFolios, eq(serviceSales.folioId, guestFolios.id)).leftJoin(bookings, eq(guestFolios.bookingId, bookings.id))
      .where(serviceWhere).orderBy(sql`${serviceSales.createdAt} DESC`).limit((page - 1) * limit + limit);
    const [serviceTotal] = await access.db.select({ count: sql<number>`count(*)::int` }).from(serviceSales)
      .leftJoin(guestFolios, eq(serviceSales.folioId, guestFolios.id)).leftJoin(bookings, eq(guestFolios.bookingId, bookings.id)).where(serviceWhere);
    const serviceLedgerRows = serviceRows.map((row) => ({ id: row.id, type: `service · ${row.department} · ${row.description}`, status: row.status === "paid" ? "succeeded" : "pending",
      transactionReference: row.transactionReference ? `Room ${row.transactionReference}` : null, createdAt: row.createdAt, processedAt: row.processedAt,
      amount: row.amount, currencyCode: row.currencyCode, paymentReference: `POS-${row.id.slice(0, 12).toUpperCase()}`,
      providerCode: row.providerCode ? `Service · ${row.providerCode}` : "Service bill · awaiting payment", paymentStatus: row.status === "paid" ? "successful" : "pending",
      bookingReference: row.bookingReference, guestName: row.guestName, refundReference: null, direction: "inflow" }));
    const expenseConditions = [
      ...(recordType === "bookings" || recordType === "services" || recordType === "refunds" ? [sql`false`] : []),
      ...(status === "succeeded" ? [eq(expenses.paymentStatus, "paid")] : status === "pending" ? [eq(expenses.paymentStatus, "pending")] : status && status !== "all" ? [sql`false`] : []),
      ...(startDate ? [gte(expenses.expenseDate, startDate)] : []), ...(endDate ? [lte(expenses.expenseDate, endDate)] : []),
      ...(search ? [or(sql`${expenses.description} ILIKE ${`%${search}%`}`, sql`${expenses.vendor} ILIKE ${`%${search}%`}`, sql`${expenses.reference} ILIKE ${`%${search}%`}`)!] : []),
    ];
    const expenseWhere = and(...expenseConditions);
    const expenseRows = await access.db.select({ id: expenses.id, category: expenses.category, description: expenses.description, status: expenses.paymentStatus,
      expenseDate: expenses.expenseDate, createdAt: expenses.createdAt, paidAt: expenses.paidAt, amount: expenses.amount, currencyCode: expenses.currencyCode,
      reference: expenses.reference, vendor: expenses.vendor, paymentMethod: expenses.paymentMethod,
    }).from(expenses).where(expenseWhere).orderBy(sql`${expenses.expenseDate} DESC`, sql`${expenses.createdAt} DESC`).limit((page - 1) * limit + limit);
    const [expenseTotal] = await access.db.select({ count: sql<number>`count(*)::int` }).from(expenses).where(expenseWhere);
    const expenseLedgerRows = expenseRows.map((row) => ({ id: `expense:${row.id}`, type: `expense · ${row.category.replaceAll("_", " ")} · ${row.description}`, status: row.status === "paid" ? "succeeded" : "pending",
      transactionReference: row.reference, createdAt: new Date(`${row.expenseDate}T12:00:00+01:00`).toISOString(), processedAt: row.paidAt,
      amount: row.amount, currencyCode: row.currencyCode, paymentReference: `EXP-${row.id.slice(0, 12).toUpperCase()}`,
      providerCode: row.paymentMethod ? `Expense · ${row.paymentMethod}` : "Expense · payment pending", paymentStatus: row.status,
      bookingReference: null, guestName: row.vendor, refundReference: null, direction: "outflow" }));
    const offset = (page - 1) * limit;
    const transactions = [...rows.map((row) => ({ ...row, direction: row.type === "refund" ? "outflow" as const : "inflow" as const })), ...serviceLedgerRows, ...expenseLedgerRows].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(offset, offset + limit);
    return c.json({ transactions, page, pageSize: limit, total: (total?.count ?? 0) + (serviceTotal?.count ?? 0) + (expenseTotal?.count ?? 0) });
  } catch (error) {
    console.error("Financial transactions load failed", error);
    return c.json({ error: "Financial transactions are temporarily unavailable." }, 503);
  }
});

app.get("/admin/finance/audit", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "payments.read");
  if (!access.principal) return c.json({ error: "Sign in to view the activity audit." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view the activity audit." }, 403);
  const page = Math.max(1, Math.min(100000, Number.parseInt(c.req.query("page") ?? "1", 10) || 1));
  const limit = 50;
  const search = c.req.query("search")?.trim().slice(0, 100);
  const action = c.req.query("action")?.trim().slice(0, 100);
  const moduleFilter = c.req.query("module")?.trim() ?? "all";
  const actorId = c.req.query("actorId")?.trim() ?? "";
  const startDate = c.req.query("startDate")?.trim() ?? "";
  const endDate = c.req.query("endDate")?.trim() ?? "";
  const modules = ["all","bookings","services","staff","expenses","payments","operations"];
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!modules.includes(moduleFilter) || (actorId && !isUuid(actorId)) || (startDate && !validDate(startDate)) || (endDate && !validDate(endDate)) || (startDate && endDate && startDate > endDate)) return c.json({ error: "Choose valid activity filters and dates." }, 400);
  try {
    const moduleConditions = moduleFilter === "bookings" ? [or(inArray(auditLogs.entityType, ["booking","booking_group","booking_room","booking_guest","booking_cancellation","guest_folio","folio_invoice"]), sql`${auditLogs.action} ILIKE 'booking.%'`)!]
      : moduleFilter === "services" ? [or(inArray(auditLogs.entityType, ["service_sale","service_sales","service_order","service_orders","service_catalog_item","service_stock_movement","service_stock"]), sql`${auditLogs.action} ILIKE 'service_%'`)!]
      : moduleFilter === "staff" ? [or(inArray(auditLogs.entityType, ["staff_account","staff_session","role"]), sql`${auditLogs.action} ILIKE 'staff.account.%'`, sql`${auditLogs.action} ILIKE 'staff.session.%'`, sql`${auditLogs.action} ILIKE 'staff.invitation.%'`, sql`${auditLogs.action} ILIKE 'staff.role.%'`)!]
      : moduleFilter === "expenses" ? [or(inArray(auditLogs.entityType, ["expense","expenses"]), sql`${auditLogs.action} ILIKE 'finance.expense.%'`)!]
      : moduleFilter === "payments" ? [or(inArray(auditLogs.entityType, ["payment","refund","payment_gateway"]), sql`${auditLogs.action} ILIKE 'refund.%'`, sql`${auditLogs.action} ILIKE 'payment_%'`)!]
      : moduleFilter === "operations" ? [inArray(auditLogs.entityType, ["room","room_type","housekeeping_task","maintenance_request","hotel_profile","hotel_media"])] : [];
    const conditions = [
      ...moduleConditions,
      ...(actorId ? [eq(auditLogs.actorUserId, actorId)] : []),
      ...(startDate ? [gte(auditLogs.createdAt, new Date(`${startDate}T00:00:00Z`))] : []),
      ...(endDate ? [lt(auditLogs.createdAt, new Date(new Date(`${endDate}T00:00:00Z`).getTime() + 86400000))] : []),
      ...(action ? [sql`${auditLogs.action} ILIKE ${`%${action}%`}`] : []),
      ...(search ? [or(sql`${auditLogs.action} ILIKE ${`%${search}%`}`, sql`${auditLogs.entityType} ILIKE ${`%${search}%`}`, sql`${staff.firstName} ILIKE ${`%${search}%`}`, sql`${staff.lastName} ILIKE ${`%${search}%`}`, sql`${users.email} ILIKE ${`%${search}%`}`)!] : []),
    ];
    const where = conditions.length ? and(...conditions) : undefined;
    const rows = await access.db.select({ id: auditLogs.id, action: auditLogs.action, entityType: auditLogs.entityType, entityId: auditLogs.entityId,
      beforeData: auditLogs.beforeData, afterData: auditLogs.afterData, requestId: auditLogs.requestId, ipAddress: auditLogs.ipAddress, createdAt: auditLogs.createdAt,
      actorName: sql<string>`NULLIF(concat_ws(' ', ${staff.firstName}, ${staff.lastName}), '')`, actorEmail: users.email,
    }).from(auditLogs).leftJoin(users, eq(auditLogs.actorUserId, users.id)).leftJoin(staff, eq(staff.userId, users.id)).where(where)
      .orderBy(sql`${auditLogs.createdAt} DESC`).limit(limit).offset((page - 1) * limit);
    const [total] = await access.db.select({ count: sql<number>`count(*)::int` }).from(auditLogs).leftJoin(users, eq(auditLogs.actorUserId, users.id)).leftJoin(staff, eq(staff.userId, users.id)).where(where);
    const staffOptions = await access.db.select({ id: users.id, firstName: staff.firstName, lastName: staff.lastName, email: users.email }).from(staff).innerJoin(users, eq(users.id, staff.userId)).orderBy(staff.firstName, staff.lastName).limit(500);
    const redact = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(redact);
      if (!value || typeof value !== "object") return value;
      return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) =>
        [key, /password|secret|credential|ciphertext|nonce|account(number)?|token|authorization|api.?key/i.test(key) ? "[REDACTED]" : redact(item)]));
    };
    return c.json({ activities: rows.map((row) => ({ ...row, beforeData: redact(row.beforeData), afterData: redact(row.afterData) })), staff: staffOptions, page, pageSize: limit, total: total?.count ?? 0 });
  } catch (error) {
    console.error("Activity audit load failed", error);
    return c.json({ error: "Activity audit records are temporarily unavailable." }, 503);
  }
});

app.get("/admin/refunds/:id/details", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "payments.manage");
  if (!access.principal) return c.json({ error: "Sign in to view refund payout details." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view refund payout details." }, 403);
  try {
    const [refund] = await access.db.select({ id: refunds.id, requestMetadata: paymentTransactions.requestMetadata, providerCode: payments.providerCode })
      .from(refunds).innerJoin(payments, eq(refunds.paymentId, payments.id))
      .innerJoin(paymentTransactions, and(eq(paymentTransactions.refundId, refunds.id), eq(paymentTransactions.transactionType, "refund")))
      .where(eq(refunds.id, c.req.param("id"))).limit(1);
    if (!refund) return c.json({ error: "Refund record not found." }, 404);
    const encrypted = refund.requestMetadata.manualRefundPayout as { ciphertext?: unknown; nonce?: unknown } | undefined;
    if (typeof encrypted?.ciphertext !== "string" || typeof encrypted.nonce !== "string") return c.json({ error: "Payout details are not available for this refund." }, 404);
    const details = JSON.parse(await decryptGatewayCredential(encrypted.ciphertext, encrypted.nonce, c.env.PAYMENT_CONFIG_KEK)) as Record<string, string>;
    await access.db.insert(auditLogs).values({ actorUserId: access.principal.userId, action: "refund.payout_details_viewed", entityType: "refund", entityId: refund.id, afterData: { providerCode: refund.providerCode } });
    return c.json({ details });
  } catch (error) {
    console.error("Refund payout details could not be retrieved", error);
    return c.json({ error: "Secure refund payout details are temporarily unavailable." }, 503);
  }
});

app.post("/admin/payments/:id/refunds", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "payments.manage");
  if (!access.principal) return c.json({ error: "Sign in to initiate a refund." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage refunds." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const amount = Number(body?.amount);
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  const idempotencyKey = typeof body?.idempotencyKey === "string" ? body.idempotencyKey : "";
  const refundDetails = {
    guestName: typeof body?.guestName === "string" ? body.guestName.trim() : "",
    guestPhone: typeof body?.guestPhone === "string" ? body.guestPhone.trim() : "",
    guestEmail: typeof body?.guestEmail === "string" ? body.guestEmail.trim().toLowerCase() : "",
    bankName: typeof body?.bankName === "string" ? body.bankName.trim() : "",
    accountName: typeof body?.accountName === "string" ? body.accountName.trim() : "",
    accountNumber: typeof body?.accountNumber === "string" ? body.accountNumber.replace(/\s+/g, "") : "",
  };
  if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100 || !reason || reason.length > 500 || !/^[\w-]{12,180}$/.test(idempotencyKey)) {
    return c.json({ error: "Enter a valid refund amount, reason and request reference." }, 400);
  }
  if (refundDetails.guestName.length < 2 || refundDetails.guestName.length > 160
    || !/^[+\d()\-\s]{7,32}$/.test(refundDetails.guestPhone)
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(refundDetails.guestEmail) || refundDetails.guestEmail.length > 254
    || refundDetails.bankName.length < 2 || refundDetails.bankName.length > 120
    || refundDetails.accountName.length < 2 || refundDetails.accountName.length > 160
    || !/^\d{6,20}$/.test(refundDetails.accountNumber)) {
    return c.json({ error: "Enter the guest’s valid name, phone, email and complete bank account details." }, 400);
  }
  let refundDetailsEncrypted: Awaited<ReturnType<typeof encryptGatewayCredential>>;
  try {
    refundDetailsEncrypted = await encryptGatewayCredential(JSON.stringify(refundDetails), c.env.PAYMENT_CONFIG_KEK);
  } catch (error) {
    console.error("Refund detail encryption is unavailable", error);
    return c.json({ error: "Secure refund detail storage is not configured." }, 503);
  }
  const paymentId = c.req.param("id");
  let refundContext: { id: string; reference: string } | null = null;
  try {
    const existing = await access.db.select({ id: refunds.id, refundReference: refunds.refundReference, status: refunds.status }).from(refunds).where(eq(refunds.idempotencyKey, idempotencyKey)).limit(1);
    if (existing[0]) return c.json({ refund: existing[0], message: "This refund request was already recorded." }, 200);
    refundContext = await access.db.transaction(async (tx) => {
      const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for("update").limit(1);
      if (!payment) throw Object.assign(new Error("Payment record not found."), { httpStatus: 404 });
      if (!payment.providerCode || !["paystack", "flutterwave", "globalpay", "monnify"].includes(payment.providerCode)) throw Object.assign(new Error("This payment source does not support recorded refunds."), { httpStatus: 409 });
      if (!["successful", "partially_refunded"].includes(payment.status)) throw Object.assign(new Error("Only a successful or partially refunded payment can be refunded."), { httpStatus: 409 });
      const [sum] = await tx.select({ amount: sql<string>`COALESCE(SUM(${refunds.amount}), 0)` }).from(refunds).where(and(eq(refunds.paymentId, payment.id), sql`${refunds.status} <> 'failed'`));
      const balance = Math.round((Number(payment.amount) - Number(sum?.amount ?? 0)) * 100) / 100;
      if (amount > balance + 0.001) throw Object.assign(new Error(`Refund amount exceeds the remaining refundable balance of ${payment.currencyCode.trim()} ${balance.toFixed(2)}.`), { httpStatus: 409 });
      const reference = `REF-${crypto.randomUUID().replaceAll("-", "").slice(0, 24).toUpperCase()}`;
      const [refund] = await tx.insert(refunds).values({ paymentId: payment.id, refundReference: reference, idempotencyKey, amount: amount.toFixed(2), currencyCode: payment.currencyCode.trim(), reason, status: "pending", initiatedBy: access.principal!.userId }).returning({ id: refunds.id, refundReference: refunds.refundReference });
      const transactionIdempotencyKey = `refund-${idempotencyKey}`.slice(0, 180);
      await tx.insert(paymentTransactions).values({ paymentId: payment.id, refundId: refund.id, gatewayConfigId: payment.gatewayConfigId, transactionType: "refund", status: "pending", idempotencyKey: transactionIdempotencyKey, amount: amount.toFixed(2), currencyCode: payment.currencyCode, requestMetadata: { reason, refundReference: reference, manualRefundPayout: refundDetailsEncrypted } });
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: "refund.manual_requested", entityType: "refund", entityId: refund.id, afterData: { paymentId: payment.id, amount: amount.toFixed(2), currencyCode: payment.currencyCode.trim(), providerCode: payment.providerCode } });
      return { id: refund.id, reference };
    });
  } catch (error) {
    const status = Number((error as { httpStatus?: unknown }).httpStatus ?? 503);
    if (status === 503) console.error("Refund reservation failed", error);
    return c.json({ error: error instanceof Error ? error.message : "Refund could not be started." }, status as 400 | 404 | 409 | 503);
  }

  return c.json({ refund: { id: refundContext.id, refundReference: refundContext.reference, status: "pending" }, manual: true, message: "Refund request recorded as pending. The manager must send the bank transfer separately, then staff can record the verified outcome here." }, 201);
});

app.post("/admin/refunds/:id/refresh", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "payments.manage");
  if (!access.principal) return c.json({ error: "Sign in to refresh a refund." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage refunds." }, 403);
  return c.json({ error: "Refunds are reconciled manually. The manager sends the transfer outside this platform; staff then use Record Outcome." }, 409);
});

app.post("/admin/refunds/:id/manual-outcome", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const access = await staffAccess(c, "payments.manage");
  if (!access.principal) return c.json({ error: "Sign in to update a manual refund." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to manage refunds." }, 403);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const status = body?.status === "succeeded" ? "succeeded" : body?.status === "failed" ? "failed" : "";
  const transferReference = typeof body?.transferReference === "string" ? body.transferReference.trim() : "";
  if (!status || status === "succeeded" && !transferReference) return c.json({ error: "Choose a final outcome and enter the bank transfer reference when completed." }, 400);
  try {
    const result = await access.db.transaction(async (tx) => {
      const [refund] = await tx.select({ id: refunds.id, status: refunds.status, paymentId: refunds.paymentId, providerCode: payments.providerCode })
        .from(refunds).innerJoin(payments, eq(refunds.paymentId, payments.id)).where(eq(refunds.id, c.req.param("id"))).for("update").limit(1);
      if (!refund) return { error: "Refund record not found.", status: 404 };
      if (!refund.providerCode || !["paystack", "flutterwave", "globalpay", "monnify"].includes(refund.providerCode)) return { error: "This refund provider is not supported for manual reconciliation.", status: 409 };
      if (refund.status !== "pending") return { error: "Only a pending manual refund can be updated.", status: 409 };
      const now = new Date();
      const [updated] = await tx.update(refunds).set({ status, providerReference: transferReference || null, completedAt: now }).where(eq(refunds.id, refund.id)).returning({ id: refunds.id, refundReference: refunds.refundReference });
      await tx.update(paymentTransactions).set({ status, providerTransactionReference: transferReference || null, processedAt: now, responseMetadata: { recordedManually: true, updatedBy: access.principal!.userId } }).where(eq(paymentTransactions.refundId, refund.id));
      await tx.insert(auditLogs).values({ actorUserId: access.principal!.userId, action: `refund.manual_${status}`, entityType: "refund", entityId: refund.id, afterData: { providerCode: refund.providerCode, status, transferReference: transferReference || null } });
      return { refund: updated, status };
    });
    if ("error" in result) return c.json({ error: result.error }, result.status as 404 | 409);
    return c.json({ refund: result.refund, message: result.status === "succeeded" ? "Refund outcome recorded as completed." : "Refund outcome recorded as failed." });
  } catch (error) {
    console.error("Manual refund update failed", error);
    return c.json({ error: "Manual refund status could not be saved." }, 503);
  }
});

app.post("/admin/bookings/:id/check-in", async (c) => {
  const access = await staffAccess(c, "bookings.check_in");
  if (!access.principal) return c.json({ error: "Sign in to check in a guest." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to check guests in." }, 403);
  const bookingId = c.req.param("id");
  try {
    const result = await access.db.transaction(async (tx) => {
      const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for("update").limit(1);
      if (!booking) return { error: "Reservation not found.", status: 404 };
      if (booking.status !== "confirmed") return { error: "Only a confirmed reservation can be checked in.", status: 409 };
      const [updated] = await tx.update(bookings).set({ status: "checked_in", checkedInAt: new Date(), updatedAt: new Date() }).where(eq(bookings.id, bookingId)).returning();
      await tx.update(bookingRooms).set({ allocationStatus: "checked_in" }).where(and(eq(bookingRooms.bookingId, bookingId), eq(bookingRooms.allocationStatus, "confirmed")));
      await tx.insert(bookingStatusHistory).values({ bookingId, oldStatus: booking.status, newStatus: "checked_in", changedBy: access.principal!.userId, reason: "Guest checked in at the front desk" });
      return { booking: updated };
    });
    return "error" in result ? c.json({ error: result.error }, result.status as 404 | 409) : c.json({ booking: result.booking });
  } catch (error) {
    console.error("Guest check-in failed", error);
    return c.json({ error: "Guest check-in could not be saved." }, 503);
  }
});

app.post("/admin/bookings/:id/check-out", async (c) => {
  const access = await staffAccess(c, "bookings.check_in");
  if (!access.principal) return c.json({ error: "Sign in to check out a guest." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to check guests out." }, 403);
  const bookingId = c.req.param("id");
  try {
    const result = await access.db.transaction(async (tx) => {
      const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for("update").limit(1);
      if (!booking) return { error: "Reservation not found.", status: 404 };
      if (booking.status !== "checked_in") return { error: "Only an occupied reservation can be checked out.", status: 409 };
      const now = new Date();
      const allocationRows = await tx.select({ roomId: bookingRooms.roomId }).from(bookingRooms).where(eq(bookingRooms.bookingId, bookingId));
      await tx.update(bookings).set({ status: "checked_out", checkedOutAt: now, updatedAt: now }).where(eq(bookings.id, bookingId));
      await tx.update(bookingRooms).set({ allocationStatus: "released", releasedAt: now }).where(eq(bookingRooms.bookingId, bookingId));
      for (const allocation of allocationRows) {
        const [room] = await tx.select({ housekeepingStatus: rooms.housekeepingStatus }).from(rooms).where(eq(rooms.id, allocation.roomId)).limit(1);
        if (room?.housekeepingStatus !== "dirty") {
          await tx.update(rooms).set({ housekeepingStatus: "dirty", updatedAt: now }).where(eq(rooms.id, allocation.roomId));
          await tx.insert(roomStatusHistory).values({ roomId: allocation.roomId, statusDomain: "housekeeping", oldStatus: room?.housekeepingStatus, newStatus: "dirty", reason: "Guest checked out; room needs cleaning", changedBy: access.principal!.userId });
        }
      }
      await tx.insert(bookingStatusHistory).values({ bookingId, oldStatus: booking.status, newStatus: "checked_out", changedBy: access.principal!.userId, reason: "Guest checked out at the front desk" });
      return { ok: true };
    });
    return "error" in result ? c.json({ error: result.error }, result.status as 404 | 409) : c.json(result);
  } catch (error) {
    console.error("Guest check-out failed", error);
    return c.json({ error: "Guest check-out could not be saved." }, 503);
  }
});

async function addPublicShareMetadata(response: Response, request: Request, env: Env) {
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) return response;
  try {
    const url = new URL(request.url);
    if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) return response;
    const db = getDb(env.HYPERDRIVE.connectionString);
    const [profile] = await db.select({ name: hotelProfile.name, description: hotelProfile.description, logoUrl: hotelProfile.logoUrl }).from(hotelProfile).where(eq(hotelProfile.id, 1)).limit(1);
    const title = profile?.name ? `${profile.name} — Auchi, Nigeria` : "Regal Empire Luxury Hotel — Auchi, Nigeria";
    const description = (profile?.description?.trim() || "A sanctuary of bespoke luxury in Auchi, Edo State.").slice(0, 300);
    const rawLogo = profile?.logoUrl?.trim() || "https://regalempireluxuryhotel.com/wp-content/uploads/2026/05/regalempirelogo_nobg-255x255.webp";
    const imageUrl = rawLogo.startsWith("/") ? new URL(rawLogo, url.origin).toString() : rawLogo;
    const escapeAttribute = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const canonicalUrl = `${url.origin}${url.pathname}`;
    const metadata = [
      `<meta name="description" content="${escapeAttribute(description)}" />`,
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="${escapeAttribute(profile?.name || "Regal Empire Luxury Hotel")}" />`,
      `<meta property="og:title" content="${escapeAttribute(title)}" />`,
      `<meta property="og:description" content="${escapeAttribute(description)}" />`,
      `<meta property="og:url" content="${escapeAttribute(canonicalUrl)}" />`,
      `<meta property="og:image" content="${escapeAttribute(imageUrl)}" />`,
      `<meta property="og:image:alt" content="${escapeAttribute(profile?.name || "Regal Empire Luxury Hotel")} logo" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:title" content="${escapeAttribute(title)}" />`,
      `<meta name="twitter:description" content="${escapeAttribute(description)}" />`,
      `<meta name="twitter:image" content="${escapeAttribute(imageUrl)}" />`,
      `<link rel="image_src" href="${escapeAttribute(imageUrl)}" />`,
      `<link rel="canonical" href="${escapeAttribute(canonicalUrl)}" />`,
    ].join("\n    ");
    let html = await response.text();
    html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeAttribute(title)}</title>`)
      .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?\s*>/i, `<meta name="description" content="${escapeAttribute(description)}" />`)
      .replace(/<meta\s+(?:property="og:[^"]+"|name="twitter:[^"]+"|name="description")\s+content="[^"]*"\s*\/?\s*>/gi, "")
      .replace(/<link\s+rel="(?:image_src|canonical)"\s+href="[^"]*"\s*\/?\s*>/gi, "")
      .replace(/<\/head>/i, `    ${metadata}\n  </head>`);
    const headers = new Headers(response.headers);
    headers.delete("content-length"); headers.delete("content-encoding"); headers.delete("etag");
    headers.set("cache-control", "public, max-age=0, must-revalidate");
    return new Response(html, { status: response.status, statusText: response.statusText, headers });
  } catch (error) {
    console.error("Public share metadata could not be loaded", error);
    return response;
  }
}

export default {
  fetch(request: Request, env: Env, executionContext: ExecutionContext) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Not found", { status: 404 });
      return env.ASSETS.fetch(request).then((response) => {
        if (request.method === "HEAD" || !response.headers.get("content-type")?.toLowerCase().includes("text/html")) return response;
        return addPublicShareMetadata(response, request, env);
      });
    }
    return app.fetch(request, env, executionContext);
  },
};



