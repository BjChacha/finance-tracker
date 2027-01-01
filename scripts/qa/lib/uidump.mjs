// Host-side client for the persistent on-device UI dump helper.
//
// Startup pushes the tiny dex helper, starts it through app_process (same classpath
// trick as /system/bin/uiautomator), forwards an ephemeral host port to the helper's
// abstract socket and verifies it answers `dump`. Every failure degrades gracefully:
// callers fall back to the stock `uiautomator dump` command for the whole run.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { sleep } from "./adb.mjs";

const JAR_REL = ["scripts", "qa", "uidump", "qa-ui-daemon.jar"];
const REMOTE_JAR = "/data/local/tmp/qa_ui_daemon.jar";
const SOCKET_NAME = "qa_ui_dump";
const CLASS = "com.qa.uidump.UiDaemon";

const states = new WeakMap();

function parseHeaderLine(header) {
  const ok = /^OK (\d+)(?:\s+(.*))?$/.exec(header);
  if (ok) return { ok: true, length: Number(ok[1]), idle: ok[2] ?? "ok" };
  if (/^ERR(?:\s+(.*))?$/.test(header)) return { ok: false, error: header };
  return { ok: false, error: `unexpected daemon response: ${header}` };
}

function protocolError(message) {
  const error = new Error(message);
  error.protocolError = true;
  return error;
}

function requestOnce(port, command, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    let chunks = [];
    let total = 0;
    let expected = null;
    let headerText = "";
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(new Error("daemon request timeout")));
    socket.on("error", (err) => finish(err));
    socket.on("connect", () => socket.write(`${command}\n`));
    socket.on("end", () => {
      if (!settled) finish(new Error("daemon closed connection before response"));
    });
    socket.on("data", (data) => {
      chunks.push(data);
      total += data.length;
      if (expected === null) {
        const buf = Buffer.concat(chunks, total);
        const nl = buf.indexOf(0x0a);
        if (nl < 0) return;
        headerText = buf.slice(0, nl).toString("utf8").trim();
        const parsed = parseHeaderLine(headerText);
        if (!parsed.ok) {
          finish(protocolError(parsed.error));
          return;
        }
        expected = { length: parsed.length, headerBytes: nl + 1, idle: parsed.idle };
        if (total < expected.headerBytes + parsed.length) return;
        const xml = buf
          .slice(expected.headerBytes, expected.headerBytes + parsed.length)
          .toString("utf8");
        finish(null, { xml, idle: expected.idle });
        return;
      }
      if (total >= expected.headerBytes + expected.length) {
        const buf = Buffer.concat(chunks, total);
        const xml = buf
          .slice(expected.headerBytes, expected.headerBytes + expected.length)
          .toString("utf8");
        finish(null, { xml, idle: expected.idle });
      }
    });
  });
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function tryPortConnect(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    let done = false;
    const end = (ok) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(400, () => end(false));
    socket.on("error", () => end(false));
    socket.on("connect", () => end(true));
  });
}

/**
 * Starts one helper per adb device. Returns { active, reason } and never throws.
 */
export async function startUiDaemon(dev, { repoRoot, quietMs = 40, idleTimeoutMs = 1200 } = {}) {
  const systemQuiet = Number(process.env.QA_UI_QUIET_MS);
  const systemTimeout = Number(process.env.QA_UI_IDLE_TIMEOUT_MS);
  const quiet = Number.isFinite(systemQuiet) && systemQuiet >= 0 ? systemQuiet : quietMs;
  const idleTimeout =
    Number.isFinite(systemTimeout) && systemTimeout > 0 ? systemTimeout : idleTimeoutMs;

  if (process.env.QA_STOCK_DUMP === "1") {
    return { active: false, reason: "QA_STOCK_DUMP=1" };
  }
  const jar = path.join(repoRoot, ...JAR_REL);
  if (!fs.existsSync(jar)) {
    return { active: false, reason: `missing ${jar}` };
  }
  try {
    // Remove any stale helper from an interrupted earlier run.
    dev.shell(["pkill", "-f", CLASS], { allowFailure: true });
    await sleep(120);
    dev.push(jar, REMOTE_JAR);
    const launch = dev.shellCommand(
      [
        `CLASSPATH=/system/framework/android.test.runner.jar:/system/framework/uiautomator.jar:${REMOTE_JAR}`,
        "ANDROID_DATA=/data/local/tmp",
        `nohup app_process /system/bin ${CLASS} </dev/null >/data/local/tmp/qa_ui_daemon.log 2>&1 &`,
      ].join(" "),
      { timeout: 15000, allowFailure: true },
    );
    if (launch.status !== 0) {
      return { active: false, reason: `launch failed: ${String(launch.stderr || launch.stdout).trim()}` };
    }
    let port = null;
    for (let attempt = 0; attempt < 24 && !port; attempt++) {
      await sleep(120);
      const fwd = dev.raw(["forward", "tcp:0", `localabstract:${SOCKET_NAME}`], {
        allowFailure: true,
      });
      const candidate = Number(String(fwd.stdout ?? "").trim());
      if (fwd.status === 0 && Number.isInteger(candidate) && candidate > 0) {
        for (let probe = 0; probe < 3; probe++) {
          if (await tryPortConnect(candidate)) {
            port = candidate;
            break;
          }
          await sleep(100);
        }
        if (!port) dev.raw(["forward", "--remove", `tcp:${candidate}`], { allowFailure: true });
      }
    }
    if (!port) {
      const log = dev.shell(["cat", "/data/local/tmp/qa_ui_daemon.log"], { allowFailure: true });
      dev.shell(["pkill", "-f", CLASS], { allowFailure: true });
      const tail = String(log.stdout ?? "").trim().split(/\r?\n/).slice(-2).join(" | ");
      return { active: false, reason: `helper did not start${tail ? `: ${tail}` : ""}` };
    }
    const state = { active: true, port, quiet, idleTimeout, disabled: false, reason: null };
    try {
      const probe = await requestOnce(port, `dump ${quiet} ${idleTimeout}`, 6000);
      if (!probe.xml.includes("<hierarchy")) {
        throw new Error("probe dump returned no hierarchy");
      }
    } catch (error) {
      dev.raw(["forward", "--remove", `tcp:${port}`], { allowFailure: true });
      dev.shell(["pkill", "-f", CLASS], { allowFailure: true });
      return { active: false, reason: String(error?.message ?? error) };
    }
    states.set(dev, state);
    return { active: true, reason: null };
  } catch (error) {
    try {
      dev.shell(["pkill", "-f", CLASS], { allowFailure: true });
    } catch {
      // best-effort
    }
    return { active: false, reason: String(error?.message ?? error) };
  }
}

export async function stopUiDaemon(dev) {
  const state = states.get(dev);
  if (!state) return;
  states.delete(dev);
  try {
    if (state.port) {
      await requestOnce(state.port, "quit", 1500).catch(() => {});
      dev.raw(["forward", "--remove", `tcp:${state.port}`], { allowFailure: true });
    }
  } catch {
    // best-effort
  }
  try {
    dev.shell(["pkill", "-f", CLASS], { allowFailure: true });
  } catch {
    // best-effort
  }
}

export function isUiDaemonActive(dev) {
  const state = states.get(dev);
  return Boolean(state && state.active && !state.disabled);
}

/** Returns { xml, idle } from the helper or null when unavailable/disabled. Protocol errors
 * (e.g. transient null-root during a route swap) are thrown with protocolError=true so the
 * caller can retry while keeping the helper alive. */
export async function dumpViaDaemon(dev) {
  const state = states.get(dev);
  if (!state || !state.active || state.disabled) return null;
  try {
    const result = await requestOnce(state.port, `dump ${state.quiet} ${state.idleTimeout}`, 7000);
    return result;
  } catch (error) {
    if (error?.protocolError) throw error;
    // Connection/process failure: stop the helper so the stock CLI can own UiAutomation.
    state.disabled = true;
    state.reason = String(error?.message ?? error);
    try {
      dev.shell(["pkill", "-f", CLASS], { allowFailure: true });
      await sleep(220);
    } catch {
      // best-effort
    }
    if (!state.warned) {
      state.warned = true;
      console.warn(
        `[qa] persistent UI dumper failed (${state.reason}); falling back to stock uiautomator dump`,
      );
    }
    return null;
  }
}

export const UI_DAEMON_SHELL = { SOCKET_NAME, CLASS, REMOTE_JAR };
