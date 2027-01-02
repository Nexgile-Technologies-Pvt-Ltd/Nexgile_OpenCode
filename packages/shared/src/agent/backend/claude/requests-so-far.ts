/**
 * What the requests of a running Claude turn have cost so far (#2352). The SDK says it with the turn's result, which is too late for a limit
 * that has to hold in the middle of the turn: so each request is counted from the tokens that its messages name, at Anthropic's list prices.
 * It is an estimate, and the result corrects it (`AgentEventUsage.isEstimate`). A model without a known price counts as nothing.
 */
import type { AgentEventUsage } from '@nexgile/core/types';
import { BilledTokens, costOfCall, type ListCost } from '../../../config/list-prices.ts';
import { listCostOf } from '../../../config/models-pi.ts';

type Counted = 'input' | 'output' | 'cacheRead' | 'cacheWrite';
type Request = Record<Counted, number> & { cacheWriteLong: number; model?: string; ofSubagent: boolean };

/** `claude-…` as the list has it: without the size of its window, its date, and the region and version that other hosts put around it. */
export function claudeListPrice(model: string): ListCost | undefined {
  const plain = model.replace(/\[[^\]]*\]$/, '').replace(/^(?:[a-z-]+\.)?anthropic\./, '').replace(/-v\d+(?::\d+)?$/, '');
  for (const name of [plain, plain.replace(/[-@]20\d{6}$/, ''), plain.replace(/-latest$/, '')]) {
    const price = listCostOf('anthropic', name);
    if (price) return price;
  }
  return undefined;
}

const FIELDS: ReadonlyArray<[Counted, string]> = [['input', 'input_tokens'], ['output', 'output_tokens'], ['cacheRead', 'cache_read_input_tokens'], ['cacheWrite', 'cache_creation_input_tokens']];

export class RequestsSoFar {
  private readonly requests = new Map<string, Request>();

  clear(): void {
    this.requests.clear();
  }

  /** A message of the request `id` names its tokens. They only rise while it is written, and several messages name the same ones. */
  note(id: unknown, usage: unknown, of: { model?: unknown; ofSubagent: boolean }): boolean {
    if (typeof id !== 'string' || !id || !usage || typeof usage !== 'object') return false;
    const request = this.requests.get(id) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWriteLong: 0, ofSubagent: of.ofSubagent };
    if (typeof of.model === 'string') request.model = of.model;
    for (const [field, name] of FIELDS) {
      const tokens = (usage as Record<string, unknown>)[name];
      if (typeof tokens === 'number' && Number.isFinite(tokens)) request[field] = Math.max(request[field], tokens);
    }
    const kept = (usage as { cache_creation?: { ephemeral_1h_input_tokens?: unknown } | null }).cache_creation?.ephemeral_1h_input_tokens;
    if (typeof kept === 'number' && Number.isFinite(kept)) request.cacheWriteLong = Math.max(request.cacheWriteLong, kept);
    this.requests.set(id, request);
    return true;
  }

  /** The requests of the session's own agent, for a profile's or a contract's prices: a result's `usage` is of that one only. */
  private billed(): BilledTokens {
    const billed = new BilledTokens();
    for (const request of this.requests.values()) if (!request.ofSubagent) billed.add(request, request.model ? claudeListPrice(request.model) : undefined);
    return billed;
  }

  /** Of a turn that is over: which part of what its result names was sent in requests so long that they have other prices. */
  long(): Pick<AgentEventUsage, 'billedLong'> {
    const { billedLong } = this.billed().toUsage();
    return billedLong ? { billedLong } : {};
  }

  /** All of them together; undefined before the first one. `inputTokens` is what the caller shows as the context. */
  usage(inputTokens: number): AgentEventUsage | undefined {
    if (this.requests.size === 0) return undefined;
    let usd = 0;
    let outputTokens = 0;
    for (const request of this.requests.values()) {
      const price = request.model ? claudeListPrice(request.model) : undefined;
      outputTokens += request.output;
      if (price) usd += costOfCall(price, request);
    }
    return { inputTokens, outputTokens, costUsd: usd, ...this.billed().toUsage(), isEstimate: true };
  }
}
