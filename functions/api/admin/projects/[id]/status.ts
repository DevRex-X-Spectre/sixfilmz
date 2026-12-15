import { setProjectStatus } from "../../../../../src/content/manifest";
import type { Env } from "../../../../../server/env";
import { HttpError, json, readJson } from "../../../../../server/http";
import { mutateManifest } from "../../../../../server/store";

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const id = typeof params.id === "string" ? params.id : "";
  const body = await readJson(request);
  const status = body.status;
  if (status !== "draft" && status !== "published") throw new HttpError(400, 'Status must be "draft" or "published".');
  const now = new Date().toISOString();
  const { manifest } = await mutateManifest(env.METADATA_BUCKET, (current) => {
    if (!current) throw new HttpError(404, "Project not found.");
    return { manifest: setProjectStatus(current, id, status, now), result: null };
  });
  return json({ project: manifest.projects.find((project) => project.id === id) });
};
