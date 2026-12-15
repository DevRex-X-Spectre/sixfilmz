import { useCallback, useEffect, useState } from "react";
import { ApiError, adminApi } from "./api";
import { Dashboard } from "./Dashboard";
import { LoginScreen } from "./LoginScreen";

type SessionState = "checking" | "signed-out" | "signed-in" | "unavailable";

export default function AdminApp() {
  const [session, setSession] = useState<SessionState>("checking");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Admin · SIX STUDIO";
    let cancelled = false;
    adminApi
      .session()
      .then((result) => {
        if (!cancelled) setSession(result.authenticated ? "signed-in" : "signed-out");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setProblem(error instanceof ApiError ? error.message : "Could not reach the admin API.");
        setSession("unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSignOut = useCallback(async () => {
    await adminApi.logout().catch(() => undefined);
    setSession("signed-out");
  }, []);

  const handleExpired = useCallback(() => setSession("signed-out"), []);

  return (
    <div className="min-h-screen bg-black text-white selection:bg-white selection:text-black">
      {session === "checking" && <div className="flex min-h-screen items-center justify-center text-xs uppercase tracking-[0.3em] text-neutral-500">Loading</div>}
      {session === "unavailable" && (
        <div className="flex min-h-screen items-center justify-center px-6">
          <div className="max-w-md text-center">
            <p className="text-sm uppercase tracking-[0.3em] text-neutral-500">Admin unavailable</p>
            <p className="mt-4 text-neutral-300">{problem}</p>
          </div>
        </div>
      )}
      {session === "signed-out" && <LoginScreen onSignedIn={() => setSession("signed-in")} />}
      {session === "signed-in" && <Dashboard onSignOut={handleSignOut} onSessionExpired={handleExpired} />}
    </div>
  );
}
