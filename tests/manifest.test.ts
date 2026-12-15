import { describe, expect, it } from "vitest";
import {
  aspectFromDimensions,
  createEmptyManifest,
  reorderDestination,
  removeProject,
  setProjectStatus,
  upsertProject,
  validateProjectInput,
  type ProjectInput,
} from "../src/content/manifest.js";
import type { Manifest } from "../src/content/types.js";

const NOW = "2026-12-15T10:00:00.000Z";
let counter = 0;
const generateId = () => `id-${++counter}`;

function input(overrides: Partial<ProjectInput> = {}): ProjectInput {
  return {
    title: "Night Swim",
    description: "",
    category: "Portrait",
    tags: [],
    disciplines: ["photography"],
    kind: "photo",
    media: { key: "media/photos/abcdef12/night.jpg", width: 1600, height: 2000 },
    aspect: "portrait",
    placements: [],
    status: "published",
    ...overrides,
  };
}

function galleryOrder(manifest: Manifest): string[] {
  return manifest.projects
    .filter((p) => p.placements.some((pl) => pl.section === "archive"))
    .sort(
      (a, b) =>
        (a.placements.find((pl) => pl.section === "archive")?.order ?? 0) -
        (b.placements.find((pl) => pl.section === "archive")?.order ?? 0),
    )
    .map((p) => p.title);
}

describe("aspectFromDimensions", () => {
  it.each([
    [1920, 1080, "wide"],
    [2560, 1080, "ultrawide"],
    [1080, 1080, "square"],
    [1080, 1350, "portrait"],
    [1080, 1920, "portrait"],
    [0, 0, "wide"],
  ])("%i×%i → %s", (w, h, expected) => {
    expect(aspectFromDimensions(w, h)).toBe(expected);
  });
});

describe("validateProjectInput", () => {
  it("accepts and normalises a valid project", () => {
    const result = validateProjectInput({ ...input(), title: "  Night Swim  ", tags: ["a", "A", " b "] });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.title).toBe("Night Swim");
      expect(result.value.tags).toEqual(["a", "b"]);
    }
  });

  it("reports missing required fields", () => {
    const result = validateProjectInput({ kind: "photo", aspect: "wide" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual(
        expect.arrayContaining(["Title is required.", "Category is required.", "Media file is required."]),
      );
    }
  });

  it("rejects storage keys outside the media prefix", () => {
    const result = validateProjectInput(input({ media: { key: "metadata/manifest.json" } }));
    expect(result.ok).toBe(false);
  });

  it("rejects javascript: URLs", () => {
    const result = validateProjectInput(input({ media: { url: "javascript:alert(1)" } }));
    expect(result.ok).toBe(false);
  });

  it("requires a cover image for videos", () => {
    const result = validateProjectInput(input({ kind: "video", media: { key: "media/videos/abcdef12/a.mp4" } }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toContain("Videos need a cover image.");
  });

  it("rejects destinations that cannot render the media kind", () => {
    const result = validateProjectInput(input({ placements: [{ page: "landing", section: "hero", slot: "background" }] }));
    expect(result.ok).toBe(false);
  });

  it("rejects unknown slots and duplicate destinations", () => {
    const badSlot = validateProjectInput(
      input({ placements: [{ page: "landing", section: "selected-works", slot: "middle" }] }),
    );
    expect(badSlot.ok).toBe(false);
    const duplicate = validateProjectInput(
      input({
        placements: [
          { page: "gallery", section: "archive" },
          { page: "gallery", section: "archive" },
        ],
      }),
    );
    expect(duplicate.ok).toBe(false);
  });
});

describe("upsertProject", () => {
  it("creates a manifest entry with timestamps and publishedAt", () => {
    const { manifest, project } = upsertProject(createEmptyManifest(NOW), input(), { now: NOW, generateId });
    expect(manifest.projects).toHaveLength(1);
    expect(project.createdAt).toBe(NOW);
    expect(project.publishedAt).toBe(NOW);
  });

  it("gives an exclusive slot to the new project and reports who lost it", () => {
    const slot = { page: "landing" as const, section: "selected-works" as const, slot: "featured" };
    const first = upsertProject(createEmptyManifest(NOW), input({ title: "First", placements: [slot] }), { now: NOW, generateId });
    const second = upsertProject(first.manifest, input({ title: "Second", placements: [slot] }), { now: NOW, generateId });

    expect(second.displaced).toEqual([{ projectId: first.project.id, title: "First", placement: slot }]);
    const holders = second.manifest.projects.filter((p) => p.placements.some((pl) => pl.slot === "featured"));
    expect(holders.map((p) => p.title)).toEqual(["Second"]);
    // The original manifest is not mutated.
    expect(first.manifest.projects[0].placements).toHaveLength(1);
  });

  it("inserts into the gallery at the requested position and renumbers", () => {
    const gallery = (order?: number) => [{ page: "gallery" as const, section: "archive" as const, ...(order === undefined ? {} : { order }) }];
    let manifest = createEmptyManifest(NOW);
    for (const title of ["A", "B", "C"]) {
      manifest = upsertProject(manifest, input({ title, placements: gallery() }), { now: NOW, generateId }).manifest;
    }
    expect(galleryOrder(manifest)).toEqual(["A", "B", "C"]);

    manifest = upsertProject(manifest, input({ title: "Z", placements: gallery(1) }), { now: NOW, generateId }).manifest;
    expect(galleryOrder(manifest)).toEqual(["A", "Z", "B", "C"]);
    const orders = manifest.projects.map((p) => p.placements[0].order).sort();
    expect(orders).toEqual([0, 1, 2, 3]);
  });

  it("moves an existing project within the gallery", () => {
    const gallery = (order?: number) => [{ page: "gallery" as const, section: "archive" as const, ...(order === undefined ? {} : { order }) }];
    let manifest = createEmptyManifest(NOW);
    const ids: string[] = [];
    for (const title of ["A", "B", "C"]) {
      const result = upsertProject(manifest, input({ title, placements: gallery() }), { now: NOW, generateId });
      manifest = result.manifest;
      ids.push(result.project.id);
    }
    manifest = upsertProject(manifest, input({ title: "C", placements: gallery(0) }), { id: ids[2], now: NOW, generateId }).manifest;
    expect(galleryOrder(manifest)).toEqual(["C", "A", "B"]);
  });

  it("reports storage keys released by replacing media", () => {
    const created = upsertProject(createEmptyManifest(NOW), input(), { now: NOW, generateId });
    const updated = upsertProject(
      created.manifest,
      input({ media: { key: "media/photos/zzzzzz12/new.jpg" } }),
      { id: created.project.id, now: NOW, generateId },
    );
    expect(updated.releasedKeys).toEqual(["media/photos/abcdef12/night.jpg"]);
  });

  it("throws for unknown ids", () => {
    expect(() => upsertProject(createEmptyManifest(NOW), input(), { id: "missing", now: NOW, generateId })).toThrow(
      "Project not found.",
    );
  });
});

describe("status, removal and reordering", () => {
  const build = () => {
    let manifest = createEmptyManifest(NOW);
    const ids: string[] = [];
    for (const title of ["A", "B", "C"]) {
      const result = upsertProject(manifest, input({ title, status: "draft", placements: [{ page: "gallery", section: "archive" }] }), {
        now: NOW,
        generateId,
      });
      manifest = result.manifest;
      ids.push(result.project.id);
    }
    return { manifest, ids };
  };

  it("publishes and unpublishes", () => {
    const { manifest, ids } = build();
    const published = setProjectStatus(manifest, ids[0], "published", NOW);
    expect(published.projects[0].status).toBe("published");
    expect(published.projects[0].publishedAt).toBe(NOW);
    expect(setProjectStatus(published, ids[0], "draft", NOW).projects[0].status).toBe("draft");
  });

  it("removes a project and closes the gap in the gallery", () => {
    const { manifest, ids } = build();
    const { manifest: next, removed } = removeProject(manifest, ids[0], NOW);
    expect(removed.title).toBe("A");
    expect(next.projects.map((p) => p.placements[0].order)).toEqual([0, 1]);
  });

  it("applies a full gallery ordering", () => {
    const { manifest, ids } = build();
    const next = reorderDestination(manifest, "gallery/archive", [ids[2], ids[0], ids[1]], NOW);
    expect(galleryOrder(next)).toEqual(["C", "A", "B"]);
  });

  it("refuses an ordering that does not match the current members", () => {
    const { manifest, ids } = build();
    expect(() => reorderDestination(manifest, "gallery/archive", [ids[0], ids[1]], NOW)).toThrow();
    expect(() => reorderDestination(manifest, "landing/hero", [], NOW)).toThrow();
  });
});
