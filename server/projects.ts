import {
  createEmptyManifest,
  referencedKeys,
  upsertProject,
  validateProjectInput,
  type UpsertResult,
} from "../src/content/manifest";
import type { Env } from "./env";
import { HttpError } from "./http";
import { deleteMedia, findMissingKeys, projectKeys } from "./media";
import { mutateManifest, readManifest } from "./store";

export type SaveProjectResponse = {
  project: UpsertResult["project"];
  displaced: UpsertResult["displaced"];
  warnings: string[];
};

/** Shared create/update flow: validate, verify uploads exist, write, clean up replaced files. */
export async function saveProject(env: Env, body: unknown, id?: string): Promise<SaveProjectResponse> {
  const parsed = validateProjectInput(body);
  if (!parsed.ok) throw new HttpError(422, "Please fix the highlighted fields.", parsed.errors);

  // Only newly referenced uploads need checking; existing ones were verified before.
  const current = await readManifest(env.METADATA_BUCKET);
  const knownKeys = current ? referencedKeys(current.manifest) : new Set<string>();
  const newKeys = projectKeys(parsed.value).filter((key) => !knownKeys.has(key));
  const missing = await findMissingKeys(env.MEDIA_BUCKET, newKeys);
  if (missing.length > 0) {
    throw new HttpError(422, "An uploaded file could not be found in storage. Please upload it again.", missing);
  }

  const now = new Date().toISOString();
  const { result, manifest } = await mutateManifest(env.METADATA_BUCKET, (existing) => {
    const outcome = upsertProject(existing ?? createEmptyManifest(now), parsed.value, {
      id,
      now,
      generateId: () => crypto.randomUUID(),
    });
    return { manifest: outcome.manifest, result: outcome };
  });

  const warnings: string[] = [];
  const stillUsed = referencedKeys(manifest);
  const orphaned = result.releasedKeys.filter((key) => !stillUsed.has(key));
  const { failed } = await deleteMedia(env.MEDIA_BUCKET, orphaned);
  if (failed.length > 0) warnings.push(`Saved, but ${failed.length} replaced file(s) could not be removed from storage.`);

  return { project: result.project, displaced: result.displaced, warnings };
}
