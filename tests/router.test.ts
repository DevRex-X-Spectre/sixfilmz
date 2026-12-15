import { describe, expect, it } from "vitest";
import { readEnv } from "../server/env.js";
import { verifyUploads } from "../server/media.js";
import { missingStorageVars } from "../server/r2.js";
import { apiPathFromUrl, handleApiRequest } from "../server/router.js";
import { FakeBucket } from "./fakeBucket.js";

const ORIGIN = "https://example.vercel.app";
const authEnv = { ADMIN_PASSWORD: "correct horse battery", SESSION_SECRET: "x".repeat(48) };

const request = (method: string, path: string, init: RequestInit = {}) =>
  new Request(`${ORIGIN}/api/${path}`, { method, ...init, headers: { Origin: ORIGIN, ...init.headers } });

describe("api router", () => {
  it("extracts the api path from request urls", () => {
    expect(apiPathFromUrl(`${ORIGIN}/api/admin/projects/abc?x=1`)).toBe("admin/projects/abc");
    expect(apiPathFromUrl("/api/content")).toBe("content");
  });

  it("serves the fallback signal when storage is not configured", async () => {
    const response = await handleApiRequest(request("GET", "content"), "content", {});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ initialized: false });
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("answers unknown routes and wrong methods with JSON errors", async () => {
    const missing = await handleApiRequest(request("GET", "nope"), "nope", authEnv);
    expect(missing.status).toBe(404);
    const wrongMethod = await handleApiRequest(request("DELETE", "content"), "content", authEnv);
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("Allow")).toBe("GET");
  });

  it("protects every admin route", async () => {
    for (const [method, path] of [
      ["GET", "admin/manifest"],
      ["POST", "admin/uploads/create"],
      ["DELETE", "admin/projects/abc"],
    ]) {
      const response = await handleApiRequest(request(method, path), path, authEnv);
      expect(response.status).toBe(401);
    }
  });

  it("explains missing storage configuration to signed-in admins", async () => {
    const login = await handleApiRequest(
      request("POST", "auth/login", { body: JSON.stringify({ password: authEnv.ADMIN_PASSWORD }), headers: { "Content-Type": "application/json" } }),
      "auth/login",
      authEnv,
    );
    expect(login.status).toBe(200);
    const cookie = (login.headers.get("Set-Cookie") ?? "").split(";")[0];
    const response = await handleApiRequest(request("GET", "admin/manifest", { headers: { Cookie: cookie } }), "admin/manifest", authEnv);
    expect(response.status).toBe(503);
    const data = (await response.json()) as { error: string };
    expect(data.error).toMatch(/R2_ACCOUNT_ID/);
  });
});

describe("configuration", () => {
  it("reads and trims only known variables", () => {
    const env = readEnv({ R2_ACCOUNT_ID: "  abc  ", R2_PUBLIC_BASE_URL: "", OTHER: "x" });
    expect(env).toEqual({ R2_ACCOUNT_ID: "abc" });
    expect(missingStorageVars(env)).toEqual([
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
      "R2_MEDIA_BUCKET_NAME",
      "R2_METADATA_BUCKET_NAME",
    ]);
  });
});

describe("upload verification", () => {
  const key = "media/videos/abcdef12/reel.mp4";

  it("accepts a complete upload", async () => {
    const bucket = new FakeBucket();
    bucket.write(key, "", { size: 1000, contentType: "video/mp4" });
    expect(await verifyUploads(bucket, [{ key, size: 1000, contentType: "video/mp4" }])).toEqual([]);
  });

  it("rejects missing, truncated and mistyped uploads", async () => {
    const bucket = new FakeBucket();
    expect(await verifyUploads(bucket, [{ key, size: 1000 }])).toEqual([expect.stringMatching(/did not finish/)]);
    bucket.write(key, "", { size: 400, contentType: "video/mp4" });
    expect(await verifyUploads(bucket, [{ key, size: 1000 }])).toEqual([expect.stringMatching(/incomplete/)]);
    expect(await verifyUploads(bucket, [{ key, size: 400, contentType: "video/webm" }])).toEqual([
      expect.stringMatching(/type does not match/),
    ]);
  });
});
