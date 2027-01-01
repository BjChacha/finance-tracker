// Emulator fixture preparation driven by declarative precondition labels.
//
// The app is a debuggable release build (com.anonymous.financetracker), so fixtures work through
// `adb exec-out run-as` + host-side SQLite edits. Every case starts from a clean data dir restored
// from a one-time first-launch snapshot, then applies only its declared preconditions.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { AdbError, APP_ID, DEEP_LINK_SCHEME, sleep } from "./adb.mjs";
import { dumpUi } from "./ui.mjs";

export class FixtureError extends Error {
  constructor(message) {
    super(message);
    this.name = "FixtureError";
  }
}

const DB_REMOTE = "files/SQLite/finance.db";
const DB_NAME = "finance.db";
const PUSH_TMP = "/data/local/tmp/qa_push.tmp";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** Minimal ustar writer for 1 DB + a handful of small XML prefs (no host tar dependency). */
function buildRestoreTar(entries) {
  const chunks = [];
  for (const { name, data } of entries) {
    const header = Buffer.alloc(512, 0);
    header.write(name, 0, 100, "utf8");
    header.write("0000644\0", 100, 8, "ascii");
    header.write("0000000\0", 108, 8, "ascii");
    header.write("0000000\0", 116, 8, "ascii");
    header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
    header.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, "0")}\0`, 136, 12, "ascii");
    header.write("        ", 148, 8, "ascii");
    header.write("0", 156, 1, "ascii");
    header.write("ustar\0", 257, 6, "ascii");
    header.write("00", 263, 2, "ascii");
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
    chunks.push(header, data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

async function waitUntil(check, timeoutMs, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (await check()) return true;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  }
  return false;
}

export function createStorage(dev, workDir) {
  const qaTempRoot = path.resolve(workDir, "..");
  const baseDir = path.join(qaTempRoot, "base");
  const baseDbDir = path.join(baseDir, "db");
  const basePrefsDir = path.join(baseDir, "prefs");
  const marker = path.join(baseDir, "ready.json");

  // Reuse a previously verified first-launch snapshot if the shared base is not ready yet.
  if (!fs.existsSync(marker)) {
    const legacy = path.join(qaTempRoot, "test-release", "base");
    if (fs.existsSync(path.join(legacy, "ready.json"))) {
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.cpSync(legacy, baseDir, { recursive: true });
    }
  }

  async function pullDbTo(destDir) {
    ensureDir(destDir);
    const files = [`${DB_NAME}`, `${DB_NAME}-wal`, `${DB_NAME}-shm`];
    let mainFound = false;
    for (const filename of files) {
      const remote = `files/SQLite/${filename}`;
      const res = dev.binary(["exec-out", "run-as", APP_ID, "cat", remote], {
        allowFailure: true,
        timeout: 20000,
      });
      const buf = res.stdout;
      if (res.status === 0 && Buffer.isBuffer(buf) && buf.length > 0) {
        fs.writeFileSync(path.join(destDir, filename), buf);
        if (filename === DB_NAME) mainFound = true;
      } else {
        const local = path.join(destDir, filename);
        if (fs.existsSync(local)) fs.rmSync(local, { force: true });
      }
    }
    return mainFound;
  }

  async function pushFile(localFile, remote) {
    dev.push(localFile, PUSH_TMP);
    const dir = path.posix.dirname(remote);
    const res = dev.shellCommand(
      [
        `chmod 644 ${PUSH_TMP}`,
        `&& run-as ${APP_ID} sh -c ${shellQuote(`mkdir -p ${dir} && cp ${PUSH_TMP} ${remote}`)}`,
        `; rc=$?; rm -f ${PUSH_TMP}; exit $rc`,
      ].join(" "),
      { allowFailure: true },
    );
    if (res.status !== 0) {
      throw new FixtureError(
        `run-as cp ${remote} failed: ${String(res.stderr || res.stdout).trim()}`,
      );
    }
  }

  /** Push one tar with the base/case DB plus prefs, extract it and swap app data in one shell. */
  async function restoreSnapshot(dbDir, prefsDir = null) {
    const main = path.join(dbDir, DB_NAME);
    if (!fs.existsSync(main)) throw new FixtureError(`missing local DB snapshot ${main}`);
    const entries = [{ name: DB_NAME, data: fs.readFileSync(main) }];
    if (prefsDir && fs.existsSync(prefsDir)) {
      for (const name of fs.readdirSync(prefsDir).sort()) {
        const local = path.join(prefsDir, name);
        if (!fs.statSync(local).isFile()) continue;
        entries.push({ name: `prefs/${name}`, data: fs.readFileSync(local) });
      }
    }
    const localTar = path.join(workDir, "qa_restore.tar");
    fs.writeFileSync(localTar, buildRestoreTar(entries));
    const remoteTar = "/data/local/tmp/qa_restore.tar";
    const extractDir = "/data/local/tmp/qa_restore";
    dev.push(localTar, remoteTar);
    const inner = [
      "rm -rf shared_prefs",
      "mkdir -p shared_prefs files/SQLite",
      `rm -f files/SQLite/${DB_NAME}-wal files/SQLite/${DB_NAME}-shm files/SQLite/${DB_NAME}`,
      `cp ${extractDir}/${DB_NAME} ${DB_REMOTE}`,
    ];
    if (prefsDir) inner.push(`cp ${extractDir}/prefs/* shared_prefs/`);
    inner.push(`rm -rf databases/payment_capture_staging.db databases/payment_capture_staging.db-wal databases/payment_capture_staging.db-shm`);
    const res = dev.shellCommand(
      [
        `rm -rf ${extractDir}`,
        `&& mkdir -p ${extractDir}`,
        `&& tar -xf ${remoteTar} -C ${extractDir}`,
        `&& run-as ${APP_ID} sh -c ${shellQuote(inner.join(" && "))}`,
        `; rc=$?; rm -rf ${extractDir} ${remoteTar}; exit $rc`,
      ].join(" "),
      { allowFailure: true, timeout: 20000 },
    );
    if (res.status !== 0) {
      throw new FixtureError(
        `restore snapshot failed: ${String(res.stderr || res.stdout).trim()}`,
      );
    }
  }

  async function pushDbFrom(dir) {
    const main = path.join(dir, DB_NAME);
    if (!fs.existsSync(main)) throw new FixtureError(`missing local DB snapshot ${main}`);
    await pushFile(main, DB_REMOTE);
    dev.shell(
      [
        "run-as",
        APP_ID,
        "rm",
        "-f",
        `files/SQLite/${DB_NAME}-wal`,
        `files/SQLite/${DB_NAME}-shm`,
      ],
      { allowFailure: true },
    );
  }

  async function listPrefs() {
    const res = dev.shell(["run-as", APP_ID, "ls", "shared_prefs"], { allowFailure: true });
    if (res.status !== 0) return [];
    return res.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && !s.includes("No such file") && (s.endsWith(".xml") || s.includes(".xml.")));
  }

  async function pullPrefsTo(destDir) {
    ensureDir(destDir);
    const names = await listPrefs();
    for (const name of names) {
      const res = dev.binary(["exec-out", "run-as", APP_ID, "cat", `shared_prefs/${name}`], {
        allowFailure: true,
        timeout: 15000,
      });
      if (res.status === 0 && Buffer.isBuffer(res.stdout) && res.stdout.length > 0) {
        fs.writeFileSync(path.join(destDir, name), res.stdout);
      }
    }
    return names;
  }

  async function restorePrefsFrom(dir) {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      const local = path.join(dir, name);
      if (!fs.statSync(local).isFile()) continue;
      await pushFile(local, `shared_prefs/${name}`);
    }
  }

  async function forceStop() {
    dev.shell(["am", "force-stop", APP_ID], { allowFailure: true });
    await sleep(60);
  }

  async function clearApp() {
    const res = dev.shell(["pm", "clear", APP_ID], { allowFailure: true, timeout: 30000 });
    if (res.status !== 0 || !/Success/i.test(res.stdout)) {
      throw new FixtureError(`pm clear failed: ${String(res.stderr || res.stdout).trim()}`);
    }
  }

  async function ensureBase() {
    if (fs.existsSync(marker)) return;
    ensureDir(baseDir);
    ensureDir(baseDbDir);
    ensureDir(basePrefsDir);
    await clearApp();
    const res = dev.shell(
      [
        "am",
        "start",
        "-W",
        "-a",
        "android.intent.action.VIEW",
        "-d",
        `${DEEP_LINK_SCHEME}:///`,
      ],
      { timeout: 25000, allowFailure: true },
    );
    if (res.status !== 0) {
      throw new FixtureError(`base launch failed: ${String(res.stderr || res.stdout).trim()}`);
    }
    const dbReady = await waitUntil(async () => {
      const check = dev.shell(["run-as", APP_ID, "ls", DB_REMOTE], { allowFailure: true });
      return check.status === 0 && check.stdout.includes(DB_NAME);
    }, 20000);
    if (!dbReady) throw new FixtureError("app did not create finance.db within 20s");
    // Let first-launch migrations/seed finish and the dashboard render once.
    const uiReady = await waitUntil(async () => {
      try {
        const tree = await dumpUi(dev, { timeoutMs: 5000, retries: 0 });
        return tree.nodes.some(
          (n) => n.visible && (n.text === "看板" || n.text === "记一笔" || n.desc === "看板"),
        );
      } catch {
        return false;
      }
    }, 15000);
    if (!uiReady) await sleep(1200);
    await sleep(500);
    await forceStop();
    const ok = await pullDbTo(baseDbDir);
    if (!ok) throw new FixtureError("failed to snapshot base finance.db");
    await pullPrefsTo(basePrefsDir);
    fs.writeFileSync(
      marker,
      JSON.stringify({ captured_at: new Date().toISOString(), uiReady, prefs: await listPrefs() }, null, 2),
      "utf8",
    );
  }

  async function resetToBase() {
    await ensureBase();
    // `pm clear` force-stops the app and wipes its data dir; restore DB + prefs in one
    // tar push + one run-as shell round-trip instead of a dozen adb calls and sleeps.
    await clearApp();
    await restoreSnapshot(baseDbDir, basePrefsDir);
  }

  function readBaseDbCopy(caseId) {
    const caseDir = path.join(workDir, "cases", caseId);
    ensureDir(caseDir);
    const localDir = path.join(caseDir, "db");
    ensureDir(localDir);
    for (const filename of [DB_NAME, `${DB_NAME}-wal`, `${DB_NAME}-shm`]) {
      const src = path.join(baseDbDir, filename);
      const dst = path.join(localDir, filename);
      if (fs.existsSync(src)) fs.copyFileSync(src, dst);
      else if (fs.existsSync(dst)) fs.rmSync(dst, { force: true });
    }
    return { caseDir, localDir, dbFile: path.join(localDir, DB_NAME) };
  }

  function withDb(dbFile, fn) {
    const db = new DatabaseSync(dbFile);
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      const result = fn(db);
      try {
        db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } catch {
        // not in WAL mode or already checkpointed
      }
      return result;
    } finally {
      db.close();
    }
  }

  return {
    baseDir,
    baseDbDir,
    basePrefsDir,
    marker,
    ensureBase,
    resetToBase,
    restoreSnapshot,
    clearApp,
    forceStop,
    pullDbTo,
    pushDbFrom,
    pushFile,
    listPrefs,
    pullPrefsTo,
    restorePrefsFrom,
    readBaseDbCopy,
    withDb,
    async pushCaseDb(localDir) {
      await forceStop();
      await pushDbFrom(localDir);
    },
  };
}

function xmlDecode(value) {
  return String(value ?? "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function xmlEncode(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function parsePrefsXml(xml) {
  const values = new Map();
  const mapMatch = /<map[^>]*>([\s\S]*)<\/map>/m.exec(xml);
  const body = mapMatch ? mapMatch[1] : xml;
  const entryRe = /<(string|boolean|int|long|float)\b([^>]*?)\/?>([\s\S]*?)<\/\1>|<(string|boolean|int|long|float)\b([^>]*?)\/>/g;
  let match;
  while ((match = entryRe.exec(body))) {
    const attrs = match[2] ?? match[5] ?? "";
    const nameMatch = /\bname="([^"]*)"/.exec(attrs);
    if (!nameMatch) continue;
    const type = match[1] ?? match[4];
    const name = xmlDecode(nameMatch[1]);
    if (type === "string") values.set(name, { type, value: xmlDecode(match[3] ?? "") });
    else {
      const valueMatch = /\bvalue="([^"]*)"/.exec(attrs);
      values.set(name, { type, value: valueMatch ? xmlDecode(valueMatch[1]) : "" });
    }
  }
  return values;
}

export function setPrefsXml(xml, updates) {
  // Convert to a simple map of values, apply updates, and re-emit a canonical prefs XML.
  const existing = parsePrefsXml(xml);
  for (const [key, entry] of Object.entries(updates)) {
    if (entry === undefined || entry === null) existing.delete(key);
    else if (typeof entry === "object" && entry !== null && "type" in entry) {
      existing.set(key, { type: entry.type, value: String(entry.value) });
    } else if (entry instanceof Set) {
      existing.set(key, { type: "set", value: [...entry] });
    } else if (typeof entry === "boolean") {
      existing.set(key, { type: "boolean", value: String(entry) });
    } else if (typeof entry === "number" && Number.isInteger(entry)) {
      existing.set(key, { type: "int", value: String(entry) });
    } else {
      existing.set(key, { type: "string", value: String(entry) });
    }
  }
  const lines = ["<?xml version='1.0' encoding='utf-8' standalone='yes' ?>", "<map>"];
  for (const [name, { type, value }] of existing) {
    if (type === "set") {
      lines.push(`    <set name="${xmlEncode(name)}">`);
      for (const item of value) lines.push(`        <string>${xmlEncode(item)}</string>`);
      lines.push("    </set>");
    } else if (type === "string") {
      lines.push(`    <string name="${xmlEncode(name)}">${xmlEncode(value)}</string>`);
    } else {
      lines.push(`    <${type} name="${xmlEncode(name)}" value="${xmlEncode(value)}" />`);
    }
  }
  lines.push("</map>", "");
  return lines.join("\n");
}

// Precondition handlers are registry entries: async ({ dev, storage, caseId, ... }) => void.

const NOW = () => Date.now();
const CASH = "现金";

function pad2(n) {
  return String(n).padStart(2, "0");
}

function addDays(dateKey, delta) {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function dayMs(dateKey) {
  return Date.parse(`${dateKey}T12:00:00Z`);
}

function monthStart(dateKey) {
  return `${dateKey.slice(0, 7)}-01`;
}

function prevMonthParts(dateKey) {
  const y = Number(dateKey.slice(0, 4));
  const m = Number(dateKey.slice(5, 7));
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return { year: py, month: pm, key: `${py}-${pad2(pm)}` };
}

function prevMonthKey(dateKey) {
  return prevMonthParts(dateKey).key;
}

function prevMonthDay(dateKey, day) {
  const { year, month } = prevMonthParts(dateKey);
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function currentMonthDate(dateKey, offsetDays) {
  const start = monthStart(dateKey);
  const candidate = addDays(dateKey, -Math.max(0, offsetDays));
  return candidate < start ? start : candidate;
}

function ensureDbState(ctx) {
  if (!ctx.state.dbDir) {
    const copy = ctx.storage.readBaseDbCopy(ctx.caseId);
    ctx.state.dbDir = copy.localDir;
    ctx.state.dbFile = copy.dbFile;
    ctx.state.caseDir = copy.caseDir;
  }
  return ctx.state;
}

function editDb(ctx, fn) {
  const st = ensureDbState(ctx);
  const result = ctx.storage.withDb(st.dbFile, fn);
  st.dirtyDb = true;
  return result;
}

function queryOne(db, sql, ...params) {
  return db.prepare(sql).get(...params);
}

function requireRow(db, sql, label, ...params) {
  const row = queryOne(db, sql, ...params);
  if (!row) throw new FixtureError(`fixture lookup failed: ${label}`);
  return row;
}

function cashId(db) {
  return requireRow(
    db,
    "SELECT id FROM accounts WHERE name = ? AND archived = 0 LIMIT 1",
    `account ${CASH}`,
    CASH,
  ).id;
}

function accountId(db, name) {
  return requireRow(
    db,
    "SELECT id FROM accounts WHERE name = ? AND archived = 0 LIMIT 1",
    `account ${name}`,
    name,
  ).id;
}

function categoryId(db, name, type = "expense") {
  return requireRow(
    db,
    "SELECT id FROM categories WHERE name = ? AND type = ? AND archived = 0 ORDER BY parent_id IS NOT NULL, sort_order LIMIT 1",
    `category ${type}/${name}`,
    name,
    type,
  ).id;
}

function insertAccount(db, a) {
  const now = NOW();
  db.prepare(
    `INSERT INTO accounts (id,name,type,icon,color,initial_balance,currency,rate_to_base,include_in_total,sort_order,archived,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    a.id,
    a.name,
    a.type ?? "bank",
    a.icon ?? "building-2",
    a.color ?? "#3B82F6",
    a.initialBalance ?? 0,
    a.currency ?? "CNY",
    a.rateToBase ?? 1_000_000,
    a.includeInTotal ?? 1,
    a.sortOrder ?? 0,
    a.archived ?? 0,
    a.createdAt ?? now,
    a.updatedAt ?? now,
  );
}

function insertCategory(db, c) {
  db.prepare(
    `INSERT INTO categories (id,name,type,icon,color,parent_id,sort_order,is_preset,archived)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(
    c.id,
    c.name,
    c.type,
    c.icon ?? "package",
    c.color ?? "#94A3B8",
    c.parentId ?? null,
    c.sortOrder ?? 0,
    c.isPreset ?? 0,
    c.archived ?? 0,
  );
}

function insertTx(db, ctx, tx) {
  const now = NOW();
  const dateKey = tx.dateKey ?? ctx.today;
  const date = tx.date ?? dayMs(dateKey);
  const amount = tx.amount ?? 0;
  const currency = tx.currency ?? "CNY";
  const exchangeRate = tx.exchangeRate ?? 1_000_000;
  const amountBase = tx.amountBaseCents ?? Math.round((amount * exchangeRate) / 1_000_000);
  const type = tx.type ?? "expense";
  const category = tx.categoryName
    ? categoryId(db, tx.categoryName, tx.categoryType ?? (type === "income" ? "income" : "expense"))
    : (tx.categoryId ?? null);
  db.prepare(
    `INSERT INTO transactions
      (id,type,amount,currency,exchange_rate,amount_base_cents,fee,account_id,to_account_id,to_amount,category_id,project_id,date,date_key,note,tags,recurring_rule_id,import_batch_id,fingerprint,client_tag,category_source,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    tx.id,
    type,
    amount,
    currency,
    exchangeRate,
    amountBase,
    tx.fee ?? 0,
    tx.accountId ?? cashId(db),
    tx.toAccountId ?? null,
    tx.toAmount ?? (type === "transfer" ? amount : null),
    category,
    tx.projectId ?? null,
    date,
    dateKey,
    tx.note ?? "",
    JSON.stringify(tx.tags ?? []),
    tx.recurringRuleId ?? null,
    tx.importBatchId ?? null,
    tx.fingerprint ?? null,
    tx.clientTag ?? null,
    tx.categorySource ?? "manual",
    tx.createdAt ?? now,
    tx.updatedAt ?? now,
  );
}

function setSetting(db, key, value) {
  db.prepare(
    "INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, JSON.stringify(value));
}

function delSetting(db, key) {
  db.prepare("DELETE FROM settings WHERE key = ?").run(key);
}

function insertAsset(db, ctx, a) {
  const now = NOW();
  db.prepare(
    `INSERT INTO personal_assets
      (id,name,category,icon,color,quantity,cost_cents,status,acquired_date_key,closed_date_key,sold_cents,sold_transaction_id,note,source_transaction_id,
       installment_periods,installment_down_payment_cents,installment_interest_cents,installment_annual_rate_scaled,installment_first_due_date_key,installment_account_id,installment_category_id,installment_rule_id,installment_auto_create,installment_closed_date_key,installment_down_payment_transaction_id,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    a.id,
    a.name,
    a.category,
    a.icon ?? "smartphone",
    a.color ?? "#3B82F6",
    a.quantity ?? 1,
    a.costCents,
    a.status ?? "holding",
    a.acquiredDateKey ?? ctx.today,
    a.closedDateKey ?? null,
    a.soldCents ?? null,
    a.soldTransactionId ?? null,
    a.note ?? "",
    a.sourceTransactionId ?? null,
    a.installmentPeriods ?? 0,
    a.installmentDownPaymentCents ?? 0,
    a.installmentInterestCents ?? 0,
    a.installmentAnnualRateScaled ?? null,
    a.installmentFirstDueDateKey ?? null,
    a.installmentAccountId ?? null,
    a.installmentCategoryId ?? null,
    a.installmentRuleId ?? null,
    a.installmentAutoCreate ?? 1,
    a.installmentClosedDateKey ?? null,
    a.installmentDownPaymentTransactionId ?? null,
    a.createdAt ?? now,
    a.updatedAt ?? now,
  );
}

function insertRecurring(db, ctx, r) {
  const now = NOW();
  db.prepare(
    `INSERT INTO recurring_rules
      (id,name,type,amount,account_id,to_account_id,category_id,note,frequency,interval,anchor,start_date,end_date,next_run_date,last_run_date,auto_create,enabled,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    r.id,
    r.name,
    r.type ?? "expense",
    r.amount,
    r.accountId ?? cashId(db),
    r.toAccountId ?? null,
    r.categoryId ?? categoryId(db, "餐饮"),
    r.note ?? "",
    r.frequency ?? "monthly",
    r.interval ?? 1,
    r.anchor ?? 1,
    r.startDate ?? ctx.today,
    r.endDate ?? null,
    r.nextRunDate ?? ctx.today,
    r.lastRunDate ?? null,
    r.autoCreate ?? 1,
    r.enabled ?? 1,
    r.createdAt ?? now,
    r.updatedAt ?? now,
  );
}

function insertProject(db, p) {
  const now = NOW();
  db.prepare(
    `INSERT INTO projects (id,name,icon,color,sort_order,archived,status,start_date_key,end_date_key,budget_cents,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    p.id,
    p.name,
    p.icon ?? "target",
    p.color ?? "#3B82F6",
    p.sortOrder ?? 0,
    p.archived ?? 0,
    p.status ?? "active",
    p.startDateKey ?? null,
    p.endDateKey ?? null,
    p.budgetCents ?? null,
    p.createdAt ?? now,
    p.updatedAt ?? now,
  );
}

function insertBudget(db, b) {
  const now = NOW();
  db.prepare(
    `INSERT INTO budgets (id,period,category_id,amount,alert_pct,enabled,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?)`,
  ).run(
    b.id,
    b.period ?? "month",
    b.categoryId ?? null,
    b.amount,
    b.alertPct ?? 80,
    b.enabled ?? 1,
    b.createdAt ?? now,
    b.updatedAt ?? now,
  );
}

function insertInbox(db, ctx, row) {
  const now = NOW();
  const cash = row.matchedAccountId === undefined ? cashId(db) : row.matchedAccountId;
  const food = row.matchedCategoryId === undefined ? categoryId(db, "餐饮") : row.matchedCategoryId;
  db.prepare(
    `INSERT INTO capture_inbox
      (id,staged_id,status,source_package,channel_group,channel_label,source_channels_json,occurred_at,amount_cents,currency,direction,merchant,institution,card_last4,wallet_hint,confidence,raw_preview,matched_account_id,matched_category_id,linked_transaction_id,ai_suggested,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    row.id ?? `inbox_${row.stagedId}`,
    row.stagedId,
    row.status ?? "pending",
    row.sourcePackage ?? "com.tencent.mm",
    row.channelGroup ?? "wechat",
    row.channelLabel ?? "微信支付",
    JSON.stringify(row.sourceChannels ?? ["wechat"]),
    row.occurredAt ?? now,
    row.amountCents ?? 2500,
    row.currency ?? "CNY",
    row.direction ?? "expense",
    row.merchant ?? "午餐",
    row.institution ?? null,
    row.cardLast4 ?? null,
    row.walletHint ?? null,
    row.confidence ?? "high",
    row.rawPreview ?? "微信支付 午餐 ¥25.00",
    cash,
    food,
    row.linkedTransactionId ?? null,
    row.aiSuggested ?? 0,
    row.createdAt ?? now,
    row.updatedAt ?? now,
  );
}

async function clearStaging(ctx) {
  const dir = "databases";
  for (const name of [
    "payment_capture_staging.db",
    "payment_capture_staging.db-wal",
    "payment_capture_staging.db-shm",
  ]) {
    ctx.dev.shell(["run-as", APP_ID, "rm", "-f", `${dir}/${name}`], { allowFailure: true });
  }
}

async function updatePrefs(ctx, name, updates) {
  const src = path.join(ctx.storage.basePrefsDir, name);
  const xml = fs.existsSync(src)
    ? fs.readFileSync(src, "utf8")
    : "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n</map>";
  const localDir = path.join(ctx.workDir, "cases", ctx.caseId, "prefs");
  ensureDir(localDir);
  const localFile = path.join(localDir, name);
  fs.writeFileSync(localFile, setPrefsXml(xml, updates), "utf8");
  await ctx.storage.forceStop();
  await ctx.storage.pushFile(localFile, `shared_prefs/${name}`);
}

async function writeSdcardFile(ctx, name, content, encoding = "utf8") {
  const localDir = path.join(ctx.workDir, "cases", ctx.caseId, "files");
  ensureDir(localDir);
  const localFile = path.join(localDir, name);
  fs.writeFileSync(localFile, content, encoding === "utf16le" ? "utf16le" : "utf8");
  const remote = `/sdcard/Download/${name}`;
  ctx.dev.push(localFile, remote);
  ctx.onCleanup(async () => {
    ctx.dev.shell(["rm", "-f", remote], { allowFailure: true });
  });
}

async function setPickerTarget(ctx, filename) {
  const localDir = path.join(ctx.workDir, "cases", ctx.caseId, "files");
  ensureDir(localDir);
  const localFile = path.join(localDir, "picker-target.txt");
  fs.writeFileSync(localFile, filename, "utf8");
  ctx.dev.push(localFile, "/data/local/tmp/qa_picker_target.txt");
  ctx.dev.shell(["chmod", "644", "/data/local/tmp/qa_picker_target.txt"], { allowFailure: true });
  ctx.onCleanup(async () => {
    ctx.dev.shell(["rm", "-f", "/data/local/tmp/qa_picker_target.txt"], { allowFailure: true });
  });
}

function setCapturePrefs(ctx, config) {
  const runtime = {
    enabled: false,
    notificationQuickConfirm: false,
    enabledPackages: [
      "com.tencent.mm",
      "com.eg.android.AlipayGphone",
      "com.unionpay",
      "cmb.pb",
      "com.cmbchina.ccd.pluto.cmbActivity",
      "com.icbc",
      "com.chinamworld.main",
      "com.android.bankabc",
      "com.chinamworld.bocmbci",
      "com.bankcomm.Bankcomm",
      "com.pingan.paces.ccms",
      "com.android.mms",
      "com.google.android.apps.messaging",
    ],
    accounts: [],
    mappings: [],
    rules: [],
    ...config,
  };
  return updatePrefs(ctx, "payment_capture_prefs.xml", {
    runtime_config: JSON.stringify(runtime),
    listener_connected: config.listenerConnected ?? false,
  });
}

function reportSnapshot(ctx) {
  const pkey = prevMonthKey(ctx.today);
  const { year, month } = prevMonthParts(ctx.today);
  return {
    period: "month",
    periodKey: pkey,
    periodLabel: `${year}年${month}月`,
    elapsedDays: 30,
    isPartial: false,
    totals: {
      expenseCents: 35500,
      incomeCents: 500000,
      netCents: 464500,
      savingsRatePct: 92.9,
      expenseCount: 3,
      activeDays: 4,
      dailyAverageCents: 1145,
      largestExpenseCents: 20000,
    },
    comparison: {
      expenseCents: 60000,
      incomeCents: 400000,
      expenseChangePct: -40.8,
      incomeChangePct: 25,
    },
    categories: [
      { id: "food", name: "餐饮", color: "#F59E0B", icon: "utensils", totalCents: 35000, pct: 98.6 },
      { id: "__other__", name: "其余 1 个分类", color: "#94A3B8", icon: "package", totalCents: 500, pct: 1.4 },
    ],
    series: [
      { label: "第1周", expenseCents: 30000 },
      { label: "第2周", expenseCents: 5500 },
    ],
    previousSeries: [
      { label: "第1周", expenseCents: 40000 },
      { label: "第2周", expenseCents: 20000 },
    ],
    weekdayPattern: {
      weekdayExpenseCents: 10500,
      weekendExpenseCents: 25000,
      weekdayPct: 29.6,
      weekendPct: 70.4,
    },
    weekdaySeries: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((label, index) => ({
      weekday: index + 1,
      label,
      totalCents: index === 4 ? 10000 : index === 5 ? 20000 : 500,
      count: 1,
      avgCents: index === 4 ? 10000 : 500,
    })),
    amountBuckets: [
      { label: "<50元", count: 1, totalCents: 3000 },
      { label: "50-200元", count: 1, totalCents: 12500 },
      { label: "200-1000元", count: 1, totalCents: 20000 },
      { label: "≥1000元", count: 0, totalCents: 0 },
    ],
    topExpenses: [{ category: "餐饮", amountCents: 20000, weekIndex: 1 }],
    dailyExpenses: [
      { dateKey: `${pkey}-02`, totalCents: 10000, count: 1 },
      { dateKey: `${pkey}-03`, totalCents: 25500, count: 2 },
    ],
    recurringBreakdown: {
      recurringCents: 10000,
      discretionaryCents: 25500,
      recurringPct: 28.2,
      recurringCount: 1,
    },
    budgetExecution: {
      totalBudgetCents: 50000,
      totalSpentCents: 35500,
      totalPct: 71,
      categories: [
        {
          categoryId: "food",
          name: "餐饮",
          color: "#F59E0B",
          budgetCents: 30000,
          spentCents: 35000,
          pct: 116.7,
        },
      ],
    },
    previousGoalsOutcome: [
      {
        id: "g1",
        title: "工作日午餐目标",
        categoryId: "food",
        categoryName: "餐饮",
        metric: "amount",
        targetCents: 30000,
        actualCents: 25000,
        actualCount: 2,
        baselineCents: 35000,
        achieved: true,
        savedCents: 5000,
      },
    ],
  };
}

function reportAnalysis() {
  return {
    headline: "这个月把日子过成了想要的样子",
    mood: { label: "松弛感", score: 4, narrative: "餐饮占大头，但周末没有失控" },
    goalReview: "上期目标达成，午餐节奏稳住了",
    insights: [
      {
        category: "餐饮",
        valueId: "self_care",
        emotion: "日常慰藉",
        narrative: "工作日午餐撑起了每一天",
      },
    ],
    dataPoints: [
      { label: "餐饮占比", value: "98.6%", note: "几乎全部支出" },
      { label: "笔数", value: "12 笔", note: "平均每笔 30 元" },
    ],
    suggestions: [
      {
        title: "工作日午餐",
        action: "每周两次自带午餐",
        target: "餐饮≤300元",
        impact: "预计省下180元",
        actionPlan: {
          kind: "set_category_budget",
          categoryName: "餐饮",
          targetCents: 30000,
          metric: "amount",
        },
      },
      {
        title: "少点外卖",
        action: "本周外卖不超过 2 次",
        target: "外卖≤2次",
        impact: "预计省下80元",
        actionPlan: {
          kind: "track_goal",
          categoryName: "餐饮",
          targetCount: 2,
          metric: "count",
        },
      },
    ],
    savingPotentialYuan: 260,
  };
}

function snapshotBaseTables(db) {
  const tables = {
    accounts: "accounts",
    categories: "categories",
    projects: "projects",
    transactions: "transactions",
    budgets: "budgets",
    recurringRules: "recurring_rules",
    importBatches: "import_batches",
    importMappings: "import_mappings",
    settings: "settings",
    personalAssets: "personal_assets",
    categorizationRules: "categorization_rules",
    captureAccountMappings: "capture_account_mappings",
  };
  const out = {};
  for (const [key, table] of Object.entries(tables)) {
    out[key] = [];
  }
  return out;
}

function camelRow(row, map) {
  const out = {};
  for (const [snake, camel] of Object.entries(map)) {
    let value = row[snake];
    if (snake === "tags" && typeof value === "string") {
      try {
        value = JSON.parse(value);
      } catch {
        value = [];
      }
    }
    out[camel] = value === undefined ? null : value;
  }
  return out;
}

function buildBackupEnvelope(ctx) {
  return editDb(ctx, (db) => {
    const all = (sql) => db.prepare(sql).all();
    const accountCols = {
      id: "id",
      name: "name",
      type: "type",
      icon: "icon",
      color: "color",
      initial_balance: "initialBalance",
      currency: "currency",
      rate_to_base: "rateToBase",
      include_in_total: "includeInTotal",
      sort_order: "sortOrder",
      archived: "archived",
      created_at: "createdAt",
      updated_at: "updatedAt",
    };
    const categoryCols = {
      id: "id",
      name: "name",
      type: "type",
      icon: "icon",
      color: "color",
      parent_id: "parentId",
      sort_order: "sortOrder",
      is_preset: "isPreset",
      archived: "archived",
    };
    const txCols = {
      id: "id",
      type: "type",
      amount: "amount",
      currency: "currency",
      exchange_rate: "exchangeRate",
      amount_base_cents: "amountBaseCents",
      fee: "fee",
      account_id: "accountId",
      to_account_id: "toAccountId",
      to_amount: "toAmount",
      category_id: "categoryId",
      project_id: "projectId",
      date: "date",
      date_key: "dateKey",
      note: "note",
      tags: "tags",
      recurring_rule_id: "recurringRuleId",
      import_batch_id: "importBatchId",
      fingerprint: "fingerprint",
      category_source: "categorySource",
      created_at: "createdAt",
      updated_at: "updatedAt",
    };
    return {
      format: "finance-tracker-backup",
      schemaVersion: 14,
      appVersion: "0.0.20",
      exportedAt: new Date().toISOString(),
      data: {
        accounts: all("SELECT * FROM accounts").map((r) => camelRow(r, accountCols)),
        categories: all("SELECT * FROM categories").map((r) => camelRow(r, categoryCols)),
        projects: all("SELECT * FROM projects").map((r) =>
          camelRow(r, {
            id: "id",
            name: "name",
            icon: "icon",
            color: "color",
            sort_order: "sortOrder",
            archived: "archived",
            status: "status",
            start_date_key: "startDateKey",
            end_date_key: "endDateKey",
            budget_cents: "budgetCents",
            created_at: "createdAt",
            updated_at: "updatedAt",
          }),
        ),
        transactions: all("SELECT * FROM transactions").map((r) => camelRow(r, txCols)),
        budgets: all("SELECT * FROM budgets").map((r) =>
          camelRow(r, {
            id: "id",
            period: "period",
            category_id: "categoryId",
            amount: "amount",
            alert_pct: "alertPct",
            enabled: "enabled",
            created_at: "createdAt",
            updated_at: "updatedAt",
          }),
        ),
        recurringRules: all("SELECT * FROM recurring_rules").map((r) =>
          camelRow(r, {
            id: "id",
            name: "name",
            type: "type",
            amount: "amount",
            account_id: "accountId",
            to_account_id: "toAccountId",
            category_id: "categoryId",
            note: "note",
            frequency: "frequency",
            interval: "interval",
            anchor: "anchor",
            start_date: "startDate",
            end_date: "endDate",
            next_run_date: "nextRunDate",
            last_run_date: "lastRunDate",
            auto_create: "autoCreate",
            enabled: "enabled",
            created_at: "createdAt",
            updated_at: "updatedAt",
          }),
        ),
        importBatches: all("SELECT * FROM import_batches").map((r) =>
          camelRow(r, {
            id: "id",
            adapter_id: "adapterId",
            source_name: "sourceName",
            imported_at: "importedAt",
            tx_count: "txCount",
            skipped_count: "skippedCount",
          }),
        ),
        importMappings: all("SELECT * FROM import_mappings").map((r) =>
          camelRow(r, {
            id: "id",
            adapter_id: "adapterId",
            kind: "kind",
            source_label: "sourceLabel",
            target_id: "targetId",
          }),
        ),
        settings: all("SELECT * FROM settings").map((r) => ({ key: r.key, value: r.value })),
        personalAssets: all("SELECT * FROM personal_assets").map((r) =>
          camelRow(r, {
            id: "id",
            name: "name",
            category: "category",
            icon: "icon",
            color: "color",
            quantity: "quantity",
            cost_cents: "costCents",
            status: "status",
            acquired_date_key: "acquiredDateKey",
            closed_date_key: "closedDateKey",
            sold_cents: "soldCents",
            sold_transaction_id: "soldTransactionId",
            note: "note",
            source_transaction_id: "sourceTransactionId",
            installment_periods: "installmentPeriods",
            installment_down_payment_cents: "installmentDownPaymentCents",
            installment_interest_cents: "installmentInterestCents",
            installment_annual_rate_scaled: "installmentAnnualRateScaled",
            installment_first_due_date_key: "installmentFirstDueDateKey",
            installment_account_id: "installmentAccountId",
            installment_category_id: "installmentCategoryId",
            installment_rule_id: "installmentRuleId",
            installment_auto_create: "installmentAutoCreate",
            installment_closed_date_key: "installmentClosedDateKey",
            installment_down_payment_transaction_id: "installmentDownPaymentTransactionId",
            created_at: "createdAt",
            updated_at: "updatedAt",
          }),
        ),
        categorizationRules: all("SELECT * FROM categorization_rules").map((r) =>
          camelRow(r, {
            id: "id",
            name: "name",
            enabled: "enabled",
            position: "position",
            keyword: "keyword",
            match_type: "matchType",
            amount_min: "amountMin",
            amount_max: "amountMax",
            category_id: "categoryId",
            match_count: "matchCount",
            last_matched_at: "lastMatchedAt",
            created_at: "createdAt",
            updated_at: "updatedAt",
          }),
        ),
        captureAccountMappings: all("SELECT * FROM capture_account_mappings").map((r) =>
          camelRow(r, {
            id: "id",
            match_kind: "matchKind",
            institution: "institution",
            match_key: "matchKey",
            account_id: "accountId",
            created_at: "createdAt",
            updated_at: "updatedAt",
          }),
        ),
      },
    };
  });
}

function boheCsvText(ctx, rows) {
  const header = ["类型", "货币", "金额", "汇率", "分类", "父类", "账户", "付款", "收款", "日期", "备注"];
  const lines = [header.join("\t")];
  for (const row of rows) lines.push(row.join("\t"));
  return `\uFEFF${lines.join("\r\n")}`;
}

function processImportRows(ctx, variant = "default") {
  const today = ctx.today;
  const prev = prevMonthKey(today);
  const rows =
    variant === "duplicates"
      ? [
          ["支出", "CNY", "12.50", "1", "午餐", "餐饮", "现金", "", "", `${prev}-05 12:00`, "牛肉面"],
          ["支出", "CNY", "12.50", "1", "午餐", "餐饮", "现金", "", "", `${prev}-05 12:00`, "牛肉面"],
          ["收入", "CNY", "100.00", "1", "工资", "", "现金", "", "", `${prev}-08 09:00`, "补贴"],
          ["支出", "CNY", "bad", "1", "午餐", "餐饮", "现金", "", "", `${prev}-05 12:00`, "坏金额"],
        ]
      : [
          ["支出", "CNY", "12.50", "1", "午餐", "餐饮", "现金", "", "", `${prev}-05 12:00`, "牛肉面"],
          ["支出", "CNY", "30.00", "1", "交通", "", "现金", "", "", `${prev}-06 08:30`, "地铁"],
          ["收入", "CNY", "100.00", "1", "工资", "", "现金", "", "", `${prev}-08 09:00`, "补贴"],
          ["支出", "CNY", "8.00", "1", "零食饮料", "餐饮", "现金", "", "", `${prev}-09 18:00`, "奶茶"],
        ];
  return boheCsvText(ctx, rows);
}

export const FIXTURE_HANDLERS = {
  "default-seed": async () => {},
  "real-device-only": async () => {},
  "release-newer-available": async () => {},
  "apk-downloaded-cached": async () => {},
  "accounts-present": async () => {},
  "categories-expense": async () => {},

  "accounts-many": async (ctx) => {
    editDb(ctx, (db) => {
      for (let i = 1; i <= 12; i++) {
        const id = `acc_qa_${pad2(i)}`;
        if (queryOne(db, "SELECT id FROM accounts WHERE id = ?", id)) continue;
        insertAccount(db, {
          id,
          name: `测试账户${pad2(i)}`,
          type: "bank",
          sortOrder: i,
        });
      }
    });
  },

  "accounts-two": async (ctx) => {
    editDb(ctx, (db) => {
      if (!queryOne(db, "SELECT id FROM accounts WHERE id = ?", "acc_qa_bank")) {
        insertAccount(db, { id: "acc_qa_bank", name: "工商银行", type: "bank", sortOrder: 2 });
      }
    });
  },

  "transactions-present": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      const food = categoryId(db, "餐饮");
      const transport = categoryId(db, "交通");
      const shopping = categoryId(db, "购物");
      const salary = categoryId(db, "工资", "income");
      const base = ctx.today;
      const rows = [
        ["tx_qa_present_1", "expense", 3500, food, currentMonthDate(base, 0), "午餐"],
        ["tx_qa_present_2", "expense", 1200, food, currentMonthDate(base, 1), "咖啡"],
        ["tx_qa_present_3", "expense", 4500, transport, currentMonthDate(base, 1), "地铁"],
        ["tx_qa_present_4", "expense", 8900, shopping, currentMonthDate(base, 0), "日用品"],
        ["tx_qa_present_5", "expense", 20000, shopping, currentMonthDate(base, 2), "耳机"],
        ["tx_qa_present_6", "income", 500000, salary, currentMonthDate(base, 0), "工资"],
      ];
      rows.forEach(([id, type, amount, cat, dateKey, note], i) => {
        if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", id)) return;
        insertTx(db, ctx, {
          id,
          type,
          amount,
          accountId: cash,
          categoryId: cat,
          dateKey,
          date: dayMs(dateKey) + i,
          note,
        });
      });
    });
  },

  "transactions-two-periods": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      const food = categoryId(db, "餐饮");
      const transport = categoryId(db, "交通");
      const shopping = categoryId(db, "购物");
      const salary = categoryId(db, "工资", "income");
      const prev = prevMonthKey(ctx.today);
      const rows = [
        ["tx_qa_prev_1", "expense", 4200, food, prevMonthDay(ctx.today, 5), "上月午餐"],
        ["tx_qa_prev_2", "expense", 7600, shopping, prevMonthDay(ctx.today, 15), "上月购物"],
        ["tx_qa_prev_3", "income", 500000, salary, prevMonthDay(ctx.today, 20), "上月工资"],
        ["tx_qa_curr_1", "expense", 3500, food, currentMonthDate(ctx.today, 0), "本月午餐"],
        ["tx_qa_curr_2", "expense", 4500, transport, currentMonthDate(ctx.today, 1), "本月地铁"],
        ["tx_qa_curr_3", "expense", 8900, shopping, currentMonthDate(ctx.today, 2), "本月日用"],
        ["tx_qa_curr_4", "income", 300000, salary, currentMonthDate(ctx.today, 0), "本月工资"],
      ];
      rows.forEach(([id, type, amount, cat, dateKey, note], i) => {
        if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", id)) return;
        insertTx(db, ctx, {
          id,
          type,
          amount,
          accountId: cash,
          categoryId: cat,
          dateKey,
          date: dayMs(dateKey) + i,
          note,
        });
      });
      void prev;
    });
  },

  "transactions-many": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      const cats = [categoryId(db, "餐饮"), categoryId(db, "交通"), categoryId(db, "购物")];
      const notes = ["午餐", "地铁", "日用品"];
      const month = ctx.today.slice(0, 7);
      const maxDay = Number(ctx.today.slice(8, 10));
      for (let i = 1; i <= 60; i++) {
        const id = `tx_qa_many_${pad2(i)}`;
        if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", id)) continue;
        const day = Math.min(maxDay, 1 + (i % 28));
        const dateKey = `${month}-${pad2(day)}`;
        insertTx(db, ctx, {
          id,
          type: "expense",
          amount: 500 + ((i * 137) % 9000),
          accountId: cash,
          categoryId: cats[i % 3],
          dateKey,
          date: dayMs(dateKey) + i,
          note: notes[i % 3],
        });
      }
    });
  },

  "transactions-with-note": async (ctx) => {
    editDb(ctx, (db) => {
      if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", "tx_qa_note")) return;
      insertTx(db, ctx, {
        id: "tx_qa_note",
        amount: 3500,
        note: "星巴克咖啡",
        categoryName: "餐饮",
      });
    });
  },

  "transactions-expense-present": async (ctx) => {
    editDb(ctx, (db) => {
      if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", "tx_qa_edit_asset")) return;
      insertTx(db, ctx, {
        id: "tx_qa_edit_asset",
        amount: 120000,
        note: "午餐",
        categoryName: "餐饮",
        dateKey: ctx.today,
      });
    });
  },

  "categories-many": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      for (let i = 1; i <= 12; i++) {
        const id = `cat_qa_many_${pad2(i)}`;
        const txId = `tx_qa_manycat_${pad2(i)}`;
        if (!queryOne(db, "SELECT id FROM categories WHERE id = ?", id)) {
          insertCategory(db, {
            id,
            name: `测试分类${pad2(i)}`,
            type: "expense",
            sortOrder: 200 + i,
          });
        }
        if (!queryOne(db, "SELECT id FROM transactions WHERE id = ?", txId)) {
          insertTx(db, ctx, {
            id: txId,
            amount: 1000 + i * 321,
            accountId: cash,
            categoryId: id,
            dateKey: currentMonthDate(ctx.today, 0),
            date: dayMs(currentMonthDate(ctx.today, 0)) + i,
            note: `分类${pad2(i)}支出`,
          });
        }
      }
    });
  },

  "categories-legacy-many": async (ctx) => {
    editDb(ctx, (db) => {
      const sources = [
        "饮食",
        "美容",
        "电子产品",
        "生活用品",
        "衣着&配饰",
        "网络服务",
        "订阅",
        "玩具",
        "洗衣",
        "赡养",
        "礼品&捐赠",
        "投资费用",
        "投资亏损",
      ];
      for (const name of sources) {
        const rows = db
          .prepare("SELECT id,parent_id FROM categories WHERE name = ? AND type = 'expense' AND archived = 0")
          .all(name);
        if (!rows.length) {
          insertCategory(db, { id: `cat_qa_legacy_${name}`, name, type: "expense", sortOrder: 300 });
        } else {
          for (const row of rows) {
            if (row.parent_id) {
              db.prepare("UPDATE categories SET parent_id = NULL WHERE id = ?").run(row.id);
            }
          }
        }
      }
    });
  },

  "budgets-empty": async (ctx) => {
    editDb(ctx, (db) => db.prepare("DELETE FROM budgets").run());
  },

  "budgets-present": async (ctx) => {
    editDb(ctx, (db) => {
      const food = categoryId(db, "餐饮");
      const items = [
        { id: "budget_qa_total", period: "month", categoryId: null, amount: 500000 },
        { id: "budget_qa_food", period: "month", categoryId: food, amount: 100000 },
        { id: "budget_qa_q_total", period: "quarter", categoryId: null, amount: 1200000 },
        { id: "budget_qa_y_total", period: "year", categoryId: null, amount: 5000000 },
      ];
      for (const item of items) {
        const existing = queryOne(
          db,
          "SELECT id FROM budgets WHERE period = ? AND category_id IS ?",
          item.period,
          item.categoryId,
        );
        if (existing) {
          db.prepare("UPDATE budgets SET amount = ? WHERE id = ?").run(item.amount, existing.id);
        } else {
          insertBudget(db, item);
        }
      }
    });
  },

  "capture-inbox-empty": async (ctx) => {
    editDb(ctx, (db) => {
      db.prepare("DELETE FROM capture_inbox").run();
      insertInbox(db, ctx, {
        stagedId: "qa-stage-hist-empty",
        id: "inbox_qa_history_empty",
        status: "confirmed",
        merchant: "咖啡",
        amountCents: 3200,
        rawPreview: "微信支付 咖啡 ¥32.00",
        occurredAt: NOW() - 600000,
        updatedAt: NOW() - 300000,
      });
    });
    await clearStaging(ctx);
  },

  "capture-inbox-pending": async (ctx) => {
    editDb(ctx, (db) => {
      db.prepare("DELETE FROM capture_inbox").run();
      insertInbox(db, ctx, { stagedId: "qa-stage-1" });
      insertInbox(db, ctx, {
        stagedId: "qa-stage-2",
        id: "inbox_qa_deferred",
        status: "deferred",
        amountCents: 5800,
        rawPreview: "支付宝 超市 ¥58.00",
        sourcePackage: "com.eg.android.AlipayGphone",
        channelGroup: "alipay",
        channelLabel: "支付宝",
        sourceChannels: ["alipay"],
        confidence: "low",
        matchedAccountId: null,
        matchedCategoryId: null,
        merchant: "超市",
      });
      insertInbox(db, ctx, {
        stagedId: "qa-stage-hist-pending",
        id: "inbox_qa_history_pending",
        status: "confirmed",
        merchant: "咖啡",
        amountCents: 3200,
        rawPreview: "微信支付 咖啡 ¥32.00",
        occurredAt: NOW() - 600000,
        updatedAt: NOW() - 300000,
      });
    });
    await clearStaging(ctx);
  },

  "capture-no-accounts": async (ctx) => {
    editDb(ctx, (db) => {
      db.prepare("UPDATE accounts SET archived = 1").run();
      db.prepare("DELETE FROM capture_account_mappings").run();
      db.prepare("DELETE FROM capture_inbox").run();
    });
    await clearStaging(ctx);
  },

  "capture-pending": async (ctx) => {
    editDb(ctx, (db) => {
      db.prepare("DELETE FROM capture_inbox").run();
      insertInbox(db, ctx, { stagedId: "qa-ledger-1" });
    });
    await clearStaging(ctx);
  },

  "capture-review-mapping-candidate": async (ctx) => {
    editDb(ctx, (db) => {
      db.prepare("DELETE FROM capture_inbox").run();
      db.prepare("DELETE FROM capture_account_mappings").run();
      insertInbox(db, ctx, {
        stagedId: "qa-stage-map",
        id: "inbox_qa_map",
        amountCents: 6600,
        rawPreview: "招商银行 尾号1234 星巴克 ¥66.00",
        sourcePackage: "com.tencent.mm",
        channelGroup: "wechat",
        channelLabel: "微信支付",
        sourceChannels: ["wechat"],
        institution: "招商银行",
        cardLast4: "1234",
        walletHint: "零钱",
        merchant: "星巴克",
        confidence: "high",
        matchedAccountId: null,
        matchedCategoryId: null,
      });
    });
    await clearStaging(ctx);
  },

  "capture-permission-missing": async (ctx) => {
    await clearStaging(ctx);
    ctx.dev.shell(
      [
        "cmd",
        "notification",
        "disallow_listener",
        `${APP_ID}/expo.modules.paymentcapture.PaymentNotificationListenerService`,
      ],
      { allowFailure: true },
    );
    ctx.dev.shell(["pm", "revoke", APP_ID, "android.permission.POST_NOTIFICATIONS"], {
      allowFailure: true,
    });
    editDb(ctx, (db) => {
      delSetting(db, ctx.keys["src/features/payment-capture/config.ts#CAPTURE_SETTINGS_KEYS.enabled"]);
    });
    await setCapturePrefs(ctx, { enabled: false, listenerConnected: false });
    ctx.onCleanup(async () => {
      ctx.dev.shell(
        [
          "cmd",
          "notification",
          "disallow_listener",
          `${APP_ID}/expo.modules.paymentcapture.PaymentNotificationListenerService`,
        ],
        { allowFailure: true },
      );
      ctx.dev.shell(["pm", "revoke", APP_ID, "android.permission.POST_NOTIFICATIONS"], {
        allowFailure: true,
      });
    });
  },

  "capture-ready": async (ctx) => {
    await clearStaging(ctx);
    const service = "expo.modules.paymentcapture.PaymentNotificationListenerService";
    ctx.dev.shell(["cmd", "notification", "allow_listener", `${APP_ID}/${service}`], {
      allowFailure: true,
    });
    ctx.dev.shell(["pm", "grant", APP_ID, "android.permission.POST_NOTIFICATIONS"], {
      allowFailure: true,
    });
    editDb(ctx, (db) => {
      setSetting(db, ctx.keys["src/features/payment-capture/config.ts#CAPTURE_SETTINGS_KEYS.enabled"], true);
      setSetting(
        db,
        ctx.keys["src/features/payment-capture/config.ts#CAPTURE_SETTINGS_KEYS.enabledPackages"],
        [
          "com.tencent.mm",
          "com.eg.android.AlipayGphone",
          "com.unionpay",
          "cmb.pb",
          "com.cmbchina.ccd.pluto.cmbActivity",
          "com.icbc",
          "com.chinamworld.main",
          "com.android.bankabc",
          "com.chinamworld.bocmbci",
          "com.bankcomm.Bankcomm",
          "com.pingan.paces.ccms",
          "com.android.mms",
          "com.google.android.apps.messaging",
        ],
      );
      setSetting(
        db,
        ctx.keys["src/features/payment-capture/config.ts#CAPTURE_SETTINGS_KEYS.aiFallbackEnabled"],
        false,
      );
      setSetting(
        db,
        ctx.keys["src/features/payment-capture/config.ts#CAPTURE_SETTINGS_KEYS.notificationQuickConfirm"],
        false,
      );
    });
    await setCapturePrefs(ctx, { enabled: true, listenerConnected: true });
    ctx.onCleanup(async () => {
      ctx.dev.shell(["cmd", "notification", "disallow_listener", `${APP_ID}/${service}`], {
        allowFailure: true,
      });
      ctx.dev.shell(["pm", "revoke", APP_ID, "android.permission.POST_NOTIFICATIONS"], {
        allowFailure: true,
      });
    });
  },

  "capture-unavailable": async () => {
    throw new FixtureError("capture-unavailable is not constructible on Android");
  },

  "assets-empty": async (ctx) => {
    editDb(ctx, (db) => {
      db.prepare("DELETE FROM personal_assets").run();
      delSetting(db, ctx.keys["src/features/personal-assets/candidates.ts#CANDIDATES_CACHE_SETTING_KEY"]);
    });
  },

  "assets-present": async (ctx) => {
    editDb(ctx, (db) => {
      if (!queryOne(db, "SELECT id FROM personal_assets WHERE id = ?", "ast_qa_camera")) {
        insertAsset(db, ctx, {
          id: "ast_qa_camera",
          name: "相机",
          category: "camera",
          costCents: 500000,
          acquiredDateKey: ctx.today,
        });
      }
      if (!queryOne(db, "SELECT id FROM personal_assets WHERE id = ?", "ast_qa_phone")) {
        insertAsset(db, ctx, {
          id: "ast_qa_phone",
          name: "手机",
          category: "phone",
          costCents: 300000,
          acquiredDateKey: ctx.today,
        });
      }
    });
  },

  "assets-varied": async (ctx) => {
    editDb(ctx, (db) => {
      db.prepare("DELETE FROM personal_assets").run();
      const today = ctx.today;
      const items = [
        { id: "ast_qa_var_1", name: "公司配发的高端微单相机套装", category: "camera", costCents: 899900, acquiredDateKey: addDays(today, -300) },
        { id: "ast_qa_var_2", name: "手机", category: "phone", costCents: 599900, acquiredDateKey: addDays(today, -200) },
        { id: "ast_qa_var_3", name: "笔记本电脑", category: "laptop", costCents: 729900, acquiredDateKey: addDays(today, -400), status: "sold", closedDateKey: addDays(today, -30), soldCents: 450000 },
        { id: "ast_qa_var_4", name: "耳机", category: "headphones", costCents: 129900, acquiredDateKey: addDays(today, -100), status: "sold", closedDateKey: addDays(today, -10), soldCents: 80000 },
        { id: "ast_qa_var_5", name: "旧冰箱", category: "cooling-appliance", costCents: 259900, acquiredDateKey: addDays(today, -500), status: "disposed", closedDateKey: addDays(today, -60) },
        { id: "ast_qa_var_6", name: "电动自行车", category: "ebike", costCents: 199900, acquiredDateKey: addDays(today, -250) },
        { id: "ast_qa_var_7", name: "收藏手表", category: "luxury-watch", costCents: 1500000, acquiredDateKey: addDays(today, -800) },
      ];
      for (const item of items) insertAsset(db, ctx, item);
    });
  },

  "assets-with-source": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      const digital = categoryId(db, "数码");
      if (!queryOne(db, "SELECT id FROM transactions WHERE id = ?", "tx_qa_source")) {
        insertTx(db, ctx, {
          id: "tx_qa_source",
          amount: 500000,
          accountId: cash,
          categoryId: digital,
          dateKey: ctx.today,
          note: "相机",
        });
      }
      if (!queryOne(db, "SELECT id FROM personal_assets WHERE id = ?", "ast_qa_source")) {
        insertAsset(db, ctx, {
          id: "ast_qa_source",
          name: "相机",
          category: "camera",
          costCents: 500000,
          acquiredDateKey: ctx.today,
          sourceTransactionId: "tx_qa_source",
        });
      }
    });
  },

  "asset-candidates-present": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      const digital = categoryId(db, "数码");
      const offsets = [0, 45, 120, 300];
      const notes = ["相机", "手机", "相机镜头", "手机配件"];
      offsets.forEach((offset, i) => {
        const id = `tx_qa_asset_cand_${i + 1}`;
        if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", id)) return;
        const dateKey = addDays(ctx.today, -offset);
        insertTx(db, ctx, {
          id,
          amount: 600000 + i * 50000,
          accountId: cash,
          categoryId: digital,
          dateKey,
          date: dayMs(dateKey) + i,
          note: notes[i],
        });
      });
      delSetting(db, ctx.keys["src/features/personal-assets/candidates.ts#CANDIDATES_CACHE_SETTING_KEY"]);
      delSetting(
        db,
        ctx.keys["src/features/personal-assets/candidates.ts#IGNORED_CANDIDATE_SETTING_KEY"],
      );
    });
  },

  "asset-installment-active": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      const food = categoryId(db, "餐饮");
      const firstDue = addDays(ctx.today, 15);
      const nextRun = addDays(ctx.today, 15);
      if (queryOne(db, "SELECT id FROM personal_assets WHERE id = ?", "ast_qa_camera")) {
        db.prepare(
          `UPDATE personal_assets SET
             name = ?, category = ?, cost_cents = ?, status = 'holding', closed_date_key = NULL, sold_cents = NULL,
             installment_periods = 6, installment_down_payment_cents = 100000, installment_interest_cents = 30000,
             installment_annual_rate_scaled = NULL, installment_first_due_date_key = ?,
             installment_account_id = ?, installment_category_id = ?, installment_rule_id = 'rec_inst_qa',
             installment_auto_create = 1, installment_closed_date_key = NULL
           WHERE id = ?`,
        ).run("相机", "camera", 600000, firstDue, cash, food, "ast_qa_camera");
      } else if (!queryOne(db, "SELECT id FROM personal_assets WHERE id = ?", "ast_qa_installment")) {
        insertAsset(db, ctx, {
          id: "ast_qa_installment",
          name: "分期相机",
          category: "camera",
          costCents: 600000,
          acquiredDateKey: ctx.today,
          installmentPeriods: 6,
          installmentDownPaymentCents: 100000,
          installmentInterestCents: 30000,
          installmentFirstDueDateKey: firstDue,
          installmentAccountId: cash,
          installmentCategoryId: food,
          installmentRuleId: "rec_inst_qa",
          installmentAutoCreate: 1,
        });
      }
      if (!queryOne(db, "SELECT id FROM recurring_rules WHERE id = ?", "rec_inst_qa")) {
        insertRecurring(db, ctx, {
          id: "rec_inst_qa",
          name: "分期相机还款",
          type: "expense",
          amount: 88333,
          accountId: cash,
          categoryId: food,
          frequency: "monthly",
          anchor: Number(firstDue.slice(8, 10)),
          startDate: firstDue,
          nextRunDate: nextRun,
          autoCreate: 1,
        });
      }
    });
  },

  "income-present": async (ctx) => {
    editDb(ctx, (db) => {
      if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", "tx_qa_income")) return;
      insertTx(db, ctx, {
        id: "tx_qa_income",
        type: "income",
        amount: 500000,
        categoryName: "工资",
        categoryType: "income",
        dateKey: ctx.today,
        note: "出售相机",
      });
    });
  },

  "transaction-for-asset": async (ctx) => {
    editDb(ctx, (db) => {
      if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", "1")) {
        db.prepare("DELETE FROM transactions WHERE id = ?").run("1");
      }
      insertTx(db, ctx, {
        id: "1",
        amount: 500000,
        categoryName: "数码",
        dateKey: ctx.today,
        note: "相机",
      });
    });
  },

  "transfer-fees-present": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      if (!queryOne(db, "SELECT id FROM accounts WHERE id = ?", "acc_qa_to")) {
        insertAccount(db, { id: "acc_qa_to", name: "招商银行", type: "bank", sortOrder: 3 });
      }
      if (!queryOne(db, "SELECT id FROM transactions WHERE id = ?", "tx_qa_transfer_fee")) {
        insertTx(db, ctx, {
          id: "tx_qa_transfer_fee",
          type: "transfer",
          amount: 100000,
          fee: 250,
          accountId: cash,
          toAccountId: "acc_qa_to",
          toAmount: 100000,
          categoryId: null,
          dateKey: ctx.today,
          note: "转账",
        });
      }
    });
  },

  "legacy-smart-tags": async (ctx) => {
    editDb(ctx, (db) => {
      if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", "tx_qa_legacy_tag")) return;
      insertTx(db, ctx, {
        id: "tx_qa_legacy_tag",
        amount: 2500,
        note: "【智能识别】午餐",
        categoryName: "餐饮",
        dateKey: ctx.today,
      });
    });
  },

  "migration-undecided": async (ctx) => {
    editDb(ctx, (db) => {
      delSetting(db, ctx.keys["src/features/transactions/smart-tag-migration.ts#DECISION_KEY"]);
      if (!queryOne(db, "SELECT id FROM transactions WHERE note LIKE '【智能识别】%' LIMIT 1")) {
        insertTx(db, ctx, {
          id: "tx_qa_legacy_tag",
          amount: 2500,
          note: "【智能识别】午餐",
          categoryName: "餐饮",
          dateKey: ctx.today,
        });
      }
    });
  },

  "empty-db": async (ctx) => {
    editDb(ctx, (db) => {
      db.prepare("UPDATE accounts SET archived = 1").run();
      db.prepare("UPDATE categories SET archived = 1").run();
      for (const table of [
        "transactions",
        "budgets",
        "recurring_rules",
        "projects",
        "personal_assets",
        "categorization_rules",
        "import_batches",
        "import_mappings",
        "capture_inbox",
        "capture_account_mappings",
        "reports",
        "project_reports",
        "insights",
        "llm_usage",
        "nl_recognition_samples",
      ]) {
        db.prepare(`DELETE FROM ${table}`).run();
      }
      delSetting(db, "insights.meta");
      delSetting(db, ctx.keys["src/features/personal-assets/candidates.ts#CANDIDATES_CACHE_SETTING_KEY"]);
    });
  },

  "llm-usage-empty": async (ctx) => {
    editDb(ctx, (db) => db.prepare("DELETE FROM llm_usage").run());
  },

  "insights-present": async (ctx) => {
    editDb(ctx, (db) => {
      const monthKey = ctx.today.slice(0, 7);
      const now = NOW();
      db.prepare(
        `INSERT INTO insights (id,type,dedup_key,period_key,title,body,data_json,action_route,status,generated_at,acknowledged_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        "insight_qa_1",
        "budget_risk",
        `budget_risk:${monthKey}:qa`,
        monthKey,
        "本月预算使用较快",
        "餐饮预算已使用超过 80%，剩余额度请留意。",
        "{}",
        "/budgets",
        "active",
        now,
        null,
      );
      delSetting(db, ctx.keys["src/features/insights/repository.ts#META_KEY"]);
    });
  },

  "rates-empty": async (ctx) => {
    editDb(ctx, (db) => delSetting(db, "rates"));
    // Prevent the online auto-refresh from repopulating rates before the screenshot.
    ctx.dev.shell(["cmd", "connectivity", "airplane-mode", "enable"], { allowFailure: true });
    ctx.onCleanup(async () => {
      ctx.dev.shell(["cmd", "connectivity", "airplane-mode", "disable"], { allowFailure: true });
    });
  },

  "rates-present": async (ctx) => {
    editDb(ctx, (db) => {
      setSetting(db, "rates", {
        fetchedAt: NOW(),
        rates: { USD: 7.2, EUR: 7.8, JPY: 0.048 },
      });
    });
  },

  "reports-empty": async (ctx) => {
    editDb(ctx, (db) => {
      db.prepare("DELETE FROM reports").run();
      db.prepare("DELETE FROM project_reports").run();
    });
  },

  "report-stored": async (ctx) => {
    editDb(ctx, (db) => {
      db.prepare(
        `INSERT OR REPLACE INTO reports (id,period,period_key,snapshot,analysis,analysis_version,model,cost_micros,generated_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      ).run(
        "rep_qa_month_prev",
        "month",
        prevMonthKey(ctx.today),
        JSON.stringify(reportSnapshot(ctx)),
        JSON.stringify(reportAnalysis()),
        4,
        "deepseek-flash",
        0,
        NOW(),
      );
    });
  },

  "report-suggestions": async (ctx) => {
    editDb(ctx, (db) => {
      delSetting(db, ctx.keys["src/features/reports/goal-plan.ts#REPORT_GOALS_SETTING_KEY"]);
    });
  },

  "rules-empty": async (ctx) => {
    editDb(ctx, (db) => {
      db.prepare("DELETE FROM categorization_rules").run();
      delSetting(db, ctx.keys["src/features/suggestions/repository.ts#RULE_CANDIDATES_KEY"]);
    });
  },

  "rules-present": async (ctx) => {
    editDb(ctx, (db) => {
      const food = categoryId(db, "餐饮");
      if (queryOne(db, "SELECT id FROM categorization_rules WHERE id = ?", "rule_qa_coffee")) return;
      const now = NOW();
      db.prepare(
        `INSERT INTO categorization_rules (id,name,enabled,position,keyword,match_type,amount_min,amount_max,category_id,match_count,last_matched_at,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run("rule_qa_coffee", "咖啡规则", 1, 0, "咖啡", "expense", null, null, food, 0, null, now, now);
    });
  },

  "rule-suggestions-present": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      const food = categoryId(db, "餐饮");
      for (let i = 1; i <= 4; i++) {
        const id = `tx_qa_rule_sugg_${i}`;
        if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", id)) continue;
        const dateKey = addDays(ctx.today, -i * 5);
        insertTx(db, ctx, {
          id,
          amount: 2800 + i * 100,
          accountId: cash,
          categoryId: food,
          dateKey,
          date: dayMs(dateKey) + i,
          note: "咖啡",
        });
      }
      setSetting(db, ctx.keys["src/features/suggestions/repository.ts#RULE_CANDIDATES_KEY"], [
        {
          keyword: "咖啡",
          matchType: "expense",
          categoryId: food,
          hitCount: 4,
          consistency: 0.9,
          categoryName: "餐饮",
        },
      ]);
      delSetting(db, ctx.keys["src/features/suggestions/repository.ts#DISMISSED_RULE_CANDIDATES_KEY"]);
    });
  },

  "recurring-empty": async (ctx) => {
    editDb(ctx, (db) => db.prepare("DELETE FROM recurring_rules").run());
  },

  "recurring-due-present": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      const food = categoryId(db, "餐饮");
      if (!queryOne(db, "SELECT id FROM recurring_rules WHERE id = ?", "rec_qa_due")) {
        insertRecurring(db, ctx, {
          id: "rec_qa_due",
          name: "房租",
          type: "expense",
          amount: 200000,
          accountId: cash,
          categoryId: food,
          frequency: "monthly",
          anchor: 1,
          startDate: addDays(ctx.today, -30),
          nextRunDate: ctx.today,
          autoCreate: 0,
          enabled: 1,
        });
      }
      if (!queryOne(db, "SELECT id FROM recurring_rules WHERE id = ?", "rec_qa_due_skip")) {
        insertRecurring(db, ctx, {
          id: "rec_qa_due_skip",
          name: "水电费",
          type: "expense",
          amount: 15000,
          accountId: cash,
          categoryId: food,
          frequency: "monthly",
          anchor: 1,
          startDate: addDays(ctx.today, -30),
          nextRunDate: ctx.today,
          autoCreate: 0,
          enabled: 1,
        });
      }
    });
  },

  "recurring-present": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      const food = categoryId(db, "餐饮");
      if (queryOne(db, "SELECT id FROM recurring_rules WHERE id = ?", "rec_qa_edit")) return;
      insertRecurring(db, ctx, {
        id: "rec_qa_edit",
        name: "视频会员",
        type: "expense",
        amount: 2500,
        accountId: cash,
        categoryId: food,
        frequency: "monthly",
        anchor: 15,
        startDate: ctx.today,
        nextRunDate: addDays(ctx.today, 7),
        autoCreate: 1,
        enabled: 1,
      });
    });
  },

  "projects-present": async (ctx) => {
    editDb(ctx, (db) => {
      if (!queryOne(db, "SELECT id FROM projects WHERE id = ?", "proj_qa_trip")) {
        insertProject(db, {
          id: "proj_qa_trip",
          name: "2026 旅行",
          status: "active",
          startDateKey: addDays(ctx.today, -30),
          endDateKey: addDays(ctx.today, 60),
          budgetCents: 500000,
        });
      }
      if (!queryOne(db, "SELECT id FROM projects WHERE id = ?", "proj_qa_done")) {
        insertProject(db, {
          id: "proj_qa_done",
          name: "已完成项目",
          status: "completed",
          startDateKey: addDays(ctx.today, -120),
          endDateKey: addDays(ctx.today, -60),
          budgetCents: 200000,
        });
      }
    });
  },

  "projects-with-tx": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      if (!queryOne(db, "SELECT id FROM projects WHERE id = ?", "proj_qa_report")) {
        insertProject(db, {
          id: "proj_qa_report",
          name: "装修计划",
          status: "active",
          startDateKey: addDays(ctx.today, -45),
          endDateKey: addDays(ctx.today, 90),
          budgetCents: 800000,
        });
      }
      const cats = [categoryId(db, "购物"), categoryId(db, "居住"), categoryId(db, "购物")];
      const notes = ["地板", "水电", "家具"];
      for (let i = 0; i < 3; i++) {
        const id = `tx_qa_project_${i + 1}`;
        if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", id)) continue;
        const dateKey = addDays(ctx.today, -i * 10);
        insertTx(db, ctx, {
          id,
          amount: 120000 + i * 35000,
          accountId: cash,
          categoryId: cats[i],
          projectId: "proj_qa_report",
          dateKey,
          date: dayMs(dateKey) + i,
          note: notes[i],
        });
      }
    });
  },

  "project-suggestions-present": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      const travel = categoryId(db, "旅行");
      const notes = ["旅行机票", "酒店住宿", "景点门票", "旅行打车"];
      for (let i = 0; i < 4; i++) {
        const id = `tx_qa_proj_sugg_${i + 1}`;
        if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", id)) continue;
        const dateKey = addDays(ctx.today, -(i + 1));
        insertTx(db, ctx, {
          id,
          amount: 30000 + i * 5000,
          accountId: cash,
          categoryId: travel,
          dateKey,
          date: dayMs(dateKey) + i,
          note: notes[i],
        });
      }
      delSetting(db, ctx.keys["src/features/projects/clustering.ts#DISMISSED_CLUSTERS_SETTING_KEY"]);
    });
  },

  "import-history-present": async (ctx) => {
    editDb(ctx, (db) => {
      const cash = cashId(db);
      const food = categoryId(db, "餐饮");
      const now = NOW();
      if (!queryOne(db, "SELECT id FROM import_batches WHERE id = ?", "batch_qa_1")) {
        db.prepare(
          "INSERT INTO import_batches (id,adapter_id,source_name,imported_at,tx_count,skipped_count) VALUES (?,?,?,?,?,?)",
        ).run("batch_qa_1", "bohe-csv", "qa.csv", now, 2, 0);
      }
      for (let i = 1; i <= 2; i++) {
        const id = `tx_qa_import_${i}`;
        if (queryOne(db, "SELECT id FROM transactions WHERE id = ?", id)) continue;
        insertTx(db, ctx, {
          id,
          amount: 2000 * i,
          accountId: cash,
          categoryId: food,
          importBatchId: "batch_qa_1",
          dateKey: currentMonthDate(ctx.today, i),
          date: dayMs(currentMonthDate(ctx.today, i)) + i,
          note: `导入交易${i}`,
          categorySource: "import",
        });
      }
    });
  },

  "import-csv-file-present": async (ctx) => {
    // J-IMPORT-04 expects generic-csv column mapping; others expect bohe-csv detection.
    const generic = ctx.doc?.id === "J-IMPORT-04";
    const filename = generic ? "qa-generic.csv" : "qa-import.csv";
    if (generic) {
      const content = `\uFEFFDate,Amount,Note\r\n${ctx.today},-12.50,午餐\r\n${ctx.today},-30.00,地铁\r\n`;
      await writeSdcardFile(ctx, filename, content, "utf8");
    } else {
      await writeSdcardFile(ctx, filename, processImportRows(ctx, "default"), "utf16le");
    }
    await setPickerTarget(ctx, filename);
  },

  "import-completed-recent": async (ctx) => {
    const filename = "qa-import.csv";
    await writeSdcardFile(ctx, filename, processImportRows(ctx, "default"), "utf16le");
    await setPickerTarget(ctx, filename);
  },

  "import-unsupported-file": async (ctx) => {
    const filename = "qa-unsupported.txt";
    await writeSdcardFile(ctx, filename, "hello unsupported format", "utf8");
    await setPickerTarget(ctx, filename);
  },

  "import-with-duplicates": async (ctx) => {
    const filename = "qa-duplicates.csv";
    await writeSdcardFile(ctx, filename, processImportRows(ctx, "duplicates"), "utf16le");
    await setPickerTarget(ctx, filename);
    // Also seed an existing transaction whose content fingerprint matches the first row.
    editDb(ctx, (db) => {
      const dateKey = prevMonthDay(ctx.today, 5);
      const source = `${dateKey}|1250|expense|牛肉面`;
      const fingerprint = createHash("sha256").update(source).digest("hex");
      if (!queryOne(db, "SELECT id FROM transactions WHERE id = ?", "tx_qa_dup_existing")) {
        insertTx(db, ctx, {
          id: "tx_qa_dup_existing",
          amount: 1250,
          accountId: cashId(db),
          categoryId: categoryId(db, "餐饮"),
          dateKey,
          date: dayMs(dateKey),
          note: "牛肉面",
          fingerprint,
        });
      }
    });
  },

  "backup-never": async (ctx) => {
    editDb(ctx, (db) => delSetting(db, "backup.lastBackupAt"));
    ctx.dev.shell(["run-as", APP_ID, "rm", "-rf", "files/backups"], { allowFailure: true });
  },

  "backup-file-present": async (ctx) => {
    // Add one transaction to the backup so the restore result reports a transaction count.
    editDb(ctx, (db) => {
      if (!queryOne(db, "SELECT id FROM transactions WHERE id = ?", "tx_qa_backup_1")) {
        const food = categoryId(db, "餐饮");
        insertTx(db, ctx, {
          id: "tx_qa_backup_1",
          amount: 3500,
          accountId: cashId(db),
          categoryId: food,
          dateKey: ctx.today,
          note: "备份午餐",
        });
      }
    });
    const envelope = buildBackupEnvelope(ctx);
    // Restore overwrites all data: the fixture DB is the backup source, not the device DB.
    const st = ensureDbState(ctx);
    fs.writeFileSync(path.join(st.caseDir, "backup-source.json"), JSON.stringify(envelope), "utf8");
    const filename = "qa-valid-backup.json";
    await writeSdcardFile(ctx, filename, JSON.stringify(envelope), "utf8");
    await setPickerTarget(ctx, filename);
    // The pressed restore should replace the app DB; reset state so no fixture DB gets pushed
    // after the picker restore? No: fixture DB must be on device before the case starts.
    st.dirtyDb = true;
  },

  "backup-file-invalid": async (ctx) => {
    const filename = "qa-invalid-backup.json";
    await writeSdcardFile(ctx, filename, "{not valid json", "utf8");
    await setPickerTarget(ctx, filename);
  },

  "quick-add-cold": async () => {},
  "quick-add-warm": async () => {},

  "quick-add-form-open": async (ctx) => {
    await ctx.storage.forceStop();
    ctx.dev.shell(
      [
        "am",
        "start",
        "-W",
        "-a",
        "android.intent.action.VIEW",
        "-d",
        "finance-tracker://quick-add-transaction?amount=1200&currency=CNY&type=expense",
      ],
      { timeout: 20000, allowFailure: true },
    );
    await sleep(1500);
  },

  "network-offline": async (ctx) => {
    ctx.dev.shell(["settings", "put", "global", "http_proxy", ":0"], { allowFailure: true });
    ctx.dev.shell(["cmd", "connectivity", "airplane-mode", "enable"], { allowFailure: true });
    ctx.dev.shell(["svc", "wifi", "disable"], { allowFailure: true });
    ctx.dev.shell(["svc", "data", "disable"], { allowFailure: true });
    await sleep(1500);
    ctx.onCleanup(async () => {
      ctx.dev.shell(["cmd", "connectivity", "airplane-mode", "disable"], { allowFailure: true });
      ctx.dev.shell(["svc", "wifi", "enable"], { allowFailure: true });
      ctx.dev.shell(["svc", "data", "enable"], { allowFailure: true });
    });
  },

  "network-online": async (ctx) => {
    ctx.dev.shell(["cmd", "connectivity", "airplane-mode", "disable"], { allowFailure: true });
    ctx.dev.shell(["svc", "wifi", "enable"], { allowFailure: true });
    ctx.dev.shell(["svc", "data", "enable"], { allowFailure: true });
    // The emulator NAT cannot reach github.com directly on hosts where the user relies on a
    // local proxy (Clash/mihomo etc.): route guest HTTP through the host via 10.0.2.2.
    const proxy = (process.env.QA_HTTP_PROXY ?? "").trim();
    if (proxy) {
      ctx.dev.shell(["settings", "put", "global", "http_proxy", proxy], { allowFailure: true });
      await sleep(500);
      ctx.onCleanup(async () => {
        ctx.dev.shell(["settings", "put", "global", "http_proxy", ":0"], { allowFailure: true });
      });
    }
  },

  "deepseek-key-present": async () => {},
  "deepseek-key-missing": async () => {},
  "nl-mock-empty-response": async () => {},
  "nl-mock-missing-fields": async () => {},
  "update-available": async () => {},

  "voice-model-missing": async (ctx) => {
    ctx.dev.shell(
      ["run-as", APP_ID, "rm", "-rf", "files/asr-models/sense-voice-small-int8"],
      { allowFailure: true },
    );
  },

  "voice-model-installed": async (ctx) => {
    const dir = "files/asr-models/sense-voice-small-int8";
    const res = ctx.dev.shellCommand(
      `run-as ${APP_ID} sh -c 'mkdir -p ${dir} && truncate -s 237115547 ${dir}/model.int8.onnx && truncate -s 315894 ${dir}/tokens.txt'`,
      { allowFailure: true },
    );
    if (res.status !== 0) {
      throw new FixtureError(`voice-model-installed failed: ${String(res.stderr || res.stdout).trim()}`);
    }
  },

  "voice-unsupported": async () => {
    throw new FixtureError("voice-unsupported is not constructible on Android");
  },
};

export function createFixtureManager({ dev, repoRoot, workDir, verbose, log }) {
  const storage = createStorage(dev, workDir);
  const keys = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "scripts", "qa", "app-keys.json"), "utf8"),
  );
  let cleanups = [];
  return {
    storage,
    keys,
    async apply(preconditions, caseId, doc) {
      await storage.resetToBase();
      cleanups = [];
      if (!preconditions.length) return { applied: [], reset: true };
      const unknown = preconditions.filter((label) => !FIXTURE_HANDLERS[label]);
      if (unknown.length) {
        throw new FixtureError(`unimplemented fixture preconditions: ${unknown.join(", ")}`);
      }
      const applied = [];
      const dateRes = dev.shell(["date", "+%Y-%m-%d"], { allowFailure: true });
      const today = String(dateRes.stdout ?? "").trim() || new Date().toISOString().slice(0, 10);
      const state = {
        dbDir: null,
        dbFile: null,
        dirtyDb: false,
      };
      const ctx = {
        dev,
        storage,
        keys,
        repoRoot,
        workDir,
        caseId,
        doc,
        preconditions,
        verbose,
        log,
        state,
        cleanups,
        onCleanup: (fn) => cleanups.push(fn),
        today,
      };
      for (const label of preconditions) {
        await FIXTURE_HANDLERS[label](ctx);
        applied.push(label);
      }
      if (state.dirtyDb && state.dbDir) {
        if (verbose) log(`[${caseId}] pushing fixture DB ${state.dbFile}`);
        await storage.pushCaseDb(state.dbDir);
      }
      return { applied, reset: true };
    },
    async cleanup() {
      const pending = cleanups;
      cleanups = [];
      for (const fn of pending.reverse()) {
        try {
          await fn();
        } catch (error) {
          log(`cleanup failed: ${error?.message ?? error}`);
        }
      }
    },
  };
}
