import type { Env } from "../../../../server/env";
import { json, readJson } from "../../../../server/http";
import { saveProject } from "../../../../server/projects";

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await readJson(request);
  return json(await saveProject(env, body), { status: 201 });
};
