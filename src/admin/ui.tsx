import { useEffect, useRef, type ComponentPropsWithRef, type ReactNode } from "react";

/** Small UI kit for the admin dashboard, styled to match the public site. */

export { Combobox, Select, Toggle, type SelectOption } from "./Select";

type ButtonVariant = "primary" | "ghost" | "danger" | "subtle";

const buttonStyles: Record<ButtonVariant, string> = {
  primary: "bg-white text-black font-semibold hover:bg-neutral-200 disabled:bg-neutral-700 disabled:text-neutral-400",
  ghost:
    "border border-white/15 bg-white/[0.03] text-neutral-200 hover:border-white/40 hover:bg-white/10 disabled:opacity-40",
  danger: "border border-red-500/40 bg-red-500/10 text-red-200 hover:bg-red-500/20 disabled:opacity-40",
  subtle: "text-neutral-400 hover:bg-white/[0.06] hover:text-white disabled:opacity-40",
};

export function Button({
  variant = "ghost",
  size = "md",
  className = "",
  type = "button",
  ...props
}: ComponentPropsWithRef<"button"> & { variant?: ButtonVariant; size?: "sm" | "md" }) {
  return (
    <button
      type={type}
      className={`inline-flex shrink-0 select-none items-center justify-center gap-2 rounded-full uppercase tracking-widest transition-[background-color,border-color,color,transform] duration-200 cursor-pointer active:scale-[0.97] disabled:cursor-not-allowed disabled:active:scale-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
        size === "sm" ? "min-h-9 px-3.5 text-[10px]" : "min-h-11 px-5 text-xs sm:min-h-10"
      } ${buttonStyles[variant]} ${className}`}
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
      {hint && !error && <p className="text-xs leading-relaxed text-neutral-500">{hint}</p>}
      {error && <p className="text-xs text-red-300">{error}</p>}
    </div>
  );
}

/** 16px text on phones so iOS Safari does not zoom into focused fields. */
export const inputClass =
  "w-full min-h-11 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-base text-white placeholder:text-neutral-600 transition-colors hover:border-white/20 focus:border-white/40 focus:bg-white/[0.05] focus:outline-none sm:text-sm";

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "live" | "draft"; children: ReactNode }) {
  const tones = {
    neutral: "border-white/15 bg-black/40 text-neutral-300",
    live: "border-emerald-400/40 bg-emerald-950/60 text-emerald-200",
    draft: "border-amber-400/40 bg-amber-950/60 text-amber-200",
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] uppercase tracking-widest backdrop-blur ${tones[tone]}`}>
      {tone !== "neutral" && <span className={`h-1.5 w-1.5 rounded-full ${tone === "live" ? "bg-emerald-400" : "bg-amber-400"}`} />}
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
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm animate-[admin-pop_160ms_ease-out] ${tones[tone]}`}
    >
      <div className="min-w-0 space-y-1 break-words">{children}</div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="-mr-2 -mt-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full opacity-70 hover:bg-white/10 hover:opacity-100"
        >
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M5 5l10 10M15 5 5 15" strokeLinecap="round" />
          </svg>
        </button>
      )}
    </div>
  );
}

/** In-page confirmation dialog (no blocking browser dialogs). A bottom sheet on phones. */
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
    <div
      className="fixed inset-0 z-[110] flex items-end justify-center bg-black/80 backdrop-blur-md animate-[admin-fade_150ms_ease-out] sm:items-center sm:px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full rounded-t-3xl border border-white/10 bg-neutral-950 p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl animate-[admin-sheet_220ms_cubic-bezier(0.2,0.8,0.2,1)] sm:max-w-md sm:rounded-2xl sm:pb-6 sm:animate-[admin-pop_160ms_ease-out]">
        <div className="mx-auto -mt-2 mb-4 h-1 w-10 rounded-full bg-white/20 sm:hidden" aria-hidden="true" />
        <h2 id="confirm-title" className="text-lg font-medium tracking-tight">
          {title}
        </h2>
        <div className="mt-3 text-sm leading-relaxed text-neutral-400">{body}</div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">
          <Button ref={cancelRef} onClick={onCancel} disabled={busy} className="w-full sm:w-auto">
            Cancel
          </Button>
          <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} disabled={busy} className="w-full sm:w-auto">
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
    <div className="space-y-1.5">
      <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="h-full rounded-full bg-white transition-[width] duration-200" style={{ width: `${percent}%` }} />
      </div>
      <p className="truncate text-[11px] tabular-nums text-neutral-500">
        {label ? `${label} · ` : ""}
        {percent}%
      </p>
    </div>
  );
}

/** Section heading used inside the editor and views. */
export function SectionHeading({ step, title, description }: { step?: string; title: string; description?: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      {step && (
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/15 text-[10px] tabular-nums text-neutral-300">
          {step}
        </span>
      )}
      <div>
        <h3 className="text-sm uppercase tracking-widest text-neutral-200">{title}</h3>
        {description && <p className="mt-1 text-xs leading-relaxed text-neutral-500">{description}</p>}
      </div>
    </div>
  );
}
