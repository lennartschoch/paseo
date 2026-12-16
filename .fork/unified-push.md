# UnifiedPush (ntfy) and Google-free Android builds

This fork replaces Expo Push / Firebase Cloud Messaging with **UnifiedPush** (for example **ntfy**) and removes Google Play Services, Firebase, and ML Kit from the Android APK. Paseo already ships with zero analytics/telemetry SDKs, and this fork removes all outbound push traffic to `exp.host` as well.

## How it works

1. **Android native module** (`packages/app/modules/paseo-unified-push`):
   - Uses `org.unifiedpush.android:connector:3.3.5`.
   - `PaseoUnifiedPushService` receives UnifiedPush endpoints (`onNewEndpoint`) and JSON push payloads (`onMessage`), even when Paseo is stopped.
   - `NotificationPresenter` hands incoming payloads (`title`, `body`, `data`) to `expo-notifications`'s `NotificationsService.receive(...)` using `ChannelAwareTrigger("default")`, so existing notification channels, foreground suppression, and tap-to-open routing continue to work unchanged.
   - `PaseoUnifiedPushModule` bridges distributor listing, selection, registration, and endpoint change events (`onEndpoint`) to React Native.

2. **App push registration and settings UI**:
   - `packages/app/src/push-notifications/unified-push.android.ts` wraps `PaseoUnifiedPush`.
   - `packages/app/src/push-notifications/internal/push-token.ts` requests notification permission, ensures the high-importance `"default"` channel, triggers UnifiedPush registration, and caches the endpoint URL per host (never calling `getExpoPushTokenAsync` or using EAS `projectId`).
   - `packages/app/src/push-notifications/internal/subscriptions.ts` subscribes to live `onEndpoint` updates so picking a distributor immediately registers the endpoint with every connected daemon and revokes replaced endpoints.
   - `packages/app/src/components/settings/unified-push-section.android.tsx` renders **Settings → Notifications → Push service** on Android, listing every installed UnifiedPush distributor (including v2 receivers such as `ntfy`, which the Android v3 system picker misses).

3. **Daemon delivery** (`packages/server/src/server/push/push-service.ts`):
   - Posts `{ title, body, data }` directly to each registered HTTP(S) UnifiedPush endpoint using `Content-Type: text/plain;charset=utf-8`, `TTL: 86400`, and `Urgency: high` so `ntfy` forwards the raw JSON payload verbatim to `PaseoUnifiedPushService`.
   - Revokes endpoints that return HTTP 404 or 410.
   - Ignores legacy `ExponentPushToken[...]` values without making any request to `exp.host`.

4. **Google-free Android packaging**:
   - `scripts/fork/strip-google.mjs` (`npm run fork:strip-google`) removes `com.google.firebase:firebase-messaging`, `ExpoFirebaseMessagingService`, and FCM-only sources from `expo-notifications`, replaces the three required native modules (`ExpoPushTokenManager`, `ExpoTopicSubscriptionModule`, `ExpoBackgroundNotificationTasksModule`) with Firebase-free Kotlin stubs, and deletes `android.publication` and `local-maven-repo` from both `expo-notifications` and `expo-camera` so Gradle compiles both from source.
   - `packages/app/plugins/with-no-google.js` disables `expo-camera`'s ML Kit barcode/document scanners (`expo.camera.barcode-scanner-enabled=false`, `expo.camera.document-scanner-enabled=false`), adds R8 `-dontwarn` rules for `compileOnly` ML Kit types, and removes Firebase/ML Kit metadata entries from `AndroidManifest.xml`.
   - `packages/app/src/hosts/add-host/internal/decode-qr-code.native.ts` decodes pairing QR codes in JS using `@shopify/react-native-skia`, `expo-image-manipulator`, and `jsqr` instead of ML Kit.
   - `scripts/fork/verify-apk-no-google.mjs` inspects the built APK's DEX files and ZIP entries to fail CI if any `com.google.firebase`, `com.google.mlkit`, `com.google.android.gms`, or `com.google.android.datatransport` code appears, or if any required push/notification module is missing.
   - `modules/paseo-unified-push/android/proguard-rules.pro` keeps `PaseoUnifiedPushModule` and `PaseoUnifiedPushService` under their original names: upstream enables R8 minification in release builds (v0.21.3+, `enableMinifyInReleaseBuilds`), which would otherwise rename them and fail the verify step.

## Phone setup with ntfy

1. Install **ntfy** on Android (e.g. from F-Droid) and configure your ntfy server in the ntfy app (self-hosted or `ntfy.sh`).
2. Open Paseo → **Settings → Notifications → Push service**.
3. Tap **Use** next to **ntfy**. Paseo registers a UnifiedPush topic with ntfy and opens ntfy so you can confirm the subscription.
4. Return to Paseo. The Push service card shows `Delivering notifications via <your-ntfy-host>`, and connected Paseo daemons automatically receive the endpoint.

## Merging upstream

All fork sites are tagged `FORK(unified-push)` (`rg "FORK\(unified-push\)"`). When syncing upstream:

- Keep `packages/app/app.config.js` free of `googleServicesFile`, `googleServiceInfoPlist`, `eas.projectId`, and `owner`, and keep `barcodeScannerEnabled: false` + `withNoGoogle`.
- Keep `packages/app/src/hosts/add-host/internal/scan.tsx` free of `barcodeScannerSettings` and `onBarcodeScanned` (ML Kit classes are stripped).
- If upstream bumps `expo-notifications` or `expo-camera`, run `npm run fork:strip-google` and update `scripts/fork/strip-google.mjs` if upstream moved any targeted lines.
- Keep `packages/server/src/server/push/push-service.ts` posting directly to UnifiedPush HTTP(S) endpoints without `exp.host`.
- Run `npx vitest run packages/server/src/server/push/push-service.test.ts packages/app/src/push-notifications/internal/subscriptions.test.ts packages/app/app.config.test.ts --bail=1`.
