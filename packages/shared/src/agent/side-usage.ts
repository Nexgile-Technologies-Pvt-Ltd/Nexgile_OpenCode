/**
 * What the agents' side requests used: a chat's title, `call_llm`, a prompt hook, a summary, a second opinion. They are no
 * turn, so no turn's usage holds them, and the model bills them all the same. The process that meters usage (the cloud
 * runner, RUN-12) listens here; without a listener (the desktop app) nothing is kept.
 *
 * Both engines report here: the Pi server with a `side_usage` message for each request, the Claude SDK with its `result`.
 */
import { getLlmConnection } from '../config/storage.ts';
import { claudeCostFactor, modelPricesOf, priceOneRequest } from '../config/profile-settings.ts';

export interface SideTokens {
  /** Without what came from the provider's cache. */
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface SideUsage {
  /** The session the agent was made for; a temporary agent's own id (`<purpose>-<session id>`). */
  sessionId?: string;
  connectionSlug?: string;
  model?: string;
  tokens: SideTokens;
  costUsd: number;
}

/** What an agent's config says of who asked. */
export interface SideRequester {
  session?: { id?: string };
  connectionSlug?: string;
}

type SideUsageListener = (usage: SideUsage) => void;
let listener: SideUsageListener | null = null;

/** Hears every side request that used something. One listener per process; null takes it away. */
export function setSideUsageListener(next: SideUsageListener | null): void {
  listener = next;
}

export function reportSideUsage(by: SideRequester, model: string | undefined, tokens: SideTokens, costUsd: number): void {
  if (!listener || tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite <= 0) return;
  // The profile's own prices (PRV-04) and those of the organisation's contract replace the provider's cost, as for a turn
  const prices = by.connectionSlug ? modelPricesOf(getLlmConnection(by.connectionSlug), model) : undefined;
  listener({
    ...(by.session?.id ? { sessionId: by.session.id } : {}),
    ...(by.connectionSlug ? { connectionSlug: by.connectionSlug } : {}),
    ...(model ? { model } : {}),
    tokens,
    costUsd: prices ? priceOneRequest(tokens, prices) : costUsd,
  });
}

/** The messages of a Claude SDK side query, unchanged; its `result` says what the request used. */
export async function* withSideUsage<M extends { type: string }>(messages: AsyncIterable<M>, by: SideRequester, model: string): AsyncGenerator<M> {
  for await (const message of messages) {
    if (message.type === 'result') {
      const { usage, total_cost_usd: costUsd } = message as M & {
        usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
        total_cost_usd?: number;
      };
      reportSideUsage(by, model, {
        input: usage?.input_tokens ?? 0,
        output: usage?.output_tokens ?? 0,
        cacheRead: usage?.cache_read_input_tokens ?? 0,
        cacheWrite: usage?.cache_creation_input_tokens ?? 0,
      }, (costUsd ?? 0) * claudeCostFactor(by.connectionSlug ? getLlmConnection(by.connectionSlug) : undefined));
    }
    yield message;
  }
}
