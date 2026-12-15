import { useEffect, useRef, type ComponentPropsWithRef, type ReactNode } from "react";

/** Small UI kit for the admin dashboard, styled to match the public site. */

type ButtonVariant = "primary" | "ghost" | "danger";

const buttonStyles: Record<ButtonVariant, string> = {
  primary: "bg-white text-black hover:bg-neutral-200 disabled:bg-neutral-600 disabled:text-neutral-300",
  ghost:
    "border border-white/15 bg-white/[0.03] text-neutral-200 hover:border-white/40 hover:bg-white/10 disabled:opacity-40",
  danger: "border border-red-500/40 bg-red-500/10 text-red-200 hover:bg-red-500/20 disabled:opacity-40",
};

export function Button({
  variant = "ghost",
  className = "",
  type = "button",
  ...props
}: ComponentPropsWithRef<"button"> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-xs uppercase tracking-widest transition-colors duration-200 cursor-pointer disabled:cursor-not-allowed ${buttonStyles[variant]} ${className}`}
      {...props}
    />
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="space-y-2">
      <label htmlFor={htmlFor} className="block text-[11px] uppercase tracking-[0.2em] text-neutral-400">
        {label}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-neutral-500">{hint}</p>}
      {error && <p className="text-xs text-red-300">{error}</p>}
    </div>
  );
}

export const inputClass =
  "w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-neutral-600 focus:border-white/40 focus:outline-none";

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "live" | "draft"; children: ReactNode }) {
  const tones = {
    neutral: "border-white/15 text-neutral-300",
    live: "border-emerald-400/40 bg-emerald-400/10 text-emerald-200",
    draft: "border-amber-400/40 bg-amber-400/10 text-amber-200",
  };
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] uppercase tracking-widest ${tones[tone]}`}>
      {children}
    </span>
  );
}

export type NoticeTone = "info" | "success" | "error" | "warning";

export function Notice({ tone, children, onDismiss }: { tone: NoticeTone; children: ReactNode; onDismiss?: () => void }) {
  const tones: Record<NoticeTone, string> = {
    info: "border-white/15 bg-white/[0.04] text-neutral-200",
    success: "border-emerald-400/30 bg-emerald-400/10 text-emerald-100",
    error: "border-red-400/40 bg-red-500/10 text-red-100",
    warning: "border-amber-400/40 bg-amber-400/10 text-amber-100",
  };
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex items-start justify-between gap-4 rounded-xl border px-4 py-3 text-sm ${tones[tone]}`}>
      <div className="space-y-1">{children}</div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="text-xs uppercase tracking-widest opacity-70 hover:opacity-100">
          Dismiss
        </button>
      )}
    </div>
  );
}

/** In-page confirmation dialog (no blocking browser dialogs). */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (open) cancelRef.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 px-4 backdrop-blur-md" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-neutral-950 p-6 shadow-2xl">
        <h2 id="confirm-title" className="text-lg font-medium tracking-tight">
          {title}
        </h2>
        <div className="mt-3 text-sm leading-relaxed text-neutral-400">{body}</div>
        <div className="mt-6 flex justify-end gap-3">
          <Button ref={cancelRef} onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} disabled={busy}>
            {busy ? "Working…" : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const percent = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="space-y-1">
      <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="h-full rounded-full bg-white transition-[width] duration-200" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-[11px] tabular-nums text-neutral-500">
        {label ? `${label} · ` : ""}
        {percent}%
      </p>
    </div>
  );
}
