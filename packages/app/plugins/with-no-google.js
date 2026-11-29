const fs = require("node:fs");
const path = require("node:path");
const {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withGradleProperties,
} = require("expo/config-plugins");

/**
 * FORK(unified-push): Keeps Google's ML Kit and Firebase manifest entries out of the Android APK.
 *
 * - Sets `expo.camera.barcode-scanner-enabled=false` and `expo.camera.document-scanner-enabled=false`
 *   so `expo-camera` declares ML Kit / Play Services code-scanner dependencies as `compileOnly`.
 * - Adds R8 `-dontwarn` rules for those compileOnly classes.
 * - Removes Firebase notification default icon/color metadata written by `expo-notifications`
 *   and marks `com.google.mlkit.vision.DEPENDENCIES` for manifest merger removal.
 */
const BARCODE_SCANNER_PROPERTY = "expo.camera.barcode-scanner-enabled";
const DOCUMENT_SCANNER_PROPERTY = "expo.camera.document-scanner-enabled";
const MLKIT_DEPENDENCIES_METADATA = "com.google.mlkit.vision.DEPENDENCIES";
const GMS_MODULE_DEPENDENCIES_SERVICE = "com.google.android.gms.metadata.ModuleDependencies";
const REMOVED_PERMISSIONS = [
  "com.google.android.c2dm.permission.RECEIVE",
  "com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE",
];

const REMOVED_METADATA = new Set([
  MLKIT_DEPENDENCIES_METADATA,
  "com.google.firebase.messaging.default_notification_color",
  "com.google.firebase.messaging.default_notification_icon",
]);

const MLKIT_DONTWARN_RULES = [
  "-dontwarn com.google.mlkit.**",
  "-dontwarn com.google.android.gms.vision.**",
  "-dontwarn com.google.android.gms.tasks.**",
].join("\n");
const RULES_MARKER = "# with-no-google";

/** @type {import('expo/config-plugins').ConfigPlugin} */
function withNoGoogle(config) {
  config = withGradleProperties(config, (modConfig) => {
    for (const property of [BARCODE_SCANNER_PROPERTY, DOCUMENT_SCANNER_PROPERTY]) {
      modConfig.modResults = AndroidConfig.BuildProperties.updateAndroidBuildProperty(
        modConfig.modResults,
        property,
        "false",
      );
    }
    return modConfig;
  });

  config = withAppBuildGradle(config, (modConfig) => {
    const appDir = path.join(modConfig.modRequest.platformProjectRoot, "app");
    if (fs.existsSync(appDir)) {
      const rulesFile = path.join(appDir, "proguard-rules.pro");
      const current = fs.existsSync(rulesFile) ? fs.readFileSync(rulesFile, "utf8") : "";
      if (!current.includes(RULES_MARKER)) {
        fs.appendFileSync(
          rulesFile,
          `\n${RULES_MARKER}: ML Kit classes in expo-camera are compileOnly.\n${MLKIT_DONTWARN_RULES}\n`,
        );
      }
    }
    return modConfig;
  });

  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    const application = manifest.application?.[0];
    if (!application) return modConfig;
    manifest.$ = { ...manifest.$, "xmlns:tools": "http://schemas.android.com/tools" };
    const metadata = application["meta-data"] ?? [];
    application["meta-data"] = metadata.filter(
      (entry) => !REMOVED_METADATA.has(entry.$?.["android:name"]),
    );
    application["meta-data"].push({
      $: { "android:name": MLKIT_DEPENDENCIES_METADATA, "tools:node": "remove" },
    });
    const services = application.service ?? [];
    application.service = services.filter(
      (entry) => entry.$?.["android:name"] !== GMS_MODULE_DEPENDENCIES_SERVICE,
    );
    application.service.push({
      $: { "android:name": GMS_MODULE_DEPENDENCIES_SERVICE, "tools:node": "remove" },
    });
    const permissions = manifest["uses-permission"] ?? [];
    manifest["uses-permission"] = permissions.filter(
      (entry) => !REMOVED_PERMISSIONS.includes(entry.$?.["android:name"]),
    );
    for (const permission of REMOVED_PERMISSIONS) {
      manifest["uses-permission"].push({
        $: { "android:name": permission, "tools:node": "remove" },
      });
    }
    return modConfig;
  });
}

module.exports = withNoGoogle;
