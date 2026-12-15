import { MEDIA_KEY_PATTERN } from "../src/content/manifest.js";
import type { MediaRef, Project } from "../src/content/types.js";
import type { ObjectStore } from "./r2.js";

/** Storage keys owned by a project (bundled `/public` URLs are never deleted). */
export function projectKeys(project: Pick<Project, "media" | "thumbnail">): string[] {
  return [project.media.key, project.thumbnail?.key].filter(
    (key): key is string => typeof key === "string" && MEDIA_KEY_PATTERN.test(key),
  );
}

/** Media references of a project that point into the media bucket. */
export function storedRefs(project: Pick<Project, "media" | "thumbnail">): (MediaRef & { key: string })[] {
  return [project.media, project.thumbnail].filter(
    (ref): ref is MediaRef & { key: string } => typeof ref?.key === "string" && MEDIA_KEY_PATTERN.test(ref.key),
  );
}

/**
 * Confirms that uploads really finished before metadata points at them:
 * each object must exist, and its stored size and type must match what the
 * admin declared. Returns one human-readable problem per failed file.
 */
export async function verifyUploads(bucket: ObjectStore, refs: (MediaRef & { key: string })[]): Promise<string[]> {
  const problems = await Promise.all(
    refs.map(async (ref) => {
      const info = await bucket.head(ref.key);
      const name = ref.key.split("/").pop() ?? ref.key;
      if (!info) return `${name}: the upload did not finish. Please upload it again.`;
      if (typeof ref.size === "number" && info.size !== ref.size) {
        return `${name}: the stored file is incomplete (${info.size} of ${ref.size} bytes). Please upload it again.`;
      }
      if (ref.contentType && info.contentType && info.contentType.split(";")[0] !== ref.contentType) {
        return `${name}: the stored file type does not match. Please upload it again.`;
      }
      return null;
    }),
  );
  return problems.filter((problem): problem is string => problem !== null);
}

/**
 * Deletes media objects, never throwing: failures are reported so the API
 * can tell the admin which files may need manual cleanup.
 */
export async function deleteMedia(bucket: ObjectStore, keys: string[]): Promise<{ deleted: string[]; failed: string[] }> {
  const safe = keys.filter((key) => MEDIA_KEY_PATTERN.test(key));
  if (safe.length === 0) return { deleted: [], failed: [] };
  try {
    await bucket.deleteMany(safe);
    return { deleted: safe, failed: [] };
  } catch (error) {
    console.error("Media deletion failed", error);
    return { deleted: [], failed: safe };
  }
}
