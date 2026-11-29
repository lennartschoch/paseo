import AsyncStorage from "@react-native-async-storage/async-storage";
import { z } from "zod";
import { readValidatedJson } from "@/storage/validated-storage";
import { type OidcDaemonTarget, oidcTargetKey } from "./oidc-http";

// FORK(oidc): pending PKCE sign-in flows and in-context waiters. Kept free of
// Expo/RN runtime imports so host-runtime and unit tests can clear local OIDC
// state without pulling in native modules. See .fork/README.md.

const PENDING_KEY = "@paseo:oidc-pending";
const PENDING_TTL_MS = 15 * 60 * 1000;

export const PurposeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("add") }),
  z.object({ kind: z.literal("reauth"), serverId: z.string() }),
]);

export type OidcSignInPurpose = z.infer<typeof PurposeSchema>;

export const PendingFlowSchema = z.object({
  state: z.string(),
  codeVerifier: z.string(),
  nonce: z.string(),
  redirectUri: z.string(),
  issuer: z.string(),
  clientId: z.string(),
  endpoint: z.string(),
  useTls: z.boolean(),
  purpose: PurposeSchema,
  createdAt: z.number(),
});

export type PendingFlow = z.infer<typeof PendingFlowSchema>;

const PendingFlowsSchema = z.array(PendingFlowSchema);

export type OidcSignInResult =
  | { status: "signed_in"; target: OidcDaemonTarget; purpose: OidcSignInPurpose }
  | { status: "cancelled" }
  | { status: "failed"; message: string }
  /** The page is navigating to the provider; /oidc-callback finishes the flow. */
  | { status: "redirected" };

// Native and Electron finish in this JavaScript context; the waiter hands the
// result back to the screen that started the sign-in.
const waiters = new Map<string, (result: OidcSignInResult) => void>();

export async function readPendingFlows(): Promise<PendingFlow[]> {
  const flows = (await readValidatedJson(AsyncStorage, PENDING_KEY, PendingFlowsSchema)) ?? [];
  const cutoff = Date.now() - PENDING_TTL_MS;
  return flows.filter((flow) => flow.createdAt > cutoff);
}

export async function writePendingFlows(flows: PendingFlow[]): Promise<void> {
  await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(flows));
}

export async function takePendingFlow(state: string): Promise<PendingFlow | null> {
  const flows = await readPendingFlows();
  const flow = flows.find((candidate) => candidate.state === state) ?? null;
  await writePendingFlows(flows.filter((candidate) => candidate.state !== state));
  return flow;
}

export function setOidcWaiter(state: string, waiter: (result: OidcSignInResult) => void): void {
  waiters.set(state, waiter);
}

export function takeOidcWaiter(state: string): ((result: OidcSignInResult) => void) | undefined {
  const waiter = waiters.get(state);
  waiters.delete(state);
  return waiter;
}

export function deleteOidcWaiter(state: string): void {
  waiters.delete(state);
}

/** Resolves the sign-in started for `state` as cancelled (the user came back without finishing). */
export function cancelOidcSignIn(state: string): void {
  waiters.get(state)?.({ status: "cancelled" });
  waiters.delete(state);
}

/** Returns whether a screen in this JS context is actively waiting for `callbackUrl`. */
export function hasPendingOidcWaiter(callbackUrl: string): boolean {
  let state: string | null;
  try {
    state = new URL(callbackUrl).searchParams.get("state");
  } catch {
    return false;
  }
  return state !== null && waiters.has(state);
}

/**
 * Passively observes completion of a prepared sign-in (for example, after the user
 * copied the sign-in URL). Disposing detaches the listener without discarding the
 * pending flow, so /oidc-callback still finishes it if the user closes the modal.
 */
export function observeOidcSignIn(
  state: string,
  onResult: (result: OidcSignInResult) => void,
): () => void {
  waiters.set(state, onResult);
  return () => {
    if (waiters.get(state) === onResult) {
      waiters.delete(state);
    }
  };
}

/** Removes a prepared sign-in that the user cancelled before launching or copying. */
export async function discardPreparedOidcSignIn(state: string): Promise<void> {
  waiters.delete(state);
  await takePendingFlow(state);
}

/** Drops pending sign-in flows belonging to a removed host and cancels any in-memory waiters. */
export async function clearPendingOidcFlows(input: {
  serverId: string;
  removedEndpointKeys: ReadonlySet<string>;
}): Promise<void> {
  const flows = await readPendingFlows();
  if (flows.length === 0) return;
  const kept: PendingFlow[] = [];
  let changed = false;
  for (const flow of flows) {
    const matchesRemovedEndpoint = input.removedEndpointKeys.has(oidcTargetKey(flow));
    const matchesRemovedReauth =
      flow.purpose.kind === "reauth" && flow.purpose.serverId === input.serverId;
    if (matchesRemovedEndpoint || matchesRemovedReauth) {
      changed = true;
      cancelOidcSignIn(flow.state);
      continue;
    }
    kept.push(flow);
  }
  if (changed) {
    await writePendingFlows(kept);
  }
}
