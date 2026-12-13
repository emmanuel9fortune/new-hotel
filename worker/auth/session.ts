import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "../db/client";
import { authSessions, staff, superAdministrator, users } from "../db/schema";
import { hashOpaqueToken } from "./crypto";

export const SESSION_COOKIE_NAME = "regal_session";
export const SESSION_DURATION_SECONDS = 7 * 24 * 60 * 60;

export function readSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === SESSION_COOKIE_NAME) return value.join("=") || null;
  }
  return null;
}

export function sessionCookie(token: string, secure: boolean, maxAge = SESSION_DURATION_SECONDS): string {
  return `${SESSION_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

export async function resolveSessionPrincipal(connectionString: string, token: string | null) {
  if (!token) return null;
  const db = getDb(connectionString);
  const tokenHash = await hashOpaqueToken(token);
  const [row] = await db.select({
    userId: users.id,
    email: users.email,
    firstName: staff.firstName,
    lastName: staff.lastName,
    staffId: staff.id,
  }).from(authSessions)
    .innerJoin(users, eq(authSessions.userId, users.id))
    .innerJoin(staff, eq(staff.userId, users.id))
    .where(and(
      eq(authSessions.refreshTokenHash, tokenHash),
      isNull(authSessions.revokedAt),
      gt(authSessions.expiresAt, new Date()),
      eq(users.accountStatus, "active"),
    )).limit(1);
  if (!row) return null;
  const [admin] = await db.select({ staffId: superAdministrator.staffId }).from(superAdministrator)
    .where(eq(superAdministrator.staffId, row.staffId)).limit(1);
  return { ...row, isSuperAdministrator: Boolean(admin) };
}
