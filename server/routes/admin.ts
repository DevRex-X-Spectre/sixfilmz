import { referencedKeys, removeProject, reorderDestination, setProjectStatus } from "../../src/content/manifest.js";
import { createSeedManifest } from "../../src/content/seed.js";
import { HttpError, json, readJson, requireString, type RouteHandler } from "../http.js";
import { deleteMedia, projectKeys } from "../media.js";
import { saveProject } from "../projects.js";
import { getPublicBaseUrl, getStorage } from "../r2.js";
import { listBackups, mutateManifest, readBackup, readManifest } from "../store.js";

function projectId(params: Record<string, string>): string {
  const id = params.id;
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(id)) throw new HttpError(400, "Invalid project id.");
  return id;
}

export const getAdminManifest: RouteHandler = async ({ env }) => {
  const storage = getStorage(env);
  const stored = await readManifest(storage.metadata);
  return json({
    initialized: Boolean(stored),
    manifest: stored?.manifest ?? null,
    mediaBaseUrl: getPublicBaseUrl(env),
    // getStorage() above throws a clear 503 when R2 is not configured.
    uploadsConfigured: true,
  });
};

export const createProject: RouteHandler = async ({ request, env }) => {
  const body = await readJson(request);
  return json(await saveProject(getStorage(env), body), { status: 201 });
};

export const updateProject: RouteHandler = async ({ request, env, params }) => {
  const id = projectId(params);
  const body = await readJson(request);
  return json(await saveProject(getStorage(env), body, id));
};

/**
 * Removes the project from the manifest first (so the site never points at
 * deleted files), then deletes its media. Media deletion failures are
 * reported as warnings rather than failing the request.
 */
export const deleteProject: RouteHandler = async ({ env, params }) => {
  const id = projectId(params);
  const storage = getStorage(env);
  const now = new Date().toISOString();
  const { result, manifest } = await mutateManifest(storage.metadata, (current) => {
    if (!current) throw new HttpError(404, "Project not found.");
    const outcome = removeProject(current, id, now);
    return { manifest: outcome.manifest, result: outcome.removed };
  });

  const stillUsed = referencedKeys(manifest);
  const keys = projectKeys(result).filter((key) => !stillUsed.has(key));
  const { failed } = await deleteMedia(storage.media, keys);
  const warnings =
    failed.length > 0
      ? [`"${result.title}" was removed from the site, but ${failed.length} file(s) could not be deleted from storage.`]
      : [];
  return json({ deleted: id, warnings });
};

export const setStatus: RouteHandler = async ({ request, env, params }) => {
  const id = projectId(params);
  const body = await readJson(request);
  const status = body.status;
  if (status !== "draft" && status !== "published") throw new HttpError(400, 'Status must be "draft" or "published".');
  const now = new Date().toISOString();
  const { manifest } = await mutateManifest(getStorage(env).metadata, (current) => {
    if (!current) throw new HttpError(404, "Project not found.");
    return { manifest: setProjectStatus(current, id, status, now), result: null };
  });
  return json({ project: manifest.projects.find((project) => project.id === id) });
};

/** Saves a new order for a list destination such as the gallery grid. */
export const reorder: RouteHandler = async ({ request, env }) => {
  const body = await readJson(request);
  const destination = requireString(body, "destination", 64);
  const orderedIds = body.orderedIds;
  if (!Array.isArray(orderedIds) || !orderedIds.every((id) => typeof id === "string")) {
    throw new HttpError(400, '"orderedIds" must be a list of project ids.');
  }
  const now = new Date().toISOString();
  const { manifest } = await mutateManifest(getStorage(env).metadata, (current) => {
    if (!current) throw new HttpError(404, "Nothing to reorder yet.");
    return { manifest: reorderDestination(current, destination, orderedIds as string[], now), result: null };
  });
  return json({ manifest });
};

/**
 * Imports the site's original (bundled) portfolio into R2 so it becomes
 * editable. Only allowed while no manifest exists, so it can never wipe
 * managed content.
 */
export const seed: RouteHandler = async ({ env }) => {
  const now = new Date().toISOString();
  const { manifest } = await mutateManifest(getStorage(env).metadata, (current) => {
    if (current) throw new HttpError(409, "Content is already managed in R2.");
    return { manifest: createSeedManifest(now), result: null };
  });
  return json({ manifest }, { status: 201 });
};

export const getBackups: RouteHandler = async ({ env }) => {
  return json({ backups: await listBackups(getStorage(env).metadata) });
};

/**
 * Restores a backup. The manifest being replaced is itself backed up first,
 * so a restore can always be undone. Media files are never deleted here.
 */
export const restoreBackup: RouteHandler = async ({ request, env }) => {
  const body = await readJson(request);
  const key = requireString(body, "key", 256);
  const metadata = getStorage(env).metadata;
  const backup = await readBackup(metadata, key);
  const now = new Date().toISOString();
  const { manifest } = await mutateManifest(metadata, () => ({
    manifest: { ...backup, updatedAt: now },
    result: null,
  }));
  return json({ manifest });
};
