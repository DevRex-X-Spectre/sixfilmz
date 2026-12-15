/**
 * Bindings and secrets available to the Pages Functions.
 *
 * Bindings are declared in `wrangler.toml`; secrets are configured in the
 * Cloudflare dashboard (or `.dev.vars` locally). See `.env.example`.
 */
export interface Env {
  /** Public media bucket (photos, videos, thumbnails). */
  MEDIA_BUCKET: R2Bucket;
  /** Private bucket holding the JSON manifest and its backups. */
  METADATA_BUCKET: R2Bucket;

  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;

  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_MEDIA_BUCKET_NAME?: string;
  /** Public base URL of the media bucket, e.g. https://media.example.com */
  R2_PUBLIC_BASE_URL?: string;
}

export type AppContext = EventContext<Env, string, Record<string, unknown>>;
