#!/usr/bin/env node
// Cross-shell adb resolver + thin CLI wrapper.
//
// Usage:
//   node scripts/adb.mjs --path
//   node scripts/adb.mjs devices
//   node scripts/adb.mjs shell input keyevent KEYCODE_WAKEUP
//
// Resolution order: $ADB, $ANDROID_HOME, $ANDROID_SDK_ROOT, the default SDK
// location under the user's home directory, then bare "adb" (PATH).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

export function resolveAdbPath(options = {}) {
  const env = options.env ?? process.env;
  const existsSync = options.existsSync ?? fs.existsSync;
  const platform = options.platform ?? process.platform;
  const homedir = options.homedir ?? os.homedir();
  if (env.ADB?.trim()) return env.ADB.trim();

  const exe = platform === "win32" ? "adb.exe" : "adb";
  const candidates = [];
  for (const sdk of [env.ANDROID_HOME, env.ANDROID_SDK_ROOT]) {
    if (sdk?.trim()) candidates.push(path.join(sdk.trim(), "platform-tools", exe));
  }
  candidates.push(
    platform === "win32"
      ? path.join(homedir, "AppData", "Local", "Android", "Sdk", "platform-tools", exe)
      : path.join(homedir, "Android", "Sdk", "platform-tools", exe),
  );
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return exe;
}

export function runAdb(args, options = {}) {
  const adb = options.adbPath ?? resolveAdbPath();
  return spawnSync(adb, args, {
    stdio: options.stdio ?? "inherit",
    encoding: "utf8",
    env: options.env ?? process.env,
  });
}

function main(argv) {
  if (argv[0] === "--path" || argv[0] === "-p") {
    const adbPath = resolveAdbPath();
    console.log(adbPath);
    return fs.existsSync(adbPath) || adbPath === (process.platform === "win32" ? "adb.exe" : "adb") ? 0 : 1;
  }
  const result = runAdb(argv);
  if (result.error) {
    console.error(`failed to launch adb: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
