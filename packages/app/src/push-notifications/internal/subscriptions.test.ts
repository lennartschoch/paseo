import { QueryClient } from "@tanstack/react-query";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationPreferences,
} from "@getpaseo/protocol/notification-preferences";
import type { ServerInfoStatusPayload, SessionOutboundMessage } from "@getpaseo/protocol/messages";
import type { ConnectionState } from "@getpaseo/client/internal/daemon-client";
import { describe, expect, it } from "vitest";
import { createFakeDesktopBridge, createInMemoryKeyValueStorage } from "@/hooks/use-settings/fakes";
import {
  APP_SETTINGS_QUERY_KEY,
  DEFAULT_CLIENT_SETTINGS,
  saveAppSettings,
  type AppSettings,
  type SettingsDeps,
} from "@/hooks/use-settings/storage";
import { startSubscription } from "./subscriptions";
import type { PushNotificationClient } from "./types";

function createFakePushClient(options?: {
  isConnected?: boolean;
  pushNotificationPreferences?: boolean;
  pushTokenRevocation?: boolean;
}) {
  let connected = options?.isConnected ?? true;
  let serverInfo: ServerInfoStatusPayload = {
    status: "server_info",
    serverId: "srv-test",
    hostname: "test-host",
    version: "0.18.0",
    ...(options?.pushNotificationPreferences !== undefined ||
    options?.pushTokenRevocation !== undefined
      ? {
          features: {
            ...(options?.pushNotificationPreferences !== undefined
              ? { pushNotificationPreferences: options.pushNotificationPreferences }
              : {}),
            ...(options?.pushTokenRevocation !== undefined
              ? { pushTokenRevocation: options.pushTokenRevocation }
              : {}),
          },
        }
      : {}),
  };

  const connectionListeners = new Set<(state: ConnectionState) => void>();
  const statusListeners = new Set<(message: SessionOutboundMessage) => void>();
  const registrations: Array<{
    token: string;
    preferencesProvided: boolean;
    preferences: NotificationPreferences | undefined;
  }> = [];
  const unregistrations: string[] = [];

  const client: PushNotificationClient = {
    get isConnected() {
      return connected;
    },
    registerPushToken(token: string, preferences?: NotificationPreferences) {
      registrations.push({
        token,
        preferencesProvided: arguments.length >= 2 && preferences !== undefined,
        preferences,
      });
    },
    async unregisterPushToken(token: string) {
      unregistrations.push(token);
    },
    getLastServerInfoMessage() {
      return serverInfo;
    },
    subscribeConnectionStatus(listener: (state: ConnectionState) => void) {
      connectionListeners.add(listener);
      return () => {
        connectionListeners.delete(listener);
      };
    },
    on(type: "status", handler: (message: SessionOutboundMessage) => void) {
      if (type === "status") {
        statusListeners.add(handler);
      }
      return () => {
        statusListeners.delete(handler);
      };
    },
  };

  return {
    client,
    registrations,
    unregistrations,
    setConnected(nextConnected: boolean) {
      connected = nextConnected;
      const state: ConnectionState = nextConnected
        ? { status: "connected" }
        : { status: "disconnected" };
      for (const listener of connectionListeners) {
        listener(state);
      }
    },
    emitServerInfo(nextFeatures?: ServerInfoStatusPayload["features"]) {
      serverInfo = {
        status: "server_info",
        serverId: "srv-test",
        hostname: "test-host",
        version: "0.18.0",
        ...(nextFeatures ? { features: nextFeatures } : {}),
      };
      const message: Extract<SessionOutboundMessage, { type: "status" }> = {
        type: "status",
        payload: serverInfo,
      };
      for (const listener of statusListeners) {
        listener(message);
      }
    },
  };
}

function makeSettingsEnv(initialNotifications?: NotificationPreferences): {
  queryClient: QueryClient;
  settingsDeps: SettingsDeps;
} {
  const queryClient = new QueryClient();
  const settings: AppSettings = {
    ...DEFAULT_CLIENT_SETTINGS,
    ...(initialNotifications ? { notifications: initialNotifications } : {}),
  };
  queryClient.setQueryData<AppSettings>(APP_SETTINGS_QUERY_KEY, settings);
  const settingsDeps: SettingsDeps = {
    storage: createInMemoryKeyValueStorage(),
    desktop: createFakeDesktopBridge(),
  };
  return { queryClient, settingsDeps };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("startSubscription push notification preferences sync", () => {
  it("sends current notification preferences on connect when pushNotificationPreferences is supported", async () => {
    const fake = createFakePushClient({
      isConnected: true,
      pushNotificationPreferences: true,
    });
    const { queryClient, settingsDeps } = makeSettingsEnv();

    const stop = startSubscription({
      client: fake.client,
      serverId: "srv-test",
      queryClient,
      settingsDeps,
      resolveToken: async () => "ExponentPushToken[device-1]",
    });

    await flushMicrotasks();

    expect(fake.registrations).toEqual([
      {
        token: "ExponentPushToken[device-1]",
        preferencesProvided: true,
        preferences: DEFAULT_NOTIFICATION_PREFERENCES,
      },
    ]);

    stop();
  });

  it("re-syncs preferences immediately when AppSettings.notifications changes while connected", async () => {
    const fake = createFakePushClient({
      isConnected: true,
      pushNotificationPreferences: true,
    });
    const { queryClient, settingsDeps } = makeSettingsEnv();

    const stop = startSubscription({
      client: fake.client,
      serverId: "srv-test",
      queryClient,
      settingsDeps,
      resolveToken: async () => "ExponentPushToken[device-1]",
    });

    await flushMicrotasks();
    expect(fake.registrations).toHaveLength(1);

    const updatedPreferences: NotificationPreferences = {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      events: {
        ...DEFAULT_NOTIFICATION_PREFERENCES.events,
        agentFinished: true,
      },
      plugins: {
        enabled: true,
        muted: ["ci-watchdog"],
      },
    };

    await saveAppSettings({
      queryClient,
      deps: settingsDeps,
      updates: { notifications: updatedPreferences },
    });

    expect(fake.registrations).toHaveLength(2);
    expect(fake.registrations[1]).toEqual({
      token: "ExponentPushToken[device-1]",
      preferencesProvided: true,
      preferences: updatedPreferences,
    });

    stop();
  });

  it("omits preferences against older daemons without pushNotificationPreferences", async () => {
    const fake = createFakePushClient({
      isConnected: true,
      pushNotificationPreferences: undefined,
    });
    const { queryClient, settingsDeps } = makeSettingsEnv();

    const stop = startSubscription({
      client: fake.client,
      serverId: "srv-test",
      queryClient,
      settingsDeps,
      resolveToken: async () => "ExponentPushToken[legacy-device]",
    });

    await flushMicrotasks();

    expect(fake.registrations).toEqual([
      {
        token: "ExponentPushToken[legacy-device]",
        preferencesProvided: false,
        preferences: undefined,
      },
    ]);

    await saveAppSettings({
      queryClient,
      deps: settingsDeps,
      updates: {
        notifications: {
          ...DEFAULT_NOTIFICATION_PREFERENCES,
          enabled: false,
        },
      },
    });

    for (const registration of fake.registrations) {
      expect(registration.preferencesProvided).toBe(false);
      expect(registration.preferences).toBeUndefined();
    }

    stop();
  });

  it("re-syncs preferences on reconnect and when server_info upgrades pushNotificationPreferences", async () => {
    const fake = createFakePushClient({
      isConnected: true,
      pushNotificationPreferences: false,
    });
    const { queryClient, settingsDeps } = makeSettingsEnv();

    const stop = startSubscription({
      client: fake.client,
      serverId: "srv-test",
      queryClient,
      settingsDeps,
      resolveToken: async () => "ExponentPushToken[upgrade-device]",
    });

    await flushMicrotasks();

    expect(fake.registrations).toEqual([
      {
        token: "ExponentPushToken[upgrade-device]",
        preferencesProvided: false,
        preferences: undefined,
      },
    ]);

    fake.emitServerInfo({ pushNotificationPreferences: true });

    expect(fake.registrations).toHaveLength(2);
    expect(fake.registrations[1]).toEqual({
      token: "ExponentPushToken[upgrade-device]",
      preferencesProvided: true,
      preferences: DEFAULT_NOTIFICATION_PREFERENCES,
    });

    fake.setConnected(false);
    fake.setConnected(true);

    expect(fake.registrations).toHaveLength(3);
    expect(fake.registrations[2]).toEqual({
      token: "ExponentPushToken[upgrade-device]",
      preferencesProvided: true,
      preferences: DEFAULT_NOTIFICATION_PREFERENCES,
    });

    stop();
  });

  it("registers UnifiedPush endpoints dynamically, revokes rotated endpoints, and handles unregistration", async () => {
    const fake = createFakePushClient({
      isConnected: true,
      pushNotificationPreferences: true,
      pushTokenRevocation: true,
    });
    const { queryClient, settingsDeps } = makeSettingsEnv();
    const emitter: { emit: ((endpoint: string | null) => void) | null } = { emit: null };
    const cached: Array<{ serverId: string; token: string | null }> = [];

    const stop = startSubscription({
      client: fake.client,
      serverId: "srv-test",
      queryClient,
      settingsDeps,
      resolveToken: async () => null,
      subscribeTokenChanges: (listener) => {
        emitter.emit = listener;
        return () => {
          emitter.emit = null;
        };
      },
      cacheToken: async (serverId, token) => {
        cached.push({ serverId, token });
      },
    });

    await flushMicrotasks();
    expect(fake.registrations).toEqual([]);

    emitter.emit?.("https://ntfy.example.com/paseo-topic-1?up=1");
    await flushMicrotasks();
    expect(fake.registrations).toEqual([
      {
        token: "https://ntfy.example.com/paseo-topic-1?up=1",
        preferencesProvided: true,
        preferences: DEFAULT_NOTIFICATION_PREFERENCES,
      },
    ]);

    emitter.emit?.("https://ntfy.example.com/paseo-topic-2?up=1");
    await flushMicrotasks();
    expect(fake.unregistrations).toEqual(["https://ntfy.example.com/paseo-topic-1?up=1"]);
    expect(fake.registrations).toHaveLength(2);
    expect(fake.registrations[1]?.token).toBe("https://ntfy.example.com/paseo-topic-2?up=1");

    emitter.emit?.(null);
    await flushMicrotasks();
    expect(fake.unregistrations).toEqual([
      "https://ntfy.example.com/paseo-topic-1?up=1",
      "https://ntfy.example.com/paseo-topic-2?up=1",
    ]);
    expect(cached).toEqual([
      { serverId: "srv-test", token: "https://ntfy.example.com/paseo-topic-1?up=1" },
      { serverId: "srv-test", token: "https://ntfy.example.com/paseo-topic-2?up=1" },
      { serverId: "srv-test", token: null },
    ]);

    stop();
  });
});
