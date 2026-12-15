import { AwsClient } from "aws4fetch";
import { PRESIGN_EXPIRY_SECONDS } from "../src/content/uploads";
import type { Env } from "./env";
import { HttpError } from "./http";

/**
 * Presigned URLs for direct browser-to-R2 uploads via R2's S3-compatible API.
 * Credentials stay on the server; the browser only receives short-lived,
 * single-object URLs.
 */

export type R2S3Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
};

export function getS3Config(env: Env): R2S3Config {
  const accountId = env.R2_ACCOUNT_ID ?? "";
  const accessKeyId = env.R2_ACCESS_KEY_ID ?? "";
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY ?? "";
  const bucketName = env.R2_MEDIA_BUCKET_NAME ?? "";
  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
    throw new HttpError(
      503,
      "Uploads are not configured. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_MEDIA_BUCKET_NAME.",
    );
  }
  return { accountId, accessKeyId, secretAccessKey, bucketName };
}

export function objectUrl(config: R2S3Config, key: string): URL {
  const path = key.split("/").map(encodeURIComponent).join("/");
  return new URL(`https://${config.accountId}.r2.cloudflarestorage.com/${config.bucketName}/${path}`);
}

export async function presignPut(
  config: R2S3Config,
  key: string,
  query: Record<string, string> = {},
  expiresIn = PRESIGN_EXPIRY_SECONDS,
): Promise<string> {
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: "auto",
  });
  const url = objectUrl(config, key);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  url.searchParams.set("X-Amz-Expires", String(expiresIn));
  const signed = await client.sign(new Request(url, { method: "PUT" }), { aws: { signQuery: true } });
  return signed.url;
}

export function getPublicBaseUrl(env: Env): string {
  return (env.R2_PUBLIC_BASE_URL ?? "").trim().replace(/\/+$/, "");
}
