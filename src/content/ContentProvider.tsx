import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { SEED_PROJECTS } from "./seed";
import { buildSiteContent, type SiteContent } from "./site";
import type { PublicContentResponse } from "./types";

/**
 * Central content retrieval for the public site.
 *
 * Loads published projects from `GET /api/content` (backed by the R2
 * manifest). Falls back to the bundled seed content when the API is not
 * reachable (e.g. plain `vite` dev server) or R2 has not been initialised,
 * so the site never renders broken or empty by accident.
 */

export type ContentStatus = "loading" | "ready";
export type ContentSource = "r2" | "fallback";

type ContentState = {
  status: ContentStatus;
  source: ContentSource;
  content: SiteContent;
};

/** R2 public URL, inlined at build time from R2_PUBLIC_BASE_URL (see vite.config.ts). */
const FALLBACK_CONTENT = buildSiteContent(SEED_PROJECTS, __MEDIA_BASE_URL__);
const REQUEST_TIMEOUT_MS = 8000;

const ContentContext = createContext<ContentState>({
  status: "loading",
  source: "fallback",
  content: FALLBACK_CONTENT,
});

async function fetchContent(signal: AbortSignal): Promise<SiteContent | null> {
  const response = await fetch("/api/content", { headers: { Accept: "application/json" }, signal });
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !type.includes("application/json")) return null;
  const data = (await response.json()) as PublicContentResponse;
  if (!data.initialized || !Array.isArray(data.projects)) return null;
  return buildSiteContent(data.projects, data.mediaBaseUrl);
}

export function ContentProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ContentState>({
    status: "loading",
    source: "fallback",
    content: FALLBACK_CONTENT,
  });

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    fetchContent(controller.signal)
      .then((content) => {
        setState(
          content
            ? { status: "ready", source: "r2", content }
            : { status: "ready", source: "fallback", content: FALLBACK_CONTENT },
        );
      })
      .catch(() => {
        setState({ status: "ready", source: "fallback", content: FALLBACK_CONTENT });
      })
      .finally(() => window.clearTimeout(timer));

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, []);

  return <ContentContext.Provider value={state}>{children}</ContentContext.Provider>;
}

export function useSiteContent(): ContentState {
  return useContext(ContentContext);
}

/** Default media for single-slot sections when the slot is left empty. */
export const DEFAULT_SLOT_MEDIA = {
  hero: FALLBACK_CONTENT.hero,
  showreel: FALLBACK_CONTENT.showreel,
  services: FALLBACK_CONTENT.services,
};
