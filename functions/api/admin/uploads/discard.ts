import { referencedKeys } from "../../../../src/content/manifest";
import type { Env } from "../../../../server/env";
import { HttpError, json, readJson } from "../../../../server/http";
import { deleteMedia } from "../../../../server/media";
import { readManifest } from "../../../../server/store";
import { requireMediaKey } from "../../../../server/uploads";

/**
 * Deletes uploads that were never saved to a project (e.g. the admin
 * cancelled the form). Files referenced by any project are refused.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await readJson(request);
  if (!Array.isArray(body.keys) || body.keys.length > 10) throw new HttpError(400, '"keys" must list up to 10 keys.');
  const keys = body.keys.map(requireMediaKey);
  const stored = await readManifest(env.METADATA_BUCKET);
  const inUse = stored ? referencedKeys(stored.manifest) : new Set<string>();
  const removable = keys.filter((key) => !inUse.has(key));
  const result = await deleteMedia(env.MEDIA_BUCKET, removable);
  return json(result);
};
