import { describe, expect, it } from "vitest";
import {
  SESSION_TTL_SECONDS,
  assertSameOrigin,
  createSessionToken,
  getAuthConfig,
  passwordMatches,
  readCookie,
  timingSafeEqual,
  verifySessionToken,
} from "../server/auth.js";
import type { Env } from "../server/env.js";

const SECRET = "x".repeat(48);

describe("sessions", () => {
  it("round-trips a signed token", async () => {
    const token = await createSessionToken(SECRET, 1000);
    expect(await verifySessionToken(token, SECRET, 1001)).toBe(true);
  });

  it("rejects expired, tampered and foreign tokens", async () => {
    const token = await createSessionToken(SECRET, 1000);
    expect(await verifySessionToken(token, SECRET, 1000 + SESSION_TTL_SECONDS + 1)).toBe(false);
    expect(await verifySessionToken(`${token}x`, SECRET, 1001)).toBe(false);
    expect(await verifySessionToken(token, "y".repeat(48), 1001)).toBe(false);
    const [, signature] = token.split(".");
    const forged = `${btoa(JSON.stringify({ sub: "admin", iat: 0, exp: 9e9 })).replace(/=+$/, "")}.${signature}`;
    expect(await verifySessionToken(forged, SECRET, 1001)).toBe(false);
    expect(await verifySessionToken("garbage", SECRET, 1001)).toBe(false);
  });
});

describe("password and config", () => {
  const env = { ADMIN_PASSWORD: "correct horse battery", SESSION_SECRET: SECRET } as Env;

  it("checks the password", async () => {
    const config = getAuthConfig(env);
    expect(await passwordMatches("correct horse battery", config)).toBe(true);
    expect(await passwordMatches("wrong", config)).toBe(false);
  });

  it("refuses to run with weak configuration", () => {
    expect(() => getAuthConfig({ ...env, SESSION_SECRET: "short" })).toThrow(/not configured/);
    expect(() => getAuthConfig({ ...env, ADMIN_PASSWORD: undefined })).toThrow(/not configured/);
  });

  it("compares bytes in constant time", () => {
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
  });
});

describe("request guards", () => {
  it("reads cookies", () => {
    const request = new Request("https://site.test/api", { headers: { Cookie: "a=1; six_admin_session=abc.def; b=2" } });
    expect(readCookie(request, "six_admin_session")).toBe("abc.def");
    expect(readCookie(request, "missing")).toBeNull();
  });

  it("blocks cross-origin writes", () => {
    const ok = new Request("https://site.test/api/admin/x", { method: "POST", headers: { Origin: "https://site.test" } });
    const evil = new Request("https://site.test/api/admin/x", { method: "POST", headers: { Origin: "https://evil.test" } });
    const missing = new Request("https://site.test/api/admin/x", { method: "POST" });
    expect(() => assertSameOrigin(ok)).not.toThrow();
    expect(() => assertSameOrigin(evil)).toThrow();
    expect(() => assertSameOrigin(missing)).toThrow();
    expect(() => assertSameOrigin(new Request("https://site.test/api/admin/x"))).not.toThrow();
  });
});
