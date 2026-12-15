import { isManifest } from "../src/content/manifest.js";
import type { Manifest } from "../src/content/types.js";
import { HttpError } from "./http.js";
import type { ObjectStore } from "./r2.js";

/**
 * Manifest persistence in R2 with backup protection:
 *
 * - Every write first copies the current manifest to `metadata/backups/`.
 * - Writes are conditional on the ETag that was read (S3 `If-Match`), and the
 *   very first write on `If-None-Match: *`, so two concurrent edits can never
 *   silently overwrite each other; conflicting writes are retried against the
 *   fresh manifest.
 * - Only the newest MAX_BACKUPS backups are kept.
 */

export const MANIFEST_KEY = "metadata/manifest.json";
export const BACKUP_PREFIX = "metadata/backups/";
export const MAX_BACKUPS = 50;
const MAX_ATTEMPTS = 4;

export type StoredManifest = { manifest: Manifest; etag: string; body: string };

export async function readManifest(bucket: ObjectStore): Promise<StoredManifest | null> {
  const object = await bucket.getText(MANIFEST_KEY);
  if (!object) return null;
  const body = object.body;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new HttpError(500, "The content manifest is corrupted. Restore a backup from the admin dashboard.");
  }
  if (!isManifest(parsed)) {
    throw new HttpError(500, "The content manifest has an unexpected format. Restore a backup from the admin dashboard.");
  }
  return { manifest: parsed, etag: object.etag, body };
}

export function backupKey(now: string, nonce: string): string {
  return `${BACKUP_PREFIX}manifest-${now.replace(/[:.]/g, "-")}-${nonce}.json`;
}

function randomNonce(): string {
  return crypto.randomUUID().slice(0, 8);
}

const JSON_CONTENT = { contentType: "application/json; charset=utf-8", cacheControl: "no-store" };

export type MutationOutcome<T> = { manifest: Manifest; result: T };

/**
 * Read-modify-write of the manifest. `mutate` receives the current manifest
 * (or null when none exists yet) and must be a pure function of it, since it
 * may be called again if another write wins the race.
 */
export async function mutateManifest<T>(
  bucket: ObjectStore,
  mutate: (current: Manifest | null) => MutationOutcome<T> | Promise<MutationOutcome<T>>,
  now: () => string = () => new Date().toISOString(),
): Promise<MutationOutcome<T> & { etag: string }> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const current = await readManifest(bucket);
    const outcome = await mutate(current ? structuredClone(current.manifest) : null);
    const body = JSON.stringify(outcome.manifest, null, 2);

    let backup: string | null = null;
    if (current) {
      backup = backupKey(now(), randomNonce());
      await bucket.putText(backup, current.body, JSON_CONTENT);
    }

    const written = await bucket.putText(MANIFEST_KEY, body, {
      ...JSON_CONTENT,
      ...(current ? { ifMatch: current.etag } : { ifNoneMatch: "*" as const }),
    });

    if (written) {
      await pruneBackups(bucket).catch((error) => console.warn("Backup pruning failed", error));
      return { ...outcome, etag: written.etag };
    }

    // Another write landed first: drop the redundant backup and retry.
    if (backup) await bucket.deleteMany([backup]).catch(() => undefined);
  }
  throw new HttpError(409, "Content was being updated at the same time. Please try again.");
}

export type BackupInfo = { key: string; uploaded: string; size: number };

export async function listBackups(bucket: ObjectStore): Promise<BackupInfo[]> {
  const objects = await bucket.list(BACKUP_PREFIX);
  const backups = objects.map((object) => ({ key: object.key, uploaded: object.lastModified ?? "", size: object.size }));
  // Keys embed an ISO timestamp, so lexical order is chronological.
  return backups.sort((a, b) => b.key.localeCompare(a.key));
}

export async function pruneBackups(bucket: ObjectStore, keep = MAX_BACKUPS): Promise<number> {
  const backups = await listBackups(bucket);
  const stale = backups.slice(keep).map((backup) => backup.key);
  if (stale.length > 0) await bucket.deleteMany(stale);
  return stale.length;
}

export async function readBackup(bucket: ObjectStore, key: string): Promise<Manifest> {
  if (!key.startsWith(BACKUP_PREFIX) || key.includes("..")) throw new HttpError(400, "Invalid backup key.");
  const object = await bucket.getText(key);
  if (!object) throw new HttpError(404, "Backup not found.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(object.body);
  } catch {
    throw new HttpError(422, "This backup is not valid JSON.");
  }
  if (!isManifest(parsed)) throw new HttpError(422, "This backup does not contain a valid manifest.");
  return parsed;
}
