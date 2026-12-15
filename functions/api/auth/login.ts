import {
  assertSameOrigin,
  checkLoginThrottle,
  clearLoginFailures,
  createSessionToken,
  getAuthConfig,
  passwordMatches,
  recordLoginFailure,
  sessionCookie,
} from "../../../server/auth";
import type { Env } from "../../../server/env";
import { HttpError, json, readJson } from "../../../server/http";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  assertSameOrigin(request);
  const config = getAuthConfig(env);
  const clientId = request.headers.get("CF-Connecting-IP") ?? "unknown";
  checkLoginThrottle(clientId);

  const body = await readJson(request);
  const password = typeof body.password === "string" ? body.password : "";
  if (!password || !(await passwordMatches(password, config))) {
    recordLoginFailure(clientId);
    throw new HttpError(401, "Incorrect password.");
  }

  clearLoginFailures(clientId);
  const token = await createSessionToken(config.secret);
  return json({ authenticated: true }, { headers: { "Set-Cookie": sessionCookie(token) } });
};
