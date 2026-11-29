import { parseServerInfoStatusPayload } from "@getpaseo/protocol/messages";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  normalizeNotificationPreferences,
  type NotificationPreferences,
} from "@getpaseo/protocol/notification-preferences";
import type { QueryClient } from "@tanstack/react-query";
import { queryClient as appQueryClient } from "@/data/query-client";
import {
  APP_SETTINGS_QUERY_KEY,
  loadAppSettingsFromStorage as loadAppSettingsFromStoragePure,
  type AppSettings,
  type SettingsDeps,
} from "@/hooks/use-settings/storage";
import { subscribeUnifiedPushEndpoint } from "../unified-push";
import type { RevokePushNotificationsInput, StartPushNotificationsInput } from "./types";

async function defaultResolveToken(serverId: string): Promise<string | null> {
  const { resolvePushToken } = await import("./push-token");
  return resolvePushToken(serverId);
}

async function defaultCacheToken(serverId: string, token: string | null): Promise<void> {
  const { cachePushToken, removeCachedPushToken } = await import("./push-token");
  if (token) {
    await cachePushToken(serverId, token);
  } else {
    await removeCachedPushToken(serverId);
  }
}

async function loadInitialAppSettings(settingsDeps?: SettingsDeps): Promise<AppSettings> {
  if (settingsDeps) {
    return loadAppSettingsFromStoragePure(settingsDeps);
  }
  const { loadAppSettingsFromStorage } = await import("@/hooks/use-settings");
  return loadAppSettingsFromStorage();
}

function readCachedPreferences(queryClient: QueryClient): NotificationPreferences | null {
  const cached = queryClient.getQueryData<AppSettings>(APP_SETTINGS_QUERY_KEY);
  if (!cached) {
    return null;
  }
  return normalizeNotificationPreferences(cached.notifications);
}

export function startSubscription(input: StartPushNotificationsInput): () => void {
  let stopped = false;
  let token: string | null = null;
  let lastRegisteredSignature: string | null = null;
  const queryClient = input.queryClient ?? appQueryClient;
  const resolveToken = input.resolveToken ?? defaultResolveToken;
  const subscribeTokenChanges = input.subscribeTokenChanges ?? subscribeUnifiedPushEndpoint;
  const cacheToken = input.cacheToken ?? defaultCacheToken;

  const initialCached = readCachedPreferences(queryClient);
  let preferences: NotificationPreferences = initialCached ?? DEFAULT_NOTIFICATION_PREFERENCES;
  let preferencesReady = initialCached !== null;

  const revokePreviousToken = (previousToken: string) => {
    if (
      !input.client.isConnected ||
      input.client.getLastServerInfoMessage()?.features?.pushTokenRevocation !== true
    ) {
      return;
    }
    void input.client.unregisterPushToken(previousToken).catch((error) => {
      console.warn("[PushNotifications] Failed to revoke replaced push token", error);
    });
  };

  const register = (force = false) => {
    if (stopped || !token || !preferencesReady || !input.client.isConnected) {
      return;
    }
    // COMPAT(pushNotificationPreferences): added in v0.18.0, remove gate after 2027-06-01.
    const supportsPreferences =
      input.client.getLastServerInfoMessage()?.features?.pushNotificationPreferences === true;
    const signature = supportsPreferences
      ? `${token}:${JSON.stringify(preferences)}`
      : `${token}:legacy`;
    if (!force && signature === lastRegisteredSignature) {
      return;
    }
    lastRegisteredSignature = signature;
    if (supportsPreferences) {
      input.client.registerPushToken(token, preferences);
    } else {
      input.client.registerPushToken(token);
    }
  };

  const applyTokenUpdate = (nextToken: string | null) => {
    if (stopped) return;
    const normalized = nextToken?.trim() || null;
    if (normalized === token) {
      if (normalized) register();
      return;
    }
    const previous = token;
    token = normalized;
    lastRegisteredSignature = null;
    if (previous && previous !== normalized) {
      revokePreviousToken(previous);
    }
    void cacheToken(input.serverId, normalized).catch(() => undefined);
    if (normalized) {
      register(true);
    }
  };

  if (!preferencesReady) {
    void loadInitialAppSettings(input.settingsDeps)
      .then((loaded) => {
        if (stopped) return undefined;
        const latestCached = readCachedPreferences(queryClient);
        preferences = latestCached ?? normalizeNotificationPreferences(loaded.notifications);
        preferencesReady = true;
        register();
        return undefined;
      })
      .catch(() => {
        if (stopped) return undefined;
        preferencesReady = true;
        register();
        return undefined;
      });
  }

  void resolveToken(input.serverId)
    .then((resolved) => {
      if (stopped) return undefined;
      if (resolved) {
        token = resolved.trim() || null;
        register();
      }
      return undefined;
    })
    .catch((error) => console.warn("[PushNotifications] Failed to register push token", error));

  // FORK(unified-push): listen for UnifiedPush distributor endpoint assignments and unregistrations.
  const unsubscribeTokenChanges = subscribeTokenChanges((nextEndpoint) => {
    applyTokenUpdate(nextEndpoint);
  });

  const unsubscribeConnection = input.client.subscribeConnectionStatus((state) => {
    if (state.status === "connected") {
      lastRegisteredSignature = null;
      register(true);
    } else {
      lastRegisteredSignature = null;
    }
  });

  const unsubscribeStatus =
    input.client.on?.("status", (message) => {
      if (message.type === "status" && parseServerInfoStatusPayload(message.payload)) {
        register();
      }
    }) ?? (() => undefined);

  const unsubscribeQueryCache = queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryKey[0] !== APP_SETTINGS_QUERY_KEY[0]) {
      return;
    }
    const nextPreferences = readCachedPreferences(queryClient);
    if (!nextPreferences) {
      return;
    }
    preferences = nextPreferences;
    preferencesReady = true;
    register();
  });

  return () => {
    stopped = true;
    unsubscribeTokenChanges();
    unsubscribeConnection();
    unsubscribeStatus();
    unsubscribeQueryCache();
  };
}

export async function revokeSubscription(input: RevokePushNotificationsInput): Promise<void> {
  const { readCachedPushToken, removeCachedPushToken } = await import("./push-token");
  const token = await readCachedPushToken(input.serverId);
  if (
    token &&
    input.client?.isConnected &&
    input.client.getLastServerInfoMessage()?.features?.pushTokenRevocation === true
  ) {
    try {
      await input.client.unregisterPushToken(token);
    } catch (error) {
      console.warn("[PushNotifications] Failed to revoke push token", error);
    }
  }
  await removeCachedPushToken(input.serverId);
}
