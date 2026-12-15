import type { Env } from "../../../../server/env";
import { HttpError, json, readJson } from "../../../../server/http";
import { requireMediaKey, requireUploadId } from "../../../../server/uploads";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await readJson(request);
  const key = requireMediaKey(body.key);
  const uploadId = requireUploadId(body.uploadId);
  const parts = body.parts;
  if (
    !Array.isArray(parts) ||
    parts.length === 0 ||
    !parts.every(
      (part) =>
        typeof part === "object" &&
        part !== null &&
        Number.isInteger((part as R2UploadedPart).partNumber) &&
        typeof (part as R2UploadedPart).etag === "string",
    )
  ) {
    throw new HttpError(400, '"parts" must list every uploaded part with its partNumber and etag.');
  }

  const sorted = (parts as R2UploadedPart[])
    .map((part) => ({ partNumber: part.partNumber, etag: part.etag.replace(/"/g, "") }))
    .sort((a, b) => a.partNumber - b.partNumber);

  try {
    const upload = env.MEDIA_BUCKET.resumeMultipartUpload(key, uploadId);
    const object = await upload.complete(sorted);
    return json({ key, size: object.size });
  } catch (error) {
    console.error("Multipart completion failed", error);
    throw new HttpError(502, "Storage could not assemble the uploaded video. Please upload it again.");
  }
};
