import { aspectFromDimensions } from "../content/manifest";
import { MULTIPART_THRESHOLD, checkUpload, partCount, type UploadPurpose } from "../content/uploads";
import type { Aspect } from "../content/types";
import { ApiError, adminApi } from "./api";

/**
 * Direct browser-to-R2 uploads: file bytes go straight from the browser to
 * Cloudflare R2 using short-lived presigned URLs; the API only authorises
 * and verifies. Small files use one presigned PUT. Large files use multipart
 * uploads with parallel, retried parts, cancellation, and recovery: if an
 * upload is interrupted (network loss, closed tab), choosing the same file
 * again resumes from the parts R2 already holds.
 *
 * The media bucket's CORS policy must allow PUT from the site origin, allow
 * the Content-Type and Cache-Control headers, and expose ETag (see README).
 */

export type UploadedFile = { key: string; size: number; contentType: string };
export type ProgressHandler = (fraction: number) => void;

const PART_CONCURRENCY = 4;
const PART_RETRIES = 4;
/** Part URLs are requested in small batches as the upload progresses, so none expire while waiting. */
const URL_BATCH = 12;
const RESUME_PREFIX = "six-upload:";
/** R2 discards unfinished multipart uploads after 7 days; stop resuming a little before that. */
const RESUME_MAX_AGE_MS = 6 * 24 * 60 * 60 * 1000;

type ResumeRecord = { key: string; uploadId: string; partSize: number; createdAt: number };

const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";
const cancelled = () => new DOMException("Upload cancelled", "AbortError");

function putWithProgress(
  url: string,
  body: Blob,
  headers: Record<string, string>,
  onProgress: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<string | null> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(cancelled());
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => onProgress(event.loaded);
    const onAbort = () => xhr.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const settle = () => signal?.removeEventListener("abort", onAbort);
    xhr.onload = () => {
      settle();
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.getResponseHeader("ETag"));
      else reject(new ApiError(xhr.status, `Storage rejected the upload (${xhr.status}).`));
    };
    xhr.onerror = () => {
      settle();
      reject(new ApiError(0, "Upload failed. Check your connection and the bucket's CORS settings."));
    };
    xhr.onabort = () => {
      settle();
      reject(cancelled());
    };
    xhr.send(body);
  });
}

async function withRetries<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < PART_RETRIES; attempt += 1) {
    if (signal?.aborted) throw cancelled();
    try {
      return await task();
    } catch (error) {
      // Cancellation and an expired admin session are not worth retrying.
      if (isAbort(error) || (error instanceof ApiError && error.status === 401)) throw error;
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 800 * 2 ** attempt));
    }
  }
  throw lastError;
}

/* ---------- Interrupted-upload recovery (localStorage, per file) ---------- */

function resumeId(file: File | Blob, purpose: UploadPurpose): string | null {
  return file instanceof File ? `${RESUME_PREFIX}${purpose}:${file.name}:${file.size}:${file.lastModified}` : null;
}

function loadResume(id: string | null): ResumeRecord | null {
  if (!id) return null;
  try {
    const now = Date.now();
    // Drop stale records for other files while we are here.
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const name = localStorage.key(i);
      if (!name?.startsWith(RESUME_PREFIX)) continue;
      const record = JSON.parse(localStorage.getItem(name) ?? "null") as ResumeRecord | null;
      if (!record || now - record.createdAt > RESUME_MAX_AGE_MS) localStorage.removeItem(name);
    }
    const record = JSON.parse(localStorage.getItem(id) ?? "null") as ResumeRecord | null;
    return record && typeof record.key === "string" && typeof record.uploadId === "string" && record.partSize > 0
      ? record
      : null;
  } catch {
    return null;
  }
}

function saveResume(id: string | null, record: ResumeRecord): void {
  if (!id) return;
  try {
    localStorage.setItem(id, JSON.stringify(record));
  } catch {
    // Storage full or disabled: the upload still works, it just cannot resume.
  }
}

function clearResume(id: string | null): void {
  if (!id) return;
  try {
    localStorage.removeItem(id);
  } catch {
    // ignore
  }
}

/* ---------- Upload ---------- */

export async function uploadFile(
  file: File | Blob,
  purpose: UploadPurpose,
  filename: string,
  onProgress: ProgressHandler,
  signal?: AbortSignal,
): Promise<UploadedFile> {
  const contentType = file.type;
  const problem = checkUpload(purpose, contentType, file.size);
  if (problem) throw new ApiError(422, problem);

  const id = resumeId(file, purpose);
  let session: ResumeRecord | null = file.size >= MULTIPART_THRESHOLD ? loadResume(id) : null;
  const done = new Map<number, string>();

  if (session) {
    const resumed = session;
    try {
      const { parts } = await adminApi.resumeUpload(resumed.key, resumed.uploadId);
      const expectedSize = (n: number) => Math.min(resumed.partSize, file.size - (n - 1) * resumed.partSize);
      for (const part of parts) {
        if (part.size === expectedSize(part.partNumber)) done.set(part.partNumber, part.etag);
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw error;
      clearResume(id);
      session = null;
      done.clear();
    }
  }

  if (!session) {
    const start = await adminApi.createUpload({ purpose, filename, contentType, size: file.size });
    if (start.mode === "single") {
      await withRetries(
        () => putWithProgress(start.url, file, start.headers, (loaded) => onProgress(Math.min(0.99, loaded / file.size)), signal),
        signal,
      );
      onProgress(1);
      return { key: start.key, size: file.size, contentType };
    }
    session = { key: start.key, uploadId: start.uploadId, partSize: start.partSize, createdAt: Date.now() };
    saveResume(id, session);
  }

  const { key, uploadId, partSize } = session;
  const total = partCount(file.size, partSize);
  const sizeOf = (n: number) => Math.min(partSize, file.size - (n - 1) * partSize);
  const loadedByPart = new Map<number, number>();
  for (const n of done.keys()) loadedByPart.set(n, sizeOf(n));
  const report = () => {
    let loaded = 0;
    for (const value of loadedByPart.values()) loaded += value;
    onProgress(Math.min(0.99, loaded / file.size));
  };
  report();

  const pending = Array.from({ length: total }, (_, index) => index + 1).filter((n) => !done.has(n));
  const urls = new Map<number, string>();
  let fetching: Promise<void> = Promise.resolve();

  /** Presigned URL for a part, fetched in batches and serialised across workers. */
  const urlFor = (partNumber: number): Promise<string> => {
    const next = fetching.then(async () => {
      if (urls.has(partNumber)) return;
      const batch = pending.filter((n) => n >= partNumber && !done.has(n) && !urls.has(n)).slice(0, URL_BATCH);
      const result = await adminApi.partUrls(key, uploadId, batch.length > 0 ? batch : [partNumber]);
      for (const entry of result.urls) urls.set(entry.partNumber, entry.url);
    });
    // A failed batch must not poison the queue for the other workers.
    fetching = next.catch(() => undefined);
    return next.then(() => {
      const url = urls.get(partNumber);
      if (!url) throw new ApiError(0, "Could not get an upload URL for part " + partNumber + ".");
      return url;
    });
  };

  try {
    let cursor = 0;
    const worker = async () => {
      while (cursor < pending.length) {
        const partNumber = pending[cursor];
        cursor += 1;
        const blob = file.slice((partNumber - 1) * partSize, Math.min(file.size, partNumber * partSize));
        const etag = await withRetries(async () => {
          loadedByPart.set(partNumber, 0);
          try {
            const value = await putWithProgress(
              await urlFor(partNumber),
              blob,
              {},
              (loaded) => {
                loadedByPart.set(partNumber, loaded);
                report();
              },
              signal,
            );
            if (!value) {
              throw new ApiError(0, "Storage did not return an ETag. Add ETag to the bucket's CORS ExposeHeaders.");
            }
            return value;
          } catch (error) {
            urls.delete(partNumber); // the next attempt gets a fresh URL (e.g. after expiry)
            throw error;
          }
        }, signal);
        done.set(partNumber, etag.replace(/"/g, ""));
        loadedByPart.set(partNumber, blob.size);
        report();
      }
    };
    await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, Math.max(1, pending.length)) }, worker));

    const parts = [...done.entries()].map(([partNumber, etag]) => ({ partNumber, etag })).sort((a, b) => a.partNumber - b.partNumber);
    try {
      await adminApi.completeUpload(key, uploadId, parts, file.size);
    } catch (error) {
      // Storage refused to assemble the parts: resuming would fail the same way.
      if (error instanceof ApiError && error.status >= 400 && error.status !== 401) {
        clearResume(id);
        void adminApi.abortUpload(key, uploadId).catch(() => undefined);
      }
      throw error;
    }
    clearResume(id);
    onProgress(1);
    return { key, size: file.size, contentType };
  } catch (error) {
    if (isAbort(error) || !id) {
      clearResume(id);
      void adminApi.abortUpload(key, uploadId).catch(() => undefined);
      throw error;
    }
    if (error instanceof ApiError && (error.status === 0 || error.status >= 500 || error.status === 403)) {
      const percent = Math.floor(((done.size * partSize) / file.size) * 100);
      throw new ApiError(
        error.status,
        `${error.message} The upload was paused at about ${Math.min(99, percent)}%: choose the same file again to resume where it left off.`,
      );
    }
    throw error;
  }
}

export type MediaProbe = { width: number; height: number; duration?: number; aspect: Aspect };

/** Reads dimensions (and duration for videos) locally before uploading. */
export function probeMedia(file: File): Promise<MediaProbe> {
  const url = URL.createObjectURL(file);
  const done = <T,>(value: T) => {
    URL.revokeObjectURL(url);
    return value;
  };
  if (file.type.startsWith("image/")) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () =>
        resolve(
          done({
            width: image.naturalWidth,
            height: image.naturalHeight,
            aspect: aspectFromDimensions(image.naturalWidth, image.naturalHeight),
          }),
        );
      image.onerror = () => reject(done(new Error("This image could not be read.")));
      image.src = url;
    });
  }
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.onloadedmetadata = () =>
      resolve(
        done({
          width: video.videoWidth,
          height: video.videoHeight,
          duration: Number.isFinite(video.duration) ? video.duration : undefined,
          aspect: aspectFromDimensions(video.videoWidth, video.videoHeight),
        }),
      );
    video.onerror = () => reject(done(new Error("This video could not be read by the browser. MP4 (H.264) is safest.")));
    video.src = url;
  });
}

/** Grabs a still frame from a video file to use as its cover image. */
export function captureVideoFrame(file: File, atSeconds = 1): Promise<File> {
  const url = URL.createObjectURL(file);
  return new Promise<File>((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    const fail = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not create a cover from this video. Upload a cover image instead."));
    };
    video.onerror = fail;
    video.onloadedmetadata = () => {
      video.currentTime = Math.min(atSeconds, Math.max(0, (video.duration || 0) / 2));
    };
    video.onseeked = () => {
      const maxWidth = 1920;
      const scale = Math.min(1, maxWidth / (video.videoWidth || maxWidth));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const context = canvas.getContext("2d");
      if (!context || canvas.width === 0) return fail();
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          URL.revokeObjectURL(url);
          if (!blob) return reject(new Error("Could not create a cover from this video."));
          const base = file.name.replace(/\.[^.]+$/, "");
          resolve(new File([blob], `${base}-cover.jpg`, { type: "image/jpeg" }));
        },
        "image/jpeg",
        0.86,
      );
    };
    video.src = url;
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
