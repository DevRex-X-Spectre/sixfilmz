import { useMemo, useState } from "react";
import { DESTINATIONS, GALLERY_FEATURE_POSITIONS, destinationId, type DestinationDef } from "../content/destinations";
import { resolveMediaUrl } from "../content/site";
import type { Manifest, Project } from "../content/types";
import { adminApi } from "./api";
import { Badge, Button, type NoticeTone } from "./ui";

type Props = {
  manifest: Manifest;
  mediaBaseUrl: string;
  onEdit: (project: Project) => void;
  onChanged: () => Promise<void>;
  onError: (error: unknown, fallback: string) => void;
  onFlash: (flash: { tone: NoticeTone; message: string }) => void;
};

const EMPTY_SLOT_BEHAVIOUR: Record<string, string> = {
  "landing/hero": "Empty: the built-in hero reel is shown.",
  "landing/services": "Empty: the built-in cover image is shown.",
  "landing/selected-works": "Empty: this card is hidden.",
  "about/showreel": "Empty: the built-in reel is shown.",
};

function coverOf(project: Project, base: string) {
  return resolveMediaUrl(project.thumbnail ?? (project.kind === "photo" ? project.media : undefined), base);
}

/** Visual map of every destination on the site and what currently fills it. */
export function LayoutView({ manifest, mediaBaseUrl, onEdit, onChanged, onError, onFlash }: Props) {
  const pages = useMemo(() => {
    const grouped = new Map<string, DestinationDef[]>();
    for (const def of DESTINATIONS) grouped.set(def.pageLabel, [...(grouped.get(def.pageLabel) ?? []), def]);
    return [...grouped.entries()];
  }, []);

  return (
    <div className="mt-6 space-y-10 sm:mt-8 sm:space-y-12">
      <p className="max-w-3xl text-sm leading-relaxed text-neutral-400">
        This is how the public site is filled right now. Drafts assigned to a spot stay hidden until published. To change what
        appears in a spot, edit a project and pick the spot under "Where it appears".
      </p>
      {pages.map(([pageLabel, defs]) => (
        <section key={pageLabel} className="space-y-4 sm:space-y-6">
          <h2 className="flex items-center gap-3 text-lg font-light tracking-tight sm:text-xl">
            {pageLabel}
            <span className="h-px flex-1 bg-white/10" aria-hidden="true" />
          </h2>
          {defs.map((def) =>
            def.slots ? (
              <SlotGroup key={def.id} def={def} manifest={manifest} mediaBaseUrl={mediaBaseUrl} onEdit={onEdit} />
            ) : (
              <OrderedGroup
                key={`${def.id}-${manifest.updatedAt}`}
                def={def}
                manifest={manifest}
                mediaBaseUrl={mediaBaseUrl}
                onEdit={onEdit}
                onChanged={onChanged}
                onError={onError}
                onFlash={onFlash}
              />
            ),
          )}
        </section>
      ))}
    </div>
  );
}

function SlotGroup({ def, manifest, mediaBaseUrl, onEdit }: { def: DestinationDef; manifest: Manifest; mediaBaseUrl: string; onEdit: (project: Project) => void }) {
  return (
    <div className="rounded-2xl border border-white/10 p-4 sm:p-5">
      <p className="text-sm font-medium">{def.sectionLabel}</p>
      <p className="mt-1 text-xs text-neutral-500">{def.description}</p>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        {def.slots?.map((slot) => {
          const holder = manifest.projects.find((project) =>
            project.placements.some((p) => destinationId(p) === def.id && p.slot === slot.id),
          );
          const cover = holder ? coverOf(holder, mediaBaseUrl) : undefined;
          return (
            <div key={slot.id} className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
              <div className="relative aspect-video bg-neutral-950">
                {cover && <img src={cover} alt="" className="h-full w-full object-cover" loading="lazy" />}
                {holder && holder.status === "draft" && (
                  <span className="absolute left-2 top-2">
                    <Badge tone="draft">Draft · hidden</Badge>
                  </span>
                )}
              </div>
              <div className="space-y-1 p-3">
                <p className="text-[10px] uppercase tracking-[0.2em] text-neutral-500">{slot.label}</p>
                {holder ? (
                  <button type="button" onClick={() => onEdit(holder)} className="line-clamp-2 min-h-6 text-left text-sm hover:underline">
                    {holder.title}
                  </button>
                ) : (
                  <p className="text-xs text-neutral-500">{EMPTY_SLOT_BEHAVIOUR[def.id]}</p>
                )}
                <p className="hidden text-[11px] text-neutral-600 sm:block">{slot.hint}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function OrderedGroup({
  def,
  manifest,
  mediaBaseUrl,
  onEdit,
  onChanged,
  onError,
  onFlash,
}: { def: DestinationDef } & Omit<Props, "manifest"> & { manifest: Manifest }) {
  const initial = useMemo(
    () =>
      manifest.projects
        .filter((project) => project.placements.some((p) => destinationId(p) === def.id))
        .sort(
          (a, b) =>
            (a.placements.find((p) => destinationId(p) === def.id)?.order ?? 0) -
            (b.placements.find((p) => destinationId(p) === def.id)?.order ?? 0),
        ),
    [manifest, def.id],
  );
  const [order, setOrder] = useState(initial);
  const [saving, setSaving] = useState(false);
  const dirty = order.some((project, index) => project.id !== initial[index]?.id);

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= order.length) return;
    const next = [...order];
    [next[index], next[target]] = [next[target], next[index]];
    setOrder(next);
  };

  const save = async () => {
    setSaving(true);
    try {
      await adminApi.reorder(def.id, order.map((project) => project.id));
      onFlash({ tone: "success", message: `${def.sectionLabel} order saved.` });
      await onChanged();
    } catch (error) {
      onError(error, "Could not save the order.");
    } finally {
      setSaving(false);
    }
  };

  const features = GALLERY_FEATURE_POSITIONS as readonly number[];

  return (
    <div className="rounded-2xl border border-white/10 p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-2xl">
          <p className="text-sm font-medium">{def.sectionLabel}</p>
          <p className="mt-1 text-xs text-neutral-500">{def.description}</p>
          {def.recommendation && <p className="mt-1 text-xs text-neutral-600">{def.recommendation}</p>}
        </div>
        <div className="flex gap-2">
          <Button size="sm" className="flex-1 sm:flex-none" onClick={() => setOrder(initial)} disabled={!dirty || saving}>
            Reset
          </Button>
          <Button size="sm" variant="primary" className="flex-1 sm:flex-none" onClick={() => void save()} disabled={!dirty || saving}>
            {saving ? "Saving…" : "Save order"}
          </Button>
        </div>
      </div>

      {order.length === 0 ? (
        <p className="py-10 text-center text-sm text-neutral-500">Nothing here yet. The page shows an empty-state message.</p>
      ) : (
        <ol className="mt-4 space-y-2">
          {order.map((project, index) => {
            const cover = coverOf(project, mediaBaseUrl);
            const isFeature = features.includes(index) && (project.aspect === "wide" || project.aspect === "ultrawide");
            return (
              <li key={project.id} className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.02] p-2 sm:gap-3">
                <span className="w-5 shrink-0 text-center text-xs tabular-nums text-neutral-500 sm:w-8">{index + 1}</span>
                <div className="h-11 w-16 shrink-0 overflow-hidden rounded-lg bg-neutral-950 sm:h-12 sm:w-20">
                  {cover && <img src={cover} alt="" className="h-full w-full object-cover" loading="lazy" />}
                </div>
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => onEdit(project)} className="block max-w-full truncate text-left text-sm hover:underline">
                    {project.title}
                  </button>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {project.status === "draft" && <Badge tone="draft">Draft · hidden</Badge>}
                    {isFeature && <Badge>Double-width tile</Badge>}
                    <span className="hidden sm:inline-flex"><Badge>{project.aspect}</Badge></span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
                  <Button size="sm" className="!min-h-8 !px-3" onClick={() => move(index, -1)} disabled={index === 0 || saving} aria-label={`Move ${project.title} up`}>
                    ↑
                  </Button>
                  <Button size="sm" className="!min-h-8 !px-3" onClick={() => move(index, 1)} disabled={index === order.length - 1 || saving} aria-label={`Move ${project.title} down`}>
                    ↓
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
