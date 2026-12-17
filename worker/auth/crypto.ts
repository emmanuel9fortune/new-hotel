// Cloudflare's production workerd runtime rejects PBKDF2 above 100,000 rounds.
// Keep creation and verification within that production limit (wrangler dev may not enforce it).
const PASSWORD_HASH_ITERATIONS = 100_000;
const PASSWORD_HASH_BYTES = 32;
const DUMMY_PASSWORD_HASH = "pbkdf2-sha256$100000$4bBcn7ZQN9VB4pJdxWv8pw$a35C39pzolvLzE1WkaW3ynQ-HAVFlzueL0XzW6fxRRg";

function encodeBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

async function derivePasswordHash(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const result = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: asArrayBuffer(salt), iterations }, material, PASSWORD_HASH_BYTES * 8);
  return new Uint8Array(result);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await derivePasswordHash(password, salt, PASSWORD_HASH_ITERATIONS);
  return `pbkdf2-sha256$${PASSWORD_HASH_ITERATIONS}$${encodeBase64Url(salt)}$${encodeBase64Url(derived)}`;
}

export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  const [algorithm, iterationText, saltText, expectedText, extra] = encodedHash.split("$");
  const iterations = Number(iterationText);
  if (algorithm !== "pbkdf2-sha256" || extra !== undefined || !Number.isInteger(iterations) || iterations < 10_000 || iterations > PASSWORD_HASH_ITERATIONS) return false;
  try {
    const salt = decodeBase64Url(saltText);
    const expected = decodeBase64Url(expectedText);
    if (salt.length < 16 || expected.length !== PASSWORD_HASH_BYTES) return false;
    const actual = await derivePasswordHash(password, salt, iterations);
    let difference = 0;
    for (let index = 0; index < actual.length; index += 1) difference |= actual[index] ^ expected[index];
    return difference === 0;
  } catch {
    return false;
  }
}

export async function verifyPasswordOrDummy(password: string, encodedHash: string | null | undefined): Promise<boolean> {
  const valid = await verifyPassword(password, encodedHash ?? DUMMY_PASSWORD_HASH);
  return Boolean(encodedHash) && valid;
}

export function newOpaqueToken(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashOpaqueToken(token: string): Promise<string> {
  return encodeBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
}
