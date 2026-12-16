# FORK(unified-push): upstream enables R8 minification in release builds
# (enableMinifyInReleaseBuilds in app.config.js), which renames these classes.
# scripts/fork/verify-apk-no-google.mjs requires them under their original names,
# and PaseoUnifiedPushService is also referenced by name from AndroidManifest.xml.
-keep class sh.paseo.unifiedpush.PaseoUnifiedPushModule { *; }
-keep class sh.paseo.unifiedpush.PaseoUnifiedPushService { *; }