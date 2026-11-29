// FORK(unified-push): Android bridge to the PaseoUnifiedPush native module (ntfy / UnifiedPush).
import { type EventSubscription, requireOptionalNativeModule } from "expo-modules-core";

interface PaseoUnifiedPushNativeModule {
  register(messageForDistributor: string | null): void;
  unregister(): void;
  getEndpoint(): string | null;
  getDistributor(): string | null;
  pickDistributor(): void;
  distributors(): string[];
  registerWith(distributor: string, messageForDistributor: string | null): void;
  openDistributor(distributor: string): void;
  addListener(
    event: "onEndpoint",
    listener: (event: { endpoint: string | null }) => void,
  ): EventSubscription;
}

const native = requireOptionalNativeModule<PaseoUnifiedPushNativeModule>("PaseoUnifiedPush");

const KNOWN_DISTRIBUTOR_LABELS: Record<string, string> = {
  "io.heckel.ntfy": "ntfy",
  "io.heckel.ntfy.dev": "ntfy (dev)",
  "io.heckel.ntfy.debug": "ntfy (debug)",
  "org.unifiedpush.android.distributor": "UnifiedPush Distributions",
  "org.unifiedpush.distributor.nextpush": "NextPush",
  "im.vector.app": "Element",
  "eu.siacs.conversations": "Conversations",
};

export function isUnifiedPushSupported(): boolean {
  return native !== null;
}

export function registerUnifiedPush(): void {
  native?.register("Paseo");
}

export function unregisterUnifiedPush(): void {
  native?.unregister();
}

export function getUnifiedPushEndpoint(): string | null {
  const endpoint = native?.getEndpoint()?.trim();
  return endpoint ? endpoint : null;
}

export function getUnifiedPushDistributor(): string | null {
  const distributor = native?.getDistributor()?.trim();
  return distributor ? distributor : null;
}

export function getUnifiedPushDistributors(): string[] {
  return native?.distributors() ?? [];
}

export function pickUnifiedPushDistributor(): void {
  native?.pickDistributor();
}

export function registerWithUnifiedPushDistributor(distributor: string): void {
  native?.registerWith(distributor, "Paseo");
}

export function openUnifiedPushDistributor(distributor: string): void {
  native?.openDistributor(distributor);
}

export function subscribeUnifiedPushEndpoint(
  listener: (endpoint: string | null) => void,
): () => void {
  if (!native) {
    return () => undefined;
  }
  const subscription = native.addListener("onEndpoint", (event) => {
    const endpoint = typeof event.endpoint === "string" ? event.endpoint.trim() : "";
    listener(endpoint || null);
  });
  return () => {
    subscription.remove();
  };
}

export function getUnifiedPushDistributorLabel(distributor: string): string {
  const known = KNOWN_DISTRIBUTOR_LABELS[distributor];
  if (known) return known;
  const parts = distributor.split(".");
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    if (parts[index]) return parts[index];
  }
  return distributor;
}

export function formatUnifiedPushEndpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}
