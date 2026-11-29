/**
 * Takes Firebase Cloud Messaging out of `expo-notifications` on Android and forces
 * `expo-notifications` and `expo-camera` to build from source instead of linking their
 * prebuilt AARs (which would otherwise ship Firebase and ML Kit regardless of source/property edits).
 *
 * Inspired by OpenBot's fork `scripts/fork/strip-google.mjs`.
 *
 * Usage: node scripts/fork/strip-google.mjs [packages-root]
 *   packages-root defaults to resolving from packages/app/package.json.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const requireFromApp = createRequire(join(repoRoot, "packages/app/package.json"));

const packagesRoot = process.argv[2] ? resolve(process.argv[2]) : null;
const packageDir = packagesRoot
  ? join(packagesRoot, "expo-notifications")
  : dirname(requireFromApp.resolve("expo-notifications/package.json"));
const cameraDir = packagesRoot
  ? join(packagesRoot, "expo-camera")
  : dirname(requireFromApp.resolve("expo-camera/package.json"));
const androidDir = join(packageDir, "android");
const sourceDir = join(androidDir, "src", "main", "java", "expo", "modules", "notifications");
const manifestPath = join(androidDir, "src", "main", "AndroidManifest.xml");
const gradlePath = join(androidDir, "build.gradle");

if (!existsSync(sourceDir)) {
  throw new Error(`strip-google: no expo-notifications sources at ${sourceDir}`);
}

const removed = [];
const edited = [];

function writeDetached(filePath, contents) {
  if (existsSync(filePath)) rmSync(filePath, { force: true });
  writeFileSync(filePath, contents);
}

function remove(relativePath) {
  const target = join(sourceDir, relativePath);
  if (!existsSync(target)) return;
  rmSync(target, { recursive: true, force: true });
  removed.push(relativePath);
}

/**
 * Keeps `ExpoPushTokenManager`, `ExpoTopicSubscriptionModule`, and
 * `ExpoBackgroundNotificationTasksModule` registered as Firebase-free Kotlin stubs because
 * `expo-notifications`'s JS bundle calls `requireNativeModule(...)` for them at module load.
 */
function stub(relativePath, source) {
  const target = join(sourceDir, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeDetached(target, source);
  edited.push(`expo-notifications/${relativePath}`);
}

function replace(filePath, edits, already) {
  const before = readFileSync(filePath, "utf8");
  if (already !== undefined && !before.includes(already)) return;
  let after = before;
  for (const [from, to] of edits) {
    if (from instanceof RegExp) {
      if (!from.test(after)) {
        throw new Error(
          `strip-google: ${filePath.replace(packageDir, "expo-notifications")} no longer matches:\n${from}\n` +
            "The upstream expo-notifications code moved. Update scripts/fork/strip-google.mjs.",
        );
      }
      after = after.replace(from, to);
      continue;
    }
    if (!after.includes(from)) {
      throw new Error(
        `strip-google: ${filePath.replace(packageDir, "expo-notifications")} no longer contains:\n${from}\n` +
          "The upstream expo-notifications code moved. Update scripts/fork/strip-google.mjs.",
      );
    }
    after = after.replace(from, to);
  }
  writeDetached(filePath, after);
  edited.push(filePath.replace(packageDir, "expo-notifications").replaceAll("\\", "/"));
}

// Remove Firebase Cloud Messaging dependency and MESSAGING_EVENT service declaration.
replace(
  gradlePath,
  [
    [
      /^[ \t]*\/\/ release notes in https:\/\/firebase\.google\.com\/support\/release-notes\/android.*\n[ \t]*implementation ['"]com\.google\.firebase:firebase-messaging:[^'"]+['"]\n\n?/m,
      "",
    ],
  ],
  "com.google.firebase",
);

replace(
  manifestPath,
  [
    [
      '    <service\n      android:name=".service.ExpoFirebaseMessagingService"\n      android:exported="false">\n' +
        '      <intent-filter android:priority="-1">\n        <action android:name="com.google.firebase.MESSAGING_EVENT" />\n' +
        "      </intent-filter>\n    </service>\n\n",
      "",
    ],
  ],
  '"com.google.firebase.MESSAGING_EVENT"',
);

// Remove FirebaseNotificationTrigger branch; UnifiedPush uses ChannelAwareTrigger.
replace(
  join(sourceDir, "notifications", "NotificationSerializer.java"),
  [
    ["import com.google.firebase.messaging.RemoteMessage;\n", ""],
    [
      "import expo.modules.notifications.notifications.model.triggers.FirebaseNotificationTrigger;\n",
      "",
    ],
    [
      "      if (requestTrigger instanceof FirebaseNotificationTrigger trigger) {\n" +
        "        RemoteMessage message = trigger.getRemoteMessage();\n" +
        "        Map<String, String> data = message.getData();\n" +
        '        String dataBody = data.get("body");\n' +
        "        if (isValidJSONString(dataBody)) {\n" +
        "          // If the body is a JSON object string, the notification was sent by the Expo notification service,\n" +
        "          // so we do the expected remapping of fields (we JSON-parse the string into an object in JS)\n" +
        '          content.putString("dataString", dataBody);\n' +
        "        } else {\n" +
        "          // The message was sent directly from Firebase or some other service,\n" +
        "          // and we copy the data as is\n" +
        '          content.putBundle("data", toBundle(data));\n' +
        "        }\n" +
        "      } else if(\n",
      "      if(\n",
    ],
  ],
  "FirebaseNotificationTrigger",
);

replace(
  join(sourceDir, "notifications", "handling", "NotificationsHandler.kt"),
  [
    ["import expo.modules.notifications.notifications.model.RemoteNotificationContent\n", ""],
    ["    val content = notification.notificationRequest.content\n", ""],
    [
      "    if (content is RemoteNotificationContent && content.isDataOnly) {\n" +
        "      // We do not notify JS about data-only notifications, for consistency with iOS.\n" +
        "      // onDidReceiveNotification is triggered\n" +
        "      // and JS task will run if set up\n" +
        "      return\n" +
        "    }\n",
      "",
    ],
  ],
  "RemoteNotificationContent",
);

replace(
  join(sourceDir, "service", "delegates", "ExpoHandlingDelegate.kt"),
  [
    [
      "    // Run background tasks only for custom notification action buttons (not the default tap).\n" +
        "    // When the default notification tap launches the app from killed state, calling\n" +
        "    // runTaskManagerTasks starts a headless React instance that races with the foreground app.\n" +
        "    // The foreground TaskManager gets misclassified as headless (via isStartedByHeadlessLoader),\n" +
        "    // then wiped by invalidateAppRecord — breaking all subsequent background task execution.\n" +
        "    if (!isAppInForeground() && notificationResponse.actionIdentifier != NotificationResponse.DEFAULT_ACTION_IDENTIFIER) {\n" +
        "      FirebaseMessagingDelegate.runTaskManagerTasks(\n" +
        "        context.applicationContext,\n" +
        "        NotificationSerializer.toBundle(notificationResponse)\n" +
        "      )\n" +
        "    }\n\n",
      "",
    ],
  ],
  "FirebaseMessagingDelegate",
);

replace(
  join(sourceDir, "notifications", "debug", "DebugLogging.kt"),
  [
    ["import com.google.firebase.messaging.RemoteMessage\n", ""],
    [
      "  fun logRemoteMessage(caller: String, message: RemoteMessage) {\n" +
        "    if (!BuildConfig.DEBUG) {\n" +
        "      // Do not log for release/production builds\n" +
        "      return\n" +
        "    }\n" +
        "    val logMessage =\n" +
        '      """\n' +
        "      $caller:\n" +
        "        notification.channelId: ${message.notification?.channelId}\n" +
        "        notification.vibrateTimings: ${message.notification?.vibrateTimings?.contentToString()}\n" +
        "        notification.body: ${message.notification?.body}\n" +
        "        notification.color: ${message.notification?.color}\n" +
        "        notification.sound: ${message.notification?.sound}\n" +
        "        notification.title: ${message.notification?.title}\n" +
        "        notification.collapseKey: ${message.collapseKey}\n" +
        "        data: ${message.data}\n" +
        '      """.trimIndent()\n' +
        "\n" +
        '    Log.i("expo-notifications", logMessage)\n' +
        "  }\n" +
        "\n",
      "",
    ],
  ],
  "RemoteMessage",
);

// Delete FCM-only source files.
remove("service/ExpoFirebaseMessagingService.kt");
remove("service/delegates/FirebaseMessagingDelegate.kt");
remove("service/interfaces/FirebaseMessagingDelegate.kt");
remove("tokens/interfaces/FirebaseTokenListener.kt");
remove("notifications/model/RemoteNotificationContent.kt");
remove("notifications/model/triggers/FirebaseNotificationTrigger.kt");
remove("notifications/RemoteMessageSerializer.java");
remove("notifications/background/BackgroundRemoteNotificationTaskConsumer.kt");

// Replace FCM-backed native modules with Google-free stubs.
stub(
  "tokens/PushTokenModule.kt",
  `package expo.modules.notifications.tokens

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val REGISTRATION_FAIL_CODE = "E_REGISTRATION_FAILED"

/**
 * Keeps the \`ExpoPushTokenManager\` native module registered without Firebase Cloud Messaging.
 * Paseo delivers push notifications over UnifiedPush instead.
 */
class PushTokenModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ExpoPushTokenManager")

    Events("onDevicePushToken")

    AsyncFunction("getDevicePushTokenAsync") { promise: Promise ->
      promise.reject(
        REGISTRATION_FAIL_CODE,
        "This build has no Firebase Cloud Messaging. Notifications arrive over UnifiedPush.",
        null
      )
    }

    AsyncFunction("unregisterForNotificationsAsync") { promise: Promise ->
      promise.resolve(null)
    }
  }
}
`,
);

stub(
  "topics/TopicSubscriptionModule.kt",
  `package expo.modules.notifications.topics

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val TOPIC_SUBSCRIBE_FAIL_CODE = "E_TOPIC_SUBSCRIBE_FAILED"
private const val TOPIC_UNSUBSCRIBE_FAIL_CODE = "E_TOPIC_UNSUBSCRIBE_FAILED"

/**
 * Keeps the \`ExpoTopicSubscriptionModule\` native module registered without Firebase Cloud Messaging.
 */
class TopicSubscriptionModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ExpoTopicSubscriptionModule")

    AsyncFunction("subscribeToTopicAsync") { topic: String, promise: Promise ->
      promise.reject(
        TOPIC_SUBSCRIBE_FAIL_CODE,
        "This build has no Firebase Cloud Messaging, so it cannot subscribe to the topic '$topic'.",
        null
      )
    }

    AsyncFunction("unsubscribeFromTopicAsync") { topic: String, promise: Promise ->
      promise.reject(
        TOPIC_UNSUBSCRIBE_FAIL_CODE,
        "This build has no Firebase Cloud Messaging, so it cannot unsubscribe from the topic '$topic'.",
        null
      )
    }
  }
}
`,
);

stub(
  "notifications/background/ExpoBackgroundNotificationTasksModule.kt",
  `package expo.modules.notifications.notifications.background

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Keeps the \`ExpoBackgroundNotificationTasksModule\` native module registered without Firebase.
 */
class ExpoBackgroundNotificationTasksModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ExpoBackgroundNotificationTasksModule")

    AsyncFunction("registerTaskAsync") { _: String -> null }

    AsyncFunction("unregisterTaskAsync") { _: String -> null }
  }
}
`,
);

function buildFromSource(name, directory) {
  const configPath = join(directory, "expo-module.config.json");
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  if (config.android?.publication !== undefined) {
    delete config.android.publication;
    writeDetached(configPath, `${JSON.stringify(config, null, 2)}\n`);
    edited.push(`${name}/expo-module.config.json`);
  }
  const mavenRepo = join(directory, "local-maven-repo");
  if (!existsSync(mavenRepo)) return;
  rmSync(mavenRepo, { recursive: true, force: true });
  removed.push(`${name}/local-maven-repo`);
}

function pruneEmptyDirectories(directory) {
  for (const entry of readdirSync(directory)) {
    const target = join(directory, entry);
    if (!statSync(target).isDirectory()) continue;
    pruneEmptyDirectories(target);
    if (readdirSync(target).length === 0) rmSync(target, { recursive: true, force: true });
  }
}

const leftovers = [];
function scan(directory) {
  for (const entry of readdirSync(directory)) {
    const target = join(directory, entry);
    if (statSync(target).isDirectory()) {
      scan(target);
      continue;
    }
    if (!/\.(kt|java|xml|gradle|json)$/u.test(entry)) continue;
    const text = readFileSync(target, "utf8")
      .replaceAll(/\/\*[\s\S]*?\*\//gu, "")
      .replaceAll(/<!--[\s\S]*?-->/gu, "")
      .replaceAll(/\/\/[^\n]*/gu, "");
    for (const pattern of [
      "com.google.firebase",
      "RemoteMessage",
      "FirebaseMessaging",
      "FirebaseNotificationTrigger",
      "RemoteNotificationContent",
      "RemoteMessageSerializer",
    ]) {
      if (text.includes(pattern)) {
        leftovers.push(`${target.replace(packageDir, "expo-notifications")}: ${pattern}`);
      }
    }
  }
}

buildFromSource("expo-notifications", packageDir);
buildFromSource("expo-camera", cameraDir);
pruneEmptyDirectories(sourceDir);

scan(androidDir);
for (const name of ["expo-notifications", "expo-camera"]) {
  const directory = name === "expo-camera" ? cameraDir : packageDir;
  const config = JSON.parse(readFileSync(join(directory, "expo-module.config.json"), "utf8"));
  if (config.android?.publication !== undefined) {
    leftovers.push(`${name}: still published as a prebuilt AAR`);
  }
  if (existsSync(join(directory, "local-maven-repo"))) {
    leftovers.push(`${name}/local-maven-repo still exists`);
  }
  if (name === "expo-notifications") {
    const modules = config.android?.modules ?? [];
    for (const moduleName of [
      "tokens.PushTokenModule",
      "topics.TopicSubscriptionModule",
      "background.ExpoBackgroundNotificationTasksModule",
    ]) {
      if (!modules.some((entry) => entry.endsWith(moduleName))) {
        leftovers.push(
          `expo-notifications/expo-module.config.json: ${moduleName} is not registered`,
        );
      }
    }
  }
}

if (leftovers.length > 0) {
  throw new Error(`strip-google: Google is still referenced:\n${leftovers.join("\n")}`);
}

const notificationsVersion = JSON.parse(
  readFileSync(join(packageDir, "package.json"), "utf8"),
).version;
const cameraVersion = JSON.parse(readFileSync(join(cameraDir, "package.json"), "utf8")).version;
process.stdout.write(
  `strip-google: no Firebase, no ML Kit — expo-notifications ${notificationsVersion} and expo-camera ${cameraVersion}\n` +
    `  build from source now: ${removed.length} paths removed, ${edited.length} files edited.\n`,
);
