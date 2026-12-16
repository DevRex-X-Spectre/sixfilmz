import { useCallback, useEffect, useMemo, useState } from "react";
import { describePlacement } from "../content/destinations";
import { resolveMediaUrl } from "../content/site";
import type { Manifest, MediaKind, Project } from "../content/types";
import { ApiError, adminApi } from "./api";
import { BackupsView } from "./BackupsView";
import { LayoutView } from "./LayoutView";
import { ProjectEditor } from "./ProjectEditor";
import { Badge, Button, ConfirmDialog, Notice, Select, inputClass, type NoticeTone, type SelectOption } from "./ui";

type Tab = "projects" | "layout" | "backups";
type Flash = { tone: NoticeTone; message: string; details?: string[] };
type EditorState = { mode: "new" } | { mode: "edit"; project: Project } | null;
type StatusFilter = "all" | "published" | "draft" | "unplaced";
type KindFilter = "all" | MediaKind;
type SortOrder = "updated" | "title" | "category";

export type DashboardData = {
  manifest: Manifest | null;
  mediaBaseUrl: string;
  uploadsConfigured: boolean;
};

const SORT_OPTIONS: SelectOption<SortOrder>[] = [
  { value: "updated", label: "Recently updated" },
  { value: "title", label: "Title A–Z" },
  { value: "category", label: "Category" },
];

export function Dashboard({ onSignOut, onSessionExpired }: { onSignOut: () => void; onSessionExpired: () => void }) {
  const [tab, setTab] = useState<Tab>("projects");
  const [data, setData] = useState<DashboardData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [editor, setEditor] = useState<EditorState>(null);
  const [pendingDelete, setPendingDelete] = useState<Project | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [sort, setSort] = useState<SortOrder>("updated");

  /** Central error handling: expired sessions go back to the login screen. */
  const report = useCallback(
    (error: unknown, fallback: string) => {
      if (error instanceof ApiError && error.status === 401) {
        onSessionExpired();
        return;
      }
      setFlash({
        tone: "error",
        message: error instanceof Error ? error.message : fallback,
        details: error instanceof ApiError ? error.details : undefined,
      });
    },
    [onSessionExpired],
  );

  const load = useCallback(async () => {
    try {
      const result = await adminApi.manifest();
      setData({ manifest: result.manifest, mediaBaseUrl: result.mediaBaseUrl, uploadsConfigured: result.uploadsConfigured });
      setLoadError(null);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onSessionExpired();
      else setLoadError(error instanceof Error ? error.message : "Could not load content.");
    }
  }, [onSessionExpired]);

  useEffect(() => {
    void load();
  }, [load]);

  // Success messages fade on their own; errors and warnings stay until dismissed.
  useEffect(() => {
    if (flash?.tone !== "success") return;
    const timer = window.setTimeout(() => setFlash(null), 6000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const projects = useMemo(() => data?.manifest?.projects ?? [], [data]);

  const counts = useMemo(
    () => ({
      all: projects.length,
      published: projects.filter((project) => project.status === "published").length,
      draft: projects.filter((project) => project.status === "draft").length,
      unplaced: projects.filter((project) => project.placements.length === 0).length,
      video: projects.filter((project) => project.kind === "video").length,
      photo: projects.filter((project) => project.kind === "photo").length,
    }),
    [projects],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const compare: Record<SortOrder, (a: Project, b: Project) => number> = {
      updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
      title: (a, b) => a.title.localeCompare(b.title),
      category: (a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title),
    };
    return projects
      .filter((project) =>
        statusFilter === "all" ? true : statusFilter === "unplaced" ? project.placements.length === 0 : project.status === statusFilter,
      )
      .filter((project) => kindFilter === "all" || project.kind === kindFilter)
      .filter(
        (project) =>
          !needle || [project.title, project.category, ...project.tags].some((value) => value.toLowerCase().includes(needle)),
      )
      .sort(compare[sort]);
  }, [projects, query, statusFilter, kindFilter, sort]);

  const filtersActive = statusFilter !== "all" || kindFilter !== "all" || query.trim() !== "";

  const importSeed = async () => {
    setBusy(true);
    try {
      await adminApi.seed();
      setFlash({ tone: "success", message: "The current portfolio is now managed from R2. Nothing changed on the live site." });
      await load();
    } catch (error) {
      report(error, "Import failed.");
    } finally {
      setBusy(false);
    }
  };

  const toggleStatus = async (project: Project) => {
    const next = project.status === "published" ? "draft" : "published";
    setBusy(true);
    try {
      await adminApi.setStatus(project.id, next);
      setFlash({
        tone: "success",
        message: next === "published" ? `"${project.title}" is now live.` : `"${project.title}" is hidden from the site.`,
      });
      await load();
    } catch (error) {
      report(error, "Could not change the status.");
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setBusy(true);
    try {
      const result = await adminApi.deleteProject(pendingDelete.id);
      setFlash(
        result.warnings.length > 0
          ? { tone: "warning", message: result.warnings.join(" ") }
          : { tone: "success", message: `"${pendingDelete.title}" was deleted.` },
      );
      setPendingDelete(null);
      await load();
    } catch (error) {
      setPendingDelete(null);
      report(error, "Delete failed.");
    } finally {
      setBusy(false);
    }
  };

  const onSaved = async (message: Flash) => {
    setEditor(null);
    setFlash(message);
    await load();
  };

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "projects", label: "Projects", count: data?.manifest ? counts.all : undefined },
    { id: "layout", label: "Site layout" },
    { id: "backups", label: "Backups" },
  ];

  const statusOptions: SelectOption<StatusFilter>[] = [
    { value: "all", label: "All statuses", meta: String(counts.all) },
    { value: "published", label: "Live", meta: String(counts.published) },
    { value: "draft", label: "Drafts", meta: String(counts.draft) },
    { value: "unplaced", label: "Not placed", description: "Not shown anywhere on the site", meta: String(counts.unplaced) },
  ];
  const kindOptions: SelectOption<KindFilter>[] = [
    { value: "all", label: "All media", meta: String(counts.all) },
    { value: "video", label: "Videos", meta: String(counts.video) },
    { value: "photo", label: "Photos", meta: String(counts.photo) },
  ];

  const clearFilters = () => {
    setQuery("");
    setStatusFilter("all");
    setKindFilter("all");
  };

  return (
    <div className="min-h-screen pb-32 sm:pb-24">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-black/75 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-[0.3em] text-neutral-500">SIX STUDIO</p>
            <h1 className="truncate text-lg font-light tracking-tight sm:text-2xl">Content studio</h1>
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-10 items-center rounded-full px-3 text-[10px] uppercase tracking-widest text-neutral-400 transition-colors hover:bg-white/[0.06] hover:text-white sm:text-xs"
            >
              View site ↗
            </a>
            <Button size="sm" onClick={onSignOut}>
              Sign out
            </Button>
          </div>
        </div>

        <nav
          className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-3 [scrollbar-width:none] sm:px-6 [&::-webkit-scrollbar]:hidden"
          aria-label="Admin sections"
        >
          {tabs.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              aria-current={tab === entry.id ? "page" : undefined}
              className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full px-4 text-xs uppercase tracking-widest transition-colors ${
                tab === entry.id ? "bg-white font-semibold text-black" : "text-neutral-400 hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              {entry.label}
              {entry.count !== undefined && (
                <span
                  className={`rounded-full px-1.5 text-[10px] tabular-nums ${tab === entry.id ? "bg-black/10" : "bg-white/10 text-neutral-300"}`}
                >
                  {entry.count}
                </span>
              )}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="mt-5 space-y-3 empty:hidden">
          {flash && (
            <Notice tone={flash.tone} onDismiss={() => setFlash(null)}>
              <p>{flash.message}</p>
              {flash.details && flash.details.length > 0 && (
                <ul className="list-disc pl-5 text-xs opacity-90">
                  {flash.details.map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
              )}
            </Notice>
          )}
          {loadError && (
            <Notice tone="error">
              <p>{loadError}</p>
              <Button size="sm" className="mt-2" onClick={() => void load()}>
                Retry
              </Button>
            </Notice>
          )}
          {data && !data.uploadsConfigured && (
            <Notice tone="warning">
              Uploads are disabled until the R2 API credentials are configured (see .env.example). Existing content can still be edited.
            </Notice>
          )}
        </div>

        {!data && !loadError && <LoadingGrid />}

        {data && !data.manifest && (
          <section className="mt-8 rounded-3xl border border-white/10 bg-gradient-to-b from-white/[0.04] to-transparent p-6 sm:p-10">
            <h2 className="text-xl font-light tracking-tight sm:text-2xl">Content is not managed in R2 yet</h2>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-neutral-400">
              The live site is currently showing its built-in portfolio. Import it to start managing every photo and video from
              here; the site will look exactly the same afterwards. Alternatively, add your first project to start from an
              empty portfolio.
            </p>
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:gap-3">
              <Button variant="primary" onClick={() => void importSeed()} disabled={busy}>
                {busy ? "Importing…" : "Import current portfolio"}
              </Button>
              <Button onClick={() => setEditor({ mode: "new" })}>Start empty</Button>
            </div>
          </section>
        )}

        {data?.manifest && tab === "projects" && (
          <section className="mt-6">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
              <StatCard label="Total" value={counts.all} active={statusFilter === "all"} onClick={() => setStatusFilter("all")} />
              <StatCard label="Live" value={counts.published} tone="live" active={statusFilter === "published"} onClick={() => setStatusFilter("published")} />
              <StatCard label="Drafts" value={counts.draft} tone="draft" active={statusFilter === "draft"} onClick={() => setStatusFilter("draft")} />
              <StatCard label="Not placed" value={counts.unplaced} active={statusFilter === "unplaced"} onClick={() => setStatusFilter("unplaced")} />
            </div>

            <div className="mt-4 flex flex-col gap-2 lg:flex-row lg:items-center">
              <div className="relative flex-1">
                <svg aria-hidden="true" viewBox="0 0 20 20" className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="9" cy="9" r="5.5" />
                  <path d="m13.5 13.5 3 3" strokeLinecap="round" />
                </svg>
                <input
                  type="search"
                  placeholder="Search title, category or tag"
                  aria-label="Search projects"
                  className={`${inputClass} pl-11`}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex lg:w-auto">
                <Select label="Filter by status" value={statusFilter} options={statusOptions} onChange={setStatusFilter} className="lg:w-44" />
                <Select label="Filter by type" value={kindFilter} options={kindOptions} onChange={setKindFilter} className="lg:w-40" />
                <Select label="Sort projects" value={sort} options={SORT_OPTIONS} onChange={setSort} className="col-span-2 sm:col-span-1 lg:w-48" />
              </div>
              <Button variant="primary" onClick={() => setEditor({ mode: "new" })} className="hidden lg:inline-flex">
                + New project
              </Button>
            </div>

            <div className="mt-4 flex items-center justify-between text-xs text-neutral-500">
              <p aria-live="polite">
                {visible.length === projects.length ? `${projects.length} projects` : `${visible.length} of ${projects.length} projects`}
              </p>
              {filtersActive && (
                <button type="button" onClick={clearFilters} className="min-h-9 px-2 uppercase tracking-widest text-neutral-400 hover:text-white">
                  Clear filters
                </button>
              )}
            </div>

            {visible.length === 0 ? (
              <div className="mt-6 rounded-3xl border border-dashed border-white/10 px-6 py-20 text-center">
                <p className="text-neutral-400">
                  {projects.length === 0 ? "No projects yet. Add your first photo or video." : "No projects match these filters."}
                </p>
                {filtersActive && (
                  <Button size="sm" className="mt-4" onClick={clearFilters}>
                    Clear filters
                  </Button>
                )}
              </div>
            ) : (
              <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
                {visible.map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    mediaBaseUrl={data.mediaBaseUrl}
                    busy={busy}
                    onEdit={() => setEditor({ mode: "edit", project })}
                    onToggle={() => void toggleStatus(project)}
                    onDelete={() => setPendingDelete(project)}
                  />
                ))}
              </ul>
            )}

            {/* Floating action button on phones and tablets. */}
            <button
              type="button"
              onClick={() => setEditor({ mode: "new" })}
              aria-label="New project"
              className="fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-5 z-30 inline-flex h-14 items-center gap-2 rounded-full bg-white pl-5 pr-6 text-xs font-semibold uppercase tracking-widest text-black shadow-2xl shadow-black/70 transition-transform active:scale-95 lg:hidden"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M10 4v12M4 10h12" strokeLinecap="round" />
              </svg>
              New
            </button>
          </section>
        )}

        {data?.manifest && tab === "layout" && (
          <LayoutView
            manifest={data.manifest}
            mediaBaseUrl={data.mediaBaseUrl}
            onEdit={(project) => setEditor({ mode: "edit", project })}
            onChanged={load}
            onError={report}
            onFlash={setFlash}
          />
        )}

        {tab === "backups" && <BackupsView onRestored={load} onError={report} onFlash={setFlash} />}
      </main>

      {editor && data && (
        <ProjectEditor
          key={editor.mode === "edit" ? editor.project.id : "new"}
          project={editor.mode === "edit" ? editor.project : null}
          projects={projects}
          mediaBaseUrl={data.mediaBaseUrl}
          uploadsConfigured={data.uploadsConfigured}
          onClose={() => setEditor(null)}
          onSaved={onSaved}
          onSessionExpired={onSessionExpired}
        />
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={`Delete "${pendingDelete?.title ?? ""}"?`}
        body={
          <>
            It will be removed from every page it appears on and its uploaded files will be deleted from storage. A backup of the
            content list is kept, but deleted files cannot be recovered.
          </>
        }
        confirmLabel="Delete permanently"
        danger
        busy={busy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}

function StatCard({
  label,
  value,
  tone,
  active,
  onClick,
}: {
  label: string;
  value: number;
  tone?: "live" | "draft";
  active: boolean;
  onClick: () => void;
}) {
  const dot = tone === "live" ? "bg-emerald-400" : tone === "draft" ? "bg-amber-400" : "bg-neutral-500";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-2xl border px-4 py-3 text-left transition-colors ${
        active ? "border-white/40 bg-white/[0.07]" : "border-white/10 bg-white/[0.02] hover:border-white/25"
      }`}
    >
      <span className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-neutral-500">
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
        {label}
      </span>
      <span className="mt-1 block text-2xl font-light tabular-nums">{value}</span>
    </button>
  );
}

function ProjectCard({
  project,
  mediaBaseUrl,
  busy,
  onEdit,
  onToggle,
  onDelete,
}: {
  project: Project;
  mediaBaseUrl: string;
  busy: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const cover = resolveMediaUrl(project.thumbnail ?? (project.kind === "photo" ? project.media : undefined), mediaBaseUrl);
  const duration = project.kind === "video" && project.media.duration ? formatDuration(project.media.duration) : null;
  return (
    <li className="group flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.02] transition-colors hover:border-white/20">
      <button type="button" onClick={onEdit} className="relative block aspect-[16/9] overflow-hidden bg-neutral-950 text-left" aria-label={`Edit ${project.title}`}>
        {cover ? (
          <img src={cover} alt="" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" loading="lazy" />
        ) : (
          <span className="flex h-full items-center justify-center text-xs uppercase tracking-widest text-neutral-600">No cover</span>
        )}
        <span className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/70 to-transparent" aria-hidden="true" />
        <span className="absolute left-3 top-3 flex gap-1.5">
          <Badge tone={project.status === "published" ? "live" : "draft"}>{project.status === "published" ? "Live" : "Draft"}</Badge>
          <Badge>{project.kind}</Badge>
        </span>
        {duration && <span className="absolute bottom-2.5 right-3 text-[11px] tabular-nums text-white/90">{duration}</span>}
      </button>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="min-w-0">
          <p className="truncate text-[10px] uppercase tracking-[0.2em] text-neutral-500">{project.category}</p>
          <h3 className="mt-0.5 line-clamp-2 text-base font-medium leading-snug tracking-tight sm:text-lg">{project.title}</h3>
        </div>
        <div className="flex-1 text-xs text-neutral-400">
          {project.placements.length === 0 ? (
            <p className="text-amber-200/80">Not placed anywhere on the site yet.</p>
          ) : (
            <ul className="space-y-1">
              {project.placements.map((placement) => (
                <li key={`${placement.page}-${placement.section}-${placement.slot ?? ""}`} className="truncate">
                  ↳ {describePlacement(placement)}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-white/5 pt-3">
          <Button size="sm" onClick={onEdit} className="flex-1 sm:flex-none">
            Edit
          </Button>
          <Button size="sm" onClick={onToggle} disabled={busy} className="flex-1 sm:flex-none">
            {project.status === "published" ? "Unpublish" : "Publish"}
          </Button>
          <Button size="sm" variant="subtle" onClick={onDelete} disabled={busy} aria-label={`Delete ${project.title}`} className="ml-auto !px-3 text-red-300/80 hover:!text-red-200">
            <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M4 6h12M8 6V4.5h4V6m-6.5 0 .7 9.5h7.6L14.5 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Button>
        </div>
      </div>
    </li>
  );
}

function LoadingGrid() {
  return (
    <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3" aria-label="Loading content" role="status">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="overflow-hidden rounded-2xl border border-white/10">
          <div className="aspect-[16/9] animate-pulse bg-white/[0.04]" />
          <div className="space-y-2 p-4">
            <div className="h-2.5 w-20 animate-pulse rounded bg-white/[0.06]" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-white/[0.06]" />
          </div>
        </div>
      ))}
    </div>
  );
}

function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
