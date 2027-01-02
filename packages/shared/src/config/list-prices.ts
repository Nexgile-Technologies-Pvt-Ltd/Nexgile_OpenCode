/**
 * What a call to a model costs by the list of its provider (#2305, docs/cloud/budgets.md, "What it costs").
 *
 * The list comes with the Pi SDK. A provider's page says more than one number for a model: a long question costs more, all of it; what is kept in the
 * cache for an hour costs more than what is kept for five minutes; some take less at night, and more or less for a request that may go first or has to
 * wait. Whoever leaves one of these out counts less than the bill says, and a budget of 100 dollars then lets 200 pass.
 *
 * Studio's Runtime is a program of its own and keeps the same facts in `packages/agent-runtime/src/models` (`maker-prices.ts`, `right-prices.ts`,
 * `bedrock-regions.ts`): `scripts/__tests__/list-prices.test.ts` compares them. Whoever takes a newer Pi reads the pages again and changes both.
 *
 * Pure (no Pi imports), so the page and the Pi subprocess can use it too.
 */
import { BEDROCK_REGIONS } from './bedrock-regions.ts';

/** US dollars for a million tokens. */
export interface ListRates {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Other prices for the whole call when all that it sends is longer than `inputTokensAbove`. */
export interface LongInputRates extends ListRates {
  inputTokensAbove: number;
}

export interface ListCost extends ListRates {
  tiers?: LongInputRates[];
}

/** The tokens of one call, each counted once. `cacheWriteLong`: the part of `cacheWrite` that Anthropic keeps for an hour. */
export interface CallTokens extends ListRates {
  cacheWriteLong?: number;
}

const KINDS = ['input', 'output', 'cacheRead', 'cacheWrite'] as const satisfies ReadonlyArray<keyof ListRates>;
const TOKENS = 1_000_000;

const eachKind = (of: (kind: keyof ListRates) => number): ListRates => ({ input: of('input'), output: of('output'), cacheRead: of('cacheRead'), cacheWrite: of('cacheWrite') });
/** Without the last places of a computer's fractions: 0.1 + 10 % is 0.11. */
const exact = (usd: number): number => Math.round(usd * 1e9) / 1e9;
const times = (rates: ListRates, factor: number): ListRates => eachKind((kind) => exact(rates[kind] * factor));

/** The same prices, each so many times as high: the ones for a long question too. */
export function timesCost<C extends ListCost>(cost: C, factor: number): C {
  if (factor === 1) return cost;
  return { ...cost, ...times(cost, factor), ...(cost.tiers && { tiers: cost.tiers.map((tier) => ({ ...tier, ...times(tier, factor) })) }) };
}

// ---- Where the list and the provider's page differ -------------------------------------------------------------------------------------------------------

/** The day on which the pages below were read. */
export const LIST_PRICES_READ = '2027-01-02';

/** A reduction that ended in November is still in the list (https://developers.openai.com/api/docs/pricing). In Azure it goes on. */
const SOL_5_6 = { input: 5, output: 30, cacheRead: 0.5, cacheWrite: 6.25, tiers: [{ inputTokensAbove: 272_000, input: 10, output: 45, cacheRead: 1, cacheWrite: 12.5 }] };
/** The prices for a long question are missing there (https://cloud.google.com/vertex-ai/generative-ai/pricing). */
const LONG_AT_GOOGLE = { tiers: [{ inputTokensAbove: 200_000, input: 4, output: 18, cacheRead: 0.4, cacheWrite: 0 }] };

const RIGHT: Readonly<Record<string, Readonly<Record<string, Partial<ListCost>>>>> = {
  openai: { 'gpt-5.6-sol': SOL_5_6 },
  // a subscription has no price for a token: its use counts at the prices of the list
  'openai-codex': { 'gpt-5.6-sol': SOL_5_6 },
  'google-vertex': { 'gemini-3.1-pro-preview': LONG_AT_GOOGLE, 'gemini-3.1-pro-preview-customtools': LONG_AT_GOOGLE },
};

/** What the provider's page says that a model costs, in its dear hours, where the list says it less exactly. `provider`: its name in Pi. */
export function rightCost<C extends ListCost>(provider: string, model: string, cost: C): C {
  const right = RIGHT[provider]?.[model];
  if (right) return { ...cost, ...right };
  // half of the input, which the list has with two places alone (https://console.groq.com/docs/prompt-caching)
  if (provider === 'groq' && cost.cacheRead > 0) return { ...cost, cacheRead: cost.input / 2 };
  // "200k prompt tokens or more", and the list begins after them (https://docs.grok.com/developers/models)
  if (provider === 'xai' && cost.tiers) return { ...cost, tiers: cost.tiers.map((tier) => ({ ...tier, inputTokensAbove: tier.inputTokensAbove % 1000 === 0 ? tier.inputTokensAbove - 1 : tier.inputTokensAbove })) };
  return cost;
}

// ---- The hour of a call ----------------------------------------------------------------------------------------------------------------------------------

/**
 * DeepSeek takes half outside of its dear hours, which are in UTC, on these days of the week (0 is Sunday). It names the holidays of China as well, which
 * nobody here knows: on those a call counts as dearer than it is (https://api-docs.deepseek.com/quick_start/pricing).
 */
const DEAR: Readonly<Record<string, { days: readonly number[]; hours: ReadonlyArray<readonly [from: number, until: number]>; otherwise: number }>> = {
  deepseek: { days: [1, 2, 3, 4, 5], hours: [[1, 4], [6, 10]], otherwise: 0.5 },
};

/** How many times the price of the list a call costs that goes out at this moment. */
export function factorOfHour(provider: string, at: Date): number {
  const dear = DEAR[provider];
  if (!dear) return 1;
  const hour = at.getUTCHours();
  return dear.days.includes(at.getUTCDay()) && dear.hours.some(([from, until]) => hour >= from && hour < until) ? 1 : dear.otherwise;
}

// ---- The speed that was asked for, and the place ---------------------------------------------------------------------------------------------------------

/**
 * How many times the usual price a request costs that may go before the others, or has to wait for them. Amazon's numbers are those of its price list
 * (`…-input-tokens-priority`, `-flex`), OpenAI's those of its page ("Fast", which was "priority", and "Flex").
 */
export function factorOfSpeed(provider: string, model: string, speed: string | undefined): number {
  if (speed === 'flex') return provider === 'openai' || provider === 'amazon-bedrock' ? 0.5 : 1;
  if (speed === 'priority' || speed === 'fast') {
    if (provider === 'amazon-bedrock') return 1.75;
    if (provider === 'openai') return model === 'gpt-5.5' ? 2.5 : 2;
    if (provider === 'anthropic') return speed === 'fast' ? 2 : 1;
  }
  return 1;
}

/** An inference profile of Amazon Bedrock starts with the part of the world in which it stays; `global.` has a price of its own. */
const PROFILE = /^(global|us|us-gov|eu|apac|jp|au|ca|in)\./;

/** What a model of Amazon Bedrock costs in this region, where that is not what the list says: the list knows the price of one region. */
export function costInBedrockRegion<C extends ListCost>(region: string | undefined, model: string, cost: C): C {
  const row = region ? BEDROCK_REGIONS[region] : undefined;
  const profile = PROFILE.exec(model)?.[1];
  if (!row || profile === 'global') return cost;
  const name = profile ? model.slice(profile.length + 1) : model;
  const found = row.split(', ').find((one) => one.startsWith(`${name} `));
  if (!found) return cost;
  const [input = 0, output = 0, cacheRead = input] = found.split(' ').slice(1).map(Number);
  return { ...cost, input, output, cacheRead, cacheWrite: cost.cacheWrite > 0 ? input : 0 };
}

/** Released before 5 March 2026: a region costs nothing more for them. */
const BEFORE_REGIONS = /^(gpt-3|gpt-4|gpt-5(\.[0-3])?(-|$)|o\d)/;

/**
 * Whether a request that stays in a part of the world costs a tenth more than the list says: at Google outside of `global` (Claude too), and at OpenAI with
 * an address such as `eu.api.openai.com`. `place`: the location at Google, the host at OpenAI.
 */
export function factorOfPlace(provider: string, model: string, place: string | undefined): number {
  if (!place) return 1;
  if (provider === 'google-vertex') return place !== 'global' && !/^gemini-[12]\b/.test(model) ? 1.1 : 1;
  if (provider === 'openai') return /^[a-z]{2}\.api\.openai\.com$/.test(place) && !BEFORE_REGIONS.test(model) ? 1.1 : 1;
  return 1;
}

/** What decides beside the model, as far as somebody knows it. */
export interface CallPlace {
  /** The region of Amazon Bedrock that is asked. */
  region?: string;
  /** The location at Google Cloud, or the host of the address at OpenAI. */
  place?: string;
  /** What was asked for; the answer says what it was. */
  speed?: string;
}

/** What a call costs that goes out now: the provider's price there, at this hour and at this speed. `cost`: of the catalog, as `rightCost` gives it. */
export function costNow<C extends ListCost>(provider: string, model: string, cost: C, { region, place, speed }: CallPlace = {}, at: Date = new Date()): C {
  const there = provider === 'amazon-bedrock' ? costInBedrockRegion(region, model, cost) : cost;
  return timesCost(there, factorOfHour(provider, at) * factorOfPlace(provider, model, place) * factorOfSpeed(provider, model, speed));
}

// ---- One call --------------------------------------------------------------------------------------------------------------------------------------------

/** All that a call sent, from the cache or not. */
export const sentTokens = (tokens: Pick<CallTokens, 'input' | 'cacheRead' | 'cacheWrite'>): number => tokens.input + tokens.cacheRead + tokens.cacheWrite;

/** The prices for a call that sends so much: a long one has others, for all of it. */
export function ratesFor(cost: ListCost, inputTokens: number): ListRates {
  let rates: ListRates = cost;
  let from = -1;
  for (const tier of cost.tiers ?? []) {
    if (inputTokens > tier.inputTokensAbove && tier.inputTokensAbove > from) {
      rates = tier;
      from = tier.inputTokensAbove;
    }
  }
  return rates;
}

/** The tokens of the calls that were longer than this, and cost more for it. */
export interface LongInputTokens extends CallTokens {
  inputTokensAbove: number;
}

/** The calls of a turn, put together for whoever prices them later (an organisation's contract): the long ones stand in the sum, and once more by themselves. */
export class BilledTokens {
  private readonly all: CallTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  private readonly long = new Map<number, LongInputTokens>();

  /** `cost`: what the list says of the model that answered, when it is in a list. */
  add(tokens: CallTokens, cost: ListCost | undefined): void {
    for (const kind of KINDS) this.all[kind] += tokens[kind] || 0;
    const step = cost && (ratesFor(cost, sentTokens(tokens)) as Partial<LongInputRates>).inputTokensAbove;
    if (step === undefined) return;
    const part = this.long.get(step) ?? { inputTokensAbove: step, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    for (const kind of KINDS) part[kind] += tokens[kind] || 0;
    this.long.set(step, part);
  }

  clear(): void {
    for (const kind of KINDS) this.all[kind] = 0;
    this.long.clear();
  }

  toUsage(): { billedTokens: ListRates; billedLong?: LongInputTokens[] } {
    return { billedTokens: { ...this.all }, ...(this.long.size > 0 ? { billedLong: [...this.long.values()].map((part) => ({ ...part })) } : {}) };
  }
}

/** What one call costs, in US dollars. */
export function costOfCall(cost: ListCost, tokens: CallTokens): number {
  const rates = ratesFor(cost, sentTokens(tokens));
  // Anthropic asks twice the input for what it keeps an hour, and a quarter more than the input for what it keeps five minutes
  const long = rates.cacheWrite > 0 ? Math.min(tokens.cacheWriteLong ?? 0, tokens.cacheWrite) : 0;
  return KINDS.reduce((sum, kind) => sum + tokens[kind] * rates[kind], long * (2 * rates.input - rates.cacheWrite)) / TOKENS;
}

/** The most that a call can cost that sends up to so much and writes up to so much. */
export function mostOfCall(cost: ListCost, inputTokens: number, outputTokens: number): number {
  const reached: ListRates[] = [cost, ...(cost.tiers ?? []).filter((tier) => inputTokens > tier.inputTokensAbove)];
  return (inputTokens * Math.max(...reached.map((rates) => Math.max(rates.input, rates.cacheWrite))) + outputTokens * Math.max(...reached.map((rates) => rates.output))) / TOKENS;
}
