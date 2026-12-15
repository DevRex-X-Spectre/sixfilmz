import type { Env } from "./env.js";
import { HttpError } from "./http.js";

/**
 * Stateless admin sessions: an HMAC-SHA256 signed token kept in an
 * HttpOnly, Secure, SameSite=Strict cookie. No database required.
 */

export const SESSION_COOKIE = "six_admin_session";
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
const MIN_SECRET_LENGTH = 32;

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
}

/** Constant-time comparison of two byte arrays. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export type AuthConfig = { password: string; secret: string };

export function getAuthConfig(env: Env): AuthConfig {
  const password = env.ADMIN_PASSWORD ?? "";
  const secret = env.SESSION_SECRET ?? "";
  if (password.length < 12 || secret.length < MIN_SECRET_LENGTH) {
    throw new HttpError(
      503,
      "Admin access is not configured. Set ADMIN_PASSWORD (12+ characters) and SESSION_SECRET (32+ characters).",
    );
  }
  return { password, secret };
}

/** Compares HMAC digests so timing does not leak the password length or content. */
export async function passwordMatches(candidate: string, config: AuthConfig): Promise<boolean> {
  const [a, b] = await Promise.all([hmac(config.secret, `pw:${candidate}`), hmac(config.secret, `pw:${config.password}`)]);
  return timingSafeEqual(a, b);
}

type SessionPayload = { sub: "admin"; iat: number; exp: number };

export async function createSessionToken(secret: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<string> {
  const payload: SessionPayload = { sub: "admin", iat: nowSeconds, exp: nowSeconds + SESSION_TTL_SECONDS };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = toBase64Url(await hmac(secret, `session:${body}`));
  return `${body}.${signature}`;
}

export async function verifySessionToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return false;
  let provided: Uint8Array;
  try {
    provided = fromBase64Url(signature);
  } catch {
    return false;
  }
  const expected = await hmac(secret, `session:${body}`);
  if (!timingSafeEqual(provided, expected)) return false;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as Partial<SessionPayload>;
    return payload.sub === "admin" && typeof payload.exp === "number" && payload.exp > nowSeconds;
  } catch {
    return false;
  }
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    if (rawName === name) return rest.join("=");
  }
  return null;
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

export async function isAuthenticated(request: Request, env: Env): Promise<boolean> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return false;
  const { secret } = getAuthConfig(env);
  return verifySessionToken(token, secret);
}

/**
 * CSRF defence for state-changing requests: the browser-provided Origin
 * must match the API's own origin (in addition to the SameSite=Strict cookie).
 */
export function assertSameOrigin(request: Request): void {
  if (request.method === "GET" || request.method === "HEAD") return;
  const origin = request.headers.get("Origin");
  if (!origin || origin !== new URL(request.url).origin) {
    throw new HttpError(403, "Cross-origin request blocked.");
  }
}

/** Best-effort, per-isolate throttle for login attempts. */
const attempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 8;
const WINDOW_MS = 15 * 60 * 1000;

export function checkLoginThrottle(clientId: string, now = Date.now()): void {
  const entry = attempts.get(clientId);
  if (entry && entry.resetAt > now && entry.count >= MAX_ATTEMPTS) {
    throw new HttpError(429, "Too many login attempts. Try again in a few minutes.");
  }
}

export function recordLoginFailure(clientId: string, now = Date.now()): void {
  const entry = attempts.get(clientId);
  if (!entry || entry.resetAt <= now) attempts.set(clientId, { count: 1, resetAt: now + WINDOW_MS });
  else entry.count += 1;
  if (attempts.size > 5000) attempts.clear();
}

export function clearLoginFailures(clientId: string): void {
  attempts.delete(clientId);
}
