/**
 * What a search of the web at a model's provider used. It is a request of its own beside the turn (CTL-1): no turn's usage holds it, and the provider charges
 * for its tokens and for each search.
 */
export interface SearchUse {
  /** As the provider calls it. */
  model: string;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** What the searches cost beside the tokens, in dollars. */
  searchUsd: number;
  /** The whole price, where the answer names it (OpenRouter). */
  costUsd?: number;
}
export type OnSearchUse = (use: SearchUse) => void;

type Json = Record<string, unknown>;
const of = (value: unknown): Json => (typeof value === 'object' && value !== null ? (value as Json) : {});
const count = (value: unknown): number => (typeof value === 'number' && value > 0 ? value : 0);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** https://developers.openai.com/api/docs/pricing: 10 dollars for 1,000 calls; a page that is opened or searched through is none. */
const RESPONSES_SEARCH_USD = 0.01;
/** https://ai.google.dev/gemini-api/docs/pricing: 14 dollars for 1,000 queries, for Gemini 3 and newer (what is free in a month is not known here). */
const GOOGLE_SEARCH_USD = 0.014;

/** The use of an answer in the form of OpenAI's Responses API; null when it says none. */
export function responsesUse(answer: unknown, model: string): SearchUse | null {
  const body = of(answer);
  const usage = of(body.usage);
  if (typeof usage.input_tokens !== 'number') return null;
  const cacheRead = count(of(usage.input_tokens_details).cached_tokens);
  const searches = list(body.output).filter((item) => of(item).type === 'web_search_call' && (of(of(item).action).type ?? 'search') === 'search').length;
  return {
    model,
    tokens: { input: Math.max(0, usage.input_tokens - cacheRead), output: count(usage.output_tokens), cacheRead, cacheWrite: 0 },
    searchUsd: searches * RESPONSES_SEARCH_USD,
    ...(typeof usage.cost === 'number' ? { costUsd: usage.cost } : {}),
  };
}

/** The use of an answer of Gemini that searched with Google. */
export function googleUse(answer: unknown, model: string): SearchUse | null {
  const body = of(answer);
  const usage = of(body.usageMetadata);
  if (typeof usage.promptTokenCount !== 'number') return null;
  const cacheRead = count(usage.cachedContentTokenCount);
  const queries = list(of(of(list(body.candidates)[0]).groundingMetadata).webSearchQueries).length;
  return {
    model,
    tokens: { input: Math.max(0, usage.promptTokenCount + count(usage.toolUsePromptTokenCount) - cacheRead), output: count(usage.candidatesTokenCount) + count(usage.thoughtsTokenCount), cacheRead, cacheWrite: 0 },
    searchUsd: queries * GOOGLE_SEARCH_USD,
  };
}

/** What it cost, in dollars, with the list's prices for a million tokens; without one only the searches are known. */
export function searchCostUsd(use: SearchUse, prices: { input: number; output: number; cacheRead: number; cacheWrite: number } | undefined): number {
  if (use.costUsd !== undefined) return use.costUsd;
  const { tokens } = use;
  const ofTokens = prices ? (tokens.input * prices.input + tokens.output * prices.output + tokens.cacheRead * prices.cacheRead + tokens.cacheWrite * prices.cacheWrite) / 1_000_000 : 0;
  return ofTokens + use.searchUsd;
}
