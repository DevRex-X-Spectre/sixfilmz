import { reorderDestination } from "../../../src/content/manifest";
import type { Env } from "../../../server/env";
import { HttpError, json, readJson, requireString } from "../../../server/http";
import { mutateManifest } from "../../../server/store";

/** Saves a new order for a list destination such as the gallery grid. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await readJson(request);
  const destination = requireString(body, "destination", 64);
  const orderedIds = body.orderedIds;
  if (!Array.isArray(orderedIds) || !orderedIds.every((id) => typeof id === "string")) {
    throw new HttpError(400, '"orderedIds" must be a list of project ids.');
  }
  const now = new Date().toISOString();
  const { manifest } = await mutateManifest(env.METADATA_BUCKET, (current) => {
    if (!current) throw new HttpError(404, "Nothing to reorder yet.");
    return { manifest: reorderDestination(current, destination, orderedIds as string[], now), result: null };
  });
  return json({ manifest });
};
