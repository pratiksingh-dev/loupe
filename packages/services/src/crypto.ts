/**
 * Secrets handling:
 *  - Vault: AES-256-GCM encryption for integration credentials at rest.
 *  - Signed state: HMAC-signed, expiring tokens for OAuth `state` (CSRF protection).
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const b64u = (b: Buffer) => b.toString("base64url");
const fromB64u = (s: string) => Buffer.from(s, "base64url");

function deriveKey(secret: string, purpose: string) {
  if (!secret || secret.length < 16) throw new Error("Encryption secret must be at least 16 characters");
  return createHash("sha256").update(`${purpose}:${secret}`).digest();
}

export interface Vault {
  encrypt(data: unknown): string;
  decrypt<T = unknown>(token: string): T;
}

export function createVault(secret: string): Vault {
  const key = deriveKey(secret, "vault");
  return {
    encrypt(data) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const ct = Buffer.concat([cipher.update(JSON.stringify(data), "utf8"), cipher.final()]);
      return ["v1", b64u(iv), b64u(cipher.getAuthTag()), b64u(ct)].join(".");
    },
    decrypt(token) {
      const [v, iv, tag, ct] = token.split(".");
      if (v !== "v1" || !iv || !tag || !ct) throw new Error("Malformed vault token");
      const decipher = createDecipheriv("aes-256-gcm", key, fromB64u(iv));
      decipher.setAuthTag(fromB64u(tag));
      const pt = Buffer.concat([decipher.update(fromB64u(ct)), decipher.final()]);
      return JSON.parse(pt.toString("utf8"));
    },
  };
}

export function signState(payload: Record<string, unknown>, secret: string, ttlMs = 10 * 60_000): string {
  const body = b64u(Buffer.from(JSON.stringify({ ...payload, n: b64u(randomBytes(8)), exp: Date.now() + ttlMs })));
  const sig = b64u(createHmac("sha256", deriveKey(secret, "state")).update(body).digest());
  return `${body}.${sig}`;
}

/** Returns the payload if the signature is valid and unexpired, else null. */
export function verifyState<T extends Record<string, unknown>>(token: string, secret: string): T | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", deriveKey(secret, "state")).update(body).digest();
  const given = fromB64u(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(fromB64u(body).toString("utf8")) as T & { exp: number };
    return payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
}
