import type { Discipline, MediaKind, PageId, Placement, SectionId } from "./types.js";

/**
 * Registry of every place on the public site that renders portfolio media.
 *
 * This list mirrors the pages and sections that actually exist in the
 * codebase. The admin dashboard reads it to offer placement choices and to
 * explain to the creator exactly where an item will show up.
 */

export type SlotDef = {
  id: string;
  label: string;
  hint: string;
};

export type DestinationDef = {
  id: string;
  page: PageId;
  section: SectionId;
  pageLabel: string;
  sectionLabel: string;
  description: string;
  /** Media kinds the section can render. */
  kinds: MediaKind[];
  /** Exclusive slots. Absent for ordered list destinations. */
  slots?: SlotDef[];
  /** Advice shown next to the picker. */
  recommendation?: string;
};

export const DISCIPLINES: { id: Discipline; label: string }[] = [
  { id: "cinematography", label: "Cinematography" },
  { id: "videography", label: "Videography" },
  { id: "photography", label: "Photography" },
];

export const DESTINATIONS: DestinationDef[] = [
  {
    id: "landing/hero",
    page: "landing",
    section: "hero",
    pageLabel: "Landing page",
    sectionLabel: "Hero background",
    description:
      'Full-screen, muted, looping video behind the "Welcome to" title at the very top of the landing page.',
    kinds: ["video"],
    slots: [{ id: "background", label: "Background reel", hint: "Plays edge to edge behind the title." }],
    recommendation: "Use a short landscape (16:9 or wider) loop. Its cover image shows while the video loads.",
  },
  {
    id: "landing/services",
    page: "landing",
    section: "services",
    pageLabel: "Landing page",
    sectionLabel: "Services cards",
    description:
      "The cover image behind one of the three service cards (Cinematography, Photography, Videography). Only the still image is used.",
    kinds: ["photo", "video"],
    slots: [
      { id: "cinematography", label: "Cinematography card", hint: "Left card." },
      { id: "photography", label: "Photography card", hint: "Middle card." },
      { id: "videography", label: "Videography card", hint: "Right card." },
    ],
    recommendation: "Cards are tall (4:5); the image is cropped to fill and dimmed.",
  },
  {
    id: "landing/selected-works",
    page: "landing",
    section: "selected-works",
    pageLabel: "Landing page",
    sectionLabel: "Selected Works",
    description: 'The curated "Selected Works" showcase below the services on the landing page.',
    kinds: ["photo", "video"],
    slots: [
      { id: "featured", label: "Featured", hint: "First, large framed card spanning the full width." },
      { id: "left", label: "Left pair", hint: "Second row, left card, slightly tilted." },
      { id: "right", label: "Right pair", hint: "Second row, right card, slightly tilted." },
      { id: "wide", label: "Closing wide", hint: "Last full-width card above the gallery button." },
    ],
    recommendation: "Featured and closing cards look best with landscape media; the pair suits portrait or square.",
  },
  {
    id: "gallery/archive",
    page: "gallery",
    section: "archive",
    pageLabel: "Gallery page",
    sectionLabel: "Gallery grid",
    description:
      "The full archive grid on /gallery. The selected disciplines decide which filter tabs (Cinematography, Videography, Photography) list the item; every item is shown under All.",
    kinds: ["photo", "video"],
    recommendation:
      "Positions 1, 4 and 7 are double-width tiles on larger screens; landscape media fits them best. Portrait and square items always use single tiles.",
  },
  {
    id: "about/showreel",
    page: "about",
    section: "showreel",
    pageLabel: "About page",
    sectionLabel: "Spotlight reel",
    description: "The 16:9 spotlight video with the unmute button on the About page.",
    kinds: ["video"],
    slots: [{ id: "main", label: "Spotlight reel", hint: "Autoplays muted; visitors can unmute." }],
  },
];

export function destinationId(placement: Pick<Placement, "page" | "section">): string {
  return `${placement.page}/${placement.section}`;
}

export function findDestination(placement: Pick<Placement, "page" | "section">): DestinationDef | undefined {
  const id = destinationId(placement);
  return DESTINATIONS.find((destination) => destination.id === id);
}

/** Human readable description of a placement, e.g. "Landing page › Selected Works › Featured". */
export function describePlacement(placement: Placement): string {
  const destination = findDestination(placement);
  if (!destination) return `${placement.page} › ${placement.section}`;
  const parts = [destination.pageLabel, destination.sectionLabel];
  if (destination.slots) {
    const slot = destination.slots.find((entry) => entry.id === placement.slot);
    if (slot) parts.push(slot.label);
  } else if (typeof placement.order === "number") {
    parts.push(`Position ${placement.order + 1}`);
  }
  return parts.join(" › ");
}

/** Gallery grid positions (0-based) rendered as double-width tiles on large screens. */
export const GALLERY_FEATURE_POSITIONS = [0, 3, 6] as const;
