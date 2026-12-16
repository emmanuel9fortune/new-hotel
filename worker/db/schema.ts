import {
  boolean, check, date, index, inet, integer, jsonb, numeric, pgTable, primaryKey,
  smallint, text, timestamp, uniqueIndex, uuid, varchar, char,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 254 }).notNull(),
  emailNormalized: varchar("email_normalized", { length: 254 }).notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  accountStatus: varchar("account_status", { length: 16 }).notNull().default("invited"),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
  failedLoginCount: smallint("failed_login_count").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  mfaEnabled: boolean("mfa_enabled").notNull().default(false),
  mfaSecretEncrypted: text("mfa_secret_encrypted"),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const hotelProfile = pgTable("hotel_profile", {
  id: smallint("id").primaryKey().default(1),
  name: varchar("name", { length: 160 }).notNull(),
  slug: varchar("slug", { length: 180 }).notNull().unique(),
  description: text("description").notNull().default(""),
  addressLine1: varchar("address_line_1", { length: 200 }).notNull(),
  addressLine2: varchar("address_line_2", { length: 200 }),
  city: varchar("city", { length: 120 }).notNull(),
  region: varchar("region", { length: 120 }).notNull(),
  postalCode: varchar("postal_code", { length: 20 }),
  countryCode: char("country_code", { length: 2 }).notNull(),
  timezone: varchar("timezone", { length: 64 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull(),
  email: varchar("email", { length: 254 }),
  phone: varchar("phone", { length: 32 }),
  websiteUrl: text("website_url"),
  logoUrl: text("logo_url"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  check("hotel_profile_singleton_id", sql`${table.id} = 1`),
  check("hotel_profile_country_code_length", sql`char_length(${table.countryCode}) = 2`),
  check("hotel_profile_currency_code_length", sql`char_length(${table.currencyCode}) = 3`),
]);

export const hotelMedia = pgTable("hotel_media", {
  id: uuid("id").defaultRandom().primaryKey(),
  hotelProfileId: smallint("hotel_profile_id").notNull().default(1).references(() => hotelProfile.id, { onDelete: "cascade" }),
  mediaType: varchar("media_type", { length: 24 }).notNull(),
  url: text("url").notNull(),
  altText: text("alt_text").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: createdAt(),
}, (table) => [index("hotel_media_type_active_order_idx").on(table.mediaType, table.isActive, table.sortOrder)]);

export const siteSettings = pgTable("site_settings", {
  key: varchar("key", { length: 120 }).primaryKey(),
  value: jsonb("value").$type<unknown>().notNull().default({}),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
});

export const roomTypes = pgTable("room_types", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 120 }).notNull().unique(),
  slug: varchar("slug", { length: 140 }).notNull().unique(),
  description: text("description").notNull().default(""),
  maxAdults: smallint("max_adults").notNull().default(2),
  maxChildren: smallint("max_children").notNull().default(0),
  maxOccupancy: smallint("max_occupancy").notNull().default(2),
  sizeSqft: integer("size_sqft"),
  defaultNightlyRate: numeric("default_nightly_rate", { precision: 14, scale: 2 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull().default("NGN"),
  imageUrl: text("image_url").notNull().default(""),
  galleryImages: jsonb("gallery_images").$type<string[]>().notNull().default([]),
  isBookable: boolean("is_bookable").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const rooms = pgTable("rooms", {
  id: uuid("id").defaultRandom().primaryKey(),
  roomTypeId: uuid("room_type_id").notNull().references(() => roomTypes.id, { onDelete: "restrict" }),
  roomNumber: varchar("room_number", { length: 32 }).notNull().unique(),
  floor: varchar("floor", { length: 32 }),
  operationalStatus: varchar("operational_status", { length: 24 }).notNull().default("operational"),
  housekeepingStatus: varchar("housekeeping_status", { length: 24 }).notNull().default("dirty"),
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [index("rooms_type_operational_housekeeping_idx").on(table.roomTypeId, table.operationalStatus, table.housekeepingStatus)]);

export const roomImages = pgTable("room_images", {
  id: uuid("id").defaultRandom().primaryKey(),
  roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  imageUrl: text("image_url").notNull(),
  altText: varchar("alt_text", { length: 255 }).notNull().default(""),
  sortOrder: smallint("sort_order").notNull().default(0),
  isPrimary: boolean("is_primary").notNull().default(false),
  uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (table) => [
  check("room_images_sort_order_nonnegative", sql`${table.sortOrder} >= 0`),
  uniqueIndex("room_images_room_order_unique").on(table.roomId, table.sortOrder),
  uniqueIndex("room_images_one_primary_per_room_idx").on(table.roomId).where(sql`${table.isPrimary} = true`),
]);

export const roomTypeBeds = pgTable("room_type_beds", {
  id: uuid("id").defaultRandom().primaryKey(),
  roomTypeId: uuid("room_type_id").notNull().references(() => roomTypes.id, { onDelete: "cascade" }),
  bedType: varchar("bed_type", { length: 32 }).notNull(),
  quantity: smallint("quantity").notNull(),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("room_type_beds_type_unique").on(table.roomTypeId, table.bedType)]);

export const amenities = pgTable("amenities", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 100 }).notNull().unique(),
  category: varchar("category", { length: 60 }).notNull(),
  description: text("description").notNull().default(""),
  iconKey: varchar("icon_key", { length: 80 }),
  createdAt: createdAt(),
});

export const roomTypeAmenities = pgTable("room_type_amenities", {
  roomTypeId: uuid("room_type_id").notNull().references(() => roomTypes.id, { onDelete: "cascade" }),
  amenityId: uuid("amenity_id").notNull().references(() => amenities.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
}, (table) => [primaryKey({ columns: [table.roomTypeId, table.amenityId] })]);

export const roomAmenities = pgTable("room_amenities", {
  roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  amenityId: uuid("amenity_id").notNull().references(() => amenities.id, { onDelete: "restrict" }),
  state: varchar("state", { length: 16 }).notNull(),
  notes: text("notes"),
  updatedAt: updatedAt(),
}, (table) => [primaryKey({ columns: [table.roomId, table.amenityId] })]);

export const ratePlans = pgTable("rate_plans", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: varchar("code", { length: 40 }).notNull().unique(),
  name: varchar("name", { length: 100 }).notNull(),
  cancellationTerms: text("cancellation_terms").notNull().default(""),
  isRefundable: boolean("is_refundable").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const roomRates = pgTable("room_rates", {
  id: uuid("id").defaultRandom().primaryKey(),
  roomTypeId: uuid("room_type_id").notNull().references(() => roomTypes.id, { onDelete: "restrict" }),
  ratePlanId: uuid("rate_plan_id").notNull().references(() => ratePlans.id, { onDelete: "restrict" }),
  validFrom: date("valid_from").notNull(),
  validTo: date("valid_to").notNull(),
  nightlyRate: numeric("nightly_rate", { precision: 14, scale: 2 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: createdAt(),
}, (table) => [
  index("room_rates_type_plan_dates_idx").on(table.roomTypeId, table.ratePlanId, table.validFrom, table.validTo),
  check("room_rates_dates_valid", sql`${table.validTo} > ${table.validFrom}`),
  check("room_rates_amount_valid", sql`${table.nightlyRate} >= 0`),
]);

export const guests = pgTable("guests", {
  id: uuid("id").defaultRandom().primaryKey(),
  firstName: varchar("first_name", { length: 100 }).notNull(),
  lastName: varchar("last_name", { length: 100 }).notNull().default(""),
  email: varchar("email", { length: 254 }),
  phone: varchar("phone", { length: 32 }),
  dateOfBirth: date("date_of_birth"),
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const guestAddresses = pgTable("guest_addresses", {
  id: uuid("id").defaultRandom().primaryKey(),
  guestId: uuid("guest_id").notNull().references(() => guests.id, { onDelete: "cascade" }),
  addressType: varchar("address_type", { length: 24 }).notNull().default("home"),
  line1: varchar("line_1", { length: 200 }).notNull(),
  line2: varchar("line_2", { length: 200 }),
  city: varchar("city", { length: 120 }).notNull(),
  region: varchar("region", { length: 120 }),
  postalCode: varchar("postal_code", { length: 20 }),
  countryCode: char("country_code", { length: 2 }).notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: createdAt(),
}, (table) => [index("guest_addresses_guest_idx").on(table.guestId)]);

export const bookingGroups = pgTable("booking_groups", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingReference: varchar("booking_reference", { length: 24 }).notNull().unique(),
  guestName: varchar("guest_name", { length: 160 }).notNull(),
  email: varchar("email", { length: 254 }).notNull(),
  phone: varchar("phone", { length: 32 }).notNull(),
  checkIn: date("check_in").notNull(),
  checkOut: date("check_out").notNull(),
  roomCount: smallint("room_count").notNull(),
  adultCount: smallint("adult_count").notNull(),
  childCount: smallint("child_count").notNull().default(0),
  source: varchar("source", { length: 24 }).notNull().default("website"),
  status: varchar("status", { length: 24 }).notNull().default("pending_payment"),
  holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
  currencyCode: char("currency_code", { length: 3 }).notNull().default("NGN"),
  roomSubtotal: numeric("room_subtotal", { precision: 14, scale: 2 }).notNull(),
  discountTotal: numeric("discount_total", { precision: 14, scale: 2 }).notNull().default("0"),
  taxTotal: numeric("tax_total", { precision: 14, scale: 2 }).notNull().default("0"),
  additionalChargesTotal: numeric("additional_charges_total", { precision: 14, scale: 2 }).notNull().default("0"),
  grandTotal: numeric("grand_total", { precision: 14, scale: 2 }).notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("booking_groups_status_dates_idx").on(table.status, table.checkIn, table.checkOut),
  check("booking_groups_dates_valid", sql`${table.checkOut} > ${table.checkIn}`),
  check("booking_groups_room_count_valid", sql`${table.roomCount} > 0`),
  check("booking_groups_guest_counts_valid", sql`${table.adultCount} > 0 AND ${table.childCount} >= 0`),
  check("booking_groups_financial_totals_valid", sql`${table.discountTotal} <= ${table.roomSubtotal} AND ${table.grandTotal} = ${table.roomSubtotal} - ${table.discountTotal} + ${table.taxTotal} + ${table.additionalChargesTotal}`),
  check("booking_groups_pending_expiry_valid", sql`(${table.status} = 'pending_payment' AND ${table.holdExpiresAt} IS NOT NULL) OR ${table.status} <> 'pending_payment'`),
]);

export const bookings = pgTable("bookings", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingGroupId: uuid("booking_group_id").references(() => bookingGroups.id, { onDelete: "restrict" }),
  bookingReference: varchar("booking_reference", { length: 24 }).notNull().unique(),
  roomTypeId: uuid("room_type_id").notNull().references(() => roomTypes.id, { onDelete: "restrict" }),
  guestName: varchar("guest_name", { length: 160 }).notNull(),
  email: varchar("email", { length: 254 }).notNull(),
  phone: varchar("phone", { length: 32 }).notNull(),
  checkIn: date("check_in").notNull(),
  checkOut: date("check_out").notNull(),
  roomCount: smallint("room_count").notNull().default(1),
  adultCount: smallint("adult_count").notNull().default(1),
  childCount: smallint("child_count").notNull().default(0),
  source: varchar("source", { length: 24 }).notNull().default("website"),
  status: varchar("status", { length: 24 }).notNull().default("requested"),
  specialRequests: text("special_requests"),
  holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
  checkedInAt: timestamp("checked_in_at", { withTimezone: true }),
  checkedOutAt: timestamp("checked_out_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancellationReason: text("cancellation_reason"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("bookings_status_dates_idx").on(table.status, table.checkIn, table.checkOut),
  index("bookings_group_idx").on(table.bookingGroupId),
  index("bookings_created_at_idx").on(table.createdAt),
  check("bookings_dates_valid", sql`${table.checkOut} > ${table.checkIn}`),
  check("bookings_room_count_valid", sql`${table.roomCount} > 0`),
  check("bookings_guest_counts_valid", sql`${table.adultCount} > 0 AND ${table.childCount} >= 0`),
  check("bookings_hold_expiry_valid", sql`(${table.status} IN ('hold', 'pending_payment') AND ${table.holdExpiresAt} IS NOT NULL) OR ${table.status} NOT IN ('hold', 'pending_payment')`),
]);

export const bookingGuests = pgTable("booking_guests", {
  bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
  guestId: uuid("guest_id").notNull().references(() => guests.id, { onDelete: "restrict" }),
  guestRole: varchar("guest_role", { length: 20 }).notNull(),
  createdAt: createdAt(),
}, (table) => [primaryKey({ columns: [table.bookingId, table.guestId] }), index("booking_guests_guest_idx").on(table.guestId, table.bookingId)]);

export const bookingRooms = pgTable("booking_rooms", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "restrict" }),
  roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "restrict" }),
  checkIn: date("check_in").notNull(),
  checkOut: date("check_out").notNull(),
  allocationStatus: varchar("allocation_status", { length: 16 }).notNull(),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  releasedAt: timestamp("released_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [
  index("booking_rooms_booking_idx").on(table.bookingId),
  index("booking_rooms_room_dates_idx").on(table.roomId, table.checkIn, table.checkOut),
  uniqueIndex("booking_rooms_booking_room_unique").on(table.bookingId, table.roomId),
  check("booking_rooms_dates_valid", sql`${table.checkOut} > ${table.checkIn}`),
]);

export const bookingFinancials = pgTable("booking_financials", {
  bookingId: uuid("booking_id").primaryKey().references(() => bookings.id, { onDelete: "restrict" }),
  currencyCode: char("currency_code", { length: 3 }).notNull(),
  roomSubtotal: numeric("room_subtotal", { precision: 14, scale: 2 }).notNull(),
  discountTotal: numeric("discount_total", { precision: 14, scale: 2 }).notNull().default("0"),
  taxTotal: numeric("tax_total", { precision: 14, scale: 2 }).notNull().default("0"),
  additionalChargesTotal: numeric("additional_charges_total", { precision: 14, scale: 2 }).notNull().default("0"),
  grandTotal: numeric("grand_total", { precision: 14, scale: 2 }).notNull(),
  isFinalized: boolean("is_finalized").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  check("booking_financials_total_matches_components", sql`${table.discountTotal} <= ${table.roomSubtotal} AND ${table.grandTotal} = ${table.roomSubtotal} - ${table.discountTotal} + ${table.taxTotal} + ${table.additionalChargesTotal}`),
]);

export const bookingPriceLines = pgTable("booking_price_lines", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "restrict" }),
  bookingRoomId: uuid("booking_room_id").references(() => bookingRooms.id, { onDelete: "restrict" }),
  chargeType: varchar("charge_type", { length: 20 }).notNull(),
  description: varchar("description", { length: 180 }).notNull(),
  serviceDate: date("service_date"),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull().default("1"),
  unitAmount: numeric("unit_amount", { precision: 14, scale: 2 }).notNull(),
  lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull(),
  taxRate: numeric("tax_rate", { precision: 7, scale: 4 }),
  sourceRoomRateId: uuid("source_room_rate_id").references(() => roomRates.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (table) => [
  index("booking_price_lines_booking_idx").on(table.bookingId),
  index("booking_price_lines_room_date_idx").on(table.bookingRoomId, table.serviceDate),
  check("booking_price_line_total_matches_quantity", sql`${table.lineTotal} = round(${table.quantity} * ${table.unitAmount}, 2)`),
]);

export const authSessions = pgTable("auth_sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  refreshTokenHash: text("refresh_token_hash").notNull().unique(),
  createdAt: createdAt(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  rotatedToSessionId: uuid("rotated_to_session_id"),
  ipAddress: inet("ip_address"),
  userAgent: text("user_agent"),
}, (table) => [index("auth_sessions_user_expiry_idx").on(table.userId, table.expiresAt)]);

export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: createdAt(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  requestedIp: inet("requested_ip"),
}, (table) => [index("password_reset_user_expiry_idx").on(table.userId, table.expiresAt)]);

export const staff = pgTable("staff", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().unique().references(() => users.id, { onDelete: "restrict" }),
  employeeNumber: varchar("employee_number", { length: 32 }).unique(),
  firstName: varchar("first_name", { length: 100 }).notNull(),
  lastName: varchar("last_name", { length: 100 }).notNull(),
  jobTitle: varchar("job_title", { length: 100 }),
  department: varchar("department", { length: 80 }),
  employmentStatus: varchar("employment_status", { length: 16 }).notNull().default("active"),
  hiredAt: date("hired_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const roles = pgTable("roles", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 80 }).notNull(),
  code: varchar("code", { length: 80 }).notNull().unique(),
  description: text("description").notNull().default(""),
  createdAt: createdAt(),
});

export const permissions = pgTable("permissions", {
  id: uuid("id").defaultRandom().primaryKey(),
  permissionKey: varchar("permission_key", { length: 100 }).notNull().unique(),
  description: text("description").notNull().default(""),
});

export const rolePermissions = pgTable("role_permissions", {
  roleId: uuid("role_id").notNull().references(() => roles.id, { onDelete: "cascade" }),
  permissionId: uuid("permission_id").notNull().references(() => permissions.id, { onDelete: "restrict" }),
}, (table) => [primaryKey({ columns: [table.roleId, table.permissionId] })]);

export const userRoles = pgTable("user_roles", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  roleId: uuid("role_id").notNull().references(() => roles.id, { onDelete: "restrict" }),
  grantedBy: uuid("granted_by").references(() => users.id, { onDelete: "set null" }),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
}, (table) => [primaryKey({ columns: [table.userId, table.roleId] }), index("user_roles_role_idx").on(table.roleId, table.userId)]);

export const superAdministrator = pgTable("super_administrator", {
  slot: smallint("slot").primaryKey().default(1),
  staffId: uuid("staff_id").notNull().unique().references(() => staff.id, { onDelete: "restrict" }),
  appointedBy: uuid("appointed_by").references(() => users.id, { onDelete: "set null" }),
  appointedAt: timestamp("appointed_at", { withTimezone: true }).notNull().defaultNow(),
});

export const paymentGatewayConfigs = pgTable("payment_gateway_configs", {
  id: uuid("id").defaultRandom().primaryKey(),
  providerCode: varchar("provider_code", { length: 24 }).notNull(),
  environment: varchar("environment", { length: 8 }).notNull(),
  isEnabled: boolean("is_enabled").notNull().default(false),
  displayOrder: smallint("display_order").notNull().default(100),
  publicKey: text("public_key"),
  apiKeyCiphertext: text("api_key_ciphertext"),
  apiKeyNonce: text("api_key_nonce"),
  contractCode: varchar("contract_code", { length: 80 }),
  secretKeyCiphertext: text("secret_key_ciphertext"),
  secretKeyNonce: text("secret_key_nonce"),
  webhookSecretCiphertext: text("webhook_secret_ciphertext"),
  webhookSecretNonce: text("webhook_secret_nonce"),
  encryptionKeyVersion: smallint("encryption_key_version").notNull().default(1),
  credentialStatus: varchar("credential_status", { length: 16 }).notNull().default("unconfigured"),
  lastValidatedAt: timestamp("last_validated_at", { withTimezone: true }),
  configuredBy: uuid("configured_by").references(() => users.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("payment_gateway_provider_environment_unique").on(table.providerCode, table.environment),
  check("payment_gateway_configs_check", sql`NOT ${table.isEnabled} OR (${table.providerCode} = 'globalpay' AND ${table.apiKeyCiphertext} IS NOT NULL AND ${table.apiKeyNonce} IS NOT NULL) OR (${table.providerCode} IN ('paystack', 'flutterwave') AND ${table.secretKeyCiphertext} IS NOT NULL AND ${table.secretKeyNonce} IS NOT NULL) OR (${table.providerCode} = 'monnify' AND ${table.apiKeyCiphertext} IS NOT NULL AND ${table.apiKeyNonce} IS NOT NULL AND ${table.secretKeyCiphertext} IS NOT NULL AND ${table.secretKeyNonce} IS NOT NULL AND NULLIF(btrim(${table.contractCode}), '') IS NOT NULL)`),
]);

export const payments = pgTable("payments", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingGroupId: uuid("booking_group_id").references(() => bookingGroups.id, { onDelete: "restrict" }),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "restrict" }),
  paymentReference: varchar("payment_reference", { length: 40 }).notNull().unique(),
  gatewayConfigId: uuid("gateway_config_id").references(() => paymentGatewayConfigs.id, { onDelete: "restrict" }),
  providerCode: varchar("provider_code", { length: 24 }),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull().default("NGN"),
  method: varchar("method", { length: 24 }).notNull().default("other"),
  status: varchar("status", { length: 24 }).notNull().default("pending"),
  recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
  receivedAt: timestamp("received_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [index("payments_booking_status_created_idx").on(table.bookingId, table.status, table.createdAt), index("payments_group_status_idx").on(table.bookingGroupId, table.status, table.createdAt)]);

export const guestFolios = pgTable("guest_folios", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingId: uuid("booking_id").notNull().unique().references(() => bookings.id, { onDelete: "restrict" }),
  folioNumber: varchar("folio_number", { length: 40 }).notNull().unique(),
  status: varchar("status", { length: 16 }).notNull().default("open"),
  currencyCode: char("currency_code", { length: 3 }).notNull(),
  openedBy: uuid("opened_by").references(() => users.id, { onDelete: "set null" }),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (table) => [index("guest_folios_status_opened_idx").on(table.status, table.openedAt)]);

export const serviceCatalog = pgTable("service_catalog", {
  id: uuid("id").defaultRandom().primaryKey(),
  department: varchar("department", { length: 24 }).notNull(),
  name: varchar("name", { length: 140 }).notNull(),
  sku: varchar("sku", { length: 40 }).unique(),
  description: varchar("description", { length: 500 }).notNull().default(""),
  unitPrice: numeric("unit_price", { precision: 14, scale: 2 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull().default("NGN"),
  stockTracked: boolean("stock_tracked").notNull().default(true),
  stockOnHand: numeric("stock_on_hand", { precision: 12, scale: 3 }).notNull().default("0"),
  reorderLevel: numeric("reorder_level", { precision: 12, scale: 3 }).notNull().default("0"),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (table) => [index("service_catalog_department_active_idx").on(table.department, table.isActive), check("service_catalog_stock_nonnegative", sql`${table.stockOnHand} >= 0 AND ${table.reorderLevel} >= 0`), check("service_catalog_price_positive", sql`${table.unitPrice} > 0`)]);

export const serviceOrders = pgTable("service_orders", {
  id: uuid("id").defaultRandom().primaryKey(),
  subtotalAmount: numeric("subtotal_amount", { precision: 14, scale: 2 }).notNull(),
  discountAmount: numeric("discount_amount", { precision: 14, scale: 2 }).notNull().default("0"),
  adjustmentAmount: numeric("adjustment_amount", { precision: 14, scale: 2 }).notNull().default("0"),
  totalAmount: numeric("total_amount", { precision: 14, scale: 2 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull().default("NGN"),
  recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (table) => [check("service_orders_amounts_consistent", sql`${table.subtotalAmount} >= 0 AND ${table.discountAmount} >= 0 AND ${table.adjustmentAmount} >= 0 AND ${table.totalAmount} >= 0 AND ${table.discountAmount} <= ${table.subtotalAmount} AND ${table.totalAmount} = ${table.subtotalAmount} - ${table.discountAmount} + ${table.adjustmentAmount}`)]);

export const expenses = pgTable("expenses", {
  id: uuid("id").defaultRandom().primaryKey(),
  expenseDate: date("expense_date").notNull().defaultNow(),
  category: varchar("category", { length: 40 }).notNull(),
  description: varchar("description", { length: 240 }).notNull(),
  vendor: varchar("vendor", { length: 180 }),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull().default("NGN"),
  paymentStatus: varchar("payment_status", { length: 16 }).notNull().default("paid"),
  paymentMethod: varchar("payment_method", { length: 24 }),
  reference: varchar("reference", { length: 100 }),
  notes: text("notes"),
  recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [index("expenses_date_category_idx").on(table.expenseDate, table.category), index("expenses_status_date_idx").on(table.paymentStatus, table.expenseDate), check("expenses_amount_positive", sql`${table.amount} > 0`), check("expenses_payment_state", sql`(${table.paymentStatus} = 'paid' AND ${table.paymentMethod} IS NOT NULL AND ${table.paidAt} IS NOT NULL) OR (${table.paymentStatus} = 'pending' AND ${table.paymentMethod} IS NULL AND ${table.paidAt} IS NULL)`) ]);

export const serviceSales = pgTable("service_sales", {
  id: uuid("id").defaultRandom().primaryKey(),
  serviceOrderId: uuid("service_order_id").references(() => serviceOrders.id, { onDelete: "restrict" }),
  department: varchar("department", { length: 24 }).notNull(),
  catalogItemId: uuid("catalog_item_id").references(() => serviceCatalog.id, { onDelete: "restrict" }),
  folioId: uuid("folio_id").references(() => guestFolios.id, { onDelete: "restrict" }),
  guestName: varchar("guest_name", { length: 180 }).notNull(),
  roomNumber: varchar("room_number", { length: 24 }),
  description: varchar("description", { length: 240 }).notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull().default("1"),
  unitAmount: numeric("unit_amount", { precision: 14, scale: 2 }).notNull(),
  discountAmount: numeric("discount_amount", { precision: 14, scale: 2 }).notNull().default("0"),
  adjustmentAmount: numeric("adjustment_amount", { precision: 14, scale: 2 }).notNull().default("0"),
  totalAmount: numeric("total_amount", { precision: 14, scale: 2 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull().default("NGN"),
  paymentStatus: varchar("payment_status", { length: 16 }).notNull().default("unpaid"),
  paymentMethod: varchar("payment_method", { length: 24 }),
  recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [index("service_sales_department_date_idx").on(table.department, table.createdAt), index("service_sales_folio_status_idx").on(table.folioId, table.paymentStatus), index("service_sales_order_idx").on(table.serviceOrderId), check("service_sales_amount_positive", sql`${table.quantity} > 0 AND ${table.unitAmount} > 0 AND ${table.discountAmount} >= 0 AND ${table.adjustmentAmount} >= 0 AND ${table.totalAmount} >= 0 AND ${table.totalAmount} = round(${table.quantity} * ${table.unitAmount}, 2) - ${table.discountAmount} + ${table.adjustmentAmount}`), check("service_sales_payment_state", sql`(${table.paymentStatus} = 'paid' AND ${table.paymentMethod} IS NOT NULL AND ${table.paidAt} IS NOT NULL) OR (${table.paymentStatus} = 'unpaid' AND ${table.paymentMethod} IS NULL AND ${table.paidAt} IS NULL)`) ]);

export const serviceStockMovements = pgTable("service_stock_movements", {
  id: uuid("id").defaultRandom().primaryKey(),
  catalogItemId: uuid("catalog_item_id").notNull().references(() => serviceCatalog.id, { onDelete: "restrict" }),
  saleId: uuid("sale_id").references(() => serviceSales.id, { onDelete: "restrict" }),
  movementType: varchar("movement_type", { length: 16 }).notNull(),
  quantityDelta: numeric("quantity_delta", { precision: 12, scale: 3 }).notNull(),
  note: varchar("note", { length: 240 }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (table) => [index("service_stock_item_time_idx").on(table.catalogItemId, table.createdAt), check("service_stock_movement_nonzero", sql`${table.quantityDelta} <> 0`)]);

export const folioEntries = pgTable("folio_entries", {
  id: uuid("id").defaultRandom().primaryKey(),
  folioId: uuid("folio_id").notNull().references(() => guestFolios.id, { onDelete: "restrict" }),
  sourcePriceLineId: uuid("source_price_line_id").unique().references(() => bookingPriceLines.id, { onDelete: "restrict" }),
  entryType: varchar("entry_type", { length: 24 }).notNull(),
  category: varchar("category", { length: 24 }).notNull(),
  description: varchar("description", { length: 240 }).notNull(),
  serviceDate: date("service_date").notNull().defaultNow(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull().default("1"),
  unitAmount: numeric("unit_amount", { precision: 14, scale: 2 }).notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull(),
  reason: text("reason"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (table) => [index("folio_entries_folio_date_idx").on(table.folioId, table.serviceDate, table.createdAt), check("folio_entries_quantity_positive", sql`${table.quantity} > 0`), check("folio_entries_unit_amount_nonnegative", sql`${table.unitAmount} >= 0`), check("folio_entries_amount_nonzero", sql`${table.amount} <> 0`)]);

export const folioPayments = pgTable("folio_payments", {
  id: uuid("id").defaultRandom().primaryKey(), folioId: uuid("folio_id").notNull().references(() => guestFolios.id, { onDelete: "restrict" }),
  paymentId: uuid("payment_id").notNull().references(() => payments.id, { onDelete: "restrict" }),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(), currencyCode: char("currency_code", { length: 3 }).notNull(),
  allocatedBy: uuid("allocated_by").references(() => users.id, { onDelete: "set null" }), createdAt: createdAt(),
}, (table) => [uniqueIndex("folio_payments_folio_payment_unique").on(table.folioId, table.paymentId), index("folio_payments_payment_idx").on(table.paymentId), check("folio_payments_amount_positive", sql`${table.amount} > 0`)]);

export const folioInvoices = pgTable("folio_invoices", {
  id: uuid("id").defaultRandom().primaryKey(), folioId: uuid("folio_id").notNull().unique().references(() => guestFolios.id, { onDelete: "restrict" }),
  invoiceNumber: varchar("invoice_number", { length: 40 }).notNull().unique(), currencyCode: char("currency_code", { length: 3 }).notNull(),
  chargesTotal: numeric("charges_total", { precision: 14, scale: 2 }).notNull(), creditsTotal: numeric("credits_total", { precision: 14, scale: 2 }).notNull(),
  totalAmount: numeric("total_amount", { precision: 14, scale: 2 }).notNull(), amountPaid: numeric("amount_paid", { precision: 14, scale: 2 }).notNull(),
  refundsTotal: numeric("refunds_total", { precision: 14, scale: 2 }).notNull(), balanceDue: numeric("balance_due", { precision: 14, scale: 2 }).notNull(),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(), issuedBy: uuid("issued_by").references(() => users.id, { onDelete: "set null" }), issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [check("folio_invoice_amounts_nonnegative", sql`${table.chargesTotal} >= 0 AND ${table.creditsTotal} >= 0 AND ${table.amountPaid} >= 0 AND ${table.refundsTotal} >= 0`)]);

export const refunds = pgTable("refunds", {
  id: uuid("id").defaultRandom().primaryKey(),
  paymentId: uuid("payment_id").notNull().references(() => payments.id, { onDelete: "restrict" }),
  refundReference: varchar("refund_reference", { length: 40 }).notNull().unique(),
  idempotencyKey: varchar("idempotency_key", { length: 180 }).notNull().unique(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull(),
  reason: text("reason").notNull(),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  providerReference: varchar("provider_reference", { length: 180 }),
  initiatedBy: uuid("initiated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("refund_provider_reference_unique").on(table.providerReference),
  check("refund_amount_positive", sql`${table.amount} > 0`),
]);

export const folioRefunds = pgTable("folio_refunds", {
  id: uuid("id").defaultRandom().primaryKey(), folioId: uuid("folio_id").notNull().references(() => guestFolios.id, { onDelete: "restrict" }),
  refundId: uuid("refund_id").notNull().references(() => refunds.id, { onDelete: "restrict" }),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(), currencyCode: char("currency_code", { length: 3 }).notNull(),
  allocatedBy: uuid("allocated_by").references(() => users.id, { onDelete: "set null" }), createdAt: createdAt(),
}, (table) => [uniqueIndex("folio_refunds_folio_refund_unique").on(table.folioId, table.refundId), index("folio_refunds_refund_idx").on(table.refundId), check("folio_refunds_amount_positive", sql`${table.amount} > 0`)]);

export const paymentTransactions = pgTable("payment_transactions", {
  id: uuid("id").defaultRandom().primaryKey(),
  paymentId: uuid("payment_id").notNull().references(() => payments.id, { onDelete: "restrict" }),
  refundId: uuid("refund_id").references(() => refunds.id, { onDelete: "restrict" }),
  gatewayConfigId: uuid("gateway_config_id").references(() => paymentGatewayConfigs.id, { onDelete: "restrict" }),
  transactionType: varchar("transaction_type", { length: 16 }).notNull(),
  status: varchar("status", { length: 16 }).notNull(),
  providerTransactionReference: varchar("provider_transaction_reference", { length: 180 }),
  idempotencyKey: varchar("idempotency_key", { length: 180 }).notNull().unique(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull(),
  requestMetadata: jsonb("request_metadata").$type<Record<string, unknown>>().notNull().default({}),
  responseMetadata: jsonb("response_metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
}, (table) => [uniqueIndex("payment_transaction_gateway_ref_unique").on(table.gatewayConfigId, table.providerTransactionReference), index("payment_transactions_payment_created_idx").on(table.paymentId, table.createdAt)]);

export const paymentWebhookEvents = pgTable("payment_webhook_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  gatewayConfigId: uuid("gateway_config_id").notNull().references(() => paymentGatewayConfigs.id, { onDelete: "restrict" }),
  providerEventId: varchar("provider_event_id", { length: 180 }).notNull(),
  signatureVerified: boolean("signature_verified").notNull().default(false),
  payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  processingStatus: varchar("processing_status", { length: 16 }).notNull().default("received"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
  linkedTransactionId: uuid("linked_transaction_id").references(() => paymentTransactions.id, { onDelete: "set null" }),
  errorSummary: text("error_summary"),
}, (table) => [uniqueIndex("payment_webhook_gateway_event_unique").on(table.gatewayConfigId, table.providerEventId), index("payment_webhook_status_received_idx").on(table.processingStatus, table.receivedAt)]);

export const housekeepingTasks = pgTable("housekeeping_tasks", {
  id: uuid("id").defaultRandom().primaryKey(),
  roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "restrict" }),
  taskType: varchar("task_type", { length: 24 }).notNull(),
  priority: varchar("priority", { length: 12 }).notNull().default("normal"),
  status: varchar("status", { length: 16 }).notNull().default("open"),
  assignedStaffId: uuid("assigned_staff_id").references(() => staff.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [index("housekeeping_status_schedule_idx").on(table.status, table.scheduledFor), index("housekeeping_staff_status_idx").on(table.assignedStaffId, table.status), index("housekeeping_room_created_idx").on(table.roomId, table.createdAt)]);

export const maintenanceRequests = pgTable("maintenance_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  roomId: uuid("room_id").references(() => rooms.id, { onDelete: "restrict" }),
  locationDescription: varchar("location_description", { length: 180 }).notNull(),
  category: varchar("category", { length: 40 }).notNull(),
  priority: varchar("priority", { length: 12 }).notNull().default("normal"),
  status: varchar("status", { length: 16 }).notNull().default("open"),
  description: text("description").notNull(),
  reportedByUserId: uuid("reported_by_user_id").references(() => users.id, { onDelete: "set null" }),
  reportedByGuestId: uuid("reported_by_guest_id").references(() => guests.id, { onDelete: "set null" }),
  assignedStaffId: uuid("assigned_staff_id").references(() => staff.id, { onDelete: "set null" }),
  reportedAt: timestamp("reported_at", { withTimezone: true }).notNull().defaultNow(),
  dueAt: timestamp("due_at", { withTimezone: true }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolutionNotes: text("resolution_notes"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [index("maintenance_status_priority_due_idx").on(table.status, table.priority, table.dueAt), index("maintenance_room_reported_idx").on(table.roomId, table.reportedAt), index("maintenance_staff_status_idx").on(table.assignedStaffId, table.status)]);

export const roomStatusHistory = pgTable("room_status_history", {
  id: uuid("id").defaultRandom().primaryKey(),
  roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "restrict" }),
  statusDomain: varchar("status_domain", { length: 20 }).notNull(),
  oldStatus: varchar("old_status", { length: 24 }),
  newStatus: varchar("new_status", { length: 24 }).notNull(),
  reason: text("reason"),
  changedBy: uuid("changed_by").references(() => users.id, { onDelete: "set null" }),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("room_status_history_room_time_idx").on(table.roomId, table.changedAt), index("room_status_history_actor_time_idx").on(table.changedBy, table.changedAt)]);

export const bookingStatusHistory = pgTable("booking_status_history", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "restrict" }),
  oldStatus: varchar("old_status", { length: 24 }),
  newStatus: varchar("new_status", { length: 24 }).notNull(),
  reason: text("reason"),
  changedBy: uuid("changed_by").references(() => users.id, { onDelete: "set null" }),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("booking_status_history_booking_time_idx").on(table.bookingId, table.changedAt), index("booking_status_history_actor_time_idx").on(table.changedBy, table.changedAt)]);

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  action: varchar("action", { length: 100 }).notNull(),
  entityType: varchar("entity_type", { length: 80 }).notNull(),
  entityId: uuid("entity_id"),
  beforeData: jsonb("before_data").$type<Record<string, unknown>>(),
  afterData: jsonb("after_data").$type<Record<string, unknown>>(),
  requestId: varchar("request_id", { length: 100 }),
  ipAddress: inet("ip_address"),
  createdAt: createdAt(),
}, (table) => [index("audit_actor_time_idx").on(table.actorUserId, table.createdAt), index("audit_entity_time_idx").on(table.entityType, table.entityId, table.createdAt), index("audit_created_idx").on(table.createdAt)]);

export const dailyFinanceCloses = pgTable("daily_finance_closes", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessDate: date("business_date").notNull().unique(),
  status: varchar("status", { length: 16 }).notNull().default("open"),
  closeNotes: text("close_notes"),
  openedBy: uuid("opened_by").references(() => users.id, { onDelete: "set null" }),
  closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  index("daily_finance_closes_status_date_idx").on(table.status, table.businessDate),
  check("daily_finance_closes_state_valid", sql`(${table.status} = 'open' AND ${table.closedAt} IS NULL) OR (${table.status} = 'closed' AND ${table.closedAt} IS NOT NULL)`),
]);

export const dailyFinanceCloseItems = pgTable("daily_finance_close_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  closeId: uuid("close_id").notNull().references(() => dailyFinanceCloses.id, { onDelete: "cascade" }),
  itemKey: varchar("item_key", { length: 140 }).notNull(),
  category: varchar("category", { length: 32 }).notNull(),
  sourceCode: varchar("source_code", { length: 40 }).notNull().default(""),
  label: varchar("label", { length: 180 }).notNull(),
  currencyCode: char("currency_code", { length: 3 }).notNull(),
  direction: varchar("direction", { length: 8 }).notNull(),
  requiresActual: boolean("requires_actual").notNull().default(true),
  recordCount: integer("record_count").notNull().default(0),
  expectedAmount: numeric("expected_amount", { precision: 14, scale: 2 }).notNull(),
  actualAmount: numeric("actual_amount", { precision: 14, scale: 2 }),
  externalReference: varchar("external_reference", { length: 180 }),
  notes: text("notes"),
  resolutionNotes: text("resolution_notes"),
  resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("daily_finance_close_items_close_key_unique").on(table.closeId, table.itemKey),
  index("daily_finance_close_items_close_category_idx").on(table.closeId, table.category, table.currencyCode),
  check("daily_finance_close_items_category_valid", sql`${table.category} IN ('gateway_settlement','cash_bank_receipt','manual_refund','expense_payment','booking_total')`),
  check("daily_finance_close_items_direction_valid", sql`${table.direction} IN ('inflow','outflow','info')`),
  check("daily_finance_close_items_amounts_valid", sql`${table.recordCount} >= 0 AND ${table.expectedAmount} >= 0 AND (${table.actualAmount} IS NULL OR ${table.actualAmount} >= 0)`),
  check("daily_finance_close_items_resolution_valid", sql`(${table.resolvedBy} IS NULL AND ${table.resolvedAt} IS NULL) OR (${table.resolvedBy} IS NOT NULL AND ${table.resolvedAt} IS NOT NULL AND NULLIF(btrim(${table.resolutionNotes}), '') IS NOT NULL)`),
]);

export const distributionConnections = pgTable("distribution_connections", {
  id: uuid("id").defaultRandom().primaryKey(),
  providerCode: varchar("provider_code", { length: 48 }).notNull(),
  environment: varchar("environment", { length: 16 }).notNull().default("test"),
  status: varchar("status", { length: 20 }).notNull().default("draft"),
  pmsCode: varchar("pms_code", { length: 120 }),
  hotelCode: varchar("hotel_code", { length: 120 }),
  restBaseUrl: text("rest_base_url"),
  soapEndpoint: text("soap_endpoint"),
  currencyCode: char("currency_code", { length: 3 }).notNull().default("NGN"),
  pricingModel: varchar("pricing_model", { length: 8 }).notNull().default("PDP"),
  credentialCiphertext: text("credential_ciphertext"),
  credentialNonce: varchar("credential_nonce", { length: 64 }),
  lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
  lastTestStatus: varchar("last_test_status", { length: 16 }),
  lastError: text("last_error"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("distribution_connections_provider_environment_unique").on(table.providerCode, table.environment),
  index("distribution_connections_status_provider_idx").on(table.status, table.providerCode),
  check("distribution_connections_environment_valid", sql`${table.environment} IN ('test','production')`),
  check("distribution_connections_status_valid", sql`${table.status} IN ('draft','pending_vendor','connected','paused','error')`),
  check("distribution_connections_pricing_model_valid", sql`${table.pricingModel} IN ('PDP','OBP')`),
  check("distribution_connections_credentials_pair_valid", sql`(${table.credentialCiphertext} IS NULL AND ${table.credentialNonce} IS NULL) OR (${table.credentialCiphertext} IS NOT NULL AND ${table.credentialNonce} IS NOT NULL)`),
]);

export const distributionChannelAccounts = pgTable("distribution_channel_accounts", {
  id: uuid("id").defaultRandom().primaryKey(),
  connectionId: uuid("connection_id").notNull().references(() => distributionConnections.id, { onDelete: "cascade" }),
  channelCode: varchar("channel_code", { length: 40 }).notNull(),
  displayName: varchar("display_name", { length: 100 }).notNull(),
  externalPropertyId: varchar("external_property_id", { length: 160 }),
  setupStatus: varchar("setup_status", { length: 20 }).notNull().default("not_started"),
  notes: text("notes"),
  lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
  lastSyncStatus: varchar("last_sync_status", { length: 16 }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("distribution_channel_accounts_connection_channel_unique").on(table.connectionId, table.channelCode),
  index("distribution_channel_accounts_connection_status_idx").on(table.connectionId, table.setupStatus),
  check("distribution_channel_accounts_status_valid", sql`${table.setupStatus} IN ('not_started','pending_external','ready','paused','error')`),
]);

export const distributionRoomMappings = pgTable("distribution_room_mappings", {
  id: uuid("id").defaultRandom().primaryKey(),
  connectionId: uuid("connection_id").notNull().references(() => distributionConnections.id, { onDelete: "cascade" }),
  externalRoomTypeCode: varchar("external_room_type_code", { length: 120 }).notNull(),
  externalRatePlanCode: varchar("external_rate_plan_code", { length: 120 }).notNull().default(""),
  externalRoomTypeName: varchar("external_room_type_name", { length: 160 }).notNull().default(""),
  externalRatePlanName: varchar("external_rate_plan_name", { length: 160 }).notNull().default(""),
  roomTypeId: uuid("room_type_id").references(() => roomTypes.id, { onDelete: "restrict" }),
  ratePlanId: uuid("rate_plan_id").references(() => ratePlans.id, { onDelete: "restrict" }),
  isActive: boolean("is_active").notNull().default(true),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (table) => [
  uniqueIndex("distribution_room_mappings_external_unique").on(table.connectionId, table.externalRoomTypeCode, table.externalRatePlanCode),
  uniqueIndex("distribution_room_mappings_internal_unique").on(table.connectionId, table.roomTypeId, table.ratePlanId),
  index("distribution_room_mappings_connection_idx").on(table.connectionId, table.isActive),
  check("distribution_room_mappings_internal_pair_valid", sql`(${table.roomTypeId} IS NULL AND ${table.ratePlanId} IS NULL) OR (${table.roomTypeId} IS NOT NULL AND ${table.ratePlanId} IS NOT NULL)`),
]);

export const distributionSyncEvents = pgTable("distribution_sync_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  connectionId: uuid("connection_id").notNull().references(() => distributionConnections.id, { onDelete: "cascade" }),
  channelAccountId: uuid("channel_account_id").references(() => distributionChannelAccounts.id, { onDelete: "set null" }),
  direction: varchar("direction", { length: 8 }).notNull(),
  eventType: varchar("event_type", { length: 48 }).notNull(),
  status: varchar("status", { length: 16 }).notNull(),
  externalReference: varchar("external_reference", { length: 180 }),
  traceToken: varchar("trace_token", { length: 80 }),
  httpStatus: smallint("http_status"),
  summary: varchar("summary", { length: 500 }).notNull(),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
}, (table) => [
  index("distribution_sync_events_connection_time_idx").on(table.connectionId, table.createdAt),
  index("distribution_sync_events_status_time_idx").on(table.status, table.createdAt),
  check("distribution_sync_events_direction_valid", sql`${table.direction} IN ('inbound','outbound')`),
  check("distribution_sync_events_status_valid", sql`${table.status} IN ('succeeded','failed','ignored','pending')`),
]);

export const bookingCancellations = pgTable("booking_cancellations", {
  id: uuid("id").defaultRandom().primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "restrict" }),
  requestedBy: varchar("requested_by", { length: 20 }).notNull().default("guest"),
  reason: text("reason").notNull(),
  status: varchar("status", { length: 24 }).notNull().default("requested"),
  refundAmount: numeric("refund_amount", { precision: 14, scale: 2 }).notNull().default("0"),
  currencyCode: char("currency_code", { length: 3 }).notNull().default("NGN"),
  reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
});
