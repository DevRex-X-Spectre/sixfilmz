import { referencedKeys } from "../../src/content/manifest.js";
import {
  MAX_PARTS_PER_REQUEST,
  MEDIA_CACHE_CONTROL,
  MULTIPART_PART_SIZE,
  MULTIPART_THRESHOLD,
  buildObjectKey,
  checkUpload,
  isUploadPurpose,
} from "../../src/content/uploads.js";
import { HttpError, json, readJson, requireString, type RouteHandler } from "../http.js";
import { deleteMedia } from "../media.js";
import { getStorage } from "../r2.js";
import { readManifest } from "../store.js";
import { requireMediaKey, requireUploadId } from "../uploads.js";

/*
 * Upload authorisation only. File bytes never pass through these handlers:
 * the browser PUTs them straight to R2 using the presigned URLs issued here,
 * and every request body below is a small JSON document.
 */

/**
 * Starts an upload. Small files get a single presigned PUT URL; large files
 * get a multipart upload whose parts the browser sends straight to R2.
 */
export const createUpload: RouteHandler = async ({ request, env }) => {
  const body = await readJson(request);
  const purpose = body.purpose;
  if (!isUploadPurpose(purpose)) throw new HttpError(400, '"purpose" must be video, photo or thumbnail.');
  const filename = requireString(body, "filename", 255);
  const contentType = requireString(body, "contentType", 100);
  const size = typeof body.size === "number" ? body.size : Number.NaN;

  const problem = checkUpload(purpose, contentType, size);
  if (problem) throw new HttpError(422, problem);

  const { media } = getStorage(env);
  const key = buildObjectKey(purpose, crypto.randomUUID(), filename);
  const options = { contentType, cacheControl: MEDIA_CACHE_CONTROL };

  if (size < MULTIPART_THRESHOLD) {
    const { url, headers } = await media.presignPut(key, options);
    return json({ mode: "single", key, url, headers });
  }

  const uploadId = await media.createMultipart(key, options);
  return json({ mode: "multipart", key, uploadId, partSize: MULTIPART_PART_SIZE });
};

/** Issues presigned URLs for specific parts of a multipart upload. */
export const presignParts: RouteHandler = async ({ request, env }) => {
  const body = await readJson(request);
  const key = requireMediaKey(body.key);
  const uploadId = requireUploadId(body.uploadId);
  const partNumbers = body.partNumbers;
  if (
    !Array.isArray(partNumbers) ||
    partNumbers.length === 0 ||
    partNumbers.length > MAX_PARTS_PER_REQUEST ||
    !partNumbers.every((n) => Number.isInteger(n) && n >= 1 && n <= 10000)
  ) {
    throw new HttpError(400, `"partNumbers" must list 1-${MAX_PARTS_PER_REQUEST} part numbers between 1 and 10000.`);
  }

  const { media } = getStorage(env);
  const urls = await Promise.all(
    (partNumbers as number[]).map(async (partNumber) => ({
      partNumber,
      url: await media.presignPart(key, uploadId, partNumber),
    })),
  );
  return json({ urls });
};

/**
 * Interrupted-upload recovery: lists the parts R2 already holds for an
 * unfinished multipart upload, so the browser only sends what is missing.
 */
export const resumeUpload: RouteHandler = async ({ request, env }) => {
  const body = await readJson(request);
  const key = requireMediaKey(body.key);
  const uploadId = requireUploadId(body.uploadId);
  const parts = await getStorage(env).media.listParts(key, uploadId);
  if (!parts) throw new HttpError(404, "This upload has expired. It will start again from the beginning.");
  return json({ parts });
};

type CompletedPart = { partNumber: number; etag: string };

function isCompletedPart(value: unknown): value is CompletedPart {
  if (typeof value !== "object" || value === null) return false;
  const part = value as Record<string, unknown>;
  return (
    Number.isInteger(part.partNumber) &&
    (part.partNumber as number) >= 1 &&
    (part.partNumber as number) <= 10000 &&
    typeof part.etag === "string" &&
    part.etag.length > 0 &&
    part.etag.length <= 200
  );
}

export const completeUpload: RouteHandler = async ({ request, env }) => {
  const body = await readJson(request);
  const key = requireMediaKey(body.key);
  const uploadId = requireUploadId(body.uploadId);
  const parts = body.parts;
  if (!Array.isArray(parts) || parts.length === 0 || parts.length > 10000 || !parts.every(isCompletedPart)) {
    throw new HttpError(400, '"parts" must list every uploaded part with its partNumber and etag.');
  }
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  const { media } = getStorage(env);

  try {
    await media.completeMultipart(key, uploadId, sorted);
  } catch (error) {
    console.error("Multipart completion failed", error);
    throw new HttpError(502, "Storage could not assemble the uploaded file. Please upload it again.");
  }

  // Confirm the assembled object exists (and has the expected size, if given).
  const info = await media.head(key);
  const expected = typeof body.size === "number" ? body.size : undefined;
  if (!info || (expected !== undefined && info.size !== expected)) {
    throw new HttpError(502, "The uploaded file is incomplete in storage. Please upload it again.");
  }
  return json({ key, size: info.size });
};

/** Cancels a multipart upload so R2 discards the already-uploaded parts. */
export const abortUpload: RouteHandler = async ({ request, env }) => {
  const body = await readJson(request);
  const key = requireMediaKey(body.key);
  const uploadId = requireUploadId(body.uploadId);
  try {
    await getStorage(env).media.abortMultipart(key, uploadId);
  } catch (error) {
    console.warn("Multipart abort failed", error);
  }
  return json({ aborted: true });
};

/**
 * Deletes uploads that were never saved to a project (e.g. the admin
 * cancelled the form). Files referenced by any project are refused.
 */
export const discardUploads: RouteHandler = async ({ request, env }) => {
  const body = await readJson(request);
  if (!Array.isArray(body.keys) || body.keys.length > 10) throw new HttpError(400, '"keys" must list up to 10 keys.');
  const keys = body.keys.map(requireMediaKey);
  const storage = getStorage(env);
  const stored = await readManifest(storage.metadata);
  const inUse = stored ? referencedKeys(stored.manifest) : new Set<string>();
  const removable = keys.filter((key) => !inUse.has(key));
  return json(await deleteMedia(storage.media, removable));
};
