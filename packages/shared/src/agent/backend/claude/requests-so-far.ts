/**
 * What the requests of a running Claude turn have cost so far (#2352). The SDK says it with the turn's result, which is too late for a limit
 * that has to hold in the middle of the turn: so each request is counted from the tokens that its messages name, at Anthropic's list prices.
 * It is an estimate, and the result corrects it (`AgentEventUsage.isEstimate`). A model without a known price counts as nothing.
 */
import type { AgentEventUsage } from '@nexgile/core/types';
import { getPiCatalogModels } from '../../../config/models-pi.ts';

interface Price { input: number; output: number; cacheRead: number; cacheWrite: number }
type Counted = 'input' | 'output' | 'cacheRead' | 'cacheWrite';
type Request = Record<Counted, number> & { model?: string; ofSubagent: boolean };

let list: Map<string, Price> | undefined;

/** `claude-…` as the list has it: without the size of its window, its date, and the region and version that other hosts put around it. */
export function claudeListPrice(model: string): Price | undefined {
  list ??= new Map(getPiCatalogModels('anthropic').map(m => [m.id, m.cost]));
  const plain = model.replace(/\[[^\]]*\]$/, '').replace(/^(?:[a-z-]+\.)?anthropic\./, '').replace(/-v\d+(?::\d+)?$/, '');
  for (const name of [plain, plain.replace(/[-@]20\d{6}$/, ''), plain.replace(/-latest$/, '')]) {
    const price = list.get(name);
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
    const request = this.requests.get(id) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ofSubagent: of.ofSubagent };
    if (typeof of.model === 'string') request.model = of.model;
    for (const [field, name] of FIELDS) {
      const tokens = (usage as Record<string, unknown>)[name];
      if (typeof tokens === 'number' && Number.isFinite(tokens)) request[field] = Math.max(request[field], tokens);
    }
    this.requests.set(id, request);
    return true;
  }

  /** All of them together; undefined before the first one. `inputTokens` is what the caller shows as the context. */
  usage(inputTokens: number): AgentEventUsage | undefined {
    if (this.requests.size === 0) return undefined;
    let usd = 0;
    let outputTokens = 0;
    const billed = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    for (const request of this.requests.values()) {
      const price = request.model ? claudeListPrice(request.model) : undefined;
      outputTokens += request.output;
      for (const [field] of FIELDS) {
        if (price) usd += (request[field] * price[field]) / 1_000_000;
        // a result's `usage` is of the session's own agent only, and a profile's own prices are applied to that
        if (!request.ofSubagent) billed[field] += request[field];
      }
    }
    return { inputTokens, outputTokens, costUsd: usd, billedTokens: billed, isEstimate: true };
  }
}
