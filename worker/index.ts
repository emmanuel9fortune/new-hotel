import { Hono, type Context } from "hono";
import { and, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { getDb } from "./db/client";
import {
  auditLogs, authSessions, bookingFinancials, bookingGuests, bookingPriceLines, bookingStatusHistory, bookings,
  bookingGroups, bookingRooms, guests, paymentGatewayConfigs, paymentTransactions, payments, permissions, ratePlans, rolePermissions, roomImages, roomRates, roomStatusHistory, roomTypes as roomTypesTable, rooms, roles, userRoles, users,
} from "./db/schema";
import { hashOpaqueToken, newOpaqueToken, verifyPasswordOrDummy } from "./auth/crypto";
import { readSessionCookie, resolveSessionPrincipal, SESSION_DURATION_SECONDS, sessionCookie } from "./auth/session";
import { decryptGatewayCredential, encryptGatewayCredential } from "./db/credentialVault";

const app = new Hono<{ Bindings: Env }>().basePath("/api");

function sameOriginRequest(c: Context<{ Bindings: Env }>) {
  const origin = c.req.header("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(c.req.url).origin; } catch { return false; }
}

function noStore(c: Context<{ Bindings: Env }>) {
  c.header("Cache-Control", "no-store, private");
  c.header("Pragma", "no-cache");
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
const roomOperationalStatuses = ["operational", "out_of_service", "maintenance"] as const;
const roomHousekeepingStatuses = ["clean", "dirty", "in_progress", "inspected"] as const;
const imageMimeTypes: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
function isValidRoomTypeImageUrl(value: string) {
  if (!value) return true;
  if (/^\/api\/media\/room-types\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}

app.get("/health", (c) => c.json({ status: "ok", service: "regal-empire-api" }));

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
    return c.json({ gateway: saved, message: `${providerCode} ${isEnabled ? "enabled" : "saved"} for ${environment}.` });
  } catch (error) {
    console.error("Payment gateway settings update failed", error);
    return c.json({ error: "Payment gateway settings could not be saved." }, 503);
  }
});

type GatewayJson = { data?: Record<string, unknown>; responseBody?: Record<string, unknown>; responseCode?: string; requestSuccessful?: boolean; responseDescription?: string; status?: string; message?: string; reference?: string; authorization_url?: string; link?: string; checkoutUrl?: string; transactionReference?: string; paymentReference?: string };
function paymentApiBase(providerCode: string, environment: string) {
  const test = environment !== "live";
  if (providerCode === "paystack") return "https://api.paystack.co";
  if (providerCode === "flutterwave") return "https://api.flutterwave.com/v3";
  if (providerCode === "globalpay") return "https://paygw.globalpay.com.ng/globalpay-paymentgateway/api";
  if (providerCode === "monnify") return test ? "https://sandbox.monnify.com" : "https://api.monnify.com";
  throw new Error("Unsupported payment gateway.");
}

async function monnifyAccessToken(baseUrl: string, apiKey: string, secretKey: string) {
  const response = await fetch(`${baseUrl}/api/v1/auth/login`, { method: "POST", headers: { Authorization: `Basic ${btoa(`${apiKey}:${secretKey}`)}`, "Content-Type": "application/json" } });
  const result = await response.json() as { requestSuccessful?: boolean; responseBody?: { accessToken?: string } };
  if (!response.ok || !result.requestSuccessful || !result.responseBody?.accessToken) throw new Error("The Monnify credentials could not authorize a payment.");
  return result.responseBody.accessToken;
}

async function initializeHostedPayment(providerCode: string, environment: string, publicKey: string, secretKey: string, contractCode: string, amount: number, currency: string, email: string, guestName: string, phone: string, paymentReference: string, callbackUrl: string): Promise<{ checkoutUrl: string; providerTransactionReference: string | null; response: GatewayJson }> {
  const baseUrl = paymentApiBase(providerCode, environment);
  let response: Response;
  if (providerCode === "paystack") {
    response = await fetch(`${baseUrl}/transaction/initialize`, { method: "POST", headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ email, amount: String(Math.round(amount * 100)), currency, reference: paymentReference, callback_url: callbackUrl, metadata: { booking_reference: paymentReference } }) });
  } else if (providerCode === "flutterwave") {
    const [firstName, ...rest] = guestName.split(/\s+/);
    response = await fetch(`${baseUrl}/payments`, { method: "POST", headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ tx_ref: paymentReference, amount, currency, redirect_url: callbackUrl, customer: { email, name: guestName, phonenumber: phone }, meta: { booking_reference: paymentReference }, customizations: { title: "Regal Empire Luxury Hotel", description: `Hotel reservation ${paymentReference}` }, ...(firstName ? { customer: { email, name: guestName, phonenumber: phone, firstname: firstName, lastname: rest.join(" ") } } : {}) }) });
  } else if (providerCode === "globalpay") {
    const [firstName, ...rest] = guestName.split(/\s+/);
    response = await fetch(`${baseUrl}/paymentgateway/generate-payment-link`, { method: "POST", headers: { apikey: publicKey || secretKey, language: "en", "Content-Type": "application/json" }, body: JSON.stringify({ amount, merchantTransactionReference: paymentReference, redirectUrl: callbackUrl, firstName, lastName: rest.join(" "), currency, phoneNumber: phone, emailAddress: email }) });
  } else {
    const token = await monnifyAccessToken(baseUrl, publicKey, secretKey);
    response = await fetch(`${baseUrl}/api/v1/merchant/transactions/init-transaction`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ amount, customerName: guestName, customerEmail: email, paymentReference, paymentDescription: `Regal Empire hotel reservation ${paymentReference}`, currencyCode: currency, contractCode: contractCode || publicKey, redirectUrl: callbackUrl, paymentMethods: ["CARD", "ACCOUNT_TRANSFER"] }) });
  }
  const result = await response.json().catch(() => ({})) as GatewayJson;
  if (!response.ok) throw new Error(typeof result.message === "string" ? result.message : "The selected payment gateway could not start checkout.");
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
    response = await fetch(`${baseUrl}/transaction/verify/${encodeURIComponent(merchantReference)}`, { headers: { Authorization: `Bearer ${secretKey}` } });
  } else if (providerCode === "flutterwave") {
    if (!/^\d+$/.test(providerReference)) throw new Error("Flutterwave did not return a valid transaction ID.");
    response = await fetch(`${baseUrl}/transactions/${encodeURIComponent(providerReference)}/verify`, { headers: { Authorization: `Bearer ${secretKey}` } });
  } else if (providerCode === "globalpay") {
    response = await fetch(`${baseUrl}/paymentgateway/query-single-transaction-by-merchant-reference/${encodeURIComponent(merchantReference)}`, { method: "GET", headers: { apikey: publicKey || secretKey, transactionreference: providerReference || merchantReference } });
  } else {
    const token = await monnifyAccessToken(baseUrl, publicKey, secretKey);
    response = await fetch(`${baseUrl}/api/v2/transactions/${encodeURIComponent(providerReference)}?paymentReference=${encodeURIComponent(merchantReference)}`, { headers: { Authorization: `Bearer ${token}` } });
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
  return { paid, response: result, providerTransactionReference: String(payload.id ?? payload.transactionReference ?? payload.transRef ?? providerReference ?? "") };
}

app.get("/media/:category/:filename", async (c) => {
  const category = c.req.param("category");
  const filename = c.req.param("filename");
  if (!/^(?:room-types|rooms)$/.test(category) || !/^[0-9a-f-]{36}\.(?:jpg|png|webp)$/.test(filename)) return c.json({ error: "Image not found." }, 404);
  const key = `${category}/${filename}`;
  try {
    const object = await c.env.MEDIA_BUCKET.get(key);
    if (!object) return c.json({ error: "Image not found." }, 404);
    c.header("Cache-Control", "public, max-age=31536000, immutable");
    c.header("ETag", object.httpEtag);
    const extension = filename.slice(filename.lastIndexOf(".") + 1);
    return new Response(object.body, { headers: { "Content-Type": imageMimeTypes[extension], "Cache-Control": "public, max-age=31536000, immutable", ETag: object.httpEtag, "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    console.error("Room image load failed", error);
    return c.json({ error: "Image storage is temporarily unavailable." }, 503);
  }
});

app.post("/admin/media/:category", async (c) => {
  noStore(c);
  if (!sameOriginRequest(c)) return c.json({ error: "Request origin is not allowed." }, 403);
  const contentType = c.req.header("content-type")?.toLowerCase() ?? "";
  const category = c.req.param("category");
  if (category !== "rooms" && category !== "room-types") return c.json({ error: "Choose a valid image category." }, 400);
  const mimeToExtension: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
  const extension = mimeToExtension[contentType.split(";")[0].trim()];
  const contentLength = Number(c.req.header("content-length") ?? 0);
  if (!extension) return c.json({ error: "Upload a JPEG, PNG, or WebP image." }, 415);
  if (contentLength > 8 * 1024 * 1024) return c.json({ error: "Images must be 8 MB or smaller." }, 413);
  try {
    const access = await staffAccess(c, "rooms.manage");
    if (!access.principal) return c.json({ error: "Sign in to upload room images." }, 401);
    if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to upload room images." }, 403);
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
    const key = `${category}/${crypto.randomUUID()}.${extension}`;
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
    const [user] = await db.select().from(users).where(eq(users.emailNormalized, email)).limit(1);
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
      await tx.insert(authSessions).values({
        userId: user.id, refreshTokenHash: await hashOpaqueToken(token), expiresAt,
        lastUsedAt: new Date(), ipAddress, userAgent,
      });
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
      .where(eq(userRoles.userId, principal.userId));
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
      await db.update(authSessions).set({ revokedAt: new Date() }).where(and(
        eq(authSessions.refreshTokenHash, await hashOpaqueToken(token)), isNull(authSessions.revokedAt),
      ));
    }
    c.header("Set-Cookie", sessionCookie("", new URL(c.req.url).protocol === "https:", 0), { append: true });
    return c.json({ authenticated: false });
  } catch (error) {
    console.error("Session logout failed", error);
    return c.json({ error: "Sign-out is temporarily unavailable." }, 503);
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
        or(eq(bookings.status, "checked_in"), and(eq(bookings.status, "confirmed"), gt(bookingRooms.checkOut, hotelToday))),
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
      if (assigned.length !== roomTypeIds.length) throw Object.assign(new Error("A selected room was just booked. Return to rooms and choose another option."), { code: "NO_AVAILABILITY" });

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
    return c.json({ error: "Secure checkout could not be started. Your cart is unchanged; please try again." }, 503);
  }
});

app.post("/checkout/verify", async (c) => {
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const providerCode = typeof body?.providerCode === "string" ? body.providerCode : "";
  const paymentReference = typeof body?.paymentReference === "string" ? body.paymentReference : "";
  const providerReference = typeof body?.providerReference === "string" ? body.providerReference : "";
  if (!paymentReference || !["paystack", "flutterwave", "globalpay", "monnify"].includes(providerCode)) return c.json({ error: "Payment reference is invalid." }, 400);
  const db = getDb(c.env.HYPERDRIVE.connectionString);
  try {
    const [payment] = await db.select({ paymentId: payments.id, groupId: payments.bookingGroupId, amount: payments.amount, currency: payments.currencyCode, reference: payments.paymentReference, provider: payments.providerCode, gatewayId: payments.gatewayConfigId, status: payments.status })
      .from(payments).where(eq(payments.paymentReference, paymentReference)).limit(1);
    if (!payment || !payment.groupId || payment.provider !== providerCode) return c.json({ error: "Checkout payment could not be found." }, 404);
    const bookingGroupId = payment.groupId;
    if (payment.status === "successful") return c.json({ status: "confirmed", bookingReference: (await db.select({ reference: bookingGroups.bookingReference }).from(bookingGroups).where(eq(bookingGroups.id, payment.groupId)).limit(1))[0]?.reference });
    const [gateway] = payment.gatewayId ? await db.select().from(paymentGatewayConfigs).where(eq(paymentGatewayConfigs.id, payment.gatewayId)).limit(1) : [];
    if (!gateway || (providerCode !== "globalpay" && (!gateway.secretKeyCiphertext || !gateway.secretKeyNonce)) || (["globalpay", "monnify"].includes(providerCode) && (!gateway.apiKeyCiphertext || !gateway.apiKeyNonce))) return c.json({ error: "Payment verification is unavailable." }, 503);
    const secretKey = gateway.secretKeyCiphertext && gateway.secretKeyNonce ? await decryptGatewayCredential(gateway.secretKeyCiphertext, gateway.secretKeyNonce, c.env.PAYMENT_CONFIG_KEK) : "";
    const apiKey = gateway.apiKeyCiphertext && gateway.apiKeyNonce ? await decryptGatewayCredential(gateway.apiKeyCiphertext, gateway.apiKeyNonce, c.env.PAYMENT_CONFIG_KEK) : "";
    const [attempt] = await db.select().from(paymentTransactions).where(eq(paymentTransactions.paymentId, payment.paymentId)).orderBy(sql`${paymentTransactions.createdAt} DESC`).limit(1);
    const gatewayReference = providerReference || attempt?.providerTransactionReference || paymentReference;
    const verified = await verifyHostedPayment(providerCode, gateway.environment, apiKey, secretKey, gatewayReference, paymentReference, Number(payment.amount), payment.currency.trim());
    if (!verified.paid) return c.json({ status: "pending", message: "We haven’t received a confirmed payment yet. Your room hold remains active briefly while you complete payment." }, 200);
    const now = new Date();
    const [group] = await db.transaction(async (tx) => {
      await tx.update(payments).set({ status: "successful", receivedAt: now, updatedAt: now }).where(eq(payments.id, payment.paymentId));
      await tx.update(paymentTransactions).set({ status: "succeeded", providerTransactionReference: verified.providerTransactionReference || gatewayReference, responseMetadata: verified.response, processedAt: now }).where(and(eq(paymentTransactions.paymentId, payment.paymentId), eq(paymentTransactions.idempotencyKey, attempt.idempotencyKey)));
      const [updatedGroup] = await tx.update(bookingGroups).set({ status: "confirmed", holdExpiresAt: null, updatedAt: now }).where(eq(bookingGroups.id, bookingGroupId)).returning({ id: bookingGroups.id, bookingReference: bookingGroups.bookingReference });
      const children = await tx.select({ id: bookings.id }).from(bookings).where(eq(bookings.bookingGroupId, bookingGroupId));
      if (children.length) await tx.update(bookingRooms).set({ allocationStatus: "confirmed" }).where(and(inArray(bookingRooms.bookingId, children.map((booking) => booking.id)), eq(bookingRooms.allocationStatus, "held")));
      for (const child of children) await tx.insert(bookingStatusHistory).values({ bookingId: child.id, oldStatus: "pending_payment", newStatus: "confirmed", reason: "Payment verified by provider" });
      return [updatedGroup];
    });
    return c.json({ status: "confirmed", bookingReference: group?.bookingReference, message: "Payment received. Your reservation is confirmed." });
  } catch (error) {
    console.error("Checkout payment verification failed", error);
    return c.json({ error: "Payment verification could not be completed. Your room hold is still active; refresh in a moment." }, 503);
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

app.get("/admin/bookings", async (c) => {
  noStore(c);
  const access = await staffAccess(c, "bookings.read");
  if (!access.principal) return c.json({ error: "Sign in to view reservations." }, 401);
  if (!access.allowed || !access.db) return c.json({ error: "You do not have permission to view reservations." }, 403);
  try {
    const bookingRows = await access.db.select({
      id: bookings.id, bookingReference: bookings.bookingReference, roomTypeId: bookings.roomTypeId,
      roomTypeName: roomTypesTable.name, guestName: bookings.guestName, email: bookings.email, phone: bookings.phone,
      checkIn: bookings.checkIn, checkOut: bookings.checkOut, roomCount: bookings.roomCount, adultCount: bookings.adultCount,
      childCount: bookings.childCount, source: bookings.source, status: bookings.status, createdAt: bookings.createdAt,
    }).from(bookings).innerJoin(roomTypesTable, eq(bookings.roomTypeId, roomTypesTable.id)).orderBy(sql`${bookings.createdAt} DESC`).limit(250);
    const ids = bookingRows.map((booking) => booking.id);
    const allocations = ids.length ? await access.db.select({ bookingId: bookingRooms.bookingId, roomNumber: rooms.roomNumber })
      .from(bookingRooms).innerJoin(rooms, eq(bookingRooms.roomId, rooms.id)).where(inArray(bookingRooms.bookingId, ids)) : [];
    const financials = ids.length ? await access.db.select({ bookingId: bookingFinancials.bookingId, grandTotal: bookingFinancials.grandTotal, currencyCode: bookingFinancials.currencyCode })
      .from(bookingFinancials).where(inArray(bookingFinancials.bookingId, ids)) : [];
    const allocatedByBooking = new Map<string, string[]>();
    allocations.forEach(({ bookingId, roomNumber }) => allocatedByBooking.set(bookingId, [...(allocatedByBooking.get(bookingId) ?? []), roomNumber]));
    const totalByBooking = new Map(financials.map((financial) => [financial.bookingId, financial]));
    return c.json({ bookings: bookingRows.map((booking) => ({
      ...booking, roomNumbers: allocatedByBooking.get(booking.id) ?? [], financial: totalByBooking.get(booking.id) ?? null,
    })) });
  } catch (error) {
    console.error("Reservation list failed", error);
    return c.json({ error: "Reservations are temporarily unavailable." }, 503);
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

export default {
  fetch(request: Request, env: Env, executionContext: ExecutionContext) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Not found", { status: 404 });
      const assetUrl = new URL("/", url);
      assetUrl.search = url.search;
      return env.ASSETS.fetch(new Request(assetUrl, request));
    }
    return app.fetch(request, env, executionContext);
  },
};
