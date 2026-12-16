import { describe, expect, it } from "vitest";
import { LEGACY_MEDIA } from "../src/content/legacyMedia.js";
import { validateProjectInput } from "../src/content/manifest.js";
import { SEED_PROJECTS, legacyDisciplines } from "../src/content/seed.js";
import { buildSiteContent, filterGallery, formatDuration, galleryTileLayout, resolveMediaUrl } from "../src/content/site.js";
import type { MediaItem, Project } from "../src/content/types.js";

/** The order and filters of the hardcoded gallery before the migration. */
const LEGACY_GALLERY = [
  "cinematic-promotion",
  "above-the-blue",
  "resort-light",
  "the-grand-floor",
  "held-in-frame",
  "signal-earth",
  "paj-commercial",
  "hologram-effect",
  "typography",
  "studio-portrait",
  "editorial-presence",
  "golden-hour",
  "intimate-contrast",
  "atmospheric-shadow",
  "creative-form",
];

describe("seed content reproduces the original site", () => {
  const site = buildSiteContent(SEED_PROJECTS, "");

  it("keeps the gallery order", () => {
    expect(site.gallery.map((item) => item.id)).toEqual(LEGACY_GALLERY);
  });

  it("keeps the gallery filter tabs identical to the old category rules", () => {
    const legacyFilter = (items: MediaItem[], tab: "cinematography" | "videography" | "photography") =>
      items.filter((item) => {
        const category = item.category.toLowerCase();
        if (tab === "cinematography") return ["cinematic", "aerial", "motion"].some((word) => category.includes(word));
        if (tab === "videography") return item.kind === "video" || ["commercial", "documentary", "event"].some((word) => category.includes(word));
        return item.kind === "photo";
      });
    for (const tab of ["cinematography", "videography", "photography"] as const) {
      expect(filterGallery(site.gallery, tab).map((i) => i.id)).toEqual(legacyFilter(site.gallery, tab).map((i) => i.id));
    }
  });

  it("keeps the selected works slots", () => {
    expect(site.selectedWorks.featured?.id).toBe("cinematic-promotion");
    expect(site.selectedWorks.left?.id).toBe("golden-hour");
    expect(site.selectedWorks.right?.id).toBe("editorial-presence");
    expect(site.selectedWorks.wide?.id).toBe("above-the-blue");
  });

  it("keeps the service card, hero and about media, served from their migrated R2 objects", () => {
    const r2 = (path: string) => `/${LEGACY_MEDIA[path].key}`;
    expect(site.services.cinematography?.poster).toBe(r2("/posters/IMG_0176.jpg"));
    expect(site.services.photography?.src).toBe(r2("/images/IMG_1013.jpg"));
    expect(site.services.videography?.poster).toBe(r2("/posters/cinematic-promotion.jpg"));
    expect(site.hero?.src).toBe(r2("/videos/hero-loop.mp4"));
    expect(site.hero?.poster).toBe(r2("/posters/IMG_0176.jpg"));
    expect(site.showreel?.src).toBe(r2("/videos/typography.mp4"));
  });

  it("maps every original /public portfolio file to an R2 object", () => {
    const refs = SEED_PROJECTS.flatMap((project) => [project.media, project.thumbnail]).filter(Boolean);
    expect(refs.every((ref) => ref?.key && !ref.url)).toBe(true);
  });

  it("keeps the duration labels", () => {
    expect(site.gallery.find((item) => item.id === "the-grand-floor")?.duration).toBe("1:34");
    expect(site.gallery.find((item) => item.id === "cinematic-promotion")?.duration).toBe("0:29");
  });

  it("is valid against the API schema", () => {
    for (const project of SEED_PROJECTS) {
      const result = validateProjectInput(project);
      expect(result.ok, `${project.id}: ${result.ok ? "" : result.errors.join(", ")}`).toBe(true);
    }
  });

  it("derives disciplines like the old filters", () => {
    expect(legacyDisciplines("video", "Aerial Cinema")).toEqual(["cinematography", "videography"]);
    expect(legacyDisciplines("photo", "Portrait")).toEqual(["photography"]);
  });
});

describe("buildSiteContent", () => {
  const base: Project = { ...SEED_PROJECTS[0], id: "x", placements: [{ page: "gallery", section: "archive", order: 0 }] };

  it("never exposes drafts", () => {
    const site = buildSiteContent([{ ...base, status: "draft" }], "");
    expect(site.gallery).toHaveLength(0);
  });

  it("returns empty slots when nothing is assigned", () => {
    const site = buildSiteContent([], "");
    expect(site.hero).toBeNull();
    expect(site.selectedWorks.featured).toBeNull();
    expect(site.gallery).toEqual([]);
  });

  it("resolves R2 keys against the public base URL", () => {
    const site = buildSiteContent(
      [{ ...base, media: { key: "media/videos/abc123/My Film.mp4" }, thumbnail: { key: "media/thumbnails/abc123/cover.jpg" } }],
      "https://media.example.com/",
    );
    expect(site.gallery[0].src).toBe("https://media.example.com/media/videos/abc123/My%20Film.mp4");
    expect(site.gallery[0].poster).toBe("https://media.example.com/media/thumbnails/abc123/cover.jpg");
  });
});

describe("helpers", () => {
  it("resolveMediaUrl prefers explicit URLs", () => {
    expect(resolveMediaUrl({ url: "/videos/a.mp4" }, "https://cdn")).toBe("/videos/a.mp4");
    expect(resolveMediaUrl(undefined, "https://cdn")).toBeUndefined();
  });

  it("formatDuration", () => {
    expect(formatDuration(99)).toBe("1:39");
    expect(formatDuration(0)).toBeUndefined();
  });

  it("galleryTileLayout matches the original rhythm and protects portrait media", () => {
    const wide = { aspect: "wide" } as MediaItem;
    const portrait = { aspect: "portrait" } as MediaItem;
    expect(galleryTileLayout(wide, 0, false)).toEqual({ mobileSpan2: true, desktopSpan2: true });
    expect(galleryTileLayout(wide, 1, false)).toEqual({ mobileSpan2: false, desktopSpan2: false });
    expect(galleryTileLayout(portrait, 3, false)).toEqual({ mobileSpan2: true, desktopSpan2: false });
    expect(galleryTileLayout(portrait, 9, false)).toEqual({ mobileSpan2: true, desktopSpan2: false });
    expect(galleryTileLayout(wide, 0, true)).toEqual({ mobileSpan2: false, desktopSpan2: false });
  });
});
