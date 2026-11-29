import { type Href, useRouter } from "expo-router";
import { useEffect } from "react";
import { listenToDesktopEvent } from "@/desktop/electron/events";
import { getDesktopHost } from "@/desktop/host";
import { useStableEvent } from "@/hooks/use-stable-event";
import { completeOidcSignIn, hasPendingOidcWaiter } from "./oidc-login";

// FORK(oidc): receives paseo://oidc-callback/... links forwarded by the Electron
// main process (open-url on macOS, second-instance on Linux/Windows). See .fork/README.md.

interface OidcCallbackEventPayload {
  url?: unknown;
}

function buildOidcCallbackHref(callbackUrl: string): Href | null {
  let url: URL;
  try {
    url = new URL(callbackUrl);
  } catch {
    return null;
  }
  const endpoint = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (!endpoint) return null;
  const queryParams: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    queryParams[key] = value;
  }
  return { pathname: "/oidc-callback/[endpoint]", params: { ...queryParams, endpoint } };
}

export function OidcCallbackListener() {
  const router = useRouter();

  const handleCallback = useStableEvent((payload: OidcCallbackEventPayload | null) => {
    const callbackUrl = typeof payload?.url === "string" ? payload.url.trim() : "";
    if (!callbackUrl) return;
    if (hasPendingOidcWaiter(callbackUrl)) {
      // Finish in place so the waiting modal or settings row owns the outcome without route flicker.
      void completeOidcSignIn(callbackUrl).catch(() => undefined);
      return;
    }
    const href = buildOidcCallbackHref(callbackUrl);
    if (href) {
      router.push(href);
    }
  });

  useEffect(() => {
    const host = getDesktopHost();
    const ready = host?.oidcCallback?.ready;
    if (typeof host?.events?.on !== "function" || typeof ready !== "function") {
      return;
    }

    let disposed = false;
    let unlisten: (() => void) | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      let dispose: (() => void) | null = null;
      try {
        dispose = await listenToDesktopEvent<OidcCallbackEventPayload>(
          "oidc-callback",
          handleCallback,
        );
        if (disposed) {
          dispose();
          return;
        }
        unlisten = dispose;
        const pending = await ready();
        if (!disposed && pending) {
          handleCallback(pending);
        }
      } catch {
        dispose?.();
        if (unlisten === dispose) {
          unlisten = null;
        }
        if (!disposed) {
          retryTimer = setTimeout(() => void connect(), 1_000);
        }
      }
    };

    void connect();

    return () => {
      disposed = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
      unlisten?.();
    };
  }, [handleCallback]);

  return null;
}
