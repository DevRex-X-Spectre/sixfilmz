import type { PublicContentResponse } from "../../src/content/types";
import type { Env } from "../../server/env";
import { json } from "../../server/http";
import { getPublicBaseUrl } from "../../server/r2";
import { readManifest } from "../../server/store";

/**
 * Public content feed: only published projects, with the base URL used to
 * resolve R2 storage keys. Drafts and backups never leave the server.
 */
export const onRequestGet: PagesFunction<Env> = async ({ env, request }) => {
  const stored = await readManifest(env.METADATA_BUCKET);
  const cacheControl = "public, max-age=30, stale-while-revalidate=300";

  if (!stored) {
    const body: PublicContentResponse = { initialized: false };
    return json(body, { headers: { "Cache-Control": cacheControl } });
  }

  const etag = `"${stored.etag}"`;
  if (request.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": cacheControl } });
  }

  const body: PublicContentResponse = {
    initialized: true,
    updatedAt: stored.manifest.updatedAt,
    mediaBaseUrl: getPublicBaseUrl(env),
    projects: stored.manifest.projects.filter((project) => project.status === "published"),
  };
  return json(body, { headers: { "Cache-Control": cacheControl, ETag: etag } });
};
