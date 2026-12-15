import { MEDIA_KEY_PATTERN } from "../src/content/manifest";
import type { Project } from "../src/content/types";
import type { Bucket } from "./store";

/** Storage keys owned by a project (bundled `/public` URLs are never deleted). */
export function projectKeys(project: Pick<Project, "media" | "thumbnail">): string[] {
  return [project.media.key, project.thumbnail?.key].filter(
    (key): key is string => typeof key === "string" && MEDIA_KEY_PATTERN.test(key),
  );
}

/** Returns the keys that do not exist in the bucket. */
export async function findMissingKeys(bucket: Bucket, keys: string[]): Promise<string[]> {
  const results = await Promise.all(keys.map(async (key) => ((await bucket.head(key)) ? null : key)));
  return results.filter((key): key is string => key !== null);
}

/**
 * Deletes media objects, never throwing: failures are reported so the API
 * can tell the admin which files may need manual cleanup.
 */
export async function deleteMedia(bucket: Bucket, keys: string[]): Promise<{ deleted: string[]; failed: string[] }> {
  const safe = keys.filter((key) => MEDIA_KEY_PATTERN.test(key));
  if (safe.length === 0) return { deleted: [], failed: [] };
  try {
    await bucket.delete(safe);
    return { deleted: safe, failed: [] };
  } catch (error) {
    console.error("Media deletion failed", error);
    return { deleted: [], failed: safe };
  }
}
