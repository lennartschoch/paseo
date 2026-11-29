import { createStore } from "zustand/vanilla";

// FORK(oidc): imperative bridge between probeWithOidcSignIn and OidcConfirmSheet. See .fork/README.md.

export type OidcConfirmChoice = "continue" | "copy" | "cancel";

export interface OidcConfirmRequest {
  host: string;
  provider: string;
  authorizationUrl: string;
}

interface PendingOidcConfirm {
  request: OidcConfirmRequest;
  resolve: (choice: OidcConfirmChoice) => void;
}

interface OidcConfirmStoreState {
  pending: PendingOidcConfirm | null;
}

export const oidcConfirmStore = createStore<OidcConfirmStoreState>(() => ({
  pending: null,
}));

export function confirmOidcSignIn(request: OidcConfirmRequest): Promise<OidcConfirmChoice> {
  const previous = oidcConfirmStore.getState().pending;
  if (previous) {
    previous.resolve("cancel");
  }
  return new Promise<OidcConfirmChoice>((resolve) => {
    oidcConfirmStore.setState({ pending: { request, resolve } });
  });
}

export function answerOidcConfirm(choice: OidcConfirmChoice): void {
  const current = oidcConfirmStore.getState().pending;
  if (!current) return;
  oidcConfirmStore.setState({ pending: null });
  current.resolve(choice);
}
