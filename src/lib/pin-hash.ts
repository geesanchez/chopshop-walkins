import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "crypto";

export type SessionScope = "staff" | "kiosk";

interface PhoneVerification {
  phone: string;
  jti: string;
  expiresAt: number;
}

export function isDemoMode(): boolean {
  return (
    process.env.NEXT_PUBLIC_DEMO_MODE === "true" &&
    process.env.NODE_ENV !== "production"
  );
}

// --- PIN hashing (scrypt with legacy HMAC-SHA256 / SHA-256 verification) ---

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 }).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function isModernPinHash(stored: string): boolean {
  return stored.startsWith("scrypt:");
}

export function verifyPin(pin: string, stored: string): boolean {
  if (stored.startsWith("scrypt:")) {
    const parts = stored.split(":");
    if (parts.length !== 3) return false;
    const [, salt, hash] = parts;
    try {
      const candidate = scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 });
      const expected = Buffer.from(hash, "hex");
      if (candidate.length !== expected.length) return false;
      return timingSafeEqual(candidate, expected);
    } catch {
      return false;
    }
  }

  // Legacy unsalted SHA-256 (no colon separator)
  if (!stored.includes(":")) {
    const legacy = createHash("sha256").update(pin).digest("hex");
    try {
      const a = Buffer.from(legacy, "hex");
      const b = Buffer.from(stored, "hex");
      return a.length === b.length && timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  // Legacy salted HMAC-SHA256
  const [salt, hash] = stored.split(":");
  const candidate = createHmac("sha256", salt).update(pin).digest("hex");
  try {
    const a = Buffer.from(candidate, "hex");
    const b = Buffer.from(hash, "hex");
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// --- Signed token helpers ---

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (secret) return secret;
  if (isDemoMode()) return "local-demo-only-session-secret-not-for-prod";
  throw new Error("SESSION_SECRET environment variable is required");
}

export function hashAuthAttemptKey(bucket: string, value: string): string {
  return createHmac("sha256", getSessionSecret())
    .update(`auth-attempt:${bucket}:${value}`)
    .digest("hex");
}

function signPayload(payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("hex");
  return `${encoded}.${signature}`;
}

function parseSignedPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  try {
    const expected = createHmac("sha256", getSessionSecret())
      .update(encoded)
      .digest("hex");
    const a = Buffer.from(sig, "hex");
    const b = Buffer.from(expected, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const json = Buffer.from(encoded, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

// --- Scoped, expiring, revocable session tokens ---

const DEFAULT_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

export function createSessionToken(
  scope: SessionScope = "staff",
  pinVersion = 1,
  ttlMs = DEFAULT_SESSION_TTL_MS
): string {
  return signPayload({
    scope,
    v: pinVersion,
    exp: Date.now() + ttlMs,
    jti: randomBytes(16).toString("hex"),
  });
}

export function verifySessionToken(
  token: string,
  requiredScope: SessionScope = "staff",
  currentPinVersion = 1
): boolean {
  const payload = parseSignedPayload(token);
  if (!payload) return false;
  if (payload.scope !== requiredScope) return false;
  if (typeof payload.exp !== "number" || payload.exp <= Date.now()) return false;
  if (typeof payload.v !== "number" || payload.v !== currentPinVersion) return false;
  return true;
}

// --- Signed single-use phone verification cookie token ---

const PHONE_VERIFY_TTL_MS = 10 * 60 * 1000; // 10 minutes

export function createPhoneVerifiedToken(phoneE164: string): string {
  return signPayload({
    kind: "phone_verified",
    phone: phoneE164,
    exp: Date.now() + PHONE_VERIFY_TTL_MS,
    jti: randomUUID(),
  });
}

export function verifyPhoneVerifiedToken(token: string): PhoneVerification | null {
  const payload = parseSignedPayload(token);
  if (!payload || payload.kind !== "phone_verified") return null;
  if (typeof payload.phone !== "string" || !/^\+1\d{10}$/.test(payload.phone)) {
    return null;
  }
  if (
    typeof payload.jti !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(payload.jti)
  ) {
    return null;
  }
  if (
    typeof payload.exp !== "number" ||
    !Number.isSafeInteger(payload.exp) ||
    payload.exp <= Date.now()
  ) {
    return null;
  }
  return { phone: payload.phone, jti: payload.jti, expiresAt: payload.exp };
}
