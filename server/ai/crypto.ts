// Encryption for AI provider keys stored in public.ai_provider_keys.
//
// AES-256-GCM with a random 12-byte IV. The 32-byte key comes from AI_KEYS_SECRET when it is set
// (recommended: any long random string), otherwise it is derived from SUPABASE_SERVICE_ROLE_KEY.
// Changing whichever secret is in use makes the stored keys unreadable: they then have to be
// entered again in the admin console. The database only ever holds ciphertext.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const VERSION = "v1";

function secretKey(): Buffer | null {
  const own = process.env.AI_KEYS_SECRET;
  if (own && own.length >= 16) return createHash("sha256").update(`ov-ai-keys:${own}`).digest();
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (service) return createHash("sha256").update(`ov-ai-keys-from-service-role:${service}`).digest();
  return null;
}

export function encryptionAvailable(): boolean {
  return secretKey() !== null;
}

export function encryptionSource(): "AI_KEYS_SECRET" | "SUPABASE_SERVICE_ROLE_KEY" | null {
  const own = process.env.AI_KEYS_SECRET;
  if (own && own.length >= 16) return "AI_KEYS_SECRET";
  return process.env.SUPABASE_SERVICE_ROLE_KEY ? "SUPABASE_SERVICE_ROLE_KEY" : null;
}

export function encryptSecret(plain: string): string {
  const key = secretKey();
  if (!key) throw new Error("No encryption secret is configured on the server.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION}:${Buffer.concat([iv, tag, body]).toString("base64")}`;
}

/** Returns null when the value cannot be decrypted (wrong secret, corrupted value). */
export function decryptSecret(stored: string): string | null {
  const key = secretKey();
  if (!key || !stored.startsWith(`${VERSION}:`)) return null;
  try {
    const raw = Buffer.from(stored.slice(VERSION.length + 1), "base64");
    if (raw.length < 29) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** Last 4 characters, for telling keys apart in the console. */
export function keyHint(plain: string): string {
  const t = plain.trim();
  return t.length <= 8 ? "••••" : `…${t.slice(-4)}`;
}
