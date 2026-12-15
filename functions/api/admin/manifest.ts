import type { Env } from "../../../server/env";
import { json } from "../../../server/http";
import { getPublicBaseUrl } from "../../../server/r2";
import { readManifest } from "../../../server/store";

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const stored = await readManifest(env.METADATA_BUCKET);
  return json({
    initialized: Boolean(stored),
    manifest: stored?.manifest ?? null,
    mediaBaseUrl: getPublicBaseUrl(env),
    uploadsConfigured: Boolean(
      env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_MEDIA_BUCKET_NAME,
    ),
  });
};
