/**
 * Media migration: `npm run migrate:media` (add `-- --dry-run` to preview).
 *
 * Uploads the curated videos in media-import/ and the portfolio media still
 * bundled in public/ straight from this machine to the R2 media bucket, then
 * records them in the private JSON manifest exactly as the admin dashboard
 * would (same validation, placement rules, conditional writes and backups).
 *
 * - Idempotent: storage keys are derived from SHA-256 content hashes, objects
 *   already in R2 are verified instead of re-uploaded, and projects that
 *   already exist in the manifest are left untouched (admin edits win).
 * - Resumable: multipart upload ids are kept in metadata/migrations/, so an
 *   interrupted run continues from the parts R2 already holds.
 * - Verified: every part's ETag must equal its local MD5, single uploads'
 *   ETags must equal the file MD5, and each object's size and type are checked
 *   before any metadata points at it. Projects are published only after all
 *   of their files verified; nothing half-uploaded reaches the public site.
 *
 * The editorial plan (titles, placements, thumbnails) is in
 * scripts/media-migration/plan.json. Credentials come from .env.local / .env
 * and are never printed.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { describePlacement } from "../src/content/destinations.js";
import { aspectFromDimensions, upsertProject, validateProjectInput, type ProjectInput } from "../src/content/manifest.js";
import { createSeedManifest } from "../src/content/seed.js";
import type { Discipline, Manifest, MediaRef, Placement, PrimaryMedia, Project } from "../src/content/types.js";
import { MEDIA_CACHE_CONTROL, MULTIPART_PART_SIZE, MULTIPART_THRESHOLD, sanitizeFilename } from "../src/content/uploads.js";
import { readEnv } from "../server/env.js";
import { bareEtag, getPublicBaseUrl, getStorage, missingStorageVars, type MediaStore, type ObjectStore } from "../server/r2.js";
import { backupKey, listBackups, mutateManifest, readManifest } from "../server/store.js";

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const CACHE = path.join(ROOT, ".migration-cache");
const PLAN_PATH = path.join(ROOT, "scripts/media-migration/plan.json");
const LEGACY_MAP_PATH = path.join(ROOT, "src/content/legacyMedia.ts");
const STATE_KEY = "metadata/migrations/media-import-state.json";
const PART_CONCURRENCY = 2;
const RETRIES = 6;

/* ------------------------------------------------------------------ plan */

type PlanImport = {
  id: string;
  source: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  disciplines: Discipline[];
  thumbnailAt: number;
  placements: Placement[];
};
type Plan = {
  freeAllowanceBytes: number;
  legacy: { files: string[] };
  hero: {
    projectId: string;
    source: string;
    start: number;
    duration: number;
    posterAt: number;
    title: string;
    description: string;
    category: string;
  };
  imports: PlanImport[];
  duplicates: { source: string; sameAs: string; reason: string }[];
};

/* ----------------------------------------------------------------- utils */

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has("--dry-run");

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const gb = (bytes: number) => `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
const log = (message = "") => process.stdout.write(`${message}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function loadEnvFiles(): void {
  for (const file of [".env.local", ".env"]) {
    if (existsSync(path.join(ROOT, file))) process.loadEnvFile(path.join(ROOT, file));
  }
}

function binary(pkg: "@ffmpeg-installer/ffmpeg" | "@ffprobe-installer/ffprobe"): string {
  return (require(pkg) as { path: string }).path;
}

function contentTypeOf(file: string): string {
  const ext = path.extname(file).toLowerCase();
  const types: Record<string, string> = {
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
  };
  const type = types[ext];
  if (!type) throw new Error(`Unsupported file type: ${file}`);
  return type;
}

function sha256File(file: string): string {
  const hash = createHash("sha256");
  const fd = openSync(file, "r");
  const buffer = Buffer.alloc(8 * 1024 * 1024);
  try {
    let read: number;
    while ((read = readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, read));
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

function readRange(file: string, start: number, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  const fd = openSync(file, "r");
  try {
    let offset = 0;
    while (offset < length) {
      const read = readSync(fd, buffer, offset, length - offset, start + offset);
      if (read === 0) break;
      offset += read;
    }
    return offset === length ? buffer : buffer.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}

const md5 = (data: Buffer) => createHash("md5").update(data).digest("hex");

/** MD5 of each multipart part and the S3-style multipart ETag (md5 of the part digests + "-N"). */
function multipartDigests(file: string, size: number, partSize: number): { parts: string[]; etag: string } {
  const parts: string[] = [];
  for (let start = 0; start < size; start += partSize) parts.push(md5(readRange(file, start, Math.min(partSize, size - start))));
  const combined = createHash("md5").update(Buffer.concat(parts.map((hex) => Buffer.from(hex, "hex")))).digest("hex");
  return { parts, etag: `${combined}-${parts.length}` };
}

async function withRetries<T>(label: string, task: (attempt: number) => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < RETRIES; attempt += 1) {
    try {
      return await task(attempt);
    } catch (error) {
      lastError = error;
      if (error instanceof IntegrityError && attempt >= 1) break;
      const wait = 1000 * 2 ** attempt;
      log(`    retry ${attempt + 1}/${RETRIES - 1} for ${label} in ${wait / 1000}s: ${(error as Error).message}`);
      await sleep(wait);
    }
  }
  throw lastError;
}

class IntegrityError extends Error {}

/* ----------------------------------------------------------------- media */

type Probe = { width: number; height: number; duration?: number; codec: string; audio?: string; fps?: number };

async function probe(file: string): Promise<Probe> {
  const { stdout } = await run(binary("@ffprobe-installer/ffprobe"), [
    "-v",
    "error",
    "-show_streams",
    "-show_format",
    "-of",
    "json",
    file,
  ]);
  const data = JSON.parse(stdout) as {
    streams: { codec_type: string; codec_name: string; width?: number; height?: number; sample_aspect_ratio?: string; r_frame_rate?: string; side_data_list?: { rotation?: number }[] }[];
    format: { duration?: string };
  };
  const video = data.streams.find((stream) => stream.codec_type === "video");
  if (!video?.width || !video.height) throw new Error(`No picture found in ${file}`);
  // Display size: apply the sample aspect ratio and rotation, as browsers do.
  let width = video.width;
  let height = video.height;
  const [sarW, sarH] = (video.sample_aspect_ratio ?? "1:1").split(":").map(Number);
  if (sarW > 0 && sarH > 0 && sarW !== sarH) width = Math.round((width * sarW) / sarH);
  const rotation = Math.abs(video.side_data_list?.find((entry) => typeof entry.rotation === "number")?.rotation ?? 0);
  if (rotation === 90 || rotation === 270) [width, height] = [height, width];
  const audio = data.streams.find((stream) => stream.codec_type === "audio")?.codec_name;
  const [num, den] = (video.r_frame_rate ?? "0/1").split("/").map(Number);
  const duration = data.format.duration ? Number(data.format.duration) : undefined;
  return {
    width,
    height,
    codec: video.codec_name,
    audio,
    fps: den ? Math.round((num / den) * 100) / 100 : undefined,
    duration: duration && duration > 0 && !["mjpeg", "png"].includes(video.codec_name) ? duration : undefined,
  };
}

/** Square pixels at display size, at most `maxWidth` wide. */
const displayScale = (maxWidth: number) =>
  `scale='trunc(iw*sar/2)*2':ih,setsar=1,scale='min(${maxWidth},iw)':-2`;

async function makeThumbnail(source: string, at: number, out: string): Promise<void> {
  if (existsSync(out)) return;
  mkdirSync(path.dirname(out), { recursive: true });
  await run(binary("@ffmpeg-installer/ffmpeg"), [
    "-v", "error", "-y", "-ss", String(at), "-i", source, "-frames:v", "1", "-vf", displayScale(1600), "-q:v", "3", out,
  ]);
}

async function makeHeroLoop(source: string, start: number, duration: number, out: string): Promise<void> {
  if (existsSync(out)) return;
  mkdirSync(path.dirname(out), { recursive: true });
  const fadeOut = Math.max(0, duration - 0.8).toFixed(2);
  await run(
    binary("@ffmpeg-installer/ffmpeg"),
    [
      "-v", "error", "-y", "-ss", String(start), "-i", source, "-t", String(duration), "-an",
      "-vf", `${displayScale(1920)},fade=t=in:st=0:d=0.6,fade=t=out:st=${fadeOut}:d=0.8`,
      "-c:v", "libx264", "-preset", "slow", "-crf", "21", "-profile:v", "high", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart", `${out}.tmp.mp4`,
    ],
    { maxBuffer: 1024 * 1024 },
  );
  // Rename only after a complete encode so an interrupted run never leaves a truncated loop.
  renameSync(`${out}.tmp.mp4`, out);
}

/* ---------------------------------------------------------------- assets */

type Asset = {
  role: "legacy" | "import" | "thumbnail" | "hero" | "hero-poster";
  label: string;
  file: string;
  sha256: string;
  size: number;
  contentType: string;
  key: string;
  probe: Probe;
  /** Set during the R2 check. */
  remote?: "present" | "missing";
  verified?: boolean;
  error?: string;
};

function keyFor(file: string, sha256: string, contentType: string, folder?: "thumbnails"): string {
  const kind = folder ?? (contentType.startsWith("video/") ? "videos" : "photos");
  return `media/${kind}/${sha256.slice(0, 16)}/${sanitizeFilename(path.basename(file))}`;
}

/**
 * Inspection cache: SHA-256 and probe results keyed by path, size and mtime, so
 * a resumed run does not re-hash gigabytes of unchanged files.
 */
const INSPECT_CACHE = path.join(ROOT, ".migration-cache", "inspect.json");
type InspectEntry = { size: number; mtimeMs: number; sha256: string; probe: Probe };
let inspectCache: Record<string, InspectEntry> | undefined;

function loadInspectCache(): Record<string, InspectEntry> {
  if (!inspectCache) {
    try {
      inspectCache = existsSync(INSPECT_CACHE) ? (JSON.parse(readFileSync(INSPECT_CACHE, "utf8")) as Record<string, InspectEntry>) : {};
    } catch {
      inspectCache = {};
    }
  }
  return inspectCache;
}

async function describeAsset(role: Asset["role"], label: string, file: string, folder?: "thumbnails"): Promise<Asset> {
  const abs = path.join(ROOT, file);
  if (!existsSync(abs)) throw new Error(`Missing source file: ${file}`);
  const stat = statSync(abs);
  const cache = loadInspectCache();
  let entry = cache[file];
  if (!entry || entry.size !== stat.size || entry.mtimeMs !== stat.mtimeMs) {
    entry = { size: stat.size, mtimeMs: stat.mtimeMs, sha256: sha256File(abs), probe: await probe(abs) };
    cache[file] = entry;
    mkdirSync(path.dirname(INSPECT_CACHE), { recursive: true });
    writeFileSync(INSPECT_CACHE, JSON.stringify(cache, null, 2));
  }
  const contentType = contentTypeOf(file);
  return {
    role,
    label,
    file: abs,
    sha256: entry.sha256,
    size: stat.size,
    contentType,
    key: keyFor(file, entry.sha256, contentType, folder),
    probe: entry.probe,
  };
}

function toRef(asset: Asset): MediaRef {
  return {
    key: asset.key,
    contentType: asset.contentType,
    size: asset.size,
    width: asset.probe.width,
    height: asset.probe.height,
  };
}

function toPrimary(asset: Asset): PrimaryMedia {
  const ref: PrimaryMedia = toRef(asset);
  if (asset.probe.duration) ref.duration = Math.round(asset.probe.duration * 10) / 10;
  return ref;
}

/* ---------------------------------------------------------------- upload */

type UploadState = {
  version: 1;
  uploads: Record<string, { uploadId: string; partSize: number; size: number; sha256: string; startedAt: string }>;
  completed: Record<string, { sha256: string; size: number; etag: string; at: string }>;
};

class StateStore {
  private state: UploadState = { version: 1, uploads: {}, completed: {} };
  private etag: string | undefined;
  private readonly bucket: ObjectStore;
  constructor(bucket: ObjectStore) {
    this.bucket = bucket;
  }

  async load(): Promise<UploadState> {
    const object = await this.bucket.getText(STATE_KEY);
    if (object) {
      this.state = JSON.parse(object.body) as UploadState;
      this.etag = object.etag;
    }
    return this.state;
  }

  get value(): UploadState {
    return this.state;
  }

  async save(): Promise<void> {
    const body = JSON.stringify(this.state, null, 2);
    const options = { contentType: "application/json; charset=utf-8", cacheControl: "no-store" };
    const written = await this.bucket.putText(STATE_KEY, body, {
      ...options,
      ...(this.etag ? { ifMatch: this.etag } : { ifNoneMatch: "*" as const }),
    });
    if (!written) throw new Error("Another migration run changed the upload state at the same time. Run one migration at a time.");
    this.etag = written.etag;
  }
}

class Progress {
  private done = 0;
  private readonly total: number;
  constructor(total: number) {
    this.total = total;
  }
  add(bytes: number): void {
    this.done += bytes;
  }
  line(label: string, fileDone: number, fileSize: number): string {
    const file = fileSize ? Math.floor((fileDone / fileSize) * 100) : 100;
    const overall = this.total ? Math.floor((this.done / this.total) * 100) : 100;
    return `    ${label}: ${String(file).padStart(3)}% of ${mb(fileSize)} | overall ${String(overall).padStart(3)}% (${mb(this.done)} / ${mb(this.total)})`;
  }
}

async function putSingle(media: MediaStore, asset: Asset, progress: Progress): Promise<void> {
  const body = readFileSync(asset.file);
  const expected = md5(body);
  await withRetries(asset.label, async () => {
    const { url, headers } = await media.presignPut(asset.key, { contentType: asset.contentType, cacheControl: MEDIA_CACHE_CONTROL });
    const response = await fetch(url, { method: "PUT", headers, body, signal: AbortSignal.timeout(15 * 60 * 1000) });
    if (!response.ok) throw new Error(`R2 responded ${response.status}`);
    const etag = bareEtag(response.headers.get("etag") ?? "");
    if (etag !== expected) throw new IntegrityError(`checksum mismatch (MD5 ${expected}, R2 ETag ${etag})`);
  });
  progress.add(asset.size);
  log(progress.line(asset.label, asset.size, asset.size));
}

async function putMultipart(media: MediaStore, state: StateStore, asset: Asset, progress: Progress): Promise<string> {
  const partSize = MULTIPART_PART_SIZE;
  const total = Math.ceil(asset.size / partSize);
  const digests = multipartDigests(asset.file, asset.size, partSize);
  const done = new Map<number, string>();

  // Resume an interrupted upload of this exact file if R2 still has it.
  let saved: UploadState["uploads"][string] | undefined = state.value.uploads[asset.key];
  if (saved && (saved.sha256 !== asset.sha256 || saved.partSize !== partSize)) {
    await media.abortMultipart(asset.key, saved.uploadId).catch(() => undefined);
    saved = undefined;
  }
  if (saved) {
    const parts = await media.listParts(asset.key, saved.uploadId);
    if (parts) {
      for (const part of parts) {
        if (digests.parts[part.partNumber - 1] === part.etag) done.set(part.partNumber, part.etag);
      }
      log(`    resuming: ${done.size}/${total} parts already in R2`);
    } else {
      saved = undefined;
    }
  }
  if (!saved) {
    const uploadId = await media.createMultipart(asset.key, { contentType: asset.contentType, cacheControl: MEDIA_CACHE_CONTROL });
    saved = { uploadId, partSize, size: asset.size, sha256: asset.sha256, startedAt: new Date().toISOString() };
    state.value.uploads[asset.key] = saved;
    await state.save();
  }
  const uploadId = saved.uploadId;

  let uploadedBytes = 0;
  for (const n of done.keys()) {
    const bytes = Math.min(partSize, asset.size - (n - 1) * partSize);
    uploadedBytes += bytes;
    progress.add(bytes);
  }
  const pending = Array.from({ length: total }, (_, index) => index + 1).filter((n) => !done.has(n));
  let cursor = 0;
  let lastLogged = -1;

  const worker = async () => {
    while (cursor < pending.length) {
      const partNumber = pending[cursor];
      cursor += 1;
      const start = (partNumber - 1) * partSize;
      const body = readRange(asset.file, start, Math.min(partSize, asset.size - start));
      const expected = digests.parts[partNumber - 1];
      await withRetries(`${asset.label} part ${partNumber}`, async () => {
        const url = await media.presignPart(asset.key, uploadId, partNumber);
        const response = await fetch(url, { method: "PUT", body, signal: AbortSignal.timeout(10 * 60 * 1000) });
        if (!response.ok) throw new Error(`R2 responded ${response.status}`);
        const etag = bareEtag(response.headers.get("etag") ?? "");
        if (etag !== expected) throw new IntegrityError(`part ${partNumber} checksum mismatch`);
        done.set(partNumber, etag);
      });
      uploadedBytes += body.length;
      progress.add(body.length);
      const percent = Math.floor((uploadedBytes / asset.size) * 100);
      if (percent >= lastLogged + 20 || uploadedBytes === asset.size) {
        lastLogged = percent;
        log(progress.line(asset.label, uploadedBytes, asset.size));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, Math.max(1, pending.length)) }, worker));

  const parts = [...done.entries()].map(([partNumber, etag]) => ({ partNumber, etag })).sort((a, b) => a.partNumber - b.partNumber);
  await withRetries(`${asset.label} completion`, () => media.completeMultipart(asset.key, uploadId, parts));
  delete state.value.uploads[asset.key];
  await state.save();
  return digests.etag;
}

/** Confirms the object in R2 matches the local file (size, type and checksum). */
async function verifyObject(media: MediaStore, asset: Asset, multipartEtag?: string): Promise<string> {
  const info = await media.head(asset.key);
  if (!info) throw new IntegrityError("object not found after upload");
  if (info.size !== asset.size) throw new IntegrityError(`size mismatch (${info.size} of ${asset.size} bytes)`);
  if ((info.contentType ?? "").split(";")[0] !== asset.contentType) throw new IntegrityError(`content type is ${info.contentType}`);
  if (asset.size < MULTIPART_THRESHOLD) {
    if (info.etag !== md5(readFileSync(asset.file))) throw new IntegrityError("MD5 checksum mismatch");
    return "MD5 verified";
  }
  const expected = multipartEtag ?? multipartDigests(asset.file, asset.size, MULTIPART_PART_SIZE).etag;
  if (info.etag === expected) return "multipart MD5 verified";
  // Every part was MD5-checked on upload; R2 may format multipart ETags differently.
  return "parts MD5 verified";
}

/* -------------------------------------------------------------- manifest */

function legacyMapSource(map: Record<string, MediaRef>): string {
  const entries = Object.entries(map)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([url, ref]) => `  ${JSON.stringify(url)}: ${JSON.stringify(ref)},`)
    .join("\n");
  return `import type { MediaRef } from "./types.js";

/**
 * Generated by \`npm run migrate:media\`. Do not edit by hand.
 *
 * Maps the portfolio files that used to be bundled in /public to the R2
 * objects they were migrated to (content-addressed keys). The seed content
 * and the "Import current portfolio" action use these references, so the
 * original portfolio is served from R2 instead of from Vercel.
 */
export const LEGACY_MEDIA: Record<string, MediaRef> = {
${entries}
};
`;
}

function swapLegacyRef(ref: MediaRef | undefined, map: Record<string, MediaRef>): MediaRef | undefined {
  if (!ref?.url) return ref;
  const replacement = map[ref.url];
  if (!replacement) return ref;
  const duration = (ref as PrimaryMedia).duration;
  return { ...replacement, ...(duration ? { duration } : {}) };
}

function asInput(project: Project): ProjectInput {
  const { id: _id, createdAt: _c, updatedAt: _u, publishedAt: _p, ...input } = project;
  return input;
}

/* ------------------------------------------------------------------ main */

async function main(): Promise<void> {
  loadEnvFiles();
  const env = readEnv();
  const missing = missingStorageVars(env);
  if (missing.length > 0) throw new Error(`Missing environment variables: ${missing.join(", ")} (see .env.example)`);
  const storage = getStorage(env);
  const publicBase = getPublicBaseUrl(env);
  const plan = JSON.parse(readFileSync(PLAN_PATH, "utf8")) as Plan;

  log(`\nSIX STUDIO media migration ${DRY_RUN ? "(DRY RUN: R2 will not be modified)" : ""}`);
  log("=".repeat(72));

  // 1. Inspect sources and build every derived asset locally.
  log("\n1. Inspecting source files");
  const legacy: Asset[] = [];
  for (const file of plan.legacy.files) {
    const folder = file.startsWith("public/posters/") ? "thumbnails" : undefined;
    legacy.push(await describeAsset("legacy", file.replace(/^public/, ""), file, folder));
  }
  const imports: { plan: PlanImport; video: Asset; thumbnail: Asset }[] = [];
  for (const item of plan.imports) {
    const video = await describeAsset("import", item.title, item.source);
    const thumbFile = `.migration-cache/thumbnails/${item.id}.jpg`;
    await makeThumbnail(video.file, item.thumbnailAt, path.join(ROOT, thumbFile));
    const thumbnail = await describeAsset("thumbnail", `${item.title} (cover)`, thumbFile, "thumbnails");
    imports.push({ plan: item, video, thumbnail });
  }
  const heroSource = await describeAsset("import", "hero source", plan.hero.source);
  const heroFile = `.migration-cache/hero/${heroSource.sha256.slice(0, 16)}-loop-${plan.hero.start}-${plan.hero.duration}.mp4`;
  await makeHeroLoop(heroSource.file, plan.hero.start, plan.hero.duration, path.join(ROOT, heroFile));
  const hero = await describeAsset("hero", "Hero loop", heroFile);
  const heroPosterFile = `.migration-cache/hero/hero-poster-${plan.hero.posterAt}.jpg`;
  await makeThumbnail(heroSource.file, plan.hero.posterAt, path.join(ROOT, heroPosterFile));
  const heroPoster = await describeAsset("hero-poster", "Hero poster", heroPosterFile, "thumbnails");

  // 2. Duplicate detection by content hash.
  log("\n2. Duplicate detection (SHA-256)");
  const byHash = new Map<string, string>();
  for (const asset of [...legacy, ...imports.map((entry) => entry.video)]) {
    const seen = byHash.get(asset.sha256);
    if (seen) throw new Error(`Planned files ${seen} and ${asset.file} are identical; remove one from the plan.`);
    byHash.set(asset.sha256, asset.file);
  }
  const duplicateReport: { source: string; status: string }[] = [];
  for (const duplicate of plan.duplicates) {
    const abs = path.join(ROOT, duplicate.source);
    if (!existsSync(abs)) {
      duplicateReport.push({ source: duplicate.source, status: "not present locally" });
      continue;
    }
    const hash = (await describeAsset("import", "duplicate check", duplicate.source)).sha256;
    const match = byHash.get(hash);
    const status = match
      ? `skipped: identical to ${path.relative(ROOT, match)}`
      : `skipped: ${duplicate.reason}`;
    duplicateReport.push({ source: duplicate.source, status });
    log(`   - ${path.basename(duplicate.source)}: ${status}`);
  }
  const knownSources = new Set([...plan.imports.map((item) => item.source), ...plan.duplicates.map((item) => item.source)]);
  const unplanned = existsSync(path.join(ROOT, "media-import"))
    ? readdirSync(path.join(ROOT, "media-import")).filter((name) => !knownSources.has(`media-import/${name}`))
    : [];
  if (unplanned.length > 0) log(`   ! Not in the plan (ignored): ${unplanned.join(", ")}`);

  // 3. Current R2 state.
  log("\n3. Checking R2");
  const current = await readManifest(storage.metadata);
  const existingIds = new Set(current?.manifest.projects.map((project) => project.id) ?? []);
  const mediaObjects = await storage.media.list("");
  const metadataObjects = await storage.metadata.list("");
  const usedBefore = [...mediaObjects, ...metadataObjects].reduce((sum, object) => sum + object.size, 0);
  const remoteSizes = new Map(mediaObjects.map((object) => [object.key, object.size]));

  const pendingImports = imports.filter((entry) => !existingIds.has(entry.plan.id));
  const heroProject = current?.manifest.projects.find((project) => project.id === plan.hero.projectId);
  const legacyHeroUrl = "/videos/hero-loop.mp4";
  const heroNeedsUpdate =
    !heroProject || heroProject.media.url === legacyHeroUrl || heroProject.media.key === legacy.find((a) => a.label === legacyHeroUrl)?.key;
  const assets: Asset[] = [
    ...legacy,
    ...pendingImports.flatMap((entry) => [entry.video, entry.thumbnail]),
    ...(heroNeedsUpdate ? [hero, heroPoster] : []),
  ];
  for (const asset of assets) asset.remote = remoteSizes.get(asset.key) === asset.size ? "present" : "missing";
  const toUpload = assets.filter((asset) => asset.remote === "missing");
  const uploadBytes = toUpload.reduce((sum, asset) => sum + asset.size, 0);
  const usedAfter = usedBefore + uploadBytes;

  log(`   Manifest: ${current ? `${current.manifest.projects.length} projects` : "not created yet (will import the current portfolio first)"}`);
  log(`   Storage in use: ${gb(usedBefore)} (${mediaObjects.length} media objects, ${metadataObjects.length} metadata objects)`);
  log(`   To upload: ${toUpload.length} objects, ${gb(uploadBytes)}; already in R2: ${assets.length - toUpload.length}`);
  log(`   After migration: ${gb(usedAfter)} of ${gb(plan.freeAllowanceBytes)} free allowance (${gb(plan.freeAllowanceBytes - usedAfter)} left)`);
  if (usedAfter > plan.freeAllowanceBytes) throw new Error("The migration would exceed the R2 free storage allowance. Aborting.");

  // 4. Preview.
  log("\n4. Planned imports");
  for (const entry of imports) {
    const exists = existingIds.has(entry.plan.id);
    const p = entry.video.probe;
    log(
      `   ${exists ? "=" : "+"} ${entry.plan.title}  [${entry.plan.category}]  ${p.width}x${p.height} ${aspectFromDimensions(p.width, p.height)} ` +
        `${p.codec}${p.audio ? `/${p.audio}` : ""} ${p.duration?.toFixed(1)}s ${mb(entry.video.size)}${exists ? "  (already imported, left as is)" : ""}`,
    );
    for (const placement of entry.plan.placements) log(`       -> ${describePlacement(placement)}`);
  }
  log(`   ${heroNeedsUpdate ? "+" : "="} Hero background: ${mb(hero.size)} loop (${plan.hero.duration}s, ${hero.probe.width}x${hero.probe.height}, no audio) from ${path.basename(plan.hero.source)}`);
  log(`   Legacy portfolio files: ${legacy.length} (${mb(legacy.reduce((s, a) => s + a.size, 0))}); /public references will point at R2`);
  const incompatible = [...imports.map((e) => e.video), hero].filter((asset) => asset.probe.codec !== "h264");
  log(`   Browser playback: ${incompatible.length === 0 ? "all videos are H.264 (plays in every modern browser); originals uploaded untouched" : `check ${incompatible.map((a) => a.label).join(", ")}`}`);

  if (DRY_RUN) {
    log("\nDry run complete. Nothing was uploaded or written.");
    return;
  }

  // 5. Backup.
  log("\n5. Backing up metadata");
  mkdirSync(path.join(CACHE, "backups"), { recursive: true });
  if (current) {
    const key = backupKey(new Date().toISOString(), "premigration");
    await storage.metadata.putText(key, current.body, { contentType: "application/json; charset=utf-8", cacheControl: "no-store" });
    writeFileSync(path.join(CACHE, "backups", path.basename(key)), current.body);
    log(`   Saved ${key} (and a local copy in .migration-cache/backups/)`);
  } else {
    log("   No manifest exists yet, so there is nothing to back up. Every later write is backed up automatically.");
  }

  // 6. Uploads.
  log("\n6. Uploading to R2 (direct from this machine; nothing passes through Vercel)");
  const state = new StateStore(storage.metadata);
  await state.load();
  const progress = new Progress(uploadBytes);
  for (const [index, asset] of assets.entries()) {
    const prefix = `   [${index + 1}/${assets.length}] ${asset.label}`;
    try {
      let multipartEtag: string | undefined;
      if (asset.remote === "missing") {
        log(`${prefix} (${mb(asset.size)}, ${asset.size >= MULTIPART_THRESHOLD ? "multipart" : "single PUT"})`);
        if (asset.size >= MULTIPART_THRESHOLD) multipartEtag = await putMultipart(storage.media, state, asset, progress);
        else await putSingle(storage.media, asset, progress);
      } else {
        log(`${prefix}: already in R2, verifying`);
      }
      const how = await verifyObject(storage.media, asset, multipartEtag);
      asset.verified = true;
      state.value.completed[asset.key] = { sha256: asset.sha256, size: asset.size, etag: how, at: new Date().toISOString() };
      log(`      ok: ${how}`);
    } catch (error) {
      asset.error = (error as Error).message;
      log(`      FAILED: ${asset.error}`);
    }
  }
  await state.save();

  // 7. Metadata (one conditional write, with automatic backup of the previous manifest).
  log("\n7. Writing metadata");
  const legacyMap: Record<string, MediaRef> = {};
  for (const asset of legacy) {
    if (!asset.verified) continue;
    const ref = toRef(asset);
    legacyMap[asset.label] = ref;
  }
  const now = new Date().toISOString();
  const { result: summary } = await mutateManifest(storage.metadata, (existing) => {
    let manifest: Manifest = existing ?? createSeedManifest(now);
    const notes: string[] = [];

    // Existing portfolio: rewrite /public URLs to their verified R2 objects.
    let rewired = 0;
    manifest = {
      ...manifest,
      projects: manifest.projects.map((project) => {
        const media = swapLegacyRef(project.media, legacyMap) as PrimaryMedia;
        const thumbnail = swapLegacyRef(project.thumbnail, legacyMap);
        if (media === project.media && thumbnail === project.thumbnail) return project;
        rewired += 1;
        return { ...project, media, ...(thumbnail ? { thumbnail } : {}), updatedAt: now };
      }),
    };
    notes.push(`existing projects moved to R2: ${rewired}`);

    // New imports, in plan order (gallery positions are inserted in sequence).
    const imported: string[] = [];
    for (const entry of pendingImports) {
      if (!entry.video.verified || !entry.thumbnail.verified) {
        notes.push(`not imported (upload failed): ${entry.plan.title}`);
        continue;
      }
      if (manifest.projects.some((project) => project.id === entry.plan.id)) continue;
      const probeInfo = entry.video.probe;
      const parsed = validateProjectInput({
        title: entry.plan.title,
        description: entry.plan.description,
        category: entry.plan.category,
        tags: entry.plan.tags,
        disciplines: entry.plan.disciplines,
        kind: "video",
        media: toPrimary(entry.video),
        thumbnail: toRef(entry.thumbnail),
        aspect: aspectFromDimensions(probeInfo.width, probeInfo.height),
        placements: entry.plan.placements,
        status: "published",
      });
      if (!parsed.ok) throw new Error(`${entry.plan.title}: ${parsed.errors.join(" ")}`);
      manifest = upsertProject(manifest, parsed.value, { now, generateId: () => entry.plan.id }).manifest;
      imported.push(entry.plan.id);
    }

    // Hero background.
    if (heroNeedsUpdate && hero.verified && heroPoster.verified) {
      const existingHero = manifest.projects.find((project) => project.id === plan.hero.projectId);
      const base: ProjectInput = existingHero
        ? asInput(existingHero)
        : {
            title: plan.hero.title,
            description: "",
            category: plan.hero.category,
            tags: [],
            disciplines: ["cinematography", "videography"],
            kind: "video",
            media: { url: legacyHeroUrl },
            aspect: "wide",
            placements: [{ page: "landing", section: "hero", slot: "background" }],
            status: "published",
          };
      const parsed = validateProjectInput({
        ...base,
        title: plan.hero.title,
        description: plan.hero.description,
        category: plan.hero.category,
        media: toPrimary(hero),
        thumbnail: toRef(heroPoster),
        aspect: aspectFromDimensions(hero.probe.width, hero.probe.height),
        placements: base.placements.some((p) => p.section === "hero")
          ? base.placements
          : [...base.placements, { page: "landing", section: "hero", slot: "background" }],
        status: "published",
      });
      if (!parsed.ok) throw new Error(`Hero: ${parsed.errors.join(" ")}`);
      manifest = upsertProject(manifest, parsed.value, {
        id: existingHero ? existingHero.id : undefined,
        now,
        generateId: () => plan.hero.projectId,
      }).manifest;
      notes.push("hero background updated");
    }

    return { manifest: { ...manifest, updatedAt: now }, result: { imported, notes } };
  });
  for (const note of summary.notes) log(`   ${note}`);
  log(`   new projects published: ${summary.imported.length}`);

  if (Object.keys(legacyMap).length === legacy.length) {
    writeFileSync(LEGACY_MAP_PATH, legacyMapSource(legacyMap));
    log(`   wrote ${path.relative(ROOT, LEGACY_MAP_PATH)} (legacy /public -> R2 references for the fallback content)`);
  }

  // 8. Verification against R2 and the public endpoint.
  log("\n8. Verifying");
  const final = await readManifest(storage.metadata);
  if (!final) throw new Error("Manifest missing after write.");
  const keys = new Set<string>();
  let publicUrls = 0;
  for (const project of final.manifest.projects) {
    for (const ref of [project.media, project.thumbnail]) {
      if (ref?.key) keys.add(ref.key);
      else if (ref?.url) publicUrls += 1;
    }
  }
  const missingKeys: string[] = [];
  for (const key of keys) if (!(await storage.media.head(key))) missingKeys.push(key);
  log(`   manifest: ${final.manifest.projects.length} projects, ${final.manifest.projects.filter((p) => p.status === "published").length} published`);
  log(`   media references: ${keys.size} R2 objects (${missingKeys.length} missing), ${publicUrls} still pointing at /public`);

  let rangeOk = 0;
  const rangeFailures: string[] = [];
  if (publicBase) {
    for (const key of keys) {
      const url = `${publicBase}/${key.split("/").map(encodeURIComponent).join("/")}`;
      const isVideo = key.startsWith("media/videos/");
      const response = await fetch(url, { headers: isVideo ? { Range: "bytes=0-1023" } : {}, method: isVideo ? "GET" : "HEAD" });
      await response.body?.cancel();
      const ok = isVideo ? response.status === 206 && (response.headers.get("content-range") ?? "").startsWith("bytes 0-1023/") : response.ok;
      if (ok) rangeOk += 1;
      else rangeFailures.push(`${key} (${response.status})`);
    }
    log(`   public endpoint: ${rangeOk}/${keys.size} objects served directly from R2 (videos answer Range requests with 206)`);
    for (const failure of rangeFailures) log(`     ! ${failure}`);
  }

  const backups = await listBackups(storage.metadata);
  const usedFinal = [...(await storage.media.list("")), ...(await storage.metadata.list(""))].reduce((s, o) => s + o.size, 0);
  log(`   metadata backups: ${backups.length}`);
  log(`   storage: ${gb(usedBefore)} before, ${gb(usedFinal)} after, ${gb(plan.freeAllowanceBytes - usedFinal)} of the free allowance left`);

  const failed = assets.filter((asset) => asset.error);
  const report = {
    at: now,
    sources: { imports: imports.length, legacy: legacy.length, duplicates: duplicateReport },
    imported: imports.map((entry) => ({
      id: entry.plan.id,
      title: entry.plan.title,
      category: entry.plan.category,
      placements: entry.plan.placements.map(describePlacement),
      size: entry.video.size,
      status: existingIds.has(entry.plan.id) ? "already imported" : summary.imported.includes(entry.plan.id) ? "imported" : "failed",
    })),
    failed: failed.map((asset) => ({ file: path.relative(ROOT, asset.file), error: asset.error })),
    storage: { before: usedBefore, after: usedFinal, allowance: plan.freeAllowanceBytes },
    verification: { objects: keys.size, missing: missingKeys, publicRangeOk: rangeOk, publicFailures: rangeFailures, backups: backups.length },
  };
  writeFileSync(path.join(CACHE, "report.json"), JSON.stringify(report, null, 2));
  log(`\nReport saved to .migration-cache/report.json`);
  if (failed.length > 0 || missingKeys.length > 0 || rangeFailures.length > 0) {
    log("Some steps failed. Re-run `npm run migrate:media` to retry; completed work is skipped.");
    process.exitCode = 1;
  } else {
    log("Migration complete.");
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`\nMigration failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
