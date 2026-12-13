const decodeBase64 = (value: string) => Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
const encodeBase64 = (value: Uint8Array) => btoa(String.fromCharCode(...value));

async function getEncryptionKey(encodedKey: string | undefined): Promise<CryptoKey> {
  if (!encodedKey) throw new Error("Payment credential encryption is not configured.");
  const rawKey = decodeBase64(encodedKey);
  if (rawKey.byteLength !== 32) throw new Error("Payment credential encryption key must be 32 bytes.");
  return crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** Encrypt a gateway credential before persisting it. Store both returned fields. */
export async function encryptGatewayCredential(plaintext: string, encodedKey: string | undefined) {
  const key = await getEncryptionKey(encodedKey);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, new TextEncoder().encode(plaintext));
  return { ciphertext: encodeBase64(new Uint8Array(ciphertext)), nonce: encodeBase64(nonce), keyVersion: 1 };
}

/** Decrypt only inside trusted server-side gateway code; never return this value to a client. */
export async function decryptGatewayCredential(ciphertext: string, nonce: string, encodedKey: string | undefined): Promise<string> {
  const key = await getEncryptionKey(encodedKey);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decodeBase64(nonce) }, key, decodeBase64(ciphertext));
  return new TextDecoder().decode(plaintext);
}
