import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { PRESIGN_EXPIRY_SECONDS } from "../src/content/uploads.js";
import type { Env } from "./env.js";
import { HttpError } from "./http.js";

/**
 * The single, server-only gateway to Cloudflare R2, using R2's S3-compatible
 * API through AWS SDK v3. Every other server module talks to storage through
 * the `ObjectStore` / `MediaStore` interfaces below, never through the SDK,
 * which keeps the credentials and the SDK in one place (and lets the tests
 * substitute an in-memory store).
 *
 * The browser never receives credentials: it only gets short-lived presigned
 * URLs, each valid for one object (or one part of one multipart upload).
 */

export type ObjectInfo = { key: string; size: number; etag: string; contentType?: string; lastModified?: string };
export type TextObject = { body: string; etag: string };
export type PutTextOptions = {
  contentType: string;
  cacheControl?: string;
  /** Write only if the stored object still has this ETag (optimistic concurrency). */
  ifMatch?: string;
  /** Write only if no object exists yet. */
  ifNoneMatch?: "*";
};

/** Operations shared by both buckets. */
export interface ObjectStore {
  getText(key: string): Promise<TextObject | null>;
  head(key: string): Promise<ObjectInfo | null>;
  /** Resolves to null when a precondition (`ifMatch` / `ifNoneMatch`) fails. */
  putText(key: string, body: string, options: PutTextOptions): Promise<{ etag: string } | null>;
  deleteMany(keys: string[]): Promise<void>;
  list(prefix: string): Promise<ObjectInfo[]>;
}

export type UploadedPart = { partNumber: number; etag: string; size: number };
export type PresignedPut = { url: string; headers: Record<string, string> };

/** Media bucket operations used by direct browser uploads. */
export interface MediaStore extends ObjectStore {
  presignPut(key: string, options: { contentType: string; cacheControl: string }): Promise<PresignedPut>;
  createMultipart(key: string, options: { contentType: string; cacheControl: string }): Promise<string>;
  presignPart(key: string, uploadId: string, partNumber: number): Promise<string>;
  /** Parts already stored for an unfinished upload, or null if the upload no longer exists. */
  listParts(key: string, uploadId: string): Promise<UploadedPart[] | null>;
  completeMultipart(key: string, uploadId: string, parts: { partNumber: number; etag: string }[]): Promise<void>;
  abortMultipart(key: string, uploadId: string): Promise<void>;
}

export type Storage = { media: MediaStore; metadata: ObjectStore };

type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  mediaBucket: string;
  metadataBucket: string;
};

const REQUIRED_VARS = [
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_MEDIA_BUCKET_NAME",
  "R2_METADATA_BUCKET_NAME",
] as const;

export function missingStorageVars(env: Env): string[] {
  return REQUIRED_VARS.filter((name) => !env[name]);
}

export function isStorageConfigured(env: Env): boolean {
  return missingStorageVars(env).length === 0;
}

function readConfig(env: Env): R2Config {
  const missing = missingStorageVars(env);
  if (missing.length > 0) {
    throw new HttpError(503, `Storage is not configured. Set ${missing.join(", ")}.`);
  }
  return {
    accountId: env.R2_ACCOUNT_ID!,
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    mediaBucket: env.R2_MEDIA_BUCKET_NAME!,
    metadataBucket: env.R2_METADATA_BUCKET_NAME!,
  };
}

/** One client per warm function instance, rebuilt only if the credentials change. */
let cached: { fingerprint: string; client: S3Client } | null = null;

function clientFor(config: R2Config): S3Client {
  const fingerprint = `${config.accountId}:${config.accessKeyId}:${config.secretAccessKey}`;
  if (cached?.fingerprint === fingerprint) return cached.client;
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // R2 does not support the SDK's default flexible checksums on every
    // operation, and checksum parameters would also leak into presigned URLs
    // (which the browser cannot satisfy). Only send them when an API requires it.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 3,
  });
  cached = { fingerprint, client };
  return client;
}

function statusOf(error: unknown): number | undefined {
  if (error instanceof S3ServiceException) return error.$metadata.httpStatusCode;
  if (typeof error === "object" && error !== null && "$metadata" in error) {
    return (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  }
  return undefined;
}

function nameOf(error: unknown): string | undefined {
  return error instanceof Error ? error.name : undefined;
}

const isNotFound = (error: unknown) =>
  statusOf(error) === 404 || ["NoSuchKey", "NotFound", "NoSuchUpload"].includes(nameOf(error) ?? "");

const isPreconditionFailure = (error: unknown) =>
  statusOf(error) === 412 || ["PreconditionFailed", "ConditionalRequestConflict"].includes(nameOf(error) ?? "");

/** S3 returns ETags wrapped in quotes; the rest of the app uses the bare value. */
export function bareEtag(etag: string | undefined): string {
  return (etag ?? "").replace(/^W\//, "").replace(/"/g, "");
}

const quoted = (etag: string) => `"${bareEtag(etag)}"`;

class R2Bucket implements MediaStore {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(client: S3Client, bucket: string) {
    this.client = client;
    this.bucket = bucket;
  }

  async getText(key: string): Promise<TextObject | null> {
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const body = (await result.Body?.transformToString("utf-8")) ?? "";
      return { body, etag: bareEtag(result.ETag) };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async head(key: string): Promise<ObjectInfo | null> {
    try {
      const result = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return {
        key,
        size: result.ContentLength ?? 0,
        etag: bareEtag(result.ETag),
        contentType: result.ContentType,
        lastModified: result.LastModified?.toISOString(),
      };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async putText(key: string, body: string, options: PutTextOptions): Promise<{ etag: string } | null> {
    try {
      const result = await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: options.contentType,
          CacheControl: options.cacheControl,
          IfMatch: options.ifMatch ? quoted(options.ifMatch) : undefined,
          IfNoneMatch: options.ifNoneMatch,
        }),
      );
      return { etag: bareEtag(result.ETag) };
    } catch (error) {
      if (isPreconditionFailure(error)) return null;
      throw error;
    }
  }

  async deleteMany(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += 1000) {
      const batch = keys.slice(i, i + 1000);
      const result = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
        }),
      );
      if (result.Errors && result.Errors.length > 0) {
        throw new Error(`Could not delete ${result.Errors.length} object(s): ${result.Errors[0]?.Message ?? "unknown"}`);
      }
    }
  }

  async list(prefix: string): Promise<ObjectInfo[]> {
    const objects: ObjectInfo[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000 }),
      );
      for (const item of page.Contents ?? []) {
        if (!item.Key) continue;
        objects.push({
          key: item.Key,
          size: item.Size ?? 0,
          etag: bareEtag(item.ETag),
          lastModified: item.LastModified?.toISOString(),
        });
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return objects;
  }

  async presignPut(key: string, options: { contentType: string; cacheControl: string }): Promise<PresignedPut> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: options.contentType,
      CacheControl: options.cacheControl,
    });
    const url = await getSignedUrl(this.client, command, {
      expiresIn: PRESIGN_EXPIRY_SECONDS,
      // The browser must send exactly these headers, so the stored object
      // gets the validated content type and long-lived caching.
      signableHeaders: new Set(["content-type", "cache-control"]),
    });
    return { url, headers: { "Content-Type": options.contentType, "Cache-Control": options.cacheControl } };
  }

  async createMultipart(key: string, options: { contentType: string; cacheControl: string }): Promise<string> {
    const result = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: options.contentType,
        CacheControl: options.cacheControl,
      }),
    );
    if (!result.UploadId) throw new HttpError(502, "Storage did not start the upload. Please try again.");
    return result.UploadId;
  }

  async presignPart(key: string, uploadId: string, partNumber: number): Promise<string> {
    const command = new UploadPartCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, PartNumber: partNumber });
    return getSignedUrl(this.client, command, { expiresIn: PRESIGN_EXPIRY_SECONDS });
  }

  async listParts(key: string, uploadId: string): Promise<UploadedPart[] | null> {
    const parts: UploadedPart[] = [];
    let marker: string | undefined;
    try {
      do {
        const page = await this.client.send(
          new ListPartsCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, PartNumberMarker: marker, MaxParts: 1000 }),
        );
        for (const part of page.Parts ?? []) {
          if (part.PartNumber && part.ETag) {
            parts.push({ partNumber: part.PartNumber, etag: bareEtag(part.ETag), size: part.Size ?? 0 });
          }
        }
        marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
      } while (marker);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
    return parts.sort((a, b) => a.partNumber - b.partNumber);
  }

  async completeMultipart(key: string, uploadId: string, parts: { partNumber: number; etag: string }[]): Promise<void> {
    await this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: { Parts: parts.map((part) => ({ PartNumber: part.partNumber, ETag: quoted(part.etag) })) },
      }),
    );
  }

  async abortMultipart(key: string, uploadId: string): Promise<void> {
    try {
      await this.client.send(new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId }));
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }
}

/** Both buckets, through one shared S3 client. Throws 503 if R2 is not configured. */
export function getStorage(env: Env): Storage {
  const config = readConfig(env);
  const client = clientFor(config);
  return { media: new R2Bucket(client, config.mediaBucket), metadata: new R2Bucket(client, config.metadataBucket) };
}

export function getPublicBaseUrl(env: Env): string {
  return (env.R2_PUBLIC_BASE_URL ?? "").trim().replace(/\/+$/, "");
}
