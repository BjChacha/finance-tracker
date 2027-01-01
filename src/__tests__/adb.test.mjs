import path from "node:path";
import { resolveAdbPath } from "../../scripts/adb.mjs";

const platform = process.platform;
const exe = platform === "win32" ? "adb.exe" : "adb";
const root = path.parse(process.cwd()).root;
const home = path.join(root, "fake-home");
const sdkA = path.join(root, "fake-sdk-a");
const sdkB = path.join(root, "fake-sdk-b");
const inSdk = (sdk) => path.join(sdk, "platform-tools", exe);
const defaultSdk =
  platform === "win32"
    ? path.join(home, "AppData", "Local", "Android", "Sdk", "platform-tools", exe)
    : path.join(home, "Android", "Sdk", "platform-tools", exe);

describe("resolveAdbPath", () => {
  it("prefers an explicit ADB environment variable", () => {
    expect(
      resolveAdbPath({
        env: { ADB: "  /custom/adb  ", ANDROID_HOME: sdkA },
        homedir: home,
        platform,
        existsSync: () => true,
      }),
    ).toBe("/custom/adb");
  });

  it("uses ANDROID_HOME before ANDROID_SDK_ROOT", () => {
    const expected = inSdk(sdkA);
    expect(
      resolveAdbPath({
        env: { ANDROID_HOME: sdkA, ANDROID_SDK_ROOT: sdkB },
        homedir: home,
        platform,
        existsSync: (candidate) => candidate === expected,
      }),
    ).toBe(expected);
  });

  it("falls back to ANDROID_SDK_ROOT when ANDROID_HOME is absent or missing", () => {
    const expected = inSdk(sdkB);
    expect(
      resolveAdbPath({
        env: { ANDROID_HOME: sdkA, ANDROID_SDK_ROOT: sdkB },
        homedir: home,
        platform,
        existsSync: (candidate) => candidate === expected,
      }),
    ).toBe(expected);
  });

  it("finds the default user SDK installation", () => {
    expect(
      resolveAdbPath({
        env: {},
        homedir: home,
        platform,
        existsSync: (candidate) => candidate === defaultSdk,
      }),
    ).toBe(defaultSdk);
  });

  it("returns the bare executable name when no SDK is found", () => {
    expect(
      resolveAdbPath({
        env: {},
        homedir: home,
        platform,
        existsSync: () => false,
      }),
    ).toBe(exe);
  });
});
