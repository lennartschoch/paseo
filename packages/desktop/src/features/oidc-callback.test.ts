import { describe, expect, it } from "vitest";
import {
  OidcCallbackInbox,
  parseOidcCallbackDeepLink,
  parseOidcCallbackDeepLinkFromArgv,
} from "./oidc-callback.js";

describe("desktop OIDC callback routing", () => {
  it("parses valid paseo://oidc-callback deep links", () => {
    const callbackUrl = "paseo://oidc-callback/paseo.example.com:443?code=abc123&state=state-xyz";
    expect(parseOidcCallbackDeepLink(callbackUrl)).toBe(callbackUrl);

    const ipv6CallbackUrl = "paseo://oidc-callback/%5B::1%5D:6767?code=abc123&state=state-xyz";
    expect(parseOidcCallbackDeepLink(ipv6CallbackUrl)).toBe(ipv6CallbackUrl);
  });

  it("ignores non-OIDC links and malformed URLs", () => {
    expect(parseOidcCallbackDeepLink("paseo://h/server-1/agent/agent-2")).toBeNull();
    expect(parseOidcCallbackDeepLink("paseo://oidc-callback")).toBeNull();
    expect(parseOidcCallbackDeepLink("paseo://oidc-callback/")).toBeNull();
    expect(
      parseOidcCallbackDeepLink("https://paseo.example.com/oidc-callback/host:443"),
    ).toBeNull();
    expect(parseOidcCallbackDeepLink("not a url")).toBeNull();
  });

  it("finds an OIDC callback deep link among Electron launch arguments", () => {
    const callbackUrl = "paseo://oidc-callback/localhost:6767?code=abc&state=123";
    expect(
      parseOidcCallbackDeepLinkFromArgv([
        "/Applications/Paseo.app/Contents/MacOS/Paseo",
        "--no-sandbox",
        callbackUrl,
      ]),
    ).toBe(callbackUrl);

    expect(
      parseOidcCallbackDeepLinkFromArgv([
        "/Applications/Paseo.app/Contents/MacOS/Paseo",
        "paseo://h/server-1/agent/agent-2",
      ]),
    ).toBeNull();
  });

  it("holds callbacks until the renderer is ready and delivers directly afterward", () => {
    const inbox = new OidcCallbackInbox();
    const payload = { url: "paseo://oidc-callback/localhost:6767?code=abc&state=123" };

    expect(inbox.deliverOrQueue(7, payload)).toBeNull();
    expect(inbox.windowReady(7)).toEqual(payload);
    expect(inbox.windowReady(7)).toBeNull();
    expect(inbox.deliverOrQueue(7, payload)).toEqual(payload);

    inbox.windowLoading(7);
    expect(inbox.deliverOrQueue(7, payload)).toBeNull();
    inbox.removeWindow(7);
    expect(inbox.windowReady(7)).toBeNull();
  });
});
