import { DESTINATIONS, destinationId, findDestination } from "./destinations.js";
import type {
  Aspect,
  Discipline,
  Manifest,
  MediaKind,
  MediaRef,
  Placement,
  PrimaryMedia,
  Project,
  PublicationStatus,
} from "./types.js";

/**
 * Pure manifest logic shared by the API and the tests: validation,
 * placement rules and ordering. Nothing in here performs I/O.
 */

export const MEDIA_KEY_PATTERN = /^media\/(videos|photos|thumbnails)\/[a-z0-9-]{6,64}\/[A-Za-z0-9._-]{1,120}$/;

const ASPECTS: Aspect[] = ["wide", "portrait", "ultrawide", "square"];
const KINDS: MediaKind[] = ["video", "photo"];
const STATUSES: PublicationStatus[] = ["draft", "published"];
const DISCIPLINE_IDS: Discipline[] = ["cinematography", "videography", "photography"];

export const LIMITS = {
  title: 120,
  description: 2000,
  category: 60,
  tag: 40,
  tags: 20,
} as const;

export function createEmptyManifest(now: string): Manifest {
  return { schemaVersion: 1, updatedAt: now, projects: [] };
}

/** Maps pixel dimensions onto the aspect buckets the layouts understand. */
export function aspectFromDimensions(width: number, height: number): Aspect {
  if (!(width > 0) || !(height > 0)) return "wide";
  const ratio = width / height;
  if (ratio >= 2) return "ultrawide";
  if (ratio >= 1.2) return "wide";
  if (ratio >= 0.9) return "square";
  return "portrait";
}

/** Fields the client may send when creating or updating a project. */
export type ProjectInput = Omit<Project, "id" | "createdAt" | "updatedAt" | "publishedAt">;

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function isSafeUrl(url: string): boolean {
  if (url.startsWith("/") && !url.startsWith("//")) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function parseMediaRef(value: unknown, field: string, errors: string[]): MediaRef | undefined {
  if (!isRecord(value)) {
    errors.push(`${field} is required.`);
    return undefined;
  }
  const key = cleanString(value.key);
  const url = cleanString(value.url);
  if (!key && !url) {
    errors.push(`${field} needs an uploaded file.`);
    return undefined;
  }
  if (key && url) {
    errors.push(`${field} must reference either a storage key or a URL, not both.`);
    return undefined;
  }
  if (key && !MEDIA_KEY_PATTERN.test(key)) {
    errors.push(`${field} has an invalid storage key.`);
    return undefined;
  }
  if (url && !isSafeUrl(url)) {
    errors.push(`${field} has an invalid URL.`);
    return undefined;
  }
  const ref: MediaRef = key ? { key } : { url };
  const contentType = cleanString(value.contentType);
  if (contentType) ref.contentType = contentType.slice(0, 100);
  const size = positiveNumber(value.size);
  if (size) ref.size = Math.round(size);
  const width = positiveNumber(value.width);
  const height = positiveNumber(value.height);
  if (width && height) {
    ref.width = Math.round(width);
    ref.height = Math.round(height);
  }
  return ref;
}

function parsePlacements(value: unknown, kind: MediaKind, errors: string[]): Placement[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.push("placements must be a list.");
    return [];
  }
  const seen = new Set<string>();
  const placements: Placement[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) {
      errors.push("Each placement must be an object.");
      continue;
    }
    const page = cleanString(raw.page);
    const section = cleanString(raw.section);
    const destination = DESTINATIONS.find((entry) => entry.page === page && entry.section === section);
    if (!destination) {
      errors.push(`Unknown destination "${page}/${section}".`);
      continue;
    }
    if (!destination.kinds.includes(kind)) {
      errors.push(`${destination.pageLabel} › ${destination.sectionLabel} cannot show a ${kind}.`);
      continue;
    }
    const placement: Placement = { page: destination.page, section: destination.section };
    if (destination.slots) {
      const slot = cleanString(raw.slot);
      if (!destination.slots.some((entry) => entry.id === slot)) {
        errors.push(`Choose a valid slot for ${destination.sectionLabel}.`);
        continue;
      }
      placement.slot = slot;
    } else if (typeof raw.order === "number" && Number.isInteger(raw.order) && raw.order >= 0) {
      placement.order = raw.order;
    }
    const uniqueKey = destination.slots ? `${destination.id}#${placement.slot}` : destination.id;
    if (seen.has(uniqueKey) || (!destination.slots && seen.has(destination.id))) {
      errors.push(`${destination.sectionLabel} is selected more than once.`);
      continue;
    }
    seen.add(uniqueKey);
    placements.push(placement);
  }
  return placements;
}

/** Validates and normalises untrusted project input coming from the admin dashboard. */
export function validateProjectInput(input: unknown): ValidationResult<ProjectInput> {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ["Project payload must be an object."] };

  const title = cleanString(input.title);
  if (!title) errors.push("Title is required.");
  if (title.length > LIMITS.title) errors.push(`Title must be at most ${LIMITS.title} characters.`);

  const description = cleanString(input.description);
  if (description.length > LIMITS.description) {
    errors.push(`Description must be at most ${LIMITS.description} characters.`);
  }

  const category = cleanString(input.category);
  if (!category) errors.push("Category is required.");
  if (category.length > LIMITS.category) errors.push(`Category must be at most ${LIMITS.category} characters.`);

  const kind = input.kind as MediaKind;
  if (!KINDS.includes(kind)) errors.push("Media type must be video or photo.");

  const aspect = input.aspect as Aspect;
  if (!ASPECTS.includes(aspect)) errors.push("Aspect must be wide, portrait, ultrawide or square.");

  const status = (input.status ?? "draft") as PublicationStatus;
  if (!STATUSES.includes(status)) errors.push("Status must be draft or published.");

  const tags: string[] = [];
  if (input.tags !== undefined) {
    if (!Array.isArray(input.tags)) {
      errors.push("Tags must be a list.");
    } else {
      for (const tag of input.tags) {
        const clean = cleanString(tag).slice(0, LIMITS.tag);
        if (clean && !tags.some((existing) => existing.toLowerCase() === clean.toLowerCase())) tags.push(clean);
      }
      if (tags.length > LIMITS.tags) errors.push(`Use at most ${LIMITS.tags} tags.`);
    }
  }

  const disciplines: Discipline[] = [];
  if (input.disciplines !== undefined) {
    if (!Array.isArray(input.disciplines)) {
      errors.push("Disciplines must be a list.");
    } else {
      for (const discipline of input.disciplines) {
        if (!DISCIPLINE_IDS.includes(discipline as Discipline)) {
          errors.push(`Unknown discipline "${String(discipline)}".`);
        } else if (!disciplines.includes(discipline as Discipline)) {
          disciplines.push(discipline as Discipline);
        }
      }
    }
  }

  const mediaRef = parseMediaRef(input.media, "Media file", errors);
  let media: PrimaryMedia | undefined = mediaRef;
  if (media && isRecord(input.media) && kind === "video") {
    const duration = positiveNumber(input.media.duration);
    if (duration) media = { ...media, duration: Math.round(duration * 10) / 10 };
  }

  const thumbnail =
    input.thumbnail === undefined || input.thumbnail === null
      ? undefined
      : parseMediaRef(input.thumbnail, "Cover image", errors);
  if (kind === "video" && !thumbnail) errors.push("Videos need a cover image.");

  const placements = KINDS.includes(kind) ? parsePlacements(input.placements, kind, errors) : [];

  if (errors.length > 0 || !media) return { ok: false, errors };

  return {
    ok: true,
    value: {
      title,
      description,
      category,
      tags,
      disciplines,
      kind,
      media,
      ...(thumbnail ? { thumbnail } : {}),
      aspect,
      placements,
      status,
    },
  };
}

function cloneProject(project: Project): Project {
  return { ...project, placements: project.placements.map((placement) => ({ ...placement })) };
}

function isSlotted(placement: Placement): boolean {
  return Boolean(findDestination(placement)?.slots);
}

function sameSlot(a: Placement, b: Placement): boolean {
  return destinationId(a) === destinationId(b) && a.slot === b.slot;
}

/** Re-numbers every ordered (list) destination so orders are 0..n-1 with no gaps. */
export function normalizeOrders(projects: Project[]): Project[] {
  const listDestinations = DESTINATIONS.filter((destination) => !destination.slots);
  const next = projects.map(cloneProject);
  for (const destination of listDestinations) {
    const members = next
      .map((project) => ({ project, placement: project.placements.find((p) => destinationId(p) === destination.id) }))
      .filter((entry): entry is { project: Project; placement: Placement } => Boolean(entry.placement));
    members.sort(
      (a, b) =>
        (a.placement.order ?? Number.MAX_SAFE_INTEGER) - (b.placement.order ?? Number.MAX_SAFE_INTEGER) ||
        a.project.createdAt.localeCompare(b.project.createdAt),
    );
    members.forEach((entry, index) => {
      entry.placement.order = index;
    });
  }
  return next;
}

export type UpsertResult = {
  manifest: Manifest;
  project: Project;
  /** Projects that lost an exclusive slot because this project took it. */
  displaced: { projectId: string; title: string; placement: Placement }[];
  /** Storage keys no longer referenced by the project (to clean up). */
  releasedKeys: string[];
};

function keysOf(project: Pick<Project, "media" | "thumbnail">): string[] {
  return [project.media.key, project.thumbnail?.key].filter((key): key is string => Boolean(key));
}

/**
 * Creates or updates a project, enforcing:
 * - one project per exclusive slot (previous holders are unassigned),
 * - list positions (inserting at the requested position and re-numbering).
 */
export function upsertProject(
  manifest: Manifest,
  input: ProjectInput,
  options: { id?: string; now: string; generateId: () => string },
): UpsertResult {
  const existing = options.id ? manifest.projects.find((project) => project.id === options.id) : undefined;
  if (options.id && !existing) throw new ManifestError(404, "Project not found.");

  const id = existing?.id ?? options.generateId();
  const wasPublished = existing?.status === "published";
  const project: Project = {
    ...input,
    placements: input.placements.map((placement) => ({ ...placement })),
    id,
    createdAt: existing?.createdAt ?? options.now,
    updatedAt: options.now,
    ...(input.status === "published"
      ? { publishedAt: wasPublished && existing?.publishedAt ? existing.publishedAt : options.now }
      : {}),
  };

  const displaced: UpsertResult["displaced"] = [];
  let others = manifest.projects.filter((entry) => entry.id !== id).map(cloneProject);

  // Exclusive slots: remove the slot from whoever held it.
  for (const placement of project.placements.filter(isSlotted)) {
    others = others.map((other) => {
      const conflict = other.placements.find((p) => sameSlot(p, placement));
      if (!conflict) return other;
      displaced.push({ projectId: other.id, title: other.title, placement: conflict });
      return { ...other, placements: other.placements.filter((p) => !sameSlot(p, placement)), updatedAt: options.now };
    });
  }

  // Ordered lists: insert at the requested position.
  for (const placement of project.placements.filter((p) => !isSlotted(p))) {
    const peers = others
      .flatMap((other) => other.placements.filter((p) => destinationId(p) === destinationId(placement)))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const previous = existing?.placements.find((p) => destinationId(p) === destinationId(placement));
    const requested = placement.order ?? previous?.order ?? peers.length;
    const position = Math.max(0, Math.min(requested, peers.length));
    peers.forEach((peer, index) => {
      peer.order = index >= position ? index + 1 : index;
    });
    placement.order = position;
  }

  const projects = existing
    ? manifest.projects.map((entry) => (entry.id === id ? project : (others.find((o) => o.id === entry.id) ?? entry)))
    : [...others, project];

  const releasedKeys = existing ? keysOf(existing).filter((key) => !keysOf(project).includes(key)) : [];

  return {
    manifest: { ...manifest, updatedAt: options.now, projects: normalizeOrders(projects) },
    project,
    displaced,
    releasedKeys,
  };
}

export function removeProject(manifest: Manifest, id: string, now: string): { manifest: Manifest; removed: Project } {
  const removed = manifest.projects.find((project) => project.id === id);
  if (!removed) throw new ManifestError(404, "Project not found.");
  return {
    manifest: {
      ...manifest,
      updatedAt: now,
      projects: normalizeOrders(manifest.projects.filter((project) => project.id !== id)),
    },
    removed,
  };
}

export function setProjectStatus(manifest: Manifest, id: string, status: PublicationStatus, now: string): Manifest {
  if (!STATUSES.includes(status)) throw new ManifestError(400, "Invalid status.");
  let found = false;
  const projects = manifest.projects.map((project) => {
    if (project.id !== id) return project;
    found = true;
    if (project.status === status) return project;
    return {
      ...project,
      status,
      updatedAt: now,
      ...(status === "published" ? { publishedAt: project.publishedAt ?? now } : {}),
    };
  });
  if (!found) throw new ManifestError(404, "Project not found.");
  return { ...manifest, updatedAt: now, projects };
}

/** Applies a full ordering for a list destination (e.g. the gallery grid). */
export function reorderDestination(manifest: Manifest, destination: string, orderedIds: string[], now: string): Manifest {
  const def = DESTINATIONS.find((entry) => entry.id === destination);
  if (!def || def.slots) throw new ManifestError(400, "Only list destinations can be reordered.");
  const members = manifest.projects.filter((project) => project.placements.some((p) => destinationId(p) === destination));
  const memberIds = new Set(members.map((project) => project.id));
  if (orderedIds.length !== memberIds.size || !orderedIds.every((id) => memberIds.has(id))) {
    throw new ManifestError(409, "The layout changed since it was loaded. Refresh and try again.");
  }
  const position = new Map(orderedIds.map((id, index) => [id, index]));
  return {
    ...manifest,
    updatedAt: now,
    projects: manifest.projects.map((project) =>
      memberIds.has(project.id)
        ? {
            ...project,
            placements: project.placements.map((p) =>
              destinationId(p) === destination ? { ...p, order: position.get(project.id) } : p,
            ),
          }
        : project,
    ),
  };
}

/** Lightweight structural check for manifests read from storage or restored from backups. */
export function isManifest(value: unknown): value is Manifest {
  if (!isRecord(value)) return false;
  if (value.schemaVersion !== 1 || typeof value.updatedAt !== "string" || !Array.isArray(value.projects)) return false;
  return value.projects.every(
    (project) =>
      isRecord(project) &&
      typeof project.id === "string" &&
      typeof project.title === "string" &&
      KINDS.includes(project.kind as MediaKind) &&
      isRecord(project.media) &&
      Array.isArray(project.placements),
  );
}

export function referencedKeys(manifest: Manifest): Set<string> {
  return new Set(manifest.projects.flatMap(keysOf));
}

export class ManifestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
