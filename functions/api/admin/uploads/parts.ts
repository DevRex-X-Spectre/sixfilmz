import { MAX_PARTS_PER_REQUEST } from "../../../../src/content/uploads";
import type { Env } from "../../../../server/env";
import { HttpError, json, readJson } from "../../../../server/http";
import { getS3Config, presignPut } from "../../../../server/r2";
import { requireMediaKey, requireUploadId } from "../../../../server/uploads";

/** Issues presigned URLs for specific parts of a multipart upload. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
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

  const config = getS3Config(env);
  const urls = await Promise.all(
    (partNumbers as number[]).map(async (partNumber) => ({
      partNumber,
      url: await presignPut(config, key, { partNumber: String(partNumber), uploadId }),
    })),
  );
  return json({ urls });
};
