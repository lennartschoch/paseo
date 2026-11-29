import type pino from "pino";

export interface PushPayload {
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

// FORK(unified-push): deliver notifications directly to UnifiedPush endpoints (such as ntfy)
// instead of Expo's cloud push service (exp.host / Firebase Cloud Messaging).
const UNIFIED_PUSH_TIMEOUT_MS = 15_000;
const UNIFIED_PUSH_TTL_SECONDS = "86400";

export function isUnifiedPushEndpoint(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

function endpointOriginForLogs(endpoint: string): string {
  try {
    return new URL(endpoint).origin;
  } catch {
    return "invalid-endpoint";
  }
}

/**
 * Service for sending push notifications directly to UnifiedPush endpoints (e.g. ntfy).
 * Revokes endpoints that return HTTP 404 or 410.
 */
export class PushService {
  private readonly logger: pino.Logger;
  private readonly revokeToken: (token: string) => void;
  private readonly sendRequest: typeof fetch;

  constructor(options: {
    logger: pino.Logger;
    revokeToken: (token: string) => void;
    sendRequest?: typeof fetch;
  }) {
    this.logger = options.logger.child({ component: "push-service" });
    this.revokeToken = options.revokeToken;
    this.sendRequest = options.sendRequest ?? fetch;
  }

  async sendPush(tokens: string[], payload: PushPayload): Promise<void> {
    if (tokens.length === 0) {
      return;
    }

    const body = JSON.stringify({
      title: payload.title,
      body: payload.body,
      ...(payload.data !== undefined ? { data: payload.data } : {}),
    });

    await Promise.all(tokens.map((token) => this.sendToEndpoint(token, body)));
  }

  private async sendToEndpoint(token: string, body: string): Promise<void> {
    const endpoint = token.trim();
    if (!isUnifiedPushEndpoint(endpoint)) {
      this.logger.warn("Skipping non-UnifiedPush token (Expo/FCM push transport is disabled)");
      return;
    }

    try {
      // Content-Type: text/plain;charset=utf-8 ensures ntfy forwards the raw JSON payload verbatim
      // to PaseoUnifiedPushService rather than interpreting it as an ntfy publish-as-JSON object.
      const response = await this.sendRequest(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain;charset=utf-8",
          TTL: UNIFIED_PUSH_TTL_SECONDS,
          Urgency: "high",
        },
        body,
        signal: AbortSignal.timeout(UNIFIED_PUSH_TIMEOUT_MS),
      });

      if (response.ok) {
        return;
      }

      if (response.status === 404 || response.status === 410) {
        this.logger.warn(
          { origin: endpointOriginForLogs(endpoint), status: response.status },
          "UnifiedPush endpoint gone; revoking token",
        );
        this.revokeToken(token);
        return;
      }

      this.logger.error(
        {
          origin: endpointOriginForLogs(endpoint),
          status: response.status,
          statusText: response.statusText,
        },
        "UnifiedPush endpoint error",
      );
    } catch (error) {
      this.logger.error(
        { err: error, origin: endpointOriginForLogs(endpoint) },
        "Failed to send UnifiedPush notification",
      );
    }
  }
}
