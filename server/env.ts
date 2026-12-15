/**
 * Server-only configuration, read from environment variables.
 *
 * On Vercel these are set under Project › Settings › Environment Variables;
 * locally `npm run dev` loads them from `.env.local` (see `.env.example`).
 * None of these values are ever sent to the browser.
 */
export interface Env {
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;

  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  /** Public media bucket (photos, videos, thumbnails, covers). */
  R2_MEDIA_BUCKET_NAME?: string;
  /** Private bucket holding the JSON manifest and its backups. */
  R2_METADATA_BUCKET_NAME?: string;
  /** Public base URL serving the media bucket, e.g. https://pub-xxxx.r2.dev */
  R2_PUBLIC_BASE_URL?: string;
}

const KEYS = [
  "ADMIN_PASSWORD",
  "SESSION_SECRET",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_MEDIA_BUCKET_NAME",
  "R2_METADATA_BUCKET_NAME",
  "R2_PUBLIC_BASE_URL",
] as const satisfies readonly (keyof Env)[];

export function readEnv(source: Record<string, string | undefined> = process.env): Env {
  const env: Env = {};
  for (const key of KEYS) {
    const value = source[key]?.trim();
    if (value) env[key] = value;
  }
  return env;
}
