const fs = require("fs");
const path = require("path");
const { withAndroidManifest, withDangerousMod, withMainApplication } = require("expo/config-plugins");

function withSoulBluetooth(config) {
  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults;
    manifest.manifest["uses-permission"] = manifest.manifest["uses-permission"] || [];
    for (const perm of [
      "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
      "com.termux.permission.RUN_COMMAND",
    ]) {
      if (!manifest.manifest["uses-permission"].some((p) => p.$?.["android:name"] === perm)) {
        manifest.manifest["uses-permission"].push({ $: { "android:name": perm } });
      }
    }

    const app = manifest.manifest.application?.[0];
    if (app) {
      app.$ = app.$ || {};
      app.$["android:usesCleartextTraffic"] = "true";
      app.service = app.service || [];
      const svcName = ".SoulBridgeService";
      if (!app.service.some((s) => s.$?.["android:name"] === svcName)) {
        app.service.push({
          $: {
            "android:name": svcName,
            "android:exported": "false",
            "android:foregroundServiceType": "connectedDevice|dataSync",
          },
        });
      }
    }
    return cfg;
  });

  config = withMainApplication(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (!contents.includes("SoulBluetoothPackage")) {
      if (contents.includes("packages.apply {")) {
        contents = contents.replace(
          "packages.apply {",
          "packages.apply {\n              add(SoulBluetoothPackage())"
        );
      } else if (contents.includes("val packages = PackageList(this).packages")) {
        contents = contents.replace(
          "val packages = PackageList(this).packages",
          "val packages = PackageList(this).packages\n            packages.add(SoulBluetoothPackage())"
        );
      } else {
        throw new Error("withSoulBluetooth: Could not locate PackageList in MainApplication.kt");
      }
      cfg.modResults.contents = contents;
    }
    return cfg;
  });

  config = withDangerousMod(config, [
    "android",
    async (cfg) => {
      const srcDir = path.join(cfg.modRequest.projectRoot, "native-android");
      const dstDir = path.join(
        cfg.modRequest.platformProjectRoot,
        "app/src/main/java/com/sentient/soul/rn"
      );
      fs.mkdirSync(dstDir, { recursive: true });
      for (const file of [
        "SoulBluetoothModule.kt",
        "SoulBluetoothPackage.kt",
        "SoulBridgeService.kt",
        "SoulTerminalModule.kt",
      ]) {
        const src = path.join(srcDir, file);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(dstDir, file));
        }
      }
      return cfg;
    },
  ]);

  return config;
}

module.exports = withSoulBluetooth;
