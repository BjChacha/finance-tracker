export function backticked(text) {
  const tokens = [];
  const regex = /`([^`\n]+)`/g;
  let match;
  while ((match = regex.exec(text))) tokens.push(match[1].trim());
  return tokens;
}

export function linesOf(text) {
  return (text ?? "").replace(/\r\n/g, "\n").split("\n");
}

export function frontmatterOf(text) {
  const normalized = (text ?? "").replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return null;
  const end = normalized.indexOf("\n---", 4);
  if (end === -1) return null;
  const block = normalized.slice(4, end);
  const fields = {};
  for (const line of block.split("\n")) {
    const match = /^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (match) fields[match[1]] = match[2].trim();
  }
  return { block, fields, body: normalized.slice(end + 4) };
}

export function parseSetLiteral(source, name) {
  const regex = new RegExp(`const\\s+${name}\\s*=\\s*new\\s+Set\\(\\[([\\s\\S]*?)\\]\\)`);
  const match = regex.exec(source ?? "");
  if (!match) return null;
  const values = [];
  const itemRegex = /["'`]([^"'`]+)["'`]/g;
  let item;
  while ((item = itemRegex.exec(match[1]))) values.push(item[1]);
  return values;
}

export function tryParseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error };
  }
}

export function uniqueBy(items, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
