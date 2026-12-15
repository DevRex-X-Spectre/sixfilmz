import { isAuthenticated } from "../../../server/auth";
import type { Env } from "../../../server/env";
import { json } from "../../../server/http";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  return json({ authenticated: await isAuthenticated(request, env) });
};
