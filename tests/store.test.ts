import { describe, expect, it } from "vitest";
import { createEmptyManifest } from "../src/content/manifest.js";
import { SEED_PROJECTS } from "../src/content/seed.js";
import { BACKUP_PREFIX, MANIFEST_KEY, listBackups, mutateManifest, pruneBackups, readBackup, readManifest } from "../server/store.js";
import { FakeBucket } from "./fakeBucket.js";

const NOW = "2026-12-15T10:00:00.000Z";

describe("manifest store", () => {
  it("creates the manifest on first write without a backup", async () => {
    const bucket = new FakeBucket();
    await mutateManifest(bucket, (current) => {
      expect(current).toBeNull();
      return { manifest: createEmptyManifest(NOW), result: null };
    });
    expect(bucket.objects.has(MANIFEST_KEY)).toBe(true);
    expect(await listBackups(bucket)).toHaveLength(0);
  });

  it("backs up the previous manifest before every update", async () => {
    const bucket = new FakeBucket();
    bucket.write(MANIFEST_KEY, JSON.stringify(createEmptyManifest(NOW)));
    let tick = 0;
    const clock = () => `2026-12-15T10:00:0${tick++}.000Z`;
    await mutateManifest(bucket, (m) => ({ manifest: { ...m!, projects: SEED_PROJECTS.slice(0, 1) }, result: null }), clock);
    await mutateManifest(bucket, (m) => ({ manifest: { ...m!, projects: [] }, result: null }), clock);

    const backups = await listBackups(bucket);
    expect(backups).toHaveLength(2);
    // Newest first: the backup taken before the second write holds one project.
    expect((await readBackup(bucket, backups[0].key)).projects).toHaveLength(1);
    expect((await readBackup(bucket, backups[1].key)).projects).toHaveLength(0);
  });

  it("retries when another writer changed the manifest in between", async () => {
    const bucket = new FakeBucket();
    bucket.write(MANIFEST_KEY, JSON.stringify(createEmptyManifest(NOW)));
    let interfered = false;
    bucket.beforePut = (key) => {
      if (key === MANIFEST_KEY && !interfered) {
        interfered = true;
        bucket.write(MANIFEST_KEY, JSON.stringify({ ...createEmptyManifest(NOW), projects: SEED_PROJECTS.slice(0, 2) }));
      }
    };
    let calls = 0;
    await mutateManifest(bucket, (m) => {
      calls += 1;
      return { manifest: { ...m!, projects: [...m!.projects, SEED_PROJECTS[5]] }, result: null };
    });
    expect(calls).toBe(2);
    const stored = await readManifest(bucket);
    // The concurrent writer's two projects survive alongside ours.
    expect(stored?.manifest.projects).toHaveLength(3);
    // The backup from the failed attempt was discarded.
    expect(await listBackups(bucket)).toHaveLength(1);
  });

  it("never overwrites a manifest another writer created first", async () => {
    const bucket = new FakeBucket();
    let interfered = false;
    bucket.beforePut = (key) => {
      if (key === MANIFEST_KEY && !interfered) {
        interfered = true;
        bucket.write(MANIFEST_KEY, JSON.stringify({ ...createEmptyManifest(NOW), projects: SEED_PROJECTS.slice(0, 1) }));
      }
    };
    const seen: (number | null)[] = [];
    await mutateManifest(bucket, (m) => {
      seen.push(m ? m.projects.length : null);
      return { manifest: { ...(m ?? createEmptyManifest(NOW)), projects: [...(m?.projects ?? []), SEED_PROJECTS[3]] }, result: null };
    });
    // First attempt saw no manifest; the retry saw the concurrent one and kept its project.
    expect(seen).toEqual([null, 1]);
    expect((await readManifest(bucket))?.manifest.projects).toHaveLength(2);
  });

  it("keeps only the newest backups", async () => {
    const bucket = new FakeBucket();
    for (let i = 0; i < 5; i += 1) bucket.write(`${BACKUP_PREFIX}manifest-2026-01-0${i}.json`, "{}");
    expect(await pruneBackups(bucket, 3)).toBe(2);
    const keys = (await listBackups(bucket)).map((b) => b.key);
    expect(keys).toEqual([
      `${BACKUP_PREFIX}manifest-2026-01-04.json`,
      `${BACKUP_PREFIX}manifest-2026-01-03.json`,
      `${BACKUP_PREFIX}manifest-2026-01-02.json`,
    ]);
  });

  it("refuses corrupted manifests and invalid backups", async () => {
    const bucket = new FakeBucket();
    bucket.write(MANIFEST_KEY, "{not json");
    await expect(readManifest(bucket)).rejects.toThrow(/corrupted/);
    bucket.write(`${BACKUP_PREFIX}bad.json`, JSON.stringify({ hello: "world" }));
    await expect(readBackup(bucket, `${BACKUP_PREFIX}bad.json`)).rejects.toThrow(/valid manifest/);
    await expect(readBackup(bucket, "media/videos/x")).rejects.toThrow(/Invalid backup key/);
  });
});
