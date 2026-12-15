import type { Env } from "../../../../server/env";
import { json, readJson } from "../../../../server/http";
import { requireMediaKey, requireUploadId } from "../../../../server/uploads";

/** Cancels a multipart upload so R2 discards the already-uploaded parts. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await readJson(request);
  const key = requireMediaKey(body.key);
  const uploadId = requireUploadId(body.uploadId);
  try {
    await env.MEDIA_BUCKET.resumeMultipartUpload(key, uploadId).abort();
  } catch (error) {
    console.warn("Multipart abort failed", error);
  }
  return json({ aborted: true });
};
