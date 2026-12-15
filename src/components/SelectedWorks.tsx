import { useSiteContent } from "../content/ContentProvider";
import type { MediaItem } from "../data/content";
import { Reveal } from "./Reveal";
import { WorkCard } from "./WorkCard";

type Props = {
  onOpen: (item: MediaItem) => void;
};

export function SelectedWorks({ onOpen }: Props) {
  const { status, content } = useSiteContent();
  const { featured, left, right, wide } = content.selectedWorks;
  // Wait for managed content so visitors never see a swap from fallback items.
  if (status === "loading") return null;
  if (!featured && !left && !right && !wide) return null;

  return (
    <section id="results-section" className="scroll-mt-28 px-4 pt-24 pb-24 sm:px-6 sm:pt-32 sm:pb-32">
      <div className="mx-auto max-w-7xl">
        <Reveal>
          <h2 className="mb-4 text-sm font-light uppercase tracking-widest text-gray-400">
            Selected Works
          </h2>
        </Reveal>
        <Reveal delay={0.1}>
          <p className="mb-12 max-w-xl text-2xl font-light tracking-tight md:text-4xl">
            A cut of cinema, stills, and brand film.
          </p>
        </Reveal>

        <div className="space-y-10 md:space-y-16">
          {featured && <WorkCard item={featured} overlay="bottom-lg" onOpen={onOpen} framed />}

          {(left || right) && (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 md:gap-10">
              {left && (
                <WorkCard
                  item={left}
                  delay={0.1}
                  onOpen={onOpen}
                  className="md:mt-10"
                  tilt="left"
                />
              )}
              {right && (
                <WorkCard
                  item={right}
                  delay={0.2}
                  onOpen={onOpen}
                  className={left ? "md:-mt-6" : "md:col-start-2 md:-mt-6"}
                  tilt="right"
                />
              )}
            </div>
          )}

          {wide && <WorkCard item={wide} overlay="bottom-lg" onOpen={onOpen} />}

          <div className="pt-6 text-center">
            <Reveal delay={0.2}>
              <a
                href="/gallery"
                className="shiny-cta inline-flex items-center gap-3 text-sm font-medium tracking-wider uppercase text-white hover:text-white"
              >
                <span>Explore Complete Gallery</span>
              </a>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}
