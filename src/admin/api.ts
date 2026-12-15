import type { ProjectInput } from "../content/manifest";
import type { Manifest, Placement, Project, PublicationStatus } from "../content/types";

export class ApiError extends Error {
  readonly status: number;
  readonly details: string[];
  constructor(status: number, message: string, details: string[] = []) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, "Could not reach the server. Check your connection and try again.");
  }
  const isJson = (response.headers.get("content-type") ?? "").includes("application/json");
  const data = isJson ? ((await response.json()) as Record<string, unknown>) : null;
  if (!response.ok) {
    const message =
      typeof data?.error === "string"
        ? data.error
        : response.status === 404
          ? "The admin API is not available. Run the site with `npm run dev` or deploy it to Vercel."
          : `Request failed (${response.status}).`;
    const details = Array.isArray(data?.details) ? data.details.map(String) : [];
    throw new ApiError(response.status, message, details);
  }
  if (!isJson) throw new ApiError(response.status, "The admin API returned an unexpected response.");
  return data as T;
}

const post = <T>(path: string, body: unknown) => request<T>(path, { method: "POST", body: JSON.stringify(body) });

export type ManifestResponse = {
  initialized: boolean;
  manifest: Manifest | null;
  mediaBaseUrl: string;
  uploadsConfigured: boolean;
};

export type SaveResponse = {
  project: Project;
  displaced: { projectId: string; title: string; placement: Placement }[];
  warnings: string[];
};

export type BackupInfo = { key: string; uploaded: string; size: number };

export const adminApi = {
  session: () => request<{ authenticated: boolean }>("/api/auth/session"),
  login: (password: string) => post<{ authenticated: boolean }>("/api/auth/login", { password }),
  logout: () => post<{ authenticated: boolean }>("/api/auth/logout", {}),

  manifest: () => request<ManifestResponse>("/api/admin/manifest"),
  seed: () => post<{ manifest: Manifest }>("/api/admin/seed", {}),

  createProject: (input: ProjectInput) => post<SaveResponse>("/api/admin/projects", input),
  updateProject: (id: string, input: ProjectInput) =>
    request<SaveResponse>(`/api/admin/projects/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(input) }),
  deleteProject: (id: string) =>
    request<{ deleted: string; warnings: string[] }>(`/api/admin/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),
  setStatus: (id: string, status: PublicationStatus) =>
    post<{ project: Project }>(`/api/admin/projects/${encodeURIComponent(id)}/status`, { status }),
  reorder: (destination: string, orderedIds: string[]) =>
    post<{ manifest: Manifest }>("/api/admin/layout", { destination, orderedIds }),

  backups: () => request<{ backups: BackupInfo[] }>("/api/admin/backups"),
  restoreBackup: (key: string) => post<{ manifest: Manifest }>("/api/admin/backups/restore", { key }),

  createUpload: (body: { purpose: string; filename: string; contentType: string; size: number }) =>
    post<
      | { mode: "single"; key: string; url: string; headers: Record<string, string> }
      | { mode: "multipart"; key: string; uploadId: string; partSize: number }
    >("/api/admin/uploads/create", body),
  partUrls: (key: string, uploadId: string, partNumbers: number[]) =>
    post<{ urls: { partNumber: number; url: string }[] }>("/api/admin/uploads/parts", { key, uploadId, partNumbers }),
  resumeUpload: (key: string, uploadId: string) =>
    post<{ parts: { partNumber: number; etag: string; size: number }[] }>("/api/admin/uploads/resume", { key, uploadId }),
  completeUpload: (key: string, uploadId: string, parts: { partNumber: number; etag: string }[], size: number) =>
    post<{ key: string; size: number }>("/api/admin/uploads/complete", { key, uploadId, parts, size }),
  abortUpload: (key: string, uploadId: string) => post<{ aborted: boolean }>("/api/admin/uploads/abort", { key, uploadId }),
  discardUploads: (keys: string[]) => post<{ deleted: string[]; failed: string[] }>("/api/admin/uploads/discard", { keys }),
};
