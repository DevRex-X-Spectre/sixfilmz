import { referencedKeys, removeProject } from "../../../../../src/content/manifest";
import type { Env } from "../../../../../server/env";
import { HttpError, json, readJson } from "../../../../../server/http";
import { deleteMedia, projectKeys } from "../../../../../server/media";
import { saveProject } from "../../../../../server/projects";
import { mutateManifest } from "../../../../../server/store";

function projectId(params: Record<string, string | string[]>): string {
  const id = params.id;
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(id)) throw new HttpError(400, "Invalid project id.");
  return id;
}

export const onRequestPut: PagesFunction<Env> = async ({ request, env, params }) => {
  const id = projectId(params);
  const body = await readJson(request);
  return json(await saveProject(env, body, id));
};

/**
 * Removes the project from the manifest first (so the site never points at
 * deleted files), then deletes its media. Media deletion failures are
 * reported as warnings rather than failing the request.
 */
export const onRequestDelete: PagesFunction<Env> = async ({ env, params }) => {
  const id = projectId(params);
  const now = new Date().toISOString();
  const { result, manifest } = await mutateManifest(env.METADATA_BUCKET, (current) => {
    if (!current) throw new HttpError(404, "Project not found.");
    const outcome = removeProject(current, id, now);
    return { manifest: outcome.manifest, result: outcome.removed };
  });

  const stillUsed = referencedKeys(manifest);
  const keys = projectKeys(result).filter((key) => !stillUsed.has(key));
  const { failed } = await deleteMedia(env.MEDIA_BUCKET, keys);
  const warnings =
    failed.length > 0
      ? [`"${result.title}" was removed from the site, but ${failed.length} file(s) could not be deleted from storage.`]
      : [];
  return json({ deleted: id, warnings });
};
