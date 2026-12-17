import { createHash, randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";
import postgres from "postgres";

const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString) throw new Error("Set MIGRATION_DATABASE_URL in the ignored local .env file.");
const target = new URL(connectionString);
if (!target.hostname.endsWith(".neon.tech") || target.hostname.includes("pooler") || target.port !== "5432" || target.pathname !== "/regal_empire") {
  throw new Error("Recovery links can only be issued against the direct, unpooled Neon /regal_empire database on port 5432.");
}

const readline = createInterface({ input: process.stdin, output: process.stdout });
const db = postgres(connectionString, { max: 1, fetch_types: false, onnotice: () => {} });
try {
  const [admin] = await db`
    SELECT u.id, u.email, u.account_status
    FROM public.super_administrator sa
    JOIN public.staff s ON s.id = sa.staff_id
    JOIN public.users u ON u.id = s.user_id
    WHERE sa.slot = 1
    LIMIT 1
  `;
  if (!admin) throw new Error("No Super Admin is configured in this Neon database.");
  if (admin.account_status !== "active") throw new Error("The Super Admin account is not active.");

  process.stdout.write(`Database: ${target.hostname}/regal_empire\nSuper Admin: ${admin.email}\n`);
  const confirmation = await readline.question("Type ISSUE RECOVERY LINK to create a one-time 20-minute password link: ");
  const email = (await readline.question("Enter the Super Admin email shown above: ")).trim().toLowerCase();
  if (confirmation !== "ISSUE RECOVERY LINK" || email !== admin.email.toLowerCase()) {
    throw new Error("Recovery link creation cancelled; no database records were changed.");
  }

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("base64url");
  const [baseUrl] = [process.env.SUPER_ADMIN_RECOVERY_BASE_URL || "https://new-hotel.ellvvnn7.workers.dev"];
  const link = new URL("/admin/reset-password", baseUrl);
  link.searchParams.set("token", token);
  await db.begin(async (tx) => {
    const [locked] = await tx`
      SELECT u.id, u.email, u.account_status
      FROM public.super_administrator sa
      JOIN public.staff s ON s.id = sa.staff_id
      JOIN public.users u ON u.id = s.user_id
      WHERE sa.slot = 1
      FOR UPDATE OF u
    `;
    if (!locked || locked.id !== admin.id || locked.account_status !== "active") throw new Error("The Super Admin account changed; no recovery link was created.");
    await tx`UPDATE public.password_reset_tokens SET used_at = now() WHERE user_id = ${admin.id} AND used_at IS NULL`;
    await tx`INSERT INTO public.password_reset_tokens (user_id, token_hash, expires_at) VALUES (${admin.id}, ${tokenHash}, now() + interval '20 minutes')`;
  });
  process.stdout.write(`\nOne-time recovery link (expires in 20 minutes):\n${link.href}\n\nOpen it in your browser, set the new password, then sign in at /admin/.\n`);
} finally {
  readline.close();
  await db.end();
}
