import { useCallback, useEffect, useMemo, useState } from "react";
import { describePlacement } from "../content/destinations";
import { resolveMediaUrl } from "../content/site";
import type { Manifest, Project } from "../content/types";
import { ApiError, adminApi } from "./api";
import { BackupsView } from "./BackupsView";
import { LayoutView } from "./LayoutView";
import { ProjectEditor } from "./ProjectEditor";
import { Badge, Button, ConfirmDialog, Notice, inputClass, type NoticeTone } from "./ui";

type Tab = "projects" | "layout" | "backups";
type Flash = { tone: NoticeTone; message: string; details?: string[] };
type EditorState = { mode: "new" } | { mode: "edit"; project: Project } | null;

export type DashboardData = {
  manifest: Manifest | null;
  mediaBaseUrl: string;
  uploadsConfigured: boolean;
};

export function Dashboard({ onSignOut, onSessionExpired }: { onSignOut: () => void; onSessionExpired: () => void }) {
  const [tab, setTab] = useState<Tab>("projects");
  const [data, setData] = useState<DashboardData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [editor, setEditor] = useState<EditorState>(null);
  const [pendingDelete, setPendingDelete] = useState<Project | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "published" | "draft">("all");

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

  const projects = useMemo(() => data?.manifest?.projects ?? [], [data]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return [...projects]
      .filter((project) => statusFilter === "all" || project.status === statusFilter)
      .filter(
        (project) =>
          !needle ||
          [project.title, project.category, ...project.tags].some((value) => value.toLowerCase().includes(needle)),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [projects, query, statusFilter]);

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

  const tabs: { id: Tab; label: string }[] = [
    { id: "projects", label: "Projects" },
    { id: "layout", label: "Site layout" },
    { id: "backups", label: "Backups" },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 pb-24 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 py-6">
        <div>
          <p className="text-[11px] uppercase tracking-[0.3em] text-neutral-500">SIX STUDIO</p>
          <h1 className="text-2xl font-light tracking-tight">Content studio</h1>
        </div>
        <div className="flex items-center gap-3">
          <a href="/" target="_blank" rel="noreferrer" className="text-xs uppercase tracking-widest text-neutral-400 hover:text-white">
            View site ↗
          </a>
          <Button onClick={onSignOut}>Sign out</Button>
        </div>
      </header>

      <nav className="mt-6 flex flex-wrap gap-2" aria-label="Admin sections">
        {tabs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setTab(entry.id)}
            aria-current={tab === entry.id ? "page" : undefined}
            className={`rounded-full px-5 py-2 text-xs uppercase tracking-widest transition-colors ${
              tab === entry.id
                ? "bg-white text-black font-semibold"
                : "border border-white/10 bg-white/[0.02] text-neutral-400 hover:border-white/25 hover:text-white"
            }`}
          >
            {entry.label}
          </button>
        ))}
      </nav>

      <div className="mt-6 space-y-3">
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
            <Button className="mt-2" onClick={() => void load()}>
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

      {!data && !loadError && <p className="mt-16 text-center text-xs uppercase tracking-[0.3em] text-neutral-500">Loading content</p>}

      {data && !data.manifest && (
        <section className="mt-8 rounded-2xl border border-white/10 bg-white/[0.02] p-6 sm:p-8">
          <h2 className="text-xl font-light tracking-tight">Content is not managed in R2 yet</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-neutral-400">
            The live site is currently showing its built-in portfolio. Import it to start managing every photo and video from
            here; the site will look exactly the same afterwards. Alternatively, add your first project to start from an
            empty portfolio.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button variant="primary" onClick={() => void importSeed()} disabled={busy}>
              {busy ? "Importing…" : "Import current portfolio"}
            </Button>
            <Button onClick={() => setEditor({ mode: "new" })}>Start empty</Button>
          </div>
        </section>
      )}

      {data?.manifest && tab === "projects" && (
        <section className="mt-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap gap-3">
              <input
                type="search"
                placeholder="Search title, category or tag"
                aria-label="Search projects"
                className={`${inputClass} w-64`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <select
                aria-label="Filter by status"
                className={`${inputClass} w-40`}
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}
              >
                <option value="all">All statuses</option>
                <option value="published">Published</option>
                <option value="draft">Drafts</option>
              </select>
            </div>
            <Button variant="primary" onClick={() => setEditor({ mode: "new" })}>
              + New project
            </Button>
          </div>

          {visible.length === 0 ? (
            <p className="py-24 text-center text-neutral-500">
              {projects.length === 0 ? "No projects yet. Add your first photo or video." : "No projects match these filters."}
            </p>
          ) : (
            <ul className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {visible.map((project) => {
                const cover = resolveMediaUrl(project.thumbnail ?? (project.kind === "photo" ? project.media : undefined), data.mediaBaseUrl);
                return (
                  <li key={project.id} className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.02]">
                    <div className="relative aspect-[16/9] bg-neutral-950">
                      {cover && <img src={cover} alt="" className="h-full w-full object-cover" loading="lazy" />}
                      <div className="absolute left-3 top-3 flex gap-2">
                        <Badge tone={project.status === "published" ? "live" : "draft"}>
                          {project.status === "published" ? "Live" : "Draft"}
                        </Badge>
                        <Badge>{project.kind}</Badge>
                      </div>
                    </div>
                    <div className="space-y-3 p-4">
                      <div>
                        <p className="text-[10px] uppercase tracking-[0.2em] text-neutral-500">{project.category}</p>
                        <h3 className="text-lg font-medium tracking-tight">{project.title}</h3>
                      </div>
                      <div className="text-xs text-neutral-400">
                        {project.placements.length === 0 ? (
                          <p className="text-amber-200/80">Not placed anywhere on the site yet.</p>
                        ) : (
                          <ul className="space-y-1">
                            {project.placements.map((placement) => (
                              <li key={`${placement.page}-${placement.section}-${placement.slot ?? ""}`}>↳ {describePlacement(placement)}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button onClick={() => setEditor({ mode: "edit", project })}>Edit</Button>
                        <Button onClick={() => void toggleStatus(project)} disabled={busy}>
                          {project.status === "published" ? "Unpublish" : "Publish"}
                        </Button>
                        <Button variant="danger" onClick={() => setPendingDelete(project)} disabled={busy}>
                          Delete
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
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
