import { randomBytes, pbkdf2Sync } from "node:crypto";
import { createInterface } from "node:readline/promises";
import postgres from "postgres";

const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString) throw new Error("Set MIGRATION_DATABASE_URL in the ignored local .env file.");
const target = new URL(connectionString);
if (!["127.0.0.1", "localhost", "::1"].includes(target.hostname)
  || target.port !== "5433" || target.pathname !== "/regal_empire") {
  throw new Error("Admin bootstrap is restricted to the isolated local database at 127.0.0.1:5433/regal_empire.");
}
if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
  throw new Error("Run this command in an interactive terminal so the password can be entered without echo.");
}

function askSecret(prompt) {
  return new Promise((resolve) => {
    process.stdout.write(prompt);
    let input = "";
    const onData = (chunk) => {
      const value = chunk.toString("utf8");
      for (const character of value) {
        if (character === "\u0003") {
          process.stdin.off("data", onData);
          process.stdin.setRawMode(false);
          process.exit(130);
        }
        if (character === "\r" || character === "\n") {
          process.stdin.off("data", onData);
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdout.write("\n");
          resolve(input);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          if (input.length) {
            input = input.slice(0, -1);
            process.stdout.write("\b \b");
          }
        } else if (!/[\u0000-\u001f\u007f]/u.test(character)) {
          input += character;
          process.stdout.write("*");
        }
      }
    };
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", onData);
  });
}

const readline = createInterface({ input: process.stdin, output: process.stdout });
const firstName = await readline.question("Super administrator first name: ");
const lastName = await readline.question("Super administrator last name: ");
const email = (await readline.question("Super administrator email: ")).toLowerCase();
readline.close();
if (!firstName || firstName.length > 100 || !lastName || lastName.length > 100 || !/^\S+@\S+\.\S+$/.test(email) || email.length > 254) {
  throw new Error("Enter valid names and an email address.");
}
const password = await askSecret("Password (12–128 characters): ");
const confirmation = await askSecret("Confirm password: ");
if (password.length < 12 || password.length > 128 || new TextEncoder().encode(password).length > 1024 || password !== confirmation) {
  throw new Error("Passwords must match and be 12–128 characters long.");
}

const salt = randomBytes(16);
// Keep password hashes within Cloudflare Workers' production PBKDF2 limit.
const passwordHash = `pbkdf2-sha256$100000$${salt.toString("base64url")}$${pbkdf2Sync(password, salt, 100_000, 32, "sha256").toString("base64url")}`;
const db = postgres(connectionString, { max: 1, fetch_types: false, onnotice: () => {} });
try {
  await db.begin(async (tx) => {
    const [adminExists] = await tx`SELECT 1 FROM public.super_administrator WHERE slot = 1`;
    if (adminExists) throw new Error("A super administrator is already configured; bootstrap will not replace it.");
    const normalizedEmail = email.trim();
    const [emailExists] = await tx`SELECT 1 FROM public.users WHERE email_normalized = ${normalizedEmail}`;
    if (emailExists) throw new Error("That email already belongs to an account; bootstrap will not change existing accounts.");
    const [generalManager] = await tx`SELECT id FROM public.roles WHERE code = 'general_manager'`;
    if (!generalManager) throw new Error("The general_manager role is missing; apply database migrations first.");
    const [user] = await tx`
      INSERT INTO public.users (email, email_normalized, password_hash, account_status, email_verified_at, password_changed_at)
      VALUES (${email.trim()}, ${normalizedEmail}, ${passwordHash}, 'active', now(), now())
      RETURNING id
    `;
    const [staffMember] = await tx`
      INSERT INTO public.staff (user_id, first_name, last_name, employment_status)
      VALUES (${user.id}, ${firstName.trim()}, ${lastName.trim()}, 'active')
      RETURNING id
    `;
    await tx`INSERT INTO public.user_roles (user_id, role_id, granted_by) VALUES (${user.id}, ${generalManager.id}, ${user.id})`;
    await tx`INSERT INTO public.super_administrator (slot, staff_id, appointed_by) VALUES (1, ${staffMember.id}, ${user.id})`;
  });
  process.stdout.write("Super administrator account created. Store the password in your password manager.\n");
} finally {
  await db.end({ timeout: 5 });
}
