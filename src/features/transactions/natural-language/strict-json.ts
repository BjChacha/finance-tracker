/** Decodes one regex-validated JSON literal; the pattern guarantees the shape, so a failure
 * here means the pattern and the parser disagree — surface it as the same contract error. */
function parseLiteral(text: string): string | number | null {
  try {
    return JSON.parse(text) as string | number | null;
  } catch {
    throw new Error("Malformed JSON property value");
  }
}

const STRING =
  '"(?:[^"\\\\\\x00-\\x1f]|\\\\(?:["\\\\/bfnrt]|u[0-9a-fA-F]{4}))*"';
const NUMBER_LITERAL = "-?[0-9]+(?:\\.[0-9]+)?";
const SCALAR = `${STRING}|null|${NUMBER_LITERAL}`;
const BARE_NUMBER = new RegExp(`^${NUMBER_LITERAL}$`);
const MAX_RESPONSE_CHARACTERS = 32768;
const MAX_TRANSACTION_ITEMS = 20;

function skipWhitespace(source: string, cursor: number): number {
  while (cursor < source.length && /\s/.test(source[cursor]!)) cursor += 1;
  return cursor;
}

/** The wire contract permits one flat object containing only strings, numbers or null. */
export function parseModelFields(input: string): Record<string, string | null> {
  if (input.length > 16384)
    throw new Error("Model response exceeds the contract limit");
  // Numbers are accepted because models routinely emit `"amountCents": 1437` despite the
  // quoted shape in the prompt; rejecting the whole response over that would turn a
  // perfectly good decision into "unparseable". They are normalised to their literal text.
  const scalar = SCALAR;
  const property = new RegExp(
    `\\s*(${STRING})\\s*:\\s*(${scalar})\\s*`,
    "y",
  );
  const source = input.trim();
  if (!source.startsWith("{") || !source.endsWith("}"))
    throw new Error("Expected a JSON object");
  const result: Record<string, string | null> = Object.create(null);
  let cursor = 1;
  if (source.slice(cursor, -1).trim() === "") return result;
  while (cursor < source.length - 1) {
    property.lastIndex = cursor;
    const match = property.exec(source);
    if (!match) throw new Error("Expected a string or null property");
    const key = parseLiteral(match[1]);
    if (typeof key !== "string") throw new Error("Expected a property name");
    if (Object.hasOwn(result, key)) throw new Error("Duplicate JSON property");
    const valueText = match[2];
    // 只有金额字段允许裸数字（模型常写成 1437）；其他字段维持 string|null，
    // 这样 {"type":1} 这类畸形响应仍被拒绝，而不是静默转成字符串。
    if (key !== "amountCents" && BARE_NUMBER.test(valueText)) {
      throw new Error("Expected a string or null property");
    }
    const parsed = parseLiteral(valueText);
    result[key] = parsed === null ? null : String(parsed);
    cursor = property.lastIndex;
    if (cursor === source.length - 1) return result;
    if (source[cursor] !== ",") throw new Error("Unexpected JSON structure");
    cursor += 1;
  }
  throw new Error("Unexpected trailing comma");
}

function parseFlatObjectAt(source: string, start: number) {
  if (source[start] !== "{") throw new Error("Expected a JSON object");
  const property = new RegExp(`\\s*(${STRING})\\s*:\\s*(${SCALAR})\\s*`, "y");
  const result: Record<string, string | null> = Object.create(null);
  let cursor = skipWhitespace(source, start + 1);
  if (source[cursor] === "}")
    return { value: result, next: cursor + 1 };
  while (cursor < source.length) {
    property.lastIndex = cursor;
    const match = property.exec(source);
    if (!match) throw new Error("Expected a string or null property");
    const key = parseLiteral(match[1]);
    if (typeof key !== "string") throw new Error("Expected a property name");
    if (Object.hasOwn(result, key)) throw new Error("Duplicate JSON property");
    const valueText = match[2];
    if (key !== "amountCents" && BARE_NUMBER.test(valueText)) {
      throw new Error("Expected a string or null property");
    }
    const parsed = parseLiteral(valueText);
    result[key] = parsed === null ? null : String(parsed);
    cursor = skipWhitespace(source, property.lastIndex);
    if (source[cursor] === "}")
      return { value: result, next: cursor + 1 };
    if (source[cursor] !== ",") throw new Error("Unexpected JSON structure");
    cursor = skipWhitespace(source, cursor + 1);
    if (source[cursor] === "}") throw new Error("Unexpected trailing comma");
  }
  throw new Error("Unexpected JSON structure");
}

function parseTransactionsArrayAt(source: string, start: number) {
  if (source[start] !== "[")
    throw new Error("Expected a transactions array");
  const items: Record<string, string | null>[] = [];
  let cursor = skipWhitespace(source, start + 1);
  if (source[cursor] === "]")
    return { value: items, next: cursor + 1 };
  while (cursor < source.length) {
    const item = parseFlatObjectAt(source, cursor);
    items.push(item.value);
    if (items.length > MAX_TRANSACTION_ITEMS)
      throw new Error("Too many transactions in model response");
    cursor = skipWhitespace(source, item.next);
    if (source[cursor] === "]")
      return { value: items, next: cursor + 1 };
    if (source[cursor] !== ",") throw new Error("Unexpected JSON structure");
    cursor = skipWhitespace(source, cursor + 1);
    if (source[cursor] === "]") throw new Error("Unexpected trailing comma");
  }
  throw new Error("Unexpected JSON structure");
}

/**
 * 批量响应契约：顶层只接受 `{"transactions":[...]}`（未知顶层标量键忽略），
 * 数组最多 20 项，每项是只含标量（字符串/数字/null）的扁平对象。
 */
export function parseModelBatchFields(
  input: string,
): Record<string, string | null>[] {
  if (input.length > MAX_RESPONSE_CHARACTERS)
    throw new Error("Model response exceeds the contract limit");
  const source = input.trim();
  if (!source.startsWith("{") || !source.endsWith("}"))
    throw new Error("Expected a JSON object with transactions");
  const keyValue = new RegExp(`\\s*(${STRING})\\s*:\\s*`, "y");
  const scalar = new RegExp(`(${SCALAR})\\s*`, "y");
  const seen: Record<string, true> = Object.create(null);
  let transactions: Record<string, string | null>[] | null = null;
  let cursor = skipWhitespace(source, 1);
  while (cursor < source.length - 1) {
    keyValue.lastIndex = cursor;
    const match = keyValue.exec(source);
    if (!match) throw new Error("Expected a property name");
    const key = parseLiteral(match[1]);
    if (typeof key !== "string") throw new Error("Expected a property name");
    if (Object.hasOwn(seen, key)) throw new Error("Duplicate JSON property");
    seen[key] = true;
    cursor = skipWhitespace(source, keyValue.lastIndex);
    if (key === "transactions") {
      const array = parseTransactionsArrayAt(source, cursor);
      transactions = array.value;
      cursor = skipWhitespace(source, array.next);
    } else {
      // 顶层未知键只允许标量；嵌套对象/数组拒绝，值本身忽略。
      scalar.lastIndex = cursor;
      const value = scalar.exec(source);
      if (!value) throw new Error("Expected a scalar property value");
      cursor = skipWhitespace(source, scalar.lastIndex);
    }
    if (source[cursor] === "}") {
      if (cursor !== source.length - 1)
        throw new Error("Unexpected JSON structure");
      break;
    }
    if (source[cursor] !== ",") throw new Error("Unexpected JSON structure");
    cursor = skipWhitespace(source, cursor + 1);
    if (source[cursor] === "}") throw new Error("Unexpected trailing comma");
  }
  if (transactions === null) throw new Error("Missing transactions array");
  return transactions;
}
