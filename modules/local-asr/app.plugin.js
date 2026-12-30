const fs = require("fs");
const path = require("path");
const {
  AndroidConfig,
  withDangerousMod,
  withGradleProperties,
} = require("expo/config-plugins");

const PICK_FIRSTS = [
  "**/libc++_shared.so",
  "**/libonnxruntime.so",
  "**/libsherpa-onnx-jni.so",
];

const PROGUARD_START = "# >>> local-asr (sherpa-onnx / onnxruntime)";
const PROGUARD_END = "# <<< local-asr (sherpa-onnx / onnxruntime)";
const PROGUARD_RULES = [
  PROGUARD_START,
  "-keep class com.k2fsa.sherpa.onnx.** { *; }",
  "-keep class ai.onnxruntime.** { *; }",
  "-dontwarn org.apache.commons.compress.**",
  PROGUARD_END,
].join("\n");

function withLocalAsrPackaging(config) {
  return withGradleProperties(config, (mod) => {
    const key = "android.packagingOptions.pickFirsts";
    const existing = mod.modResults.find((item) => item.type === "property" && item.key === key);
    const currentValues = existing?.value
      ? String(existing.value)
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
    const merged = Array.from(new Set([...currentValues, ...PICK_FIRSTS]));
    mod.modResults = mod.modResults.filter((item) => !(item.type === "property" && item.key === key));
    mod.modResults.push({
      type: "property",
      key,
      value: merged.join(","),
    });
    return mod;
  });
}

function withLocalAsrProguard(config) {
  return withDangerousMod(config, [
    "android",
    async (mod) => {
      const proguardPath = path.join(
        mod.modRequest.platformProjectRoot,
        "app",
        "proguard-rules.pro",
      );
      let contents = "";
      try {
        contents = await fs.promises.readFile(proguardPath, "utf8");
      } catch {
        contents = "";
      }
      if (!contents.includes(PROGUARD_START)) {
        const separator = contents.length === 0 || contents.endsWith("\n") ? "\n" : "\n\n";
        await fs.promises.mkdir(path.dirname(proguardPath), { recursive: true });
        await fs.promises.writeFile(
          proguardPath,
          `${contents}${separator}${PROGUARD_RULES}\n`,
          "utf8",
        );
      }
      return mod;
    },
  ]);
}

function withLocalAsr(config) {
  config = AndroidConfig.Permissions.withPermissions(config, [
    "android.permission.RECORD_AUDIO",
  ]);
  config = withLocalAsrPackaging(config);
  config = withLocalAsrProguard(config);
  return config;
}

module.exports = withLocalAsr;
