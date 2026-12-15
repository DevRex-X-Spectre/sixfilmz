import type { Env } from "../../../../server/env";
import { json, readJson, requireString } from "../../../../server/http";
import { mutateManifest, readBackup } from "../../../../server/store";

/**
 * Restores a backup. The manifest being replaced is itself backed up first,
 * so a restore can always be undone. Media files are never deleted here.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await readJson(request);
  const key = requireString(body, "key", 256);
  const backup = await readBackup(env.METADATA_BUCKET, key);
  const now = new Date().toISOString();
  const { manifest } = await mutateManifest(env.METADATA_BUCKET, () => ({
    manifest: { ...backup, updatedAt: now },
    result: null,
  }));
  return json({ manifest });
};
