// Thin, deterministic adb driver for the QA UI runner.
//
// All calls use an explicit device serial and never go through a shell on the host, so
// Chinese text, `&` in deep links and base64 payloads survive unchanged on Windows.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { resolveAdbPath } from "../../adb.mjs";

export const APP_ID = "com.anonymous.financetracker";
export const MAIN_ACTIVITY = "com.anonymous.financetracker/.MainActivity";
export const KEYPAD_ACTIVITY = "expo.modules.quickkeypad.QuickKeypadActivity";
export const DEEP_LINK_SCHEME = "finance-tracker";
export const QA_IME_ID = "com.qa.adbime/.AdbImeService";
export const QA_IME_RECEIVER = "com.qa.adbime/.InputReceiver";

const UTF8_ENV = { ...process.env, MSYS_NO_PATHCONV: "1", MSYS2_ARG_CONV_EXCL: "*" };
const MAX_BUFFER = 64 * 1024 * 1024;

export class AdbError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "AdbError";
    Object.assign(this, details);
  }
}

export function parseDevices(stdout) {
  return String(stdout ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("List of devices"))
    .map((line) => {
      const [serial, state] = line.split(/\s+/);
      return { serial, state };
    })
    .filter((d) => d.serial && d.state);
}

export function pickEmulatorSerial(stdout) {
  const devices = parseDevices(stdout);
  return (
    devices.find((d) => d.state === "device" && d.serial.startsWith("emulator-"))?.serial ??
    devices.find((d) => d.state === "device")?.serial ??
    null
  );
}

export function createAdb({ serial, adbPath = resolveAdbPath(), cwd } = {}) {
  const call = (args, options = {}) => {
    const full = serial ? ["-s", serial, ...args] : args;
    const res = spawnSync(adbPath, full, {
      cwd,
      input: options.input,
      encoding: options.binary ? null : "utf8",
      timeout: options.timeout ?? 20000,
      maxBuffer: MAX_BUFFER,
      env: UTF8_ENV,
      windowsHide: true,
    });
    if (res.error) {
      throw new AdbError(`adb failed to spawn: ${res.error.message}`, { args: full });
    }
    const stdout = res.stdout ?? (options.binary ? Buffer.alloc(0) : "");
    const stderr = res.stderr ?? "";
    if (res.status !== 0 && !options.allowFailure) {
      const textOut = Buffer.isBuffer(stdout) ? stdout.toString("utf8") : stdout;
      throw new AdbError(
        `adb ${full.join(" ")} exited ${res.status}: ${String(stderr || textOut).trim()}`,
        { args: full, status: res.status, stdout: textOut, stderr: String(stderr) },
      );
    }
    return { status: res.status ?? 1, stdout, stderr: String(stderr) };
  };

  return {
    serial,
    adbPath,
    raw: call,
    shell(args, options = {}) {
      return call(["shell", ...args], options);
    },
    /** Run one command string inside the device shell (quotes/redirections parsed on device). */
    shellCommand(command, options = {}) {
      return call(["shell", command], options);
    },
    execOut(args, options = {}) {
      return call(["exec-out", ...args], options);
    },
    exec(args, options = {}) {
      return call(["exec-out", ...args], options);
    },
    push(localPath, remotePath) {
      return call(["push", localPath, remotePath], { timeout: 60000 });
    },
    pull(remotePath, localPath) {
      return call(["pull", remotePath, localPath], { timeout: 60000 });
    },
    binary(args, options = {}) {
      return call(args, { ...options, binary: true });
    },
    /** Start adb asynchronously (used for screenrecord while a UI trigger runs). */
    spawn(args, options = {}) {
      const full = serial ? ["-s", serial, ...args] : args;
      return spawn(adbPath, full, {
        cwd,
        env: UTF8_ENV,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    },
  };
}

export function resolveDevice({ serial, cwd } = {}) {
  const adbPath = resolveAdbPath();
  const probe = createAdb({ adbPath, cwd });
  const listed = probe.raw(["devices"], { allowFailure: true });
  const chosen = serial ?? process.env.QA_SERIAL ?? pickEmulatorSerial(listed.stdout);
  if (!chosen) {
    throw new AdbError(
      `No online Android device found. adb devices:\n${listed.stdout || listed.stderr}`,
    );
  }
  const dev = createAdb({ serial: chosen, adbPath, cwd });
  const state = dev.raw(["get-state"], { allowFailure: true }).stdout.trim();
  if (state !== "device") {
    throw new AdbError(`Device ${chosen} is not ready (state: ${state || "unknown"})`);
  }
  const avd = dev.shell(["getprop", "ro.boot.qemu.avd_name"], { allowFailure: true }).stdout.trim();
  return { ...dev, avd: avd || null };
}

export function ensureIme(dev, { repoRoot }) {
  const listed = dev.shell(["ime", "list", "-s"]).stdout;
  if (!listed.includes(QA_IME_ID)) {
    const apk = path.join(repoRoot, "scripts", "qa", "ime", "adb-ime.apk");
    if (!fs.existsSync(apk)) {
      throw new AdbError(
        `QA helper IME is not installed and ${apk} is missing. Run scripts/qa/ime/build.ps1 first.`,
      );
    }
    dev.raw(["install", "-r", apk], { timeout: 120000 });
  }
  dev.shell(["ime", "enable", QA_IME_ID], { allowFailure: true });
  dev.shell(["ime", "set", QA_IME_ID]);
}

export function screenshotPng(dev) {
  const res = dev.binary(["exec-out", "screencap", "-p"], { timeout: 20000 });
  if (
    !Buffer.isBuffer(res.stdout) ||
    res.stdout.length < 64 ||
    res.stdout[0] !== 0x89 ||
    res.stdout[1] !== 0x50 ||
    res.stdout[2] !== 0x4e ||
    res.stdout[3] !== 0x47
  ) {
    throw new AdbError(
      `screencap did not return a PNG (${Buffer.isBuffer(res.stdout) ? res.stdout.length : 0} bytes)`,
    );
  }
  return res.stdout;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
