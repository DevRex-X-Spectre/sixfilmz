import type { Env } from "./env.js";

export class HttpError extends Error {
  readonly status: number;
  readonly details?: string[];
  constructor(status: number, message: string, details?: string[]) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    return json({ error: error.message, ...(error.details ? { details: error.details } : {}) }, { status: error.status });
  }
  if (error instanceof Error && "status" in error && typeof error.status === "number") {
    return json({ error: error.message }, { status: error.status });
  }
  if (error instanceof Error && "$metadata" in error) {
    // An R2 (S3 API) failure: report the error code, never credentials or URLs.
    console.error("Storage error", error.name, error.message);
    const hint =
      error.name === "AccessDenied" || error.name === "InvalidAccessKeyId" || error.name === "SignatureDoesNotMatch"
        ? " Check the R2 API token and its access to both buckets."
        : error.name === "NoSuchBucket"
          ? " Check R2_MEDIA_BUCKET_NAME and R2_METADATA_BUCKET_NAME."
          : "";
    return json({ error: `Storage request failed (${error.name}).${hint}` }, { status: 502 });
  }
  console.error("Unhandled API error", error);
  return json({ error: "Something went wrong on the server. Please try again." }, { status: 500 });
}

const MAX_JSON_BYTES = 256 * 1024;

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.toLowerCase().includes("application/json")) {
    throw new HttpError(415, "Expected a JSON request body.");
  }
  const text = await request.text();
  if (text.length > MAX_JSON_BYTES) throw new HttpError(413, "Request body is too large.");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, "Request body is not valid JSON.");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new HttpError(400, "Request body must be a JSON object.");
  }
  return data as Record<string, unknown>;
}

export function requireString(body: Record<string, unknown>, field: string, maxLength = 1024): string {
  const value = body[field];
  if (typeof value !== "string" || value.trim() === "" || value.length > maxLength) {
    throw new HttpError(400, `"${field}" is required.`);
  }
  return value.trim();
}

export type RouteContext = {
  request: Request;
  env: Env;
  /** Named path parameters, e.g. `{ id }` for `admin/projects/:id`. */
  params: Record<string, string>;
};

export type RouteHandler = (context: RouteContext) => Promise<Response>;

/** Client address for throttling; Vercel sets these headers on every request. */
export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "unknown";
}
