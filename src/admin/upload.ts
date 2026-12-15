import { aspectFromDimensions } from "../content/manifest";
import { MAX_PARTS_PER_REQUEST, checkUpload, partCount, type UploadPurpose } from "../content/uploads";
import type { Aspect } from "../content/types";
import { ApiError, adminApi } from "./api";

/**
 * Direct browser-to-R2 uploads. Small files use one presigned PUT; large
 * videos use multipart uploads with parallel, retried parts. The bucket's
 * CORS policy must allow PUT from the site origin and expose the ETag header.
 */

export type UploadedFile = { key: string; size: number; contentType: string };
export type ProgressHandler = (fraction: number) => void;

const PART_CONCURRENCY = 4;
const PART_RETRIES = 3;

function putWithProgress(
  url: string,
  body: Blob,
  contentType: string | null,
  onProgress: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    if (contentType) xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (event) => onProgress(event.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.getResponseHeader("ETag"));
      else reject(new ApiError(xhr.status, `Storage rejected the upload (${xhr.status}).`));
    };
    xhr.onerror = () =>
      reject(new ApiError(0, "Upload failed. Check your connection and the bucket's CORS settings, then retry."));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

async function withRetries<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < PART_RETRIES; attempt += 1) {
    if (signal?.aborted) throw new DOMException("Upload cancelled", "AbortError");
    try {
      return await task();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 800 * 2 ** attempt));
    }
  }
  throw lastError;
}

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

  const start = await adminApi.createUpload({ purpose, filename, contentType, size: file.size });

  if (start.mode === "single") {
    await putWithProgress(start.url, file, contentType, (loaded) => onProgress(loaded / file.size), signal);
    onProgress(1);
    return { key: start.key, size: file.size, contentType };
  }

  const { key, uploadId, partSize } = start;
  const total = partCount(file.size, partSize);
  const loadedByPart = new Map<number, number>();
  const report = () => {
    let loaded = 0;
    for (const value of loadedByPart.values()) loaded += value;
    onProgress(Math.min(0.99, loaded / file.size));
  };

  try {
    const urls = new Map<number, string>();
    const numbers = Array.from({ length: total }, (_, index) => index + 1);
    for (let i = 0; i < numbers.length; i += MAX_PARTS_PER_REQUEST) {
      const batch = await adminApi.partUrls(key, uploadId, numbers.slice(i, i + MAX_PARTS_PER_REQUEST));
      for (const entry of batch.urls) urls.set(entry.partNumber, entry.url);
    }

    const parts: { partNumber: number; etag: string }[] = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < numbers.length) {
        const partNumber = numbers[cursor];
        cursor += 1;
        const blob = file.slice((partNumber - 1) * partSize, Math.min(file.size, partNumber * partSize));
        const etag = await withRetries(async () => {
          loadedByPart.set(partNumber, 0);
          const value = await putWithProgress(
            urls.get(partNumber) ?? "",
            blob,
            null,
            (loaded) => {
              loadedByPart.set(partNumber, loaded);
              report();
            },
            signal,
          );
          if (!value) {
            throw new ApiError(0, "Storage did not return an ETag. Add ETag to the bucket CORS ExposeHeaders.");
          }
          return value;
        }, signal);
        parts.push({ partNumber, etag });
      }
    };
    await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, total) }, worker));

    await adminApi.completeUpload(key, uploadId, parts);
    onProgress(1);
    return { key, size: file.size, contentType };
  } catch (error) {
    void adminApi.abortUpload(key, uploadId).catch(() => undefined);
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
