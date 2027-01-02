/**
 * Helpers for consuming Claude SDK `query()` streams for the call_llm tool.
 *
 * Extracted from `ClaudeAgent.queryLlm` so the max-turns / partial-output
 * handling can be unit-tested without standing up a full ClaudeAgent.
 */

import type { SDKMessage, SDKResultError, SDKResultSuccess } from '@anthropic-ai/claude-agent-sdk';
import type { LLMQueryOptions, LLMQueryResult } from './llm-tool.ts';

type SdkResultErrorSubtype = SDKResultError['subtype'];

const ERROR_SUBTYPE_LABELS: Record<SdkResultErrorSubtype, string> = {
  error_max_turns: 'Model stopped at max turns',
  error_max_budget_usd: 'Model stopped at budget cap',
  error_max_structured_output_retries: 'Structured output retries exhausted',
  error_during_execution: 'Model errored during execution',
};

/** Format an SDK error-result into a one-line human warning. */
export function summarizeSdkError(r: SDKResultError): string {
  const base = ERROR_SUBTYPE_LABELS[r.subtype] ?? `Model stopped (${r.subtype})`;
  const extra = r.errors?.length ? ` — ${r.errors.join('; ')}` : '';
  return `${base}${extra} (num_turns=${r.num_turns})`;
}

/**
 * Consume an SDK `query()` async iterable and return the accumulated
 * assistant text (or structured output) plus an optional warning.
 *
 * Handles both shapes the SDK emits on non-success completions:
 * - Yielded `result` message with an error subtype (e.g. `error_max_turns`).
 * - Thrown exception mid-stream (SDK's current behavior for max-turns).
 *
 * Re-throws when nothing was salvaged, so callers still see a hard failure
 * for genuinely broken cases (auth, network, a provider that is busy, etc.).
 */
export async function consumeLlmQueryMessages(
  iter: AsyncIterable<SDKMessage>,
  onDebug?: (msg: string) => void,
  options?: Pick<LLMQueryOptions, 'onTextDelta'>,
): Promise<LLMQueryResult> {
  let text = '';
  let structuredOutput: unknown = undefined;
  let warning: string | undefined;
  let refusal = '';
  let usage: Pick<LLMQueryResult, 'inputTokens' | 'outputTokens' | 'cached' | 'costUsd'> = {};

  try {
    for await (const msg of iter) {
      // Partial messages (only sent with includePartialMessages): stream the answer text
      if (msg.type === 'stream_event' && options?.onTextDelta) {
        const event = (msg as { event?: { type?: string; delta?: { type?: string; text?: string } } }).event;
        if (event?.type === 'content_block_delta' && event.delta?.type === 'text_delta' && event.delta.text) {
          options.onTextDelta(event.delta.text);
        }
      }
      if (msg.type === 'assistant') {
        const said = msg.message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
        // The program's own words about a provider that refused ("API Error: …") come as an answer of the model
        if (msg.error) refusal = said;
        else text += said;
      }
      if (msg.type === 'result') {
        const resultMsg = msg as SDKResultSuccess | SDKResultError;
        usage = {
          ...(typeof resultMsg.usage?.input_tokens === 'number' ? { inputTokens: resultMsg.usage.input_tokens } : {}),
          ...(typeof resultMsg.usage?.output_tokens === 'number' ? { outputTokens: resultMsg.usage.output_tokens } : {}),
          ...(resultMsg.usage?.cache_read_input_tokens || resultMsg.usage?.cache_creation_input_tokens
            ? { cached: { read: resultMsg.usage.cache_read_input_tokens ?? 0, write: resultMsg.usage.cache_creation_input_tokens ?? 0 } } : {}),
          ...(typeof resultMsg.total_cost_usd === 'number' ? { costUsd: resultMsg.total_cost_usd } : {}),
        };
        if (resultMsg.subtype === 'success') {
          structuredOutput = (resultMsg as SDKResultSuccess).structured_output;
        } else {
          const errorMsg = resultMsg as SDKResultError;
          warning = summarizeSdkError(errorMsg);
          onDebug?.(
            `[queryLlm] SDK result subtype=${errorMsg.subtype}` +
            ` num_turns=${errorMsg.num_turns}` +
            ` stop_reason=${errorMsg.stop_reason}` +
            ` errors=${JSON.stringify(errorMsg.errors ?? [])}`,
          );
        }
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    onDebug?.(`[queryLlm] SDK threw: ${message} (accumulated ${text.length} chars of partial text)`);
    if (!text.trim() && structuredOutput === undefined) {
      throw refusal ? new Error(refusal) : error;
    }
    warning = `Model stopped early: ${message}`;
  }

  if (refusal && !text.trim() && structuredOutput === undefined) throw new Error(refusal);
  if (structuredOutput !== undefined) {
    return { text: JSON.stringify(structuredOutput, null, 2), warning, ...usage };
  }
  return { text: text.trim(), warning, ...usage };
}
