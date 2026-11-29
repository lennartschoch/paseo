import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listeners = new Map<string, Set<(payload: unknown) => void>>();
const windowListeners = new Map<string, Set<() => void>>();
const openExternalUrlMock = vi.fn(async (_url: string) => {});

vi.mock("@/desktop/host", () => ({
  getDesktopHost: () => ({
    events: {
      on: (event: string, handler: (payload: unknown) => void) => {
        let set = listeners.get(event);
        if (!set) {
          set = new Set();
          listeners.set(event, set);
        }
        set.add(handler);
        return () => {
          set?.delete(handler);
        };
      },
    },
  }),
}));

vi.mock("@/utils/open-external-url", () => ({
  openExternalUrl: (url: string) => openExternalUrlMock(url),
}));

import { openOidcAuthorization, resolveOidcRedirectUri } from "./oidc-authorize.electron";

describe("Electron OIDC authorization", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    listeners.clear();
    windowListeners.clear();
    openExternalUrlMock.mockReset();
    openExternalUrlMock.mockResolvedValue(undefined);
    (globalThis as { window?: unknown }).window = {
      addEventListener: (event: string, handler: () => void) => {
        let set = windowListeners.get(event);
        if (!set) {
          set = new Set();
          windowListeners.set(event, set);
        }
        set.add(handler);
      },
      removeEventListener: (event: string, handler: () => void) => {
        windowListeners.get(event)?.delete(handler);
      },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as { window?: unknown }).window;
  });

  it("opens the authorization URL in the system browser and waits for the deep link", async () => {
    const onReturnWithoutCallback = vi.fn();
    const redirectUri = resolveOidcRedirectUri("paseo.example.com:443");
    const outcome = await openOidcAuthorization({
      url: "https://auth.example.com/authorize?state=abc",
      redirectUri,
      onReturnWithoutCallback,
    });

    expect(redirectUri).toBe("paseo://oidc-callback/paseo.example.com:443");
    expect(outcome).toEqual({ status: "waiting" });
    expect(openExternalUrlMock).toHaveBeenCalledWith(
      "https://auth.example.com/authorize?state=abc",
    );
  });

  it("reports abandoned sign-in when focus returns without a callback", async () => {
    const onReturnWithoutCallback = vi.fn();
    await openOidcAuthorization({
      url: "https://auth.example.com/authorize?state=abc",
      redirectUri: "paseo://oidc-callback/paseo.example.com:443",
      onReturnWithoutCallback,
    });

    for (const fn of windowListeners.get("blur") ?? []) fn();
    for (const fn of windowListeners.get("focus") ?? []) fn();
    vi.advanceTimersByTime(2_500);

    expect(onReturnWithoutCallback).toHaveBeenCalledTimes(1);
  });

  it("cancels abandonment when the matching oidc-callback event arrives", async () => {
    const onReturnWithoutCallback = vi.fn();
    await openOidcAuthorization({
      url: "https://auth.example.com/authorize?state=abc",
      redirectUri: "paseo://oidc-callback/paseo.example.com:443",
      onReturnWithoutCallback,
    });

    for (const fn of windowListeners.get("blur") ?? []) fn();
    for (const fn of windowListeners.get("focus") ?? []) fn();
    for (const fn of listeners.get("oidc-callback") ?? []) {
      fn({ url: "paseo://oidc-callback/paseo.example.com:443?code=123&state=abc" });
    }
    vi.advanceTimersByTime(5_000);

    expect(onReturnWithoutCallback).not.toHaveBeenCalled();
  });

  it("cleans up listeners if opening the external browser fails", async () => {
    openExternalUrlMock.mockRejectedValueOnce(new Error("xdg-open failed"));
    const onReturnWithoutCallback = vi.fn();

    await expect(
      openOidcAuthorization({
        url: "https://auth.example.com/authorize?state=abc",
        redirectUri: "paseo://oidc-callback/paseo.example.com:443",
        onReturnWithoutCallback,
      }),
    ).rejects.toThrow("xdg-open failed");

    expect(windowListeners.get("blur")?.size ?? 0).toBe(0);
    expect(windowListeners.get("focus")?.size ?? 0).toBe(0);
    expect(listeners.get("oidc-callback")?.size ?? 0).toBe(0);
  });
});
