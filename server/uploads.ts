import { MEDIA_KEY_PATTERN } from "../src/content/manifest.js";
import { HttpError } from "./http.js";

export function requireMediaKey(value: unknown): string {
  if (typeof value !== "string" || !MEDIA_KEY_PATTERN.test(value)) throw new HttpError(400, "Invalid storage key.");
  return value;
}

export function requireUploadId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 1024) {
    throw new HttpError(400, "Invalid multipart upload id.");
  }
  return value;
}
