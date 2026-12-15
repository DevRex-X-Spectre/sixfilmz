import { apiPathFromUrl, handleApiRequest } from "../server/router.js";

/**
 * Vercel Function serving every `/api/*` route (see the rewrite in
 * vercel.json). Uses the Web-standard Request/Response signature on the
 * Node.js runtime. Only small JSON requests reach it: media files are
 * uploaded from the browser straight to R2 with presigned URLs.
 */
function handle(request: Request): Promise<Response> {
  const route = new URL(request.url).searchParams.get("__route");
  return handleApiRequest(request, route ?? apiPathFromUrl(request.url));
}

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
