import { getConnectionAuthFailureReason } from "@/utils/test-daemon-connection";
import { confirmOidcSignIn } from "./oidc-confirm-dialog";
import { fetchOidcDescriptor, type OidcDaemonTarget } from "./oidc-http";
import {
  discardPreparedOidcSignIn,
  launchPreparedOidcSignIn,
  prepareOidcSignIn,
} from "./oidc-login";

// FORK(oidc): see .fork/README.md.

export type OidcSignInAbortOutcome = "cancelled" | "redirected" | "copied";

export class OidcSignInAbortedError extends Error {
  constructor(
    public readonly outcome: OidcSignInAbortOutcome,
    message: string,
    public readonly state?: string,
  ) {
    super(message);
    this.name = "OidcSignInAbortedError";
  }
}

function describeIssuer(issuer: string): string {
  try {
    return new URL(issuer).host;
  } catch {
    return issuer;
  }
}

/**
 * Probes a direct connection. When the daemon asks for a credential the user
 * did not type and it offers OIDC, prepares the sign-in, lets the user confirm
 * or copy the URL, and probes again once signed in.
 */
export async function probeWithOidcSignIn<Result>(input: {
  target: OidcDaemonTarget;
  hasPassword: boolean;
  probe: () => Promise<Result>;
}): Promise<Result> {
  try {
    return await input.probe();
  } catch (error) {
    if (input.hasPassword || getConnectionAuthFailureReason(error) !== "password_required")
      throw error;
    const descriptor = await fetchOidcDescriptor(input.target).catch(() => null);
    if (!descriptor) throw error;
    const prepared = await prepareOidcSignIn({
      target: input.target,
      purpose: { kind: "add" },
      descriptor,
    });
    if (prepared.status === "unavailable") throw error;
    if (prepared.status === "failed") throw new Error(prepared.message, { cause: error });
    // The host chose the provider. Name it before the browser opens, so a host
    // impersonating a familiar provider is something the user gets to refuse,
    // or copy the sign-in URL to open in a browser of their choice.
    const choice = await confirmOidcSignIn({
      host: input.target.endpoint,
      provider: describeIssuer(descriptor.issuer),
      authorizationUrl: prepared.authorizationUrl,
    });
    if (choice === "cancel") {
      await discardPreparedOidcSignIn(prepared.state);
      throw new OidcSignInAbortedError("cancelled", "Sign-in was not completed.");
    }
    if (choice === "copy") {
      throw new OidcSignInAbortedError("copied", "Sign-in URL copied.", prepared.state);
    }
    const signIn = await launchPreparedOidcSignIn(prepared).catch(() => null);
    if (signIn === null) throw error;
    if (signIn.status === "failed") throw new Error(signIn.message, { cause: error });
    if (signIn.status === "cancelled" || signIn.status === "redirected") {
      throw new OidcSignInAbortedError(signIn.status, "Sign-in was not completed.");
    }
    return input.probe();
  }
}
