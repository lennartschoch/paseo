import { CryptoDigestAlgorithm, CryptoEncoding, digestStringAsync } from "expo-crypto";
import { isLoopbackEndpoint } from "@/hosts/connection-display";
import { i18n } from "@/i18n/i18next";
import { openOidcAuthorization, resolveOidcRedirectUri } from "./oidc-authorize";
import {
  fetchOidcDescriptor,
  isOidcTransportSecure,
  type OidcDaemonTarget,
  type OidcDescriptor,
  oidcTargetKey,
  requestOidcTokens,
} from "./oidc-http";
import {
  cancelOidcSignIn,
  deleteOidcWaiter,
  discardPreparedOidcSignIn,
  hasPendingOidcWaiter,
  type OidcSignInPurpose,
  type OidcSignInResult,
  observeOidcSignIn,
  readPendingFlows,
  setOidcWaiter,
  takeOidcWaiter,
  takePendingFlow,
  writePendingFlows,
} from "./oidc-pending-store";
import { getOidcSession, saveOidcSession } from "./oidc-session-store";

// FORK(oidc): first-class OIDC sign-in for direct connections. See .fork/README.md.
//
// Authorization code + PKCE. The pending flow is persisted because the web
// build leaves the page for the provider and comes back to /oidc-callback with
// a fresh JavaScript context; native and Electron finish in the same context.

export {
  cancelOidcSignIn,
  discardPreparedOidcSignIn,
  hasPendingOidcWaiter,
  type OidcSignInPurpose,
  type OidcSignInResult,
  observeOidcSignIn,
};

export interface PreparedOidcSignInFlow {
  status: "ready";
  state: string;
  authorizationUrl: string;
  redirectUri: string;
  descriptor: OidcDescriptor;
}

export type PrepareOidcSignInResult =
  | PreparedOidcSignInFlow
  | { status: "unavailable" }
  | { status: "failed"; message: string };

export class OidcCallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OidcCallbackError";
  }
}

function randomUrlSafe(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return base64ToUrlSafe(btoa(binary));
}

function base64ToUrlSafe(value: string): string {
  return value.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * The host supplies the authorization endpoint, and Linking.openURL opens any
 * scheme (tel:, intent:, other apps' deep links). Only https leaves the app,
 * plus http to a provider on this machine for local setups.
 */
function isSafeAuthorizationEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && isLoopbackEndpoint(url.host);
}

function buildAuthorizationUrl(input: {
  descriptor: OidcDescriptor;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}): string {
  const url = new URL(input.descriptor.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.descriptor.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("scope", input.descriptor.scopes.join(" "));
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

/**
 * Validates the host's OIDC setup, persists the pending PKCE flow, and builds
 * the authorization URL without opening the browser yet.
 */
export async function prepareOidcSignIn(input: {
  target: OidcDaemonTarget;
  purpose: OidcSignInPurpose;
  descriptor?: OidcDescriptor;
}): Promise<PrepareOidcSignInResult> {
  if (!isOidcTransportSecure(input.target)) {
    return { status: "failed", message: i18n.t("oidc.errors.tlsRequired") };
  }
  const descriptor = input.descriptor ?? (await fetchOidcDescriptor(input.target));
  if (!descriptor) return { status: "unavailable" };
  if (!isSafeAuthorizationEndpoint(descriptor.authorizationEndpoint)) {
    return { status: "failed", message: i18n.t("oidc.errors.unsafeAuthorizationEndpoint") };
  }
  // Pin the provider: a host that starts naming another issuer or client is not
  // trusted with a sign-in until the user removes and re-adds it.
  const existing = await getOidcSession(input.target);
  if (
    existing &&
    (existing.issuer !== descriptor.issuer || existing.clientId !== descriptor.clientId)
  ) {
    return {
      status: "failed",
      message: i18n.t("oidc.errors.providerChanged", {
        issuer: descriptor.issuer,
        pinned: existing.issuer,
      }),
    };
  }

  const state = randomUrlSafe(24);
  const codeVerifier = randomUrlSafe(48);
  const nonce = randomUrlSafe(16);
  const codeChallenge = base64ToUrlSafe(
    await digestStringAsync(CryptoDigestAlgorithm.SHA256, codeVerifier, {
      encoding: CryptoEncoding.BASE64,
    }),
  );
  const redirectUri = resolveOidcRedirectUri(input.target.endpoint);
  const flows = await readPendingFlows();
  await writePendingFlows([
    ...flows,
    {
      state,
      codeVerifier,
      nonce,
      redirectUri,
      issuer: descriptor.issuer,
      clientId: descriptor.clientId,
      endpoint: input.target.endpoint,
      useTls: input.target.useTls,
      purpose: input.purpose,
      createdAt: Date.now(),
    },
  ]);

  const authorizationUrl = buildAuthorizationUrl({
    descriptor,
    redirectUri,
    state,
    nonce,
    codeChallenge,
  });

  return {
    status: "ready",
    state,
    authorizationUrl,
    redirectUri,
    descriptor,
  };
}

/** Opens the browser for an already-prepared sign-in flow and waits for completion. */
export async function launchPreparedOidcSignIn(
  prepared: PreparedOidcSignInFlow,
): Promise<OidcSignInResult> {
  const { state, authorizationUrl, redirectUri } = prepared;
  const waiter = new Promise<OidcSignInResult>((resolve) => setOidcWaiter(state, resolve));
  let opened: Awaited<ReturnType<typeof openOidcAuthorization>>;
  try {
    opened = await openOidcAuthorization({
      url: authorizationUrl,
      redirectUri,
      onReturnWithoutCallback: () => cancelOidcSignIn(state),
    });
  } catch (error) {
    deleteOidcWaiter(state);
    await takePendingFlow(state);
    throw error;
  }
  if (opened.status === "redirected") {
    deleteOidcWaiter(state);
    return { status: "redirected" };
  }
  if (opened.status === "cancelled") {
    cancelOidcSignIn(state);
    await takePendingFlow(state);
    return { status: "cancelled" };
  }
  // "waiting": the system browser returns through the /oidc-callback deep link.
  return waiter;
}

/**
 * Starts a sign-in against the daemon's OIDC provider. Resolves null when the
 * daemon does not offer OIDC.
 */
export async function beginOidcSignIn(input: {
  target: OidcDaemonTarget;
  purpose: OidcSignInPurpose;
  descriptor?: OidcDescriptor;
}): Promise<OidcSignInResult | null> {
  const prepared = await prepareOidcSignIn(input);
  if (prepared.status === "unavailable") return null;
  if (prepared.status === "failed") return prepared;
  return launchPreparedOidcSignIn(prepared);
}

/**
 * Finishes a sign-in from the provider's redirect. Returns whether a screen in
 * this context was waiting for it; when none was (web reload, or the app was
 * restarted), the caller owns what happens next.
 */
export async function completeOidcSignIn(
  callbackUrl: string,
): Promise<{ handled: boolean; target: OidcDaemonTarget; purpose: OidcSignInPurpose }> {
  const url = new URL(callbackUrl);
  const params = url.searchParams;
  const redirectEndpoint = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  const state = params.get("state");
  if (!state) throw new OidcCallbackError("The sign-in response has no state.");
  const flow = await takePendingFlow(state);
  const waiter = takeOidcWaiter(state);
  try {
    if (!flow) throw new OidcCallbackError("This sign-in expired. Start it again.");
    // The redirect names the daemon the sign-in was started for.
    if (oidcTargetKey({ endpoint: redirectEndpoint }) !== oidcTargetKey(flow)) {
      throw new OidcCallbackError("The sign-in response is for a different host.");
    }
    const error = params.get("error");
    if (error) {
      throw new OidcCallbackError(params.get("error_description") ?? error);
    }
    const code = params.get("code");
    if (!code) throw new OidcCallbackError("The sign-in response has no authorization code.");
    const target = { endpoint: flow.endpoint, useTls: flow.useTls };
    const tokens = await requestOidcTokens(target, {
      grantType: "authorization_code",
      code,
      codeVerifier: flow.codeVerifier,
      redirectUri: flow.redirectUri,
      nonce: flow.nonce,
    });
    await saveOidcSession(target, {
      ...tokens,
      useTls: flow.useTls,
      issuer: flow.issuer,
      clientId: flow.clientId,
    });
    waiter?.({ status: "signed_in", target, purpose: flow.purpose });
    return { handled: Boolean(waiter), target, purpose: flow.purpose };
  } catch (error) {
    waiter?.({
      status: "failed",
      message: error instanceof Error ? error.message : "Sign-in failed.",
    });
    throw error;
  }
}
