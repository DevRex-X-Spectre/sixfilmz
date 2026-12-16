/**
 * Upload policy shared by the admin dashboard (client-side checks, progress
 * strategy) and the API (authoritative enforcement).
 */

export type UploadPurpose = "video" | "photo" | "thumbnail";

type UploadRule = {
  folder: "videos" | "photos" | "thumbnails";
  contentTypes: string[];
  maxBytes: number;
  label: string;
};

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];

export const UPLOAD_RULES: Record<UploadPurpose, UploadRule> = {
  video: {
    folder: "videos",
    contentTypes: ["video/mp4", "video/quicktime", "video/webm"],
    maxBytes: 10 * GiB,
    label: "MP4, MOV or WebM up to 10 GB",
  },
  // Images share the 300 MB floor every upload must support; large files
  // still go straight to R2 (multipart from 64 MB), never through Vercel.
  photo: {
    folder: "photos",
    contentTypes: IMAGE_TYPES,
    maxBytes: 300 * MiB,
    label: "JPEG, PNG, WebP or AVIF up to 300 MB",
  },
  thumbnail: {
    folder: "thumbnails",
    contentTypes: IMAGE_TYPES,
    maxBytes: 300 * MiB,
    label: "JPEG, PNG, WebP or AVIF up to 300 MB",
  },
};

/** Files at or above this size are uploaded with S3 multipart uploads. */
export const MULTIPART_THRESHOLD = 64 * MiB;
/** R2 requires parts of at least 5 MiB (except the last one). */
export const MULTIPART_PART_SIZE = 16 * MiB;
/** Upper bound on presigned part URLs issued per request. */
export const MAX_PARTS_PER_REQUEST = 100;
/**
 * Presigned URLs are short-lived (15 minutes). Storage checks the expiry when
 * a request starts, so a slow transfer that began in time still completes;
 * multipart uploads request part URLs in small batches as they go.
 */
export const PRESIGN_EXPIRY_SECONDS = 15 * 60;
/** Media keys are unique per upload, so objects can be cached forever. */
export const MEDIA_CACHE_CONTROL = "public, max-age=31536000, immutable";

export function isUploadPurpose(value: unknown): value is UploadPurpose {
  return value === "video" || value === "photo" || value === "thumbnail";
}

/** Checks type and size. Returns an error message or null. */
export function checkUpload(purpose: UploadPurpose, contentType: string, size: number): string | null {
  const rule = UPLOAD_RULES[purpose];
  if (!rule.contentTypes.includes(contentType)) return `Unsupported file type. Use ${rule.label}.`;
  if (!Number.isFinite(size) || size <= 0) return "The file is empty.";
  if (size > rule.maxBytes) return `File is too large. Use ${rule.label}.`;
  return null;
}

/** Makes a filename safe for storage keys while keeping it recognisable. */
export function sanitizeFilename(name: string): string {
  const trimmed = name.trim().split(/[\\/]/).pop() ?? "";
  const dot = trimmed.lastIndexOf(".");
  const base = dot > 0 ? trimmed.slice(0, dot) : trimmed;
  const ext = dot > 0 ? trimmed.slice(dot + 1) : "";
  const clean = (value: string) =>
    value
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "");
  const safeBase = clean(base).slice(0, 80) || "file";
  const safeExt = clean(ext).toLowerCase().slice(0, 10);
  return safeExt ? `${safeBase}.${safeExt}` : safeBase;
}

/** `media/<videos|photos|thumbnails>/<uploadId>/<filename>` */
export function buildObjectKey(purpose: UploadPurpose, uploadId: string, filename: string): string {
  return `media/${UPLOAD_RULES[purpose].folder}/${uploadId}/${sanitizeFilename(filename)}`;
}

export function partCount(size: number, partSize = MULTIPART_PART_SIZE): number {
  return Math.max(1, Math.ceil(size / partSize));
}
