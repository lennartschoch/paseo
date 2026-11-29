import { listenToDesktopEvent } from "@/desktop/electron/events";
import { getDesktopHost } from "@/desktop/host";
import { openExternalUrl } from "@/utils/open-external-url";
import type { OidcAuthorizationOutcome, OpenOidcAuthorizationInput } from "./oidc-authorize-types";
import { oidcRedirectPathSegment } from "./oidc-http";

// FORK(oidc): Electron desktop. Opens the provider in the user's system browser
// via shell.openExternal, and receives paseo://oidc-callback/<daemon> back via
// open-url (macOS) or second-instance (Linux/Windows). See .fork/README.md.

const RETURN_GRACE_MS = 2_500;

interface OidcCallbackEventPayload {
  url?: unknown;
}

export function resolveOidcRedirectUri(endpoint: string): string {
  return `paseo://oidc-callback/${oidcRedirectPathSegment(endpoint)}`;
}

export async function openOidcAuthorization(
  input: OpenOidcAuthorizationInput,
): Promise<OidcAuthorizationOutcome> {
  let leftApp = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unlisten: (() => void) | null = null;

  function cleanup(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    window.removeEventListener("blur", handleBlur);
    window.removeEventListener("focus", handleFocus);
    unlisten?.();
    unlisten = null;
  }

  function handleBlur(): void {
    leftApp = true;
  }

  function handleFocus(): void {
    if (!leftApp) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      cleanup();
      input.onReturnWithoutCallback();
    }, RETURN_GRACE_MS);
  }

  window.addEventListener("blur", handleBlur);
  window.addEventListener("focus", handleFocus);

  if (typeof getDesktopHost()?.events?.on === "function") {
    unlisten = await listenToDesktopEvent<OidcCallbackEventPayload>("oidc-callback", (payload) => {
      const callbackUrl = typeof payload?.url === "string" ? payload.url : "";
      if (callbackUrl.split(/[?#]/)[0] !== input.redirectUri) return;
      cleanup();
    });
  }

  try {
    await openExternalUrl(input.url);
  } catch (error) {
    cleanup();
    throw error;
  }

  return { status: "waiting" };
}
