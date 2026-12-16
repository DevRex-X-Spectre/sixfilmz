import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { DESTINATIONS, DISCIPLINES, destinationId, describePlacement, type DestinationDef } from "../content/destinations";
import { LIMITS, type ProjectInput } from "../content/manifest";
import { resolveMediaUrl } from "../content/site";
import { UPLOAD_RULES, type UploadPurpose } from "../content/uploads";
import type { Aspect, Discipline, MediaKind, MediaRef, Placement, PrimaryMedia, Project, PublicationStatus } from "../content/types";
import { ApiError, adminApi } from "./api";
import { captureVideoFrame, formatBytes, probeMedia, uploadFile } from "./upload";
import { Badge, Button, Combobox, Field, Notice, ProgressBar, SectionHeading, Select, Toggle, inputClass, type NoticeTone, type SelectOption } from "./ui";

const uploadButtonClass =
  "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-white/[0.03] px-5 text-xs uppercase tracking-widest text-neutral-200 transition-colors hover:border-white/40 hover:bg-white/10 focus-within:ring-2 focus-within:ring-white/40 sm:min-h-10";

type Props = {
  project: Project | null;
  projects: Project[];
  mediaBaseUrl: string;
  uploadsConfigured: boolean;
  onClose: () => void;
  onSaved: (flash: { tone: NoticeTone; message: string; details?: string[] }) => void | Promise<void>;
  onSessionExpired: () => void;
};

type UploadState = { label: string; progress: number } | null;

const ASPECT_OPTIONS: { id: Aspect; label: string; hint: string }[] = [
  { id: "wide", label: "Landscape 16:9", hint: "Most videos and landscape photos" },
  { id: "ultrawide", label: "Cinemascope 21:9", hint: "Very wide footage" },
  { id: "square", label: "Square 1:1", hint: "Square crops" },
  { id: "portrait", label: "Portrait 4:5", hint: "Vertical photos and phone video" },
];

function purposeFor(kind: MediaKind): UploadPurpose {
  return kind === "video" ? "video" : "photo";
}

function kindFromFile(file: File): MediaKind | null {
  if (UPLOAD_RULES.video.contentTypes.includes(file.type)) return "video";
  if (UPLOAD_RULES.photo.contentTypes.includes(file.type)) return "photo";
  return null;
}

export function ProjectEditor({ project, projects, mediaBaseUrl, uploadsConfigured, onClose, onSaved, onSessionExpired }: Props) {
  const isNew = !project;
  const [kind, setKind] = useState<MediaKind>(project?.kind ?? "photo");
  const [title, setTitle] = useState(project?.title ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [category, setCategory] = useState(project?.category ?? "");
  const [tagsText, setTagsText] = useState(project?.tags.join(", ") ?? "");
  const [disciplines, setDisciplines] = useState<Discipline[]>(project?.disciplines ?? []);
  const [media, setMedia] = useState<PrimaryMedia | null>(project?.media ?? null);
  const [thumbnail, setThumbnail] = useState<MediaRef | null>(project?.thumbnail ?? null);
  const [aspect, setAspect] = useState<Aspect>(project?.aspect ?? "wide");
  const [placements, setPlacements] = useState<Placement[]>(project?.placements ?? []);
  const [status, setStatus] = useState<PublicationStatus>(project?.status ?? "draft");
  const [mediaUpload, setMediaUpload] = useState<UploadState>(null);
  const [thumbUpload, setThumbUpload] = useState<UploadState>(null);
  const [localPreview, setLocalPreview] = useState<{ media?: string; thumbnail?: string }>({});
  const [error, setError] = useState<{ message: string; details?: string[] } | null>(null);
  const [saving, setSaving] = useState(false);

  /** Keys uploaded during this editing session, so unsaved uploads can be cleaned up. */
  const sessionKeys = useRef(new Set<string>());
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
      abortRef.current?.abort();
    };
  }, []);

  /** Object URLs for local previews, released when the editor closes. */
  const objectUrls = useRef<string[]>([]);
  useEffect(() => {
    const urls = objectUrls.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  const previewUrl = (file: File) => {
    const url = URL.createObjectURL(file);
    objectUrls.current.push(url);
    return url;
  };

  const uploading = Boolean(mediaUpload || thumbUpload);
  const others = useMemo(() => projects.filter((entry) => entry.id !== project?.id), [projects, project]);

  const handleFailure = (err: unknown, fallback: string) => {
    if (err instanceof DOMException && err.name === "AbortError") return;
    if (err instanceof ApiError && err.status === 401) {
      onSessionExpired();
      return;
    }
    setError({ message: err instanceof Error ? err.message : fallback, details: err instanceof ApiError ? err.details : undefined });
  };

  const runUpload = async (file: File, purpose: UploadPurpose, setState: (state: UploadState) => void) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ label: file.name, progress: 0 });
    try {
      const uploaded = await uploadFile(file, purpose, file.name, (progress) => setState({ label: file.name, progress }), controller.signal);
      sessionKeys.current.add(uploaded.key);
      return uploaded;
    } finally {
      setState(null);
    }
  };

  const onMediaSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(null);
    const detected = kindFromFile(file);
    if (!detected) {
      setError({ message: `Unsupported file type. Photos: ${UPLOAD_RULES.photo.label}. Videos: ${UPLOAD_RULES.video.label}.` });
      return;
    }
    try {
      const probe = await probeMedia(file);
      setKind(detected);
      setAspect(probe.aspect);
      if (detected === "photo") setPlacements((current) => current.filter((p) => findDef(p)?.kinds.includes("photo")));
      setLocalPreview((current) => ({ ...current, media: previewUrl(file) }));
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").slice(0, LIMITS.title));
      if (disciplines.length === 0) setDisciplines(detected === "photo" ? ["photography"] : ["videography"]);

      // Videos get an automatic cover frame unless one is already set.
      let autoCover: File | null = null;
      if (detected === "video" && !thumbnail) {
        autoCover = await captureVideoFrame(file).catch(() => null);
      }

      const uploaded = await runUpload(file, purposeFor(detected), setMediaUpload);
      setMedia({
        key: uploaded.key,
        contentType: uploaded.contentType,
        size: uploaded.size,
        width: probe.width,
        height: probe.height,
        ...(probe.duration ? { duration: probe.duration } : {}),
      });
      if (detected === "photo" && thumbnail && !project?.thumbnail) setThumbnail(null);
      if (autoCover) await uploadCover(autoCover);
    } catch (err) {
      handleFailure(err, "Upload failed.");
    }
  };

  const uploadCover = async (file: File) => {
    const probe = await probeMedia(file);
    setLocalPreview((current) => ({ ...current, thumbnail: previewUrl(file) }));
    const uploaded = await runUpload(file, "thumbnail", setThumbUpload);
    setThumbnail({ key: uploaded.key, contentType: uploaded.contentType, size: uploaded.size, width: probe.width, height: probe.height });
  };

  const onCoverSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError(null);
    try {
      await uploadCover(file);
    } catch (err) {
      handleFailure(err, "Cover upload failed.");
    }
  };

  const discardSessionUploads = async (keep: string[]) => {
    const unused = [...sessionKeys.current].filter((key) => !keep.includes(key));
    if (unused.length === 0) return;
    await adminApi.discardUploads(unused.slice(0, 10)).catch(() => undefined);
  };

  const cancel = () => {
    abortRef.current?.abort();
    void discardSessionUploads([]);
    onClose();
  };

  const toggleDiscipline = (id: Discipline) =>
    setDisciplines((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));

  const setDestination = (def: DestinationDef, placement: Placement | null) =>
    setPlacements((current) => [...current.filter((p) => destinationId(p) !== def.id), ...(placement ? [placement] : [])]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const problems: string[] = [];
    if (!title.trim()) problems.push("Add a title.");
    if (!category.trim()) problems.push("Add a category (shown on the card, e.g. Brand Film).");
    if (!media) problems.push("Upload the photo or video.");
    if (kind === "video" && !thumbnail) problems.push("Videos need a cover image.");
    if (placements.some((p) => destinationId(p) === "gallery/archive") && disciplines.length === 0) {
      problems.push("Pick at least one discipline so the item appears under a gallery filter.");
    }
    if (problems.length > 0 || !media) {
      setError({ message: "Please fix the following:", details: problems });
      return;
    }

    const input: ProjectInput = {
      title: title.trim(),
      description: description.trim(),
      category: category.trim(),
      tags: tagsText.split(",").map((tag) => tag.trim()).filter(Boolean),
      disciplines,
      kind,
      media,
      ...(thumbnail ? { thumbnail } : {}),
      aspect,
      placements,
      status,
    };

    setSaving(true);
    try {
      const result = project ? await adminApi.updateProject(project.id, input) : await adminApi.createProject(input);
      await discardSessionUploads([media.key, thumbnail?.key].filter((key): key is string => Boolean(key)));
      const details = [
        ...result.displaced.map((entry) => `"${entry.title}" was removed from ${describePlacement(entry.placement)}.`),
        ...result.warnings,
      ];
      await onSaved({
        tone: result.warnings.length > 0 ? "warning" : "success",
        message:
          status === "published"
            ? `"${result.project.title}" is saved and live${placements.length === 0 ? ", but not placed on any page yet" : ""}.`
            : `"${result.project.title}" is saved as a draft (not visible on the site).`,
        details: details.length > 0 ? details : undefined,
      });
    } catch (err) {
      handleFailure(err, "Saving failed.");
    } finally {
      setSaving(false);
    }
  };

  const mediaPreview = localPreview.media ?? resolveMediaUrl(media ?? undefined, mediaBaseUrl);
  const coverPreview = localPreview.thumbnail ?? resolveMediaUrl(thumbnail ?? undefined, mediaBaseUrl);
  const availableDestinations = DESTINATIONS.filter((def) => def.kinds.includes(kind));

  return (
    <div
      className="fixed inset-0 z-[95] flex justify-end bg-black/70 backdrop-blur-sm animate-[admin-fade_150ms_ease-out]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="editor-title"
    >
      <form
        onSubmit={submit}
        className="flex h-[100dvh] w-full max-w-3xl flex-col bg-neutral-950 shadow-2xl animate-[admin-sheet_240ms_cubic-bezier(0.2,0.8,0.2,1)] sm:border-l sm:border-white/10 sm:animate-[admin-drawer_240ms_cubic-bezier(0.2,0.8,0.2,1)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6 sm:py-5">
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-[0.3em] text-neutral-500">{isNew ? "New project" : "Edit project"}</p>
            <h2 id="editor-title" className="truncate text-lg font-light tracking-tight sm:text-xl">
              {title || "Untitled"}
            </h2>
          </div>
          <button
            type="button"
            onClick={cancel}
            aria-label="Close editor"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 text-neutral-300 transition-colors hover:border-white/40 hover:text-white"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M5 5l10 10M15 5 5 15" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="flex-1 space-y-8 overflow-y-auto overscroll-contain px-4 py-5 sm:space-y-10 sm:px-6 sm:py-6">
          {error && (
            <Notice tone="error" onDismiss={() => setError(null)}>
              <p>{error.message}</p>
              {error.details && error.details.length > 0 && (
                <ul className="list-disc pl-5 text-xs">
                  {error.details.map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
              )}
            </Notice>
          )}

          {/* 1. Media */}
          <section className="space-y-4">
            <SectionHeading step="1" title="Media" />
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-3">
                <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black">
                  {mediaPreview ? (
                    kind === "video" ? (
                      <video src={mediaPreview} poster={coverPreview} className="h-full w-full object-contain" controls muted playsInline preload="metadata" />
                    ) : (
                      <img src={mediaPreview} alt="" className="h-full w-full object-contain" />
                    )
                  ) : (
                    <p className="px-6 text-center text-xs text-neutral-500">No file yet</p>
                  )}
                </div>
                {mediaUpload ? (
                  <ProgressBar value={mediaUpload.progress} label={`Uploading ${mediaUpload.label}`} />
                ) : (
                  <label className={`${uploadButtonClass} w-full sm:w-auto ${!uploadsConfigured || uploading ? "pointer-events-none opacity-40" : ""}`}>
                    {media ? "Replace photo / video" : "Upload photo or video"}
                    <input
                      type="file"
                      className="sr-only"
                      accept={[...UPLOAD_RULES.photo.contentTypes, ...UPLOAD_RULES.video.contentTypes].join(",")}
                      onChange={(event) => void onMediaSelected(event)}
                      disabled={!uploadsConfigured || uploading}
                    />
                  </label>
                )}
                <p className="text-xs text-neutral-500">
                  Photos: {UPLOAD_RULES.photo.label}. Videos: {UPLOAD_RULES.video.label}; large videos upload in resumable parts directly to storage.
                  {media?.size ? ` Current file: ${formatBytes(media.size)}.` : ""}
                  {media?.width && media.height ? ` ${media.width}×${media.height}px.` : ""}
                </p>
              </div>

              <div className="space-y-3">
                <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black">
                  {coverPreview || (kind === "photo" && mediaPreview) ? (
                    <img src={coverPreview ?? mediaPreview} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <p className="px-6 text-center text-xs text-neutral-500">No cover image</p>
                  )}
                  <span className="absolute left-2 top-2">
                    <Badge>Cover</Badge>
                  </span>
                </div>
                {thumbUpload ? (
                  <ProgressBar value={thumbUpload.progress} label="Uploading cover" />
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <label className={`${uploadButtonClass} flex-1 sm:flex-none ${!uploadsConfigured || uploading ? "pointer-events-none opacity-40" : ""}`}>
                      {thumbnail ? "Replace cover" : "Upload cover"}
                      <input
                        type="file"
                        className="sr-only"
                        accept={UPLOAD_RULES.thumbnail.contentTypes.join(",")}
                        onChange={(event) => void onCoverSelected(event)}
                        disabled={!uploadsConfigured || uploading}
                      />
                    </label>
                    {thumbnail && kind === "photo" && (
                      <Button onClick={() => setThumbnail(null)} disabled={uploading}>
                        Use photo itself
                      </Button>
                    )}
                  </div>
                )}
                <p className="text-xs text-neutral-500">
                  {kind === "video"
                    ? "Shown before the video plays and on service cards. A frame is captured automatically when you upload a video."
                    : "Optional. By default the photo itself is used."}
                </p>
              </div>
            </div>

            <Field label="Display shape" hint="Detected from the file. Cards crop to this shape without distorting the media.">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {ASPECT_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setAspect(option.id)}
                    aria-pressed={aspect === option.id}
                    title={option.hint}
                    className={`flex min-h-14 items-center gap-3 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                      aspect === option.id ? "border-white bg-white/10 text-white" : "border-white/10 text-neutral-400 hover:border-white/30"
                    }`}
                  >
                    <AspectGlyph aspect={option.id} active={aspect === option.id} />
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            </Field>
          </section>

          {/* 2. Details */}
          <section className="space-y-4">
            <SectionHeading step="2" title="Details" />
            <Field label="Title" htmlFor="project-title">
              <input id="project-title" className={inputClass} maxLength={LIMITS.title} value={title} onChange={(e) => setTitle(e.target.value)} required />
            </Field>
            <Field label="Category" htmlFor="project-category" hint='Small label above the title on cards, e.g. "Brand Film" or "Portrait".'>
              <Combobox
                id="project-category"
                className={inputClass}
                maxLength={LIMITS.category}
                value={category}
                suggestions={projects.map((entry) => entry.category)}
                onChange={setCategory}
                placeholder="e.g. Brand Film"
                required
              />
            </Field>
            <Field label="Description" htmlFor="project-description" hint="Optional. Used for accessibility and future project pages.">
              <textarea
                id="project-description"
                className={`${inputClass} min-h-24`}
                maxLength={LIMITS.description}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
            <Field label="Tags" htmlFor="project-tags" hint="Comma separated, e.g. aerial, ocean, drone.">
              <input id="project-tags" className={inputClass} value={tagsText} onChange={(e) => setTagsText(e.target.value)} />
            </Field>
            <Field label="Disciplines" hint="Decides which Gallery filter tabs list this item.">
              <div className="flex flex-wrap gap-2">
                {DISCIPLINES.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => toggleDiscipline(entry.id)}
                    aria-pressed={disciplines.includes(entry.id)}
                    className={`min-h-10 rounded-full px-4 text-xs uppercase tracking-widest transition-colors ${
                      disciplines.includes(entry.id) ? "bg-white text-black" : "border border-white/15 text-neutral-400 hover:text-white"
                    }`}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            </Field>
          </section>

          {/* 3. Placement */}
          <section className="space-y-4">
            <SectionHeading step="3" title="Where it appears" description={`Choose every place on the website this ${kind} should show up.`} />
            <div className="space-y-3">
              {availableDestinations.map((def) => (
                <DestinationPicker
                  key={def.id}
                  def={def}
                  current={placements.find((p) => destinationId(p) === def.id) ?? null}
                  others={others}
                  disciplines={disciplines}
                  onChange={(placement) => setDestination(def, placement)}
                />
              ))}
            </div>
          </section>

          {/* 4. Publish */}
          <section className="space-y-4">
            <SectionHeading step="4" title="Visibility" />
            <div className="grid gap-2 sm:grid-cols-2">
              {(["draft", "published"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setStatus(value)}
                  aria-pressed={status === value}
                  className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                    status === value ? "border-white bg-white/10" : "border-white/10 hover:border-white/30"
                  }`}
                >
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <span className={`h-2 w-2 rounded-full ${value === "draft" ? "bg-amber-400" : "bg-emerald-400"}`} />
                    {value === "draft" ? "Draft" : "Published"}
                  </p>
                  <p className="text-xs text-neutral-500">{value === "draft" ? "Saved privately; not shown on the site." : "Visible on the site within a minute."}</p>
                </button>
              ))}
            </div>
            <PlacementSummary placements={placements} status={status} disciplines={disciplines} />
          </section>
        </div>

        <div className="flex items-center gap-2 border-t border-white/10 bg-neutral-950/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur sm:justify-end sm:gap-3 sm:px-6 sm:py-4">
          <Button onClick={cancel} disabled={saving} className="flex-1 sm:flex-none">
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={saving || uploading} className="flex-[2] sm:flex-none">
            {saving ? "Saving…" : uploading ? "Uploading…" : isNew ? "Create project" : "Save changes"}
          </Button>
        </div>
      </form>
    </div>
  );
}

function AspectGlyph({ aspect, active }: { aspect: Aspect; active: boolean }) {
  const size: Record<Aspect, string> = {
    wide: "h-[14px] w-6",
    ultrawide: "h-[10px] w-6",
    square: "h-4 w-4",
    portrait: "h-5 w-4",
  };
  return (
    <span className="flex h-6 w-7 shrink-0 items-center justify-center" aria-hidden="true">
      <span className={`rounded-[3px] border ${active ? "border-white" : "border-neutral-500"} ${size[aspect]}`} />
    </span>
  );
}

function findDef(placement: Placement): DestinationDef | undefined {
  return DESTINATIONS.find((def) => def.id === destinationId(placement));
}

function DestinationPicker({
  def,
  current,
  others,
  disciplines,
  onChange,
}: {
  def: DestinationDef;
  current: Placement | null;
  others: Project[];
  disciplines: Discipline[];
  onChange: (placement: Placement | null) => void;
}) {
  const holderOf = (slot: string) =>
    others.find((project) => project.placements.some((p) => destinationId(p) === def.id && p.slot === slot));
  const members = others.filter((project) => project.placements.some((p) => destinationId(p) === def.id)).length;
  const active = Boolean(current);

  const slotOptions: SelectOption[] = def.slots
    ? [
        { value: "", label: "Not shown here" },
        ...def.slots.map((slot) => {
          const holder = holderOf(slot.id);
          return {
            value: slot.id,
            label: slot.label,
            description: holder ? `Replaces "${holder.title}"` : slot.hint,
            meta: holder ? "In use" : "Empty",
          };
        }),
      ]
    : [];
  const positionOptions: SelectOption[] = Array.from({ length: members + 1 }, (_, index) => ({
    value: String(index),
    label: `Position ${index + 1}`,
    description: index === 0 ? "First, large tile" : index === members ? "Last" : undefined,
  }));

  return (
    <div className={`rounded-2xl border p-4 transition-colors ${active ? "border-white/40 bg-white/[0.04]" : "border-white/10"}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-md">
          <p className="text-[10px] uppercase tracking-[0.2em] text-neutral-500">{def.pageLabel}</p>
          <p className="text-sm font-medium">{def.sectionLabel}</p>
          <p className="mt-1 text-xs leading-relaxed text-neutral-500">{def.description}</p>
          {def.recommendation && <p className="mt-1 text-xs text-neutral-600">{def.recommendation}</p>}
        </div>

        {def.slots ? (
          <div className="w-full sm:w-64 sm:shrink-0">
            <Select
              label={`${def.sectionLabel} slot`}
              value={current?.slot ?? ""}
              options={slotOptions}
              onChange={(slot) => onChange(slot ? { page: def.page, section: def.section, slot } : null)}
            />
          </div>
        ) : (
          <div className="w-full space-y-2 sm:w-64 sm:shrink-0">
            <Toggle
              checked={active}
              label="Show in this grid"
              onChange={(checked) => onChange(checked ? { page: def.page, section: def.section, order: members } : null)}
            />
            {current && (
              <Select
                label="Grid position"
                value={String(current.order ?? members)}
                options={positionOptions}
                onChange={(order) => onChange({ ...current, order: Number(order) })}
              />
            )}
          </div>
        )}
      </div>

      {current?.slot && def.slots && (
        <p className="mt-3 text-xs text-neutral-400">↳ {def.slots.find((slot) => slot.id === current.slot)?.hint}</p>
      )}
      {current && !def.slots && (
        <p className="mt-3 text-xs text-neutral-400">
          ↳ Listed under All
          {disciplines.length > 0
            ? `, ${disciplines.map((d) => DISCIPLINES.find((entry) => entry.id === d)?.label).join(", ")}`
            : " only (choose disciplines above for filter tabs)"}
          .
        </p>
      )}
    </div>
  );
}

function PlacementSummary({ placements, status, disciplines }: { placements: Placement[]; status: PublicationStatus; disciplines: Discipline[] }) {
  return (
    <div className="rounded-xl border border-white/10 bg-black p-4 text-xs leading-relaxed">
      <p className="mb-2 uppercase tracking-[0.2em] text-neutral-500">Summary</p>
      {status === "draft" ? (
        <p className="text-amber-200/90">Draft: nothing will appear on the public site until you publish.</p>
      ) : placements.length === 0 ? (
        <p className="text-amber-200/90">Published, but not placed anywhere, so visitors will not see it yet.</p>
      ) : (
        <ul className="space-y-1 text-neutral-300">
          {placements.map((placement) => (
            <li key={destinationId(placement)}>
              ✓ {describePlacement(placement)}
              {destinationId(placement) === "gallery/archive" && disciplines.length > 0
                ? ` · filters: ${disciplines.join(", ")}`
                : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
