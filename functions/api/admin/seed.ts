import { createSeedManifest } from "../../../src/content/seed";
import type { Env } from "../../../server/env";
import { HttpError, json } from "../../../server/http";
import { mutateManifest } from "../../../server/store";

/**
 * Imports the site's original (bundled) portfolio into R2 so it becomes
 * editable. Only allowed while no manifest exists, so it can never wipe
 * managed content.
 */
export const onRequestPost: PagesFunction<Env> = async ({ env }) => {
  const now = new Date().toISOString();
  const { manifest } = await mutateManifest(env.METADATA_BUCKET, (current) => {
    if (current) throw new HttpError(409, "Content is already managed in R2.");
    return { manifest: createSeedManifest(now), result: null };
  });
  return json({ manifest }, { status: 201 });
};
