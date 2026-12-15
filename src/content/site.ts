import { GALLERY_FEATURE_POSITIONS, destinationId } from "./destinations.js";
import type { Aspect, Discipline, MediaItem, MediaRef, Placement, Project } from "./types.js";

/**
 * Turns manifest projects into the ready-to-render structures the public
 * components consume. Components never deal with storage keys or drafts.
 */

export type SelectedWorksSlots = {
  featured: MediaItem | null;
  left: MediaItem | null;
  right: MediaItem | null;
  wide: MediaItem | null;
};

export type SiteContent = {
  hero: MediaItem | null;
  services: Record<Discipline, MediaItem | null>;
  selectedWorks: SelectedWorksSlots;
  gallery: MediaItem[];
  showreel: MediaItem | null;
};

export function resolveMediaUrl(ref: MediaRef | undefined, mediaBaseUrl: string): string | undefined {
  if (!ref) return undefined;
  if (ref.url) return ref.url;
  if (!ref.key) return undefined;
  const base = mediaBaseUrl.replace(/\/+$/, "");
  const path = ref.key.split("/").map(encodeURIComponent).join("/");
  return base ? `${base}/${path}` : `/${path}`;
}

export function formatDuration(seconds: number | undefined): string | undefined {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function toMediaItem(project: Project, mediaBaseUrl: string): MediaItem {
  const src = resolveMediaUrl(project.media, mediaBaseUrl) ?? "";
  const poster = resolveMediaUrl(project.thumbnail, mediaBaseUrl);
  const duration = project.kind === "video" ? formatDuration(project.media.duration) : undefined;
  return {
    id: project.id,
    kind: project.kind,
    title: project.title,
    ...(project.description ? { description: project.description } : {}),
    category: project.category,
    tags: project.tags,
    disciplines: project.disciplines,
    src,
    ...(poster ? { poster } : {}),
    ...(duration ? { duration } : {}),
    aspect: project.aspect,
  };
}

/** Still image for a project: its cover, or the photo itself. */
export function coverImage(item: MediaItem): string {
  return item.poster ?? (item.kind === "photo" ? item.src : "");
}

function slotHolder(projects: Project[], destination: string, slot: string): Project | undefined {
  return projects.find((project) =>
    project.placements.some((placement) => destinationId(placement) === destination && placement.slot === slot),
  );
}

function orderOf(project: Project, destination: string): number {
  const placement: Placement | undefined = project.placements.find((p) => destinationId(p) === destination);
  return placement?.order ?? Number.MAX_SAFE_INTEGER;
}

export function buildSiteContent(allProjects: Project[], mediaBaseUrl: string): SiteContent {
  const projects = allProjects.filter((project) => project.status === "published" && project.media && (project.media.key || project.media.url));
  const item = (project: Project | undefined) => (project ? toMediaItem(project, mediaBaseUrl) : null);
  const slot = (destination: string, id: string) => item(slotHolder(projects, destination, id));

  const gallery = projects
    .filter((project) => project.placements.some((placement) => destinationId(placement) === "gallery/archive"))
    .sort((a, b) => orderOf(a, "gallery/archive") - orderOf(b, "gallery/archive") || a.createdAt.localeCompare(b.createdAt))
    .map((project) => toMediaItem(project, mediaBaseUrl));

  return {
    hero: slot("landing/hero", "background"),
    services: {
      cinematography: slot("landing/services", "cinematography"),
      photography: slot("landing/services", "photography"),
      videography: slot("landing/services", "videography"),
    },
    selectedWorks: {
      featured: slot("landing/selected-works", "featured"),
      left: slot("landing/selected-works", "left"),
      right: slot("landing/selected-works", "right"),
      wide: slot("landing/selected-works", "wide"),
    },
    gallery,
    showreel: slot("about/showreel", "main"),
  };
}

/** Gallery items listed under a filter tab. */
export function filterGallery(items: MediaItem[], discipline: Discipline | "all"): MediaItem[] {
  if (discipline === "all") return items;
  return items.filter((item) => item.disciplines?.includes(discipline));
}

const WIDE_ASPECTS: Aspect[] = ["wide", "ultrawide"];

export type GalleryTileLayout = { mobileSpan2: boolean; desktopSpan2: boolean };

/**
 * Grid rhythm of the gallery page. Matches the original index-based layout
 * (tile 1, 4, 7 double width; tile 10 double width on mobile) and keeps
 * portrait/square media in single tiles so nothing is blown up or cropped
 * into an awkward band. The Photography tab is a uniform grid.
 */
export function galleryTileLayout(item: MediaItem, index: number, uniform: boolean): GalleryTileLayout {
  if (uniform) return { mobileSpan2: false, desktopSpan2: false };
  const featureSlot = (GALLERY_FEATURE_POSITIONS as readonly number[]).includes(index);
  const fitsWide = WIDE_ASPECTS.includes(item.aspect);
  return {
    mobileSpan2: featureSlot || index === 9,
    desktopSpan2: featureSlot && fitsWide,
  };
}
