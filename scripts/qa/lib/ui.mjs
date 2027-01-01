// Deterministic uiautomator XML parsing and semantic selector matching.
// No natural-language inference: selectors only match text / content-desc / resource-id / point.
import { sleep } from "./adb.mjs";
import { dumpViaDaemon } from "./uidump.mjs";

export function decodeXmlEntities(value) {
  return String(value ?? "").replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g,
    (whole, hex, dec, named) => {
      if (hex) return String.fromCodePoint(parseInt(hex, 16));
      if (dec) return String.fromCodePoint(parseInt(dec, 10));
      switch (named) {
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "amp":
          return "&";
        case "quot":
          return '"';
        case "apos":
          return "'";
        case "nbsp":
          return " ";
        default:
          return whole;
      }
    },
  );
}

export function normalizeText(value) {
  return decodeXmlEntities(value)
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/[\s\u00a0]+/g, " ")
    .trim();
}

function parseAttributes(tag) {
  const attrs = {};
  const body = tag.replace(/^<node\b/, "").replace(/\/?>$/, "");
  const re = /([A-Za-z0-9_:.-]+)="([^"]*)"/g;
  let match;
  while ((match = re.exec(body))) {
    attrs[match[1]] = decodeXmlEntities(match[2]);
  }
  return attrs;
}

function parseBounds(value) {
  const match = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(String(value ?? ""));
  if (!match) return null;
  const [x1, y1, x2, y2] = match.slice(1).map((n) => Number(n));
  return {
    x1,
    y1,
    x2,
    y2,
    width: Math.max(0, x2 - x1),
    height: Math.max(0, y2 - y1),
    cx: Math.round((x1 + x2) / 2),
    cy: Math.round((y1 + y2) / 2),
  };
}

/**
 * Parse a `uiautomator dump` XML document into a flat, document-ordered node list with
 * parent/child links. `visible` means the node has positive area and its centre lies on screen.
 */
export function parseUiXml(xml, screenOverride) {
  const nodes = [];
  const stack = [];
  let rootOrder = 0;
  const screen = screenOverride ?? { x1: 0, y1: 0, x2: 1200, y2: 2608 };
  const tokenRe = /<(\/?)(node)\b[^>]*?(\/?)>/g;
  let token;
  while ((token = tokenRe.exec(xml))) {
    const isClose = token[1] === "/";
    const isSelfClosing = token[3] === "/";
    if (isClose) {
      stack.pop();
      continue;
    }
    const attrs = parseAttributes(token[0]);
    const bounds = parseBounds(attrs.bounds);
    const node = {
      order: rootOrder++,
      text: normalizeText(attrs.text),
      rawText: attrs.text ?? "",
      desc: normalizeText(attrs["content-desc"]),
      rawDesc: attrs["content-desc"] ?? "",
      id: attrs["resource-id"] ?? "",
      className: attrs.class ?? "",
      package: attrs.package ?? "",
      clickable: attrs.clickable === "true",
      enabled: attrs.enabled !== "false",
      focusable: attrs.focusable === "true",
      focused: attrs.focused === "true",
      selected: attrs.selected === "true",
      checked: attrs.checked === "true",
      bounds,
      parent: stack.length ? stack[stack.length - 1] : null,
      children: [],
    };
    if (node.parent) node.parent.children.push(node);
    nodes.push(node);
    if (!isSelfClosing) stack.push(node);
  }

  const firstWithBounds = nodes.find((n) => n.bounds && n.bounds.width > 0 && n.bounds.height > 0);
  const effectiveScreen = screenOverride ??
    (firstWithBounds
      ? {
          x1: 0,
          y1: 0,
          x2: Math.max(screen.x2, firstWithBounds.bounds.x2),
          y2: Math.max(screen.y2, firstWithBounds.bounds.y2),
        }
      : screen);
  for (const node of nodes) {
    const b = node.bounds;
    node.visible =
      !!b &&
      b.width > 1 &&
      b.height > 1 &&
      b.cx >= effectiveScreen.x1 &&
      b.cx < effectiveScreen.x2 &&
      b.cy >= effectiveScreen.y1 &&
      b.cy < effectiveScreen.y2;
  }
  return { nodes, screen: effectiveScreen };
}

export function parseUiDump(xml) {
  return parseUiXml(xml);
}

function matchesId(nodeId, wanted) {
  if (!nodeId || !wanted) return false;
  const clean = String(wanted);
  if (nodeId === clean) return true;
  if (nodeId.endsWith(`:id/${clean}`)) return true;
  if (nodeId.endsWith(`/${clean}`)) return true;
  return false;
}

function selectorKeys(selector) {
  return ["text", "text_contains", "desc", "id", "point"].filter((k) => selector[k] !== undefined);
}

/**
 * Match a single node against a selector. Strings are relaxed shorthand: exact visible text OR
 * exact content-desc (icon-only buttons carry their label in content-desc).
 */
export function nodeMatches(node, selector, { stringMatchesDesc = true } = {}) {
  if (selector === null || selector === undefined) return false;
  if (typeof selector === "string" || typeof selector === "number") {
    const wanted = normalizeText(selector);
    if (node.text && node.text === wanted) return true;
    return stringMatchesDesc && node.desc === wanted;
  }
  if (selector.point) return false; // point is resolved directly, not by node matching
  let constrained = false;
  if (selector.text !== undefined) {
    constrained = true;
    const wanted = normalizeText(selector.text);
    // React Native often merges a button's visible label into content-desc (the child text
    // node disappears from the accessibility tree). Treat the merged label as visible text.
    if (node.text !== wanted && node.desc !== wanted) return false;
  }
  if (selector.text_contains !== undefined) {
    constrained = true;
    const needle = normalizeText(selector.text_contains);
    if (!node.text.includes(needle) && !node.desc.includes(needle)) return false;
  }
  if (selector.desc !== undefined) {
    constrained = true;
    if (node.desc !== normalizeText(selector.desc)) return false;
  }
  if (selector.id !== undefined) {
    constrained = true;
    if (!matchesId(node.id, selector.id)) return false;
  }
  return constrained;
}

/**
 * Find matching nodes in document order. By default only on-screen nodes are considered.
 * `selector.index` selects the Nth match after filtering. A missing selector field on point
 * selectors returns an empty list (callers handle point coordinates directly).
 */
export function findNodes(tree, selector, options = {}) {
  const { visibleOnly = true, scopeNodes = null } = options;
  if (selector && typeof selector === "object" && selector.point) return [];
  const pool = (scopeNodes ?? tree.nodes).filter((n) => {
    if (!visibleOnly) return true;
    return n.visible;
  });
  const matched = pool.filter((node) => nodeMatches(node, selector));
  if (selector && typeof selector === "object" && Number.isInteger(selector.index)) {
    return matched[selector.index] ? [matched[selector.index]] : [];
  }
  return matched;
}

export function isSelectorAbsent(selector) {
  return typeof selector === "object" && selector !== null && selector.absent === true;
}

export function selectorLabel(selector) {
  if (typeof selector === "string") return JSON.stringify(selector);
  if (!selector) return String(selector);
  if (selector.point) return `point(${selector.point.join(",")})`;
  const parts = [];
  for (const key of ["text", "text_contains", "desc", "id"]) {
    if (selector[key] !== undefined) parts.push(`${key}=${JSON.stringify(selector[key])}`);
  }
  if (selector.index !== undefined) parts.push(`index=${selector.index}`);
  if (selector.absent) parts.push("absent");
  return `{${parts.join(", ")}}`;
}

export function describeCandidate(node) {
  return {
    text: node.text,
    desc: node.desc,
    id: node.id,
    class: node.className.split(".").pop(),
    bounds: node.bounds
      ? `[${node.bounds.x1},${node.bounds.y1}][${node.bounds.x2},${node.bounds.y2}]`
      : null,
    clickable: node.clickable,
  };
}

export function centerOf(selector, tree) {
  if (selector && typeof selector === "object" && selector.point) {
    return { x: selector.point[0], y: selector.point[1] };
  }
  const matches = findNodes(tree, selector);
  if (!matches.length) return null;
  const node = matches[0];
  if (!node.bounds) return null;
  return { x: node.bounds.cx, y: node.bounds.cy, node };
}

export function screenCenter(tree) {
  return {
    x: Math.round((tree.screen.x1 + tree.screen.x2) / 2),
    y: Math.round((tree.screen.y1 + tree.screen.y2) / 2),
    width: tree.screen.x2 - tree.screen.x1,
    height: tree.screen.y2 - tree.screen.y1,
  };
}

/** Dump and parse the current UI. Uses the persistent helper when available, otherwise retries
 * the stock `uiautomator dump` CLI. */
export async function dumpUi(dev, { timeoutMs = 12000, retries = 4 } = {}) {
  let daemonError = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const fast = await dumpViaDaemon(dev);
      if (fast === null) break;
      if (typeof fast.xml === "string" && fast.xml.includes("<hierarchy")) {
        const tree = parseUiXml(fast.xml);
        tree.xml = fast.xml;
        tree.source = "daemon";
        tree.idle = fast.idle ?? "ok";
        return tree;
      }
      daemonError = new Error("persistent UI dumper returned no hierarchy");
      await sleep(80);
    } catch (error) {
      if (error?.protocolError) {
        daemonError = error;
        await sleep(90);
        continue;
      }
      break;
    }
  }
  if (daemonError) throw daemonError;
  const remote = "/sdcard/qa_ui.xml";
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      // Remove the previous dump first so a failed `uiautomator dump` can never leave us
      // parsing stale XML from an earlier screen or even an earlier test case.
      dev.shell(["rm", "-f", remote], { allowFailure: true });
      const dump = dev.shell(["uiautomator", "dump", remote], {
        timeout: timeoutMs,
        allowFailure: true,
      });
      const out = `${dump.stdout ?? ""}\n${dump.stderr ?? ""}`;
      if (/ERROR/i.test(out) && !/dumped to/i.test(out)) {
        lastError = new Error(`uiautomator dump failed: ${out.trim()}`);
        await sleep(320 + attempt * 180);
        continue;
      }
      const xml = dev.execOut(["cat", remote], { timeout: timeoutMs, allowFailure: true }).stdout;
      if (typeof xml === "string" && xml.includes("<hierarchy") && xml.includes("<node")) {
        const tree = parseUiXml(xml);
        tree.xml = xml;
        tree.source = "stock";
        return tree;
      }
      lastError = new Error(
        `uiautomator dump produced no hierarchy (exit ${dump.status}): ${out.trim()}`,
      );
    } catch (error) {
      lastError = error;
    }
    await sleep(280);
  }
  throw lastError ?? new Error("uiautomator dump failed");
}

/**
 * Poll until predicate(tree) succeeds. With the persistent dumper a successful match is
 * confirmed once after a short settle delay so animations/route transitions cannot hand back
 * mid-flight bounds (the stock CLI's 1s idle wait effectively did this implicitly).
 */
export async function waitForTree(
  dev,
  predicate,
  { timeoutMs = 10000, intervalMs = 90, settleMs = 140 } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let lastTree = null;
  let lastError = null;
  while (Date.now() <= deadline) {
    try {
      lastTree = await dumpUi(dev, { retries: 1 });
      const verdict = predicate(lastTree);
      if (verdict === true || (verdict && verdict.ok)) {
        if (lastTree.source === "daemon" && settleMs > 0) {
          await sleep(Math.min(settleMs, Math.max(0, deadline - Date.now())));
          const confirm = await dumpUi(dev, { retries: 1 });
          const confirmVerdict = predicate(confirm);
          if (confirmVerdict === true || (confirmVerdict && confirmVerdict.ok)) {
            return {
              ok: true,
              tree: confirm,
              detail: confirmVerdict === true ? null : confirmVerdict?.detail ?? null,
            };
          }
          lastTree = confirm;
        } else {
          return { ok: true, tree: lastTree, detail: verdict === true ? null : verdict?.detail ?? null };
        }
      }
    } catch (error) {
      lastError = error;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  }
  return {
    ok: false,
    tree: lastTree,
    error: lastError,
    detail: lastError?.message ?? "condition not met before timeout",
  };
}
