import type { NaturalLanguageContext } from "./context";
import { completedModelContent, type ChatCompletionTransport } from "@/features/llm/chat";
import { createFieldContract } from "./field-contract";
import { buildTransactionRequest } from "./requests";
import {
  validateNaturalLanguageDecision,
  type FieldDecision,
} from "./validation";

export type NaturalLanguageRequestTransport = ChatCompletionTransport;

export type NaturalLanguageParsedItem = {
  decision: FieldDecision;
  quote: string | null;
  preview: ReturnType<typeof validateNaturalLanguageDecision>;
};

function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) {
    const error = new Error("Parsing cancelled");
    error.name = "AbortError";
    throw error;
  }
}

export function snapshotNaturalLanguageContext(
  context: NaturalLanguageContext,
): NaturalLanguageContext {
  return {
    ...context,
    accounts: context.accounts.map((row) => ({
      ...row,
      ...(row.aliases ? { aliases: [...row.aliases] } : {}),
    })),
    categories: context.categories.map((row) => ({
      ...row,
      ...(row.examples ? { examples: [...row.examples] } : {}),
    })),
  };
}

const RESERVED_BOUNDARY =
  /<\|(?:im_start|im_end|im_sep|system|user|assistant)\|>|\[\/?INST\]/;

export function createNaturalLanguageParser(
  transport: NaturalLanguageRequestTransport,
  model: string,
) {
  return async function parseNaturalLanguageTransaction(
    text: string,
    context: NaturalLanguageContext,
    options: { signal?: AbortSignal } = {},
  ): Promise<{
    items: NaturalLanguageParsedItem[];
    modelCalled: boolean;
    inputGuard: string | null;
    elapsedMs: number;
  }> {
    checkCancelled(options.signal);
    const captured = snapshotNaturalLanguageContext(context);
    const started = performance.now();
    const blocked = RESERVED_BOUNDARY.test(text);
    const items: NaturalLanguageParsedItem[] = [];
    if (!blocked) {
      const content = completedModelContent(
        await transport(
          buildTransactionRequest(text, captured, model),
          options.signal,
        ),
      );
      checkCancelled(options.signal);
      const contract = createFieldContract(text, captured);
      for (const item of contract.decodeTransactions(content)) {
        const { quote, ...decision } = item;
        const preview = validateNaturalLanguageDecision(
          quote ?? text,
          captured,
          decision,
          { amountCandidates: contract.candidates },
        );
        items.push({ decision, quote, preview });
      }
    }
    checkCancelled(options.signal);
    return {
      items,
      modelCalled: !blocked,
      inputGuard: blocked ? "reserved_chat_boundary" : null,
      elapsedMs: performance.now() - started,
    };
  };
}
