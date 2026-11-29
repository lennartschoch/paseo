import pino from "pino";
import { describe, expect, test } from "vitest";

import { isUnifiedPushEndpoint, PushService } from "./push-service.js";

describe("PushService (UnifiedPush)", () => {
  test("validates HTTP(S) UnifiedPush endpoints and rejects legacy Expo tokens", () => {
    expect(isUnifiedPushEndpoint("https://ntfy.sh/up-topic-1?up=1")).toBe(true);
    expect(isUnifiedPushEndpoint("https://ntfy.example.com/paseo-topic?up=1")).toBe(true);
    expect(isUnifiedPushEndpoint("http://192.168.1.20:8080/up-local")).toBe(true);
    expect(isUnifiedPushEndpoint("ExponentPushToken[device-1]")).toBe(false);
    expect(isUnifiedPushEndpoint("")).toBe(false);
    expect(isUnifiedPushEndpoint("javascript:alert(1)")).toBe(false);
  });

  test("posts JSON payload directly to each UnifiedPush endpoint with ntfy-compatible headers", async () => {
    const requests: Array<{
      url: string;
      method: string | undefined;
      headers: Record<string, string>;
      body: Record<string, unknown>;
    }> = [];
    const sendRequest: typeof fetch = async (url, init) => {
      const headers = new Headers(init?.headers);
      requests.push({
        url: String(url),
        method: init?.method,
        headers: {
          contentType: headers.get("content-type") ?? "",
          ttl: headers.get("ttl") ?? "",
          urgency: headers.get("urgency") ?? "",
        },
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return new Response("", { status: 200 });
    };
    const service = new PushService({
      logger: pino({ level: "silent" }),
      revokeToken: () => undefined,
      sendRequest,
    });

    const endpoints = ["https://ntfy.example.com/up-device-1?up=1", "https://ntfy.sh/up-device-2"];

    await service.sendPush(endpoints, {
      title: "Agent finished",
      body: "Done",
      data: { serverId: "srv-1", agentId: "agent-1" },
    });

    expect(requests).toEqual([
      {
        url: "https://ntfy.example.com/up-device-1?up=1",
        method: "POST",
        headers: {
          contentType: "text/plain;charset=utf-8",
          ttl: "86400",
          urgency: "high",
        },
        body: {
          title: "Agent finished",
          body: "Done",
          data: { serverId: "srv-1", agentId: "agent-1" },
        },
      },
      {
        url: "https://ntfy.sh/up-device-2",
        method: "POST",
        headers: {
          contentType: "text/plain;charset=utf-8",
          ttl: "86400",
          urgency: "high",
        },
        body: {
          title: "Agent finished",
          body: "Done",
          data: { serverId: "srv-1", agentId: "agent-1" },
        },
      },
    ]);
  });

  test("revokes endpoints that return 404 or 410 and keeps endpoints on transient errors", async () => {
    const revoked: string[] = [];
    const sendRequest: typeof fetch = async (url) => {
      const endpoint = String(url);
      if (endpoint.includes("gone-410")) return new Response("", { status: 410 });
      if (endpoint.includes("missing-404")) return new Response("", { status: 404 });
      if (endpoint.includes("server-500")) return new Response("", { status: 500 });
      throw new Error("network down");
    };
    const service = new PushService({
      logger: pino({ level: "silent" }),
      revokeToken: (token) => revoked.push(token),
      sendRequest,
    });

    await service.sendPush(
      [
        "https://ntfy.example.com/gone-410?up=1",
        "https://ntfy.example.com/missing-404?up=1",
        "https://ntfy.example.com/server-500?up=1",
        "https://ntfy.example.com/offline?up=1",
      ],
      { title: "Agent needs input", body: "Approve plan" },
    );

    expect(revoked).toEqual([
      "https://ntfy.example.com/gone-410?up=1",
      "https://ntfy.example.com/missing-404?up=1",
    ]);
  });

  test("skips legacy ExponentPushToken entries without making any network request", async () => {
    let fetchCalls = 0;
    const service = new PushService({
      logger: pino({ level: "silent" }),
      revokeToken: () => undefined,
      sendRequest: async () => {
        fetchCalls += 1;
        return new Response("", { status: 200 });
      },
    });

    await service.sendPush(["ExponentPushToken[legacy-device]"], {
      title: "Agent finished",
      body: "Done",
    });

    expect(fetchCalls).toBe(0);
  });
});
