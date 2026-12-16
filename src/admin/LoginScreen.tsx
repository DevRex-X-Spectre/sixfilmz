import { useState, type FormEvent } from "react";
import { ApiError, adminApi } from "./api";
import { Button, Notice, inputClass } from "./ui";

export function LoginScreen({ onSignedIn }: { onSignedIn: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password) return;
    setBusy(true);
    setError(null);
    try {
      await adminApi.login(password);
      setPassword("");
      onSignedIn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign in failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden px-5 py-[max(2rem,env(safe-area-inset-top))]">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-96 w-[40rem] -translate-x-1/2 rounded-full bg-white/[0.06] blur-3xl" aria-hidden="true" />
      <form onSubmit={submit} className="relative w-full max-w-sm space-y-6 rounded-3xl border border-white/10 bg-neutral-950/80 p-6 shadow-2xl backdrop-blur-xl animate-[admin-pop_200ms_ease-out] sm:p-8">
        <div>
          <p className="text-[11px] uppercase tracking-[0.3em] text-neutral-500">SIX STUDIO</p>
          <h1 className="mt-2 text-3xl font-light tracking-tight">Content studio</h1>
          <p className="mt-2 text-sm text-neutral-400">Sign in to manage the portfolio.</p>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="space-y-2">
          <label htmlFor="admin-password" className="block text-[11px] uppercase tracking-[0.2em] text-neutral-400">
            Password
          </label>
          <input
            id="admin-password"
            type="password"
            autoComplete="current-password"
            className={inputClass}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoFocus
          />
        </div>
        <Button type="submit" variant="primary" className="w-full" disabled={busy || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </main>
  );
}
