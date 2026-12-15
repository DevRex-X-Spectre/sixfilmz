import { assertSameOrigin, clearSessionCookie } from "../../../server/auth";
import type { Env } from "../../../server/env";
import { json } from "../../../server/http";

export const onRequestPost: PagesFunction<Env> = async ({ request }) => {
  assertSameOrigin(request);
  return json({ authenticated: false }, { headers: { "Set-Cookie": clearSessionCookie() } });
};
