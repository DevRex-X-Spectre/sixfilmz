import type { PublicContentResponse } from "../../src/content/types.js";
import {
  assertSameOrigin,
  checkLoginThrottle,
  clearLoginFailures,
  clearSessionCookie,
  createSessionToken,
  getAuthConfig,
  isAuthenticated,
  passwordMatches,
  recordLoginFailure,
  sessionCookie,
} from "../auth.js";
import { HttpError, clientAddress, json, readJson, type RouteHandler } from "../http.js";
import { getPublicBaseUrl, getStorage, isStorageConfigured } from "../r2.js";
import { readManifest } from "../store.js";

/** Browsers revalidate after 30 s; Vercel's CDN shares one copy for 30 s and serves stale while refreshing. */
const CONTENT_CACHE = "public, max-age=30, s-maxage=30, stale-while-revalidate=300";

/**
 * Public content feed: only published projects, with the base URL used to
 * resolve R2 storage keys. Drafts and backups never leave the server. Until
 * R2 is configured and initialised the site falls back to its built-in content.
 */
export const getContent: RouteHandler = async ({ request, env }) => {
  if (!isStorageConfigured(env)) {
    const body: PublicContentResponse = { initialized: false };
    return json(body, { headers: { "Cache-Control": "no-store" } });
  }
  const stored = await readManifest(getStorage(env).metadata);

  if (!stored) {
    const body: PublicContentResponse = { initialized: false };
    return json(body, { headers: { "Cache-Control": CONTENT_CACHE } });
  }

  const etag = `"${stored.etag}"`;
  if (request.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": CONTENT_CACHE } });
  }

  const body: PublicContentResponse = {
    initialized: true,
    updatedAt: stored.manifest.updatedAt,
    mediaBaseUrl: getPublicBaseUrl(env),
    projects: stored.manifest.projects.filter((project) => project.status === "published"),
  };
  return json(body, { headers: { "Cache-Control": CONTENT_CACHE, ETag: etag } });
};

export const login: RouteHandler = async ({ request, env }) => {
  assertSameOrigin(request);
  const config = getAuthConfig(env);
  const clientId = clientAddress(request);
  checkLoginThrottle(clientId);

  const body = await readJson(request);
  const password = typeof body.password === "string" ? body.password : "";
  if (!password || !(await passwordMatches(password, config))) {
    recordLoginFailure(clientId);
    throw new HttpError(401, "Incorrect password.");
  }

  clearLoginFailures(clientId);
  const token = await createSessionToken(config.secret);
  return json({ authenticated: true }, { headers: { "Set-Cookie": sessionCookie(token) } });
};

export const logout: RouteHandler = async ({ request }) => {
  assertSameOrigin(request);
  return json({ authenticated: false }, { headers: { "Set-Cookie": clearSessionCookie() } });
};

export const session: RouteHandler = async ({ request, env }) => {
  return json({ authenticated: await isAuthenticated(request, env) });
};
