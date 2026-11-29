// FORK(unified-push): resolves and caches the Android UnifiedPush endpoint (e.g. ntfy)
// without contacting Expo's push service or Google Firebase Cloud Messaging.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { z } from "zod";
import { readValidatedString } from "@/storage/validated-storage";
import {
  getUnifiedPushEndpoint,
  isUnifiedPushSupported,
  registerUnifiedPush,
} from "../unified-push";

const STORAGE_PREFIX = "@paseo:unified-push-endpoint:";
const LEGACY_STORAGE_PREFIX = "@paseo:expo-push-token:";

const UnifiedPushEndpointSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return (
        (parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname.length > 0
      );
    } catch {
      return false;
    }
  });

function storageKey(serverId: string): string {
  return `${STORAGE_PREFIX}${serverId}`;
}

function legacyStorageKey(serverId: string): string {
  return `${LEGACY_STORAGE_PREFIX}${serverId}`;
}

async function ensurePushPermission(): Promise<boolean> {
  const existing = await Notifications.getPermissionsAsync();
  if (existing.status === Notifications.PermissionStatus.GRANTED) return true;
  if (!existing.canAskAgain) return false;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.status === Notifications.PermissionStatus.GRANTED;
}

export async function readCachedPushToken(serverId: string): Promise<string | null> {
  return readValidatedString(AsyncStorage, storageKey(serverId), UnifiedPushEndpointSchema);
}

export async function cachePushToken(serverId: string, token: string): Promise<void> {
  const parsed = UnifiedPushEndpointSchema.safeParse(token);
  if (!parsed.success) return;
  await AsyncStorage.setItem(storageKey(serverId), parsed.data);
  await AsyncStorage.removeItem(legacyStorageKey(serverId));
}

export async function removeCachedPushToken(serverId: string): Promise<void> {
  await Promise.all([
    AsyncStorage.removeItem(storageKey(serverId)),
    AsyncStorage.removeItem(legacyStorageKey(serverId)),
  ]);
}

export async function resolvePushToken(serverId: string): Promise<string | null> {
  if (Platform.OS !== "android" || !isUnifiedPushSupported()) {
    return null;
  }

  if (!(await ensurePushPermission())) {
    await removeCachedPushToken(serverId);
    return null;
  }

  await Notifications.setNotificationChannelAsync("default", {
    name: "Paseo",
    importance: Notifications.AndroidImportance.HIGH,
  });

  // Trigger registration with the chosen UnifiedPush distributor (such as ntfy).
  // If a new endpoint arrives asynchronously, `onEndpoint` delivers it to `subscriptions.ts`.
  registerUnifiedPush();

  const endpoint = getUnifiedPushEndpoint();
  const parsed = UnifiedPushEndpointSchema.safeParse(endpoint);
  if (!parsed.success) {
    return null;
  }
  await cachePushToken(serverId, parsed.data);
  return parsed.data;
}
