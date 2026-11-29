/**
 * Verifies a built Android APK defines no Google Firebase, ML Kit, GMS, or datatransport classes,
 * ships no Firebase / Play Services resource markers, and registers the required
 * expo-notifications stubs and PaseoUnifiedPush classes.
 *
 * Parses each `.dex` file's `class_defs` table so `compileOnly` type references inside
 * `expo-camera` do not false-positive while any actually packaged Google class fails the build.
 *
 * Usage: node scripts/fork/verify-apk-no-google.mjs <path-to-apk>
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const apkArg = process.argv[2];
if (!apkArg) {
  console.error("Usage: node scripts/fork/verify-apk-no-google.mjs <path-to-apk>");
  process.exit(1);
}
const apkPath = resolve(apkArg);
if (!existsSync(apkPath)) {
  console.error(`verify-apk-no-google: APK not found at ${apkPath}`);
  process.exit(1);
}

function readUleb128(buf, offset) {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const byte = buf[pos];
    pos += 1;
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result, nextOffset: pos };
}

function readDexDefinedClasses(dex) {
  const magic = dex.subarray(0, 4).toString("ascii");
  if (magic !== "dex\n") {
    throw new Error("Invalid DEX magic");
  }
  const stringIdsOff = dex.readUInt32LE(60);
  const typeIdsOff = dex.readUInt32LE(68);
  const classDefsSize = dex.readUInt32LE(96);
  const classDefsOff = dex.readUInt32LE(100);

  const classes = [];
  for (let i = 0; i < classDefsSize; i += 1) {
    const classIdx = dex.readUInt32LE(classDefsOff + i * 32);
    const descriptorIdx = dex.readUInt32LE(typeIdsOff + classIdx * 4);
    const stringDataOff = dex.readUInt32LE(stringIdsOff + descriptorIdx * 4);
    const { nextOffset } = readUleb128(dex, stringDataOff);
    let end = nextOffset;
    while (end < dex.length && dex[end] !== 0) {
      end += 1;
    }
    classes.push(dex.subarray(nextOffset, end).toString("utf8"));
  }
  return classes;
}

const entries = execFileSync("unzip", ["-Z1", apkPath], { encoding: "utf8" })
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean);

const failures = [];

for (const entry of entries) {
  if (/^(firebase-|play-services-)/.test(entry)) {
    failures.push(`Forbidden Google resource entry: ${entry}`);
  }
}

const dexEntries = entries.filter((entry) => entry.endsWith(".dex"));
if (dexEntries.length === 0) {
  failures.push("APK contains no .dex entries");
}

const forbiddenPrefixes = [
  "Lcom/google/firebase/",
  "Lcom/google/mlkit/",
  "Lcom/google/android/gms/",
  "Lcom/google/android/datatransport/",
];

const definedClasses = new Set();
const allDexBuffers = [];
for (const entry of dexEntries) {
  const dex = execFileSync("unzip", ["-p", apkPath, entry], { maxBuffer: 256 * 1024 * 1024 });
  allDexBuffers.push(dex);
  for (const descriptor of readDexDefinedClasses(dex)) {
    definedClasses.add(descriptor);
    for (const prefix of forbiddenPrefixes) {
      if (descriptor.startsWith(prefix)) {
        failures.push(`Forbidden Google class packaged in ${entry}: ${descriptor}`);
      }
    }
  }
}

const allDex = Buffer.concat(allDexBuffers);
const requiredMarkers = [
  "ExpoPushTokenManager",
  "ExpoTopicSubscriptionModule",
  "ExpoBackgroundNotificationTasksModule",
  "PaseoUnifiedPushModule",
  "PaseoUnifiedPushService",
];
for (const marker of requiredMarkers) {
  if (allDex.indexOf(Buffer.from(marker, "utf8")) === -1) {
    failures.push(`Missing required native class/module in DEX: ${marker}`);
  }
}

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`::error::${apkPath}: ${failure}`);
  }
  process.exit(1);
}

process.stdout.write(
  `verify-apk-no-google: OK (${dexEntries.length} dex files, ${definedClasses.size} defined classes, 0 Google classes packaged, all UnifiedPush & notification modules present)\n`,
);
