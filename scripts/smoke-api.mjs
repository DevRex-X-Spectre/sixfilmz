// Smoke test for the compiled API (run by `npm run check:api` in CI).
//
// Loads the tsc output with plain Node ESM, exactly as Vercel's Node.js
// runtime loads api/router.ts, and exercises the real routes, including
// presigned URL generation (which runs offline). Fails on any mismatch.
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const out = path.resolve(process.argv[2] ?? ".api-check");
const entry = await import(pathToFileURL(path.join(out, "api/router.js")).href);

const ORIGIN = "https://sixfilmz.vercel.app";
const env = {
  ADMIN_PASSWORD: "smoke-test-password",
  SESSION_SECRET: "s".repeat(48),
  R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  R2_ACCESS_KEY_ID: "AKIASMOKETEST",
  R2_SECRET_ACCESS_KEY: "smoke-secret",
  R2_MEDIA_BUCKET_NAME: "sixfilmz-media",
  R2_METADATA_BUCKET_NAME: "sixfilmz-metadata",
  R2_PUBLIC_BASE_URL: "https://pub-example.r2.dev",
};

/** Calls the Vercel entry the way the vercel.json rewrite does. */
function call(method, route, { body, cookie, origin = ORIGIN } = {}) {
  const headers = new Headers({ Origin: origin });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (cookie) headers.set("Cookie", cookie);
  const url = `${ORIGIN}/api/router?__route=${encodeURIComponent(route)}`;
  const request = new Request(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return entry[method](request);
}

// 1. Without storage configured, the public feed falls back gracefully.
{
  const response = await call("GET", "content");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { initialized: false });
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
}

Object.assign(process.env, env);

// 2. Routing: unknown paths and wrong methods.
assert.equal((await call("GET", "nope")).status, 404);
assert.equal((await call("GET", "auth/login")).status, 405);

// 3. Admin routes require a session.
{
  const response = await call("GET", "admin/manifest");
  assert.equal(response.status, 401);
}

// 4. Login: cross-origin blocked, wrong password refused, right password sets a secure cookie.
assert.equal((await call("POST", "auth/login", { body: { password: env.ADMIN_PASSWORD }, origin: "https://evil.example" })).status, 403);
assert.equal((await call("POST", "auth/login", { body: { password: "wrong-password!" } })).status, 401);
const login = await call("POST", "auth/login", { body: { password: env.ADMIN_PASSWORD } });
assert.equal(login.status, 200);
const setCookie = login.headers.get("set-cookie") ?? "";
assert.match(setCookie, /six_admin_session=.+; Path=\/; HttpOnly; Secure; SameSite=Strict/);
const cookie = setCookie.split(";")[0];

// 5. Upload authorisation returns a presigned R2 URL; no credentials leak.
{
  const response = await call("POST", "admin/uploads/create", {
    cookie,
    body: { purpose: "photo", filename: "Hero Shot.JPG", contentType: "image/jpeg", size: 5_000_000 },
  });
  assert.equal(response.status, 200, await response.clone().text());
  const data = await response.json();
  assert.equal(data.mode, "single");
  assert.match(data.key, /^media\/photos\/[0-9a-f-]+\/Hero-Shot\.jpg$/);
  const url = new URL(data.url);
  const r2Host = `${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  assert.ok(
    url.hostname === `${env.R2_MEDIA_BUCKET_NAME}.${r2Host}` ||
      (url.hostname === r2Host && url.pathname.startsWith(`/${env.R2_MEDIA_BUCKET_NAME}/`)),
    `unexpected upload URL host: ${url.host}${url.pathname}`,
  );
  assert.ok(url.searchParams.get("X-Amz-Signature"));
  assert.ok(Number(url.searchParams.get("X-Amz-Expires")) <= 900, "presigned URLs must be short-lived");
  const signed = url.searchParams.get("X-Amz-SignedHeaders") ?? "";
  assert.ok(signed.includes("content-type") && signed.includes("cache-control"), signed);
  assert.ok(![...url.searchParams.keys()].some((name) => /checksum/i.test(name)), "no checksum params in browser URLs");
  assert.ok(!data.url.includes(env.R2_SECRET_ACCESS_KEY));
  assert.deepEqual(data.headers, { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable" });
}

// 6. Validation happens before storage is touched.
{
  const response = await call("POST", "admin/uploads/create", {
    cookie,
    body: { purpose: "photo", filename: "x.exe", contentType: "application/x-msdownload", size: 10 },
  });
  assert.equal(response.status, 422);
}

console.log("API smoke test passed.");
