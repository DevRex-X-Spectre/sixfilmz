import { useCallback, useEffect, useState } from "react";
import { adminApi, type BackupInfo } from "./api";
import { Button, ConfirmDialog, type NoticeTone } from "./ui";

type Props = {
  onRestored: () => Promise<void>;
  onError: (error: unknown, fallback: string) => void;
  onFlash: (flash: { tone: NoticeTone; message: string }) => void;
};

/** Every content change keeps a copy of the previous manifest; any of them can be restored. */
export function BackupsView({ onRestored, onError, onFlash }: Props) {
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [pending, setPending] = useState<BackupInfo | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setBackups((await adminApi.backups()).backups);
    } catch (error) {
      onError(error, "Could not load backups.");
      setBackups([]);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const restore = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await adminApi.restoreBackup(pending.key);
      onFlash({ tone: "success", message: "Backup restored. The previous state was backed up too, so this can be undone." });
      setPending(null);
      await Promise.all([onRestored(), load()]);
    } catch (error) {
      setPending(null);
      onError(error, "Restore failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-6 space-y-4 sm:mt-8">
      <p className="max-w-3xl text-sm leading-relaxed text-neutral-400">
        A copy of the content list is saved before every change (the newest 50 are kept). Restoring brings back titles,
        placements and publish states. Media files deleted since then cannot be brought back.
      </p>
      {backups === null ? (
        <div className="divide-y divide-white/10 rounded-2xl border border-white/10" role="status" aria-label="Loading backups">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="flex items-center justify-between px-4 py-4">
              <div className="space-y-2">
                <div className="h-3 w-40 animate-pulse rounded bg-white/[0.06]" />
                <div className="h-2.5 w-16 animate-pulse rounded bg-white/[0.04]" />
              </div>
              <div className="h-9 w-20 animate-pulse rounded-full bg-white/[0.04]" />
            </div>
          ))}
        </div>
      ) : backups.length === 0 ? (
        <p className="rounded-3xl border border-dashed border-white/10 px-6 py-16 text-center text-sm text-neutral-500">No backups yet. One is created with the next change.</p>
      ) : (
        <ul className="divide-y divide-white/10 rounded-2xl border border-white/10">
          {backups.map((backup, index) => (
            <li key={backup.key} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm">
                  {new Date(backup.uploaded).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                </p>
                <p className="text-xs text-neutral-500">
                  {index === 0 ? "Most recent · " : ""}
                  {Math.max(1, Math.round(backup.size / 1024))} KB
                </p>
              </div>
              <Button size="sm" onClick={() => setPending(backup)}>
                Restore
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(pending)}
        title="Restore this backup?"
        body={`The site content will return to how it was on ${pending ? new Date(pending.uploaded).toLocaleString() : ""}.`}
        confirmLabel="Restore"
        busy={busy}
        onConfirm={() => void restore()}
        onCancel={() => setPending(null)}
      />
    </section>
  );
}
