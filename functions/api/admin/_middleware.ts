import { assertSameOrigin, isAuthenticated } from "../../../server/auth";
import type { Env } from "../../../server/env";
import { HttpError } from "../../../server/http";

/** Every /api/admin/* route requires a valid session and same-origin writes. */
export const onRequest: PagesFunction<Env> = async (context) => {
  if (!(await isAuthenticated(context.request, context.env))) {
    throw new HttpError(401, "Your session has expired. Please sign in again.");
  }
  assertSameOrigin(context.request);
  return context.next();
};
