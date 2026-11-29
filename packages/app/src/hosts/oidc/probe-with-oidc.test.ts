import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OidcDescriptor } from "./oidc-http";
import type { PreparedOidcSignInFlow } from "./oidc-login";

const fetchOidcDescriptorMock = vi.fn<() => Promise<OidcDescriptor | null>>();
const prepareOidcSignInMock = vi.fn();
const launchPreparedOidcSignInMock = vi.fn();
const discardPreparedOidcSignInMock = vi.fn();
const confirmOidcSignInMock = vi.fn();

vi.mock("@/utils/test-daemon-connection", () => ({
  getConnectionAuthFailureReason: (error: unknown) =>
    error instanceof Error && error.message === "password_required" ? "password_required" : null,
}));

vi.mock("./oidc-http", () => ({
  fetchOidcDescriptor: (...args: unknown[]) => fetchOidcDescriptorMock(...(args as [])),
}));

vi.mock("./oidc-login", () => ({
  prepareOidcSignIn: (...args: unknown[]) => prepareOidcSignInMock(...args),
  launchPreparedOidcSignIn: (...args: unknown[]) => launchPreparedOidcSignInMock(...args),
  discardPreparedOidcSignIn: (...args: unknown[]) => discardPreparedOidcSignInMock(...args),
}));

vi.mock("./oidc-confirm-dialog", () => ({
  confirmOidcSignIn: (...args: unknown[]) => confirmOidcSignInMock(...args),
}));

import { OidcSignInAbortedError, probeWithOidcSignIn } from "./probe-with-oidc";

const DESCRIPTOR: OidcDescriptor = {
  enabled: true,
  issuer: "https://auth.example.com",
  clientId: "paseo-workstation",
  authorizationEndpoint: "https://auth.example.com/api/oidc/authorization",
  scopes: ["openid", "profile", "email", "offline_access"],
};

const PREPARED: PreparedOidcSignInFlow = {
  status: "ready",
  state: "state-123",
  authorizationUrl:
    "https://auth.example.com/api/oidc/authorization?client_id=paseo-workstation&state=state-123",
  redirectUri: "paseo://oidc-callback/paseo.example.com:443",
  descriptor: DESCRIPTOR,
};

describe("probeWithOidcSignIn", () => {
  beforeEach(() => {
    fetchOidcDescriptorMock.mockResolvedValue(DESCRIPTOR);
    prepareOidcSignInMock.mockResolvedValue(PREPARED);
    launchPreparedOidcSignInMock.mockResolvedValue({
      status: "signed_in",
      target: { endpoint: "paseo.example.com:443", useTls: true },
      purpose: { kind: "add" },
    });
    discardPreparedOidcSignInMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("launches the prepared flow and re-probes when the user continues", async () => {
    confirmOidcSignInMock.mockResolvedValueOnce("continue");
    const probe = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("password_required"))
      .mockResolvedValueOnce("connected");

    const result = await probeWithOidcSignIn({
      target: { endpoint: "paseo.example.com:443", useTls: true },
      hasPassword: false,
      probe,
    });

    expect(result).toBe("connected");
    expect(confirmOidcSignInMock).toHaveBeenCalledWith({
      host: "paseo.example.com:443",
      provider: "auth.example.com",
      authorizationUrl: PREPARED.authorizationUrl,
    });
    expect(launchPreparedOidcSignInMock).toHaveBeenCalledWith(PREPARED);
    expect(discardPreparedOidcSignInMock).not.toHaveBeenCalled();
  });

  it("keeps the pending flow without opening the browser when the user copies the URL", async () => {
    confirmOidcSignInMock.mockResolvedValueOnce("copy");
    const probe = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("password_required"));

    const caught = await probeWithOidcSignIn({
      target: { endpoint: "paseo.example.com:443", useTls: true },
      hasPassword: false,
      probe,
    }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(OidcSignInAbortedError);
    expect((caught as OidcSignInAbortedError).outcome).toBe("copied");
    expect((caught as OidcSignInAbortedError).state).toBe("state-123");
    expect(launchPreparedOidcSignInMock).not.toHaveBeenCalled();
    expect(discardPreparedOidcSignInMock).not.toHaveBeenCalled();
  });

  it("discards the prepared flow when the user cancels", async () => {
    confirmOidcSignInMock.mockResolvedValueOnce("cancel");
    const probe = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("password_required"));

    const caught = await probeWithOidcSignIn({
      target: { endpoint: "paseo.example.com:443", useTls: true },
      hasPassword: false,
      probe,
    }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(OidcSignInAbortedError);
    expect((caught as OidcSignInAbortedError).outcome).toBe("cancelled");
    expect(discardPreparedOidcSignInMock).toHaveBeenCalledWith("state-123");
    expect(launchPreparedOidcSignInMock).not.toHaveBeenCalled();
  });
});
