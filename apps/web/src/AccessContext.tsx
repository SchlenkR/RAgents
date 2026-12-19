import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ComponentType, type PropsWithChildren } from "react";
import { createAccessContext, unrestrictedAccess, type AccessContext as UserAccess, type AccessSnapshot } from "../../../packages/ragents/src/access";
import { accessSnapshotFrom, observeAccessExpiry } from "@ragents/rpc-client/access-session";
import { errorFrom } from "./lib/http";
import { ToolbarCopy, ToolbarItem, ToolbarLabel, ToolbarText } from "./Toolbar";
import { Button, Card, cn, Input } from "./ui";

const screenClasses = "grid min-h-[var(--ragents-viewport-height,100dvh)] place-items-center p-6";
const cardWidthClasses = "w-[min(100%,380px)]";
const cardClasses = "gap-0 bg-popover p-8 shadow-none max-sm:p-6";
const fieldClasses = "mb-4 grid gap-2 text-base font-semibold";

interface AccessValue extends UserAccess {
  logout: () => Promise<void>;
  /** Stopping the run needs runs.write but not operating it; set only below a run its viewer may not operate. */
  canStopRun?: boolean;
}

export const AccessContext = createContext<AccessValue>({ ...unrestrictedAccess, logout: async () => {} });

/** Whether the viewer may stop the run: with runs.write, unless a share for viewing excludes it. */
export const canStopRun = (access: AccessValue): boolean => access.canStopRun ?? access.can("runs.write");
export const useAccess = () => useContext(AccessContext);

/** Below a run the viewer only watches, the interface behaves as without runs.write; the server refuses operating anyway. */
export function RunAccessScope({ operable, stoppable, children }: PropsWithChildren<{ operable: boolean; stoppable: boolean }>) {
  const access = useAccess();
  const scoped = useMemo<AccessValue>(() => operable ? access
    : { ...access, can: (right) => right !== "runs.write" && access.can(right), canStopRun: stoppable && canStopRun(access) }, [access, operable, stoppable]);
  return <AccessContext.Provider value={scoped}>{children}</AccessContext.Provider>;
}

/** The full-page card for sign-in and startup errors, also used by the entry point in main.tsx. */
export function AccessScreen({ children }: PropsWithChildren) {
  return <main className={screenClasses}><Card className={cn(cardWidthClasses, cardClasses)}>{children}</Card></main>;
}

export interface LoginProps {
  onLogin: (snapshot: AccessSnapshot) => void;
}

/** Login replaces the sign-in form when a host handles sign-in itself (VS Code extension). */
export function AccessGate({ children, Login: LoginComponent = Login }: PropsWithChildren<{ Login?: ComponentType<LoginProps> }>) {
  const [snapshot, setSnapshot] = useState<AccessSnapshot>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const original = window.fetch;
    window.fetch = observeAccessExpiry(original.bind(window), window.location.origin, () => {
      setSnapshot((current) => current?.enabled ? { enabled: true, user: null } : current);
    });
    setError(undefined);
    void fetch("/api/access", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw await errorFrom(response, "Could not load the sign-in state.");
      const next = accessSnapshotFrom(await response.json());
      if (!controller.signal.aborted) setSnapshot(next);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => { controller.abort(); window.fetch = original; };
  }, [retry]);
  useEffect(() => {
    if (!snapshot?.enabled) return;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      void fetch("/api/access", { cache: "no-store" }).then(async (response) => {
        if (!response.ok) return;
        const next = accessSnapshotFrom(await response.json());
        setSnapshot((current) => current?.user?.id === next.user?.id ? current : next);
      }).catch(() => undefined);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [snapshot?.enabled]);
  const logout = useCallback(async () => {
    const response = await fetch("/api/access/logout", { method: "POST" });
    if (!response.ok) throw await errorFrom(response, "Sign-out failed.");
    setSnapshot({ enabled: true, user: null });
  }, []);
  const access = useMemo(() => ({ ...createAccessContext(snapshot ?? { enabled: true, user: null }), logout }), [snapshot, logout]);
  if (!snapshot) return <AccessScreen>
    <h1 className="my-3 text-xl">RAgents</h1>
    {error ? <><p className="mb-6" role="alert">{error}</p><Button variant="outline" onClick={() => setRetry((value) => value + 1)}>Reload</Button></>
      : <p className="mb-6" role="status">Checking sign-in ...</p>}
  </AccessScreen>;
  return <AccessContext.Provider value={access}>
    {snapshot.enabled && !snapshot.user ? <LoginComponent onLogin={setSnapshot} /> : children}
  </AccessContext.Provider>;
}

function Login({ onLogin }: LoginProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  return <main className={screenClasses}><form action="/api/access/login" method="post" className={cardWidthClasses} onSubmit={(event) => {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setPending(true);
    setError(undefined);
    void fetch(form.action, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: String(fields.get("username")).trim(), password: fields.get("password") }),
    }).then(async (response) => {
      if (!response.ok) throw await errorFrom(response, "Sign-in failed.");
      const next = accessSnapshotFrom(await response.json());
      if (next.enabled && !next.user) throw new Error("The server did not confirm the sign-in.");
      // Signal the page change while password managers can still read the submitted form.
      window.history.replaceState(window.history.state, "", window.location.href);
      onLogin(next);
    }).catch((cause: unknown) => {
      const password = form.elements.namedItem("password");
      if (password instanceof HTMLInputElement) password.value = "";
      setError(cause instanceof Error ? cause.message : String(cause));
    }).finally(() => setPending(false));
  }}><Card className={cardClasses}>
    <span className="text-base font-semibold text-muted-foreground">RAgents</span>
    <h1 className="my-3 text-xl">Sign in</h1>
    <p className="mb-6 text-muted-foreground">Sign in with your user account for this workshop.</p>
    <label className={fieldClasses} htmlFor="username">User<Input autoComplete="username" autoCapitalize="none" autoFocus id="username" name="username" required spellCheck={false} type="text" /></label>
    <label className={fieldClasses} htmlFor="password">Password<Input autoComplete="current-password" id="password" name="password" required type="password" /></label>
    {error && <p className="mb-6 text-destructive" role="alert">{error}</p>}
    <Button className="w-full" disabled={pending} type="submit">{pending ? "Signing in ..." : "Sign in"}</Button>
  </Card></form></main>;
}

export function UserMenu() {
  const access = useAccess();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  if (!access.enabled || !access.user) return null;
  return <div className="flex flex-none items-stretch text-base">
    <ToolbarItem as="button" aria-label={`Sign out ${access.user.label}`} className="max-w-[160px] max-sm:max-w-[100px]" disabled={pending} aria-description={access.user.id} type="button" onClick={() => {
      setPending(true); setError(undefined);
      void access.logout().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setPending(false));
    }}><ToolbarCopy><ToolbarLabel className="normal-case [overflow-wrap:anywhere]">{access.user.label}</ToolbarLabel><ToolbarText>Sign out</ToolbarText></ToolbarCopy></ToolbarItem>
    {error && <ToolbarItem className="text-destructive" role="alert">{error}</ToolbarItem>}
  </div>;
}
