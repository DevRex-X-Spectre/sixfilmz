import { assertSameOrigin, isAuthenticated } from "./auth.js";
import { readEnv, type Env } from "./env.js";
import { HttpError, errorResponse, json, type RouteHandler } from "./http.js";
import * as admin from "./routes/admin.js";
import * as publicRoutes from "./routes/public.js";
import * as uploads from "./routes/uploads.js";

/**
 * The whole JSON API behind a single entry point, so it deploys as one Vercel
 * Function (fast warm starts, well inside the Hobby plan's function limit)
 * and runs unchanged inside the Vite dev server.
 *
 * Routes are matched against the path after `/api/`.
 */

type Method = "GET" | "POST" | "PUT" | "DELETE";
type Route = { method: Method; pattern: RegExp; keys: string[]; handler: RouteHandler; admin: boolean };

function route(method: Method, path: string, handler: RouteHandler): Route {
  const keys: string[] = [];
  const source = path
    .split("/")
    .map((segment) => {
      if (!segment.startsWith(":")) return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      keys.push(segment.slice(1));
      return "([^/]+)";
    })
    .join("/");
  return { method, pattern: new RegExp(`^${source}$`), keys, handler, admin: path.startsWith("admin/") };
}

const ROUTES: Route[] = [
  route("GET", "content", publicRoutes.getContent),
  route("POST", "auth/login", publicRoutes.login),
  route("POST", "auth/logout", publicRoutes.logout),
  route("GET", "auth/session", publicRoutes.session),

  route("GET", "admin/manifest", admin.getAdminManifest),
  route("POST", "admin/seed", admin.seed),
  route("POST", "admin/projects", admin.createProject),
  route("PUT", "admin/projects/:id", admin.updateProject),
  route("DELETE", "admin/projects/:id", admin.deleteProject),
  route("POST", "admin/projects/:id/status", admin.setStatus),
  route("POST", "admin/layout", admin.reorder),
  route("GET", "admin/backups", admin.getBackups),
  route("POST", "admin/backups/restore", admin.restoreBackup),

  route("POST", "admin/uploads/create", uploads.createUpload),
  route("POST", "admin/uploads/parts", uploads.presignParts),
  route("POST", "admin/uploads/resume", uploads.resumeUpload),
  route("POST", "admin/uploads/complete", uploads.completeUpload),
  route("POST", "admin/uploads/abort", uploads.abortUpload),
  route("POST", "admin/uploads/discard", uploads.discardUploads),
];

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "same-origin");
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function dispatch(request: Request, path: string, env: Env): Promise<Response> {
  const method = request.method === "HEAD" ? "GET" : request.method;
  let allowed: Method[] = [];

  for (const candidate of ROUTES) {
    const match = candidate.pattern.exec(path);
    if (!match) continue;
    if (candidate.method !== method) {
      allowed = [...allowed, candidate.method];
      continue;
    }
    if (candidate.admin) {
      // Every /api/admin/* route requires a valid session and same-origin writes.
      if (!(await isAuthenticated(request, env))) {
        throw new HttpError(401, "Your session has expired. Please sign in again.");
      }
      assertSameOrigin(request);
    }
    const params: Record<string, string> = {};
    candidate.keys.forEach((key, index) => {
      try {
        params[key] = decodeURIComponent(match[index + 1] ?? "");
      } catch {
        throw new HttpError(400, "Malformed request path.");
      }
    });
    return candidate.handler({ request, env, params });
  }

  if (allowed.length > 0) {
    return json({ error: "Method not allowed." }, { status: 405, headers: { Allow: allowed.join(", ") } });
  }
  return json({ error: "Not found." }, { status: 404 });
}

/** Handles one API request. `path` is the part after `/api/`, e.g. `admin/projects/abc`. */
export async function handleApiRequest(request: Request, path: string, env: Env = readEnv()): Promise<Response> {
  const normalized = path.replace(/^\/+|\/+$/g, "");
  let response: Response;
  try {
    response = await dispatch(request, normalized, env);
  } catch (error) {
    response = errorResponse(error);
  }
  return withSecurityHeaders(response);
}

/** Extracts the API path from a request URL such as `/api/admin/manifest`. */
export function apiPathFromUrl(url: string): string {
  const { pathname } = new URL(url, "http://localhost");
  return pathname.replace(/^\/api\/?/, "");
}
