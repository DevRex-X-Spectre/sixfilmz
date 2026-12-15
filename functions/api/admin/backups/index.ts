import type { Env } from "../../../../server/env";
import { json } from "../../../../server/http";
import { listBackups } from "../../../../server/store";

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  return json({ backups: await listBackups(env.METADATA_BUCKET) });
};
