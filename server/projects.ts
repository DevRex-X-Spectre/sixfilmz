import {
  createEmptyManifest,
  referencedKeys,
  upsertProject,
  validateProjectInput,
  type UpsertResult,
} from "../src/content/manifest.js";
import { HttpError } from "./http.js";
import { deleteMedia, storedRefs, verifyUploads } from "./media.js";
import type { Storage } from "./r2.js";
import { mutateManifest, readManifest } from "./store.js";

export type SaveProjectResponse = {
  project: UpsertResult["project"];
  displaced: UpsertResult["displaced"];
  warnings: string[];
};

/** Shared create/update flow: validate, verify uploads finished, write, clean up replaced files. */
export async function saveProject(storage: Storage, body: unknown, id?: string): Promise<SaveProjectResponse> {
  const parsed = validateProjectInput(body);
  if (!parsed.ok) throw new HttpError(422, "Please fix the highlighted fields.", parsed.errors);

  // Only newly referenced uploads need checking; existing ones were verified before.
  const current = await readManifest(storage.metadata);
  const knownKeys = current ? referencedKeys(current.manifest) : new Set<string>();
  const newRefs = storedRefs(parsed.value).filter((ref) => !knownKeys.has(ref.key));
  const problems = await verifyUploads(storage.media, newRefs);
  if (problems.length > 0) {
    throw new HttpError(422, "An uploaded file could not be verified in storage.", problems);
  }

  const now = new Date().toISOString();
  const { result, manifest } = await mutateManifest(storage.metadata, (existing) => {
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
  const { failed } = await deleteMedia(storage.media, orphaned);
  if (failed.length > 0) warnings.push(`Saved, but ${failed.length} replaced file(s) could not be removed from storage.`);

  return { project: result.project, displaced: result.displaced, warnings };
}
