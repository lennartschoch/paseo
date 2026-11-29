// FORK(oidc): first-class OIDC sign-in for direct connections. See .fork/README.md.
//
// Desktop opens the OIDC provider in the user's system browser via shell.openExternal,
// and the provider redirects back to paseo://oidc-callback/<host:port>?code=...&state=...
// which Electron receives via open-url (macOS) or second-instance / argv (Linux/Windows).

export interface OidcCallbackEventPayload {
  url: string;
}

export function parseOidcCallbackDeepLink(rawUrl: string): string | null {
  if (!URL.canParse(rawUrl)) {
    return null;
  }
  const url = new URL(rawUrl);
  if (url.protocol !== "paseo:" || url.hostname.toLowerCase() !== "oidc-callback") {
    return null;
  }
  if (url.pathname.length <= 1) {
    return null;
  }
  return url.toString();
}

export function parseOidcCallbackDeepLinkFromArgv(argv: string[]): string | null {
  for (const arg of argv) {
    const callbackUrl = parseOidcCallbackDeepLink(arg);
    if (callbackUrl) {
      return callbackUrl;
    }
  }
  return null;
}

export class OidcCallbackInbox {
  private readonly readyWindows = new Set<number>();
  private readonly pendingByWindow = new Map<number, OidcCallbackEventPayload>();

  windowLoading(webContentsId: number): void {
    this.readyWindows.delete(webContentsId);
  }

  windowReady(webContentsId: number): OidcCallbackEventPayload | null {
    this.readyWindows.add(webContentsId);
    const pending = this.pendingByWindow.get(webContentsId) ?? null;
    this.pendingByWindow.delete(webContentsId);
    return pending;
  }

  deliverOrQueue(
    webContentsId: number,
    payload: OidcCallbackEventPayload,
  ): OidcCallbackEventPayload | null {
    if (this.readyWindows.has(webContentsId)) {
      return payload;
    }
    this.pendingByWindow.set(webContentsId, payload);
    return null;
  }

  removeWindow(webContentsId: number): void {
    this.readyWindows.delete(webContentsId);
    this.pendingByWindow.delete(webContentsId);
  }
}
