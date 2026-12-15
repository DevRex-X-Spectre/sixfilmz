/**
 * Static site copy (artist details, socials, navigation, service text).
 *
 * Portfolio media is no longer hardcoded here: it lives in the R2 manifest
 * and is loaded through `src/content` (see ContentProvider). The original
 * items are preserved as fallback/seed data in `src/content/seed.ts`.
 */
export type { Aspect, MediaItem, MediaKind } from "../content/types";

export const artist = {
  name: "SIX STUDIO",
  shortName: "SIX",
  role: "Cinematographer · Videographer · Photographer",
  email: "hello@sixstudio.com",
  year: 2026,
  whatsapp: "0708 673 7375",
  whatsappE164: "2347086737375",
};

export const inquiryMessage =
  "Hello SIX STUDIO, I would like to create something timeless with you.";

export const socials = [
  {
    id: "whatsapp",
    label: "WhatsApp",
    href: `https://wa.me/2347086737375?text=${encodeURIComponent(inquiryMessage)}`,
  },
  {
    id: "instagram",
    label: "Instagram",
    href: `https://instagram.com/?utm_source=sixfilmz&text=${encodeURIComponent(inquiryMessage)}`,
  },
  {
    id: "x",
    label: "X",
    href: `https://x.com/intent/post?text=${encodeURIComponent(inquiryMessage)}`,
  },
  {
    id: "youtube",
    label: "YouTube",
    href: "https://www.youtube.com/@SixFilmz",
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    href: `https://linkedin.com/?utm_source=sixfilmz&text=${encodeURIComponent(inquiryMessage)}`,
  },
] as const;

export const navLinks = [
  { href: "/about", label: "About" },
  { href: "#services-section", label: "Services" },
  { href: "/gallery", label: "Gallery" },
  { href: "#contact-section", label: "Contact" },
] as const;

// SERVICES
// Card copy is static; each card's cover image is managed in the admin
// dashboard (Landing page › Services cards) and resolved at runtime.
export const services = [
  {
    id: "cinematography" as const,
    href: "/gallery",
    title: "Cinematography",
    description:
      "Aerial and ground cinema. Light, movement, and place composed as film.",
    glow: "from-blue-500/0 to-purple-500/0 group-hover:from-blue-500/10 group-hover:to-purple-500/10",
    icon: "clapperboard" as const,
    reveal: "fade-in-left" as const,
    delay: 0.1,
  },
  {
    id: "photography" as const,
    href: "/gallery",
    title: "Photography",
    description:
      "Captured moments that tell powerful stories through light and composition.",
    glow: "from-amber-500/0 to-orange-500/0 group-hover:from-amber-500/10 group-hover:to-orange-500/10",
    icon: "camera" as const,
    reveal: "fade-in" as const,
    delay: 0.2,
  },
  {
    id: "videography" as const,
    href: "/gallery",
    title: "Videography",
    description:
      "Motion and emotion combined to create cinematic visual experiences.",
    glow: "from-emerald-500/0 to-teal-500/0 group-hover:from-emerald-500/10 group-hover:to-teal-500/10",
    icon: "video" as const,
    reveal: "fade-in-right" as const,
    delay: 0.3,
  },
];
