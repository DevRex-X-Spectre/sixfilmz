import { normalizeOrders } from "./manifest.js";
import type { Aspect, Discipline, Manifest, MediaKind, Placement, Project } from "./types.js";

/**
 * The portfolio content that used to be hardcoded in `src/data/content.ts`,
 * expressed in the R2 manifest schema.
 *
 * It serves two purposes:
 *  1. Fallback content when the content API is unreachable or R2 has not been
 *     initialised yet, so the site always renders exactly as it did before.
 *  2. The starting manifest the admin can import into R2 with one click.
 *
 * Media here points at files bundled in `/public`, so it keeps working
 * without being re-uploaded.
 */

const SEED_TIMESTAMP = "2026-01-01T00:00:00.000Z";

type SeedEntry = {
  id: string;
  kind: MediaKind;
  title: string;
  category: string;
  src: string;
  poster?: string;
  duration?: number;
  aspect: Aspect;
  placements?: Placement[];
};

/**
 * Reproduces the gallery filter rules the site used before metadata existed,
 * so every filter tab lists exactly the same items after the migration.
 */
export function legacyDisciplines(kind: MediaKind, category: string): Discipline[] {
  const value = category.toLowerCase();
  const disciplines: Discipline[] = [];
  if (value.includes("cinematic") || value.includes("aerial") || value.includes("motion")) {
    disciplines.push("cinematography");
  }
  if (kind === "video" || value.includes("commercial") || value.includes("documentary") || value.includes("event")) {
    disciplines.push("videography");
  }
  if (kind === "photo") disciplines.push("photography");
  return disciplines;
}

const videos: SeedEntry[] = [
  {
    id: "cinematic-promotion",
    kind: "video",
    title: "Cinematic Promotion",
    category: "Brand Film",
    src: "/videos/cinematic-promotion.mp4",
    poster: "/posters/cinematic-promotion.jpg",
    duration: 29,
    aspect: "wide",
    placements: [
      { page: "landing", section: "selected-works", slot: "featured" },
      { page: "landing", section: "services", slot: "videography" },
    ],
  },
  {
    id: "above-the-blue",
    kind: "video",
    title: "Above the Blue",
    category: "Aerial Cinema",
    src: "/videos/IMG_0176.MP4",
    poster: "/posters/IMG_0176.jpg",
    duration: 60,
    aspect: "wide",
    placements: [
      { page: "landing", section: "selected-works", slot: "wide" },
      { page: "landing", section: "services", slot: "cinematography" },
    ],
  },
  {
    id: "resort-light",
    kind: "video",
    title: "Resort Light",
    category: "Cinematography",
    src: "/videos/IMG_0177.MP4",
    poster: "/posters/IMG_0177.jpg",
    duration: 60,
    aspect: "square",
  },
  {
    id: "the-grand-floor",
    kind: "video",
    title: "The Grand Floor",
    category: "Event Cinema",
    src: "/videos/IMG_0477.MP4",
    poster: "/posters/IMG_0477.jpg",
    duration: 94,
    aspect: "wide",
  },
  {
    id: "held-in-frame",
    kind: "video",
    title: "Held in Frame",
    category: "Documentary",
    src: "/videos/IMG_0479.MP4",
    poster: "/posters/IMG_0479.jpg",
    duration: 77,
    aspect: "square",
  },
  {
    id: "signal-earth",
    kind: "video",
    title: "Signal Earth",
    category: "Motion Cinema",
    src: "/videos/IMG_8913.MP4",
    poster: "/posters/IMG_8913.jpg",
    duration: 12,
    aspect: "wide",
  },
  {
    id: "paj-commercial",
    kind: "video",
    title: "Paj Commercial",
    category: "Commercial",
    src: "/videos/IMG_8914.MP4",
    poster: "/posters/IMG_8914.jpg",
    duration: 43,
    aspect: "wide",
  },
  {
    id: "hologram-effect",
    kind: "video",
    title: "Hologram Effect",
    category: "Motion Cinema",
    src: "/videos/hologram-effect.mp4",
    poster: "/posters/hologram-effect.jpg",
    duration: 99,
    aspect: "wide",
  },
  {
    id: "typography",
    kind: "video",
    title: "Typography",
    category: "Motion Cinema",
    src: "/videos/typography.mp4",
    poster: "/posters/typography.jpg",
    duration: 13,
    aspect: "wide",
    placements: [{ page: "about", section: "showreel", slot: "main" }],
  },
];

const photos: SeedEntry[] = [
  { id: "studio-portrait", kind: "photo", title: "Studio Portrait", category: "Portrait", src: "/images/IMG_4726.jpg", aspect: "portrait" },
  {
    id: "editorial-presence",
    kind: "photo",
    title: "Editorial Presence",
    category: "Editorial",
    src: "/images/IMG_0467.jpg",
    aspect: "portrait",
    placements: [{ page: "landing", section: "selected-works", slot: "right" }],
  },
  {
    id: "golden-hour",
    kind: "photo",
    title: "Golden Hour Silhouette",
    category: "Portrait",
    src: "/images/IMG_1013.jpg",
    aspect: "portrait",
    placements: [
      { page: "landing", section: "selected-works", slot: "left" },
      { page: "landing", section: "services", slot: "photography" },
    ],
  },
  { id: "intimate-contrast", kind: "photo", title: "Intimate Contrast", category: "Fine Art", src: "/images/IMG_0229.jpg", aspect: "portrait" },
  { id: "atmospheric-shadow", kind: "photo", title: "Atmospheric Shadow", category: "Portrait", src: "/images/IMG_0827.jpg", aspect: "portrait" },
  { id: "creative-form", kind: "photo", title: "Creative Form", category: "Creative", src: "/images/IMG_0254.png", aspect: "square" },
];

function toProject(entry: SeedEntry, galleryOrder: number | null): Project {
  const placements: Placement[] = [...(entry.placements ?? [])];
  if (galleryOrder !== null) placements.push({ page: "gallery", section: "archive", order: galleryOrder });
  return {
    id: entry.id,
    title: entry.title,
    description: "",
    category: entry.category,
    tags: [],
    disciplines: legacyDisciplines(entry.kind, entry.category),
    kind: entry.kind,
    media: { url: entry.src, ...(entry.duration ? { duration: entry.duration } : {}) },
    ...(entry.poster ? { thumbnail: { url: entry.poster } } : {}),
    aspect: entry.aspect,
    placements,
    status: "published",
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
    publishedAt: SEED_TIMESTAMP,
  };
}

const heroReel: Project = {
  ...toProject(
    {
      id: "hero-reel",
      kind: "video",
      title: "Hero Reel",
      category: "Aerial Cinema",
      src: "/videos/hero-loop.mp4",
      poster: "/posters/IMG_0176.jpg",
      aspect: "wide",
      placements: [{ page: "landing", section: "hero", slot: "background" }],
    },
    null,
  ),
  description: "Landing page background loop.",
};

export const SEED_PROJECTS: Project[] = normalizeOrders([
  ...[...videos, ...photos].map((entry, index) => toProject(entry, index)),
  heroReel,
]);

export function createSeedManifest(now: string): Manifest {
  return { schemaVersion: 1, updatedAt: now, projects: SEED_PROJECTS.map((project) => ({ ...project })) };
}
