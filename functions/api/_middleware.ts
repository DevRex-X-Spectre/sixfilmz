import type { Env } from "../../server/env";
import { errorResponse } from "../../server/http";

/** Uniform JSON error handling and security headers for every API route. */
export const onRequest: PagesFunction<Env> = async (context) => {
  let response: Response;
  try {
    response = await context.next();
  } catch (error) {
    response = errorResponse(error);
  }
  response = new Response(response.body, response);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "same-origin");
  if (!response.headers.has("Cache-Control")) response.headers.set("Cache-Control", "no-store");
  return response;
};
