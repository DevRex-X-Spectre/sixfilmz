import {
  MULTIPART_PART_SIZE,
  MULTIPART_THRESHOLD,
  buildObjectKey,
  checkUpload,
  isUploadPurpose,
} from "../../../../src/content/uploads";
import type { Env } from "../../../../server/env";
import { HttpError, json, readJson, requireString } from "../../../../server/http";
import { getS3Config, presignPut } from "../../../../server/r2";

/**
 * Starts an upload. Small files get a single presigned PUT URL; large files
 * (videos) get a multipart upload whose parts the browser sends straight to
 * R2. File bytes never pass through this function.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await readJson(request);
  const purpose = body.purpose;
  if (!isUploadPurpose(purpose)) throw new HttpError(400, '"purpose" must be video, photo or thumbnail.');
  const filename = requireString(body, "filename", 255);
  const contentType = requireString(body, "contentType", 100);
  const size = typeof body.size === "number" ? body.size : Number.NaN;

  const problem = checkUpload(purpose, contentType, size);
  if (problem) throw new HttpError(422, problem);

  const config = getS3Config(env);
  const key = buildObjectKey(purpose, crypto.randomUUID(), filename);

  if (size < MULTIPART_THRESHOLD) {
    const url = await presignPut(config, key);
    return json({ mode: "single", key, url });
  }

  const upload = await env.MEDIA_BUCKET.createMultipartUpload(key, {
    httpMetadata: { contentType, cacheControl: "public, max-age=31536000, immutable" },
  });
  return json({ mode: "multipart", key, uploadId: upload.uploadId, partSize: MULTIPART_PART_SIZE });
};
