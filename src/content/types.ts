/**
 * Shared content schema.
 *
 * These types describe the JSON metadata stored in Cloudflare R2
 * (`metadata/manifest.json`). They are imported by both the public site,
 * the admin dashboard and the API (Vercel Function), so this file must stay free
 * of DOM- or Worker-specific APIs.
 */

export type MediaKind = "video" | "photo";

/** Display aspect buckets understood by the existing card layouts. */
export type Aspect = "wide" | "portrait" | "ultrawide" | "square";

/** The gallery filter a project is listed under. */
export type Discipline = "cinematography" | "videography" | "photography";

export type PublicationStatus = "draft" | "published";

export type PageId = "landing" | "gallery" | "about";

export type SectionId = "hero" | "services" | "selected-works" | "archive" | "showreel";

/**
 * Reference to a stored file. Exactly one of `key` (an object inside the R2
 * bucket) or `url` (an absolute URL or a site-relative path such as
 * `/audio/calm-ambient.wav` for a file bundled with the site) is set. Portfolio media
 * always uses `key`.
 */
export type MediaRef = {
  key?: string;
  url?: string;
  contentType?: string;
  /** Bytes. */
  size?: number;
  width?: number;
  height?: number;
};

export type PrimaryMedia = MediaRef & {
  /** Seconds, videos only. */
  duration?: number;
};

/**
 * Where a project appears on the public site.
 *
 * - Slot based destinations (hero, services, selected works, showreel) hold
 *   exactly one project per slot.
 * - List destinations (gallery archive) are ordered by `order` (0-based).
 */
export type Placement = {
  page: PageId;
  section: SectionId;
  slot?: string;
  order?: number;
};

export type Project = {
  id: string;
  title: string;
  description: string;
  /** Free-text label shown on cards, e.g. "Brand Film". */
  category: string;
  tags: string[];
  disciplines: Discipline[];
  kind: MediaKind;
  media: PrimaryMedia;
  /** Poster / cover image. Required for videos to render a still frame. */
  thumbnail?: MediaRef;
  aspect: Aspect;
  placements: Placement[];
  status: PublicationStatus;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
};

export type Manifest = {
  schemaVersion: 1;
  updatedAt: string;
  projects: Project[];
};

/** Shape returned by the public `GET /api/content` endpoint. */
export type PublicContentResponse =
  | { initialized: false }
  | {
      initialized: true;
      updatedAt: string;
      mediaBaseUrl: string;
      projects: Project[];
    };

/** The props-level shape every existing card component consumes. */
export type MediaItem = {
  id: string;
  kind: MediaKind;
  title: string;
  description?: string;
  category: string;
  tags?: string[];
  disciplines?: Discipline[];
  src: string;
  poster?: string;
  duration?: string;
  aspect: Aspect;
  playAffordance?: boolean;
};
