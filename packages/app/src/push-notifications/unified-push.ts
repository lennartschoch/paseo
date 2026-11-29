// FORK(unified-push): non-Android stub; UnifiedPush is Android-only.

export function isUnifiedPushSupported(): boolean {
  return false;
}

export function registerUnifiedPush(): void {}

export function unregisterUnifiedPush(): void {}

export function getUnifiedPushEndpoint(): string | null {
  return null;
}

export function getUnifiedPushDistributor(): string | null {
  return null;
}

export function getUnifiedPushDistributors(): string[] {
  return [];
}

export function pickUnifiedPushDistributor(): void {}

export function registerWithUnifiedPushDistributor(_distributor: string): void {}

export function openUnifiedPushDistributor(_distributor: string): void {}

export function subscribeUnifiedPushEndpoint(
  _listener: (endpoint: string | null) => void,
): () => void {
  return () => undefined;
}

export function getUnifiedPushDistributorLabel(distributor: string): string {
  return distributor;
}

export function formatUnifiedPushEndpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}
