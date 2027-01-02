/** What a call costs by the page of its provider: a long question, what is kept for an hour, the hour of the day, the place and the speed (#2305). */
import { describe, expect, it } from 'bun:test';
import { BEDROCK_REGIONS } from '../bedrock-regions.ts';
import { BilledTokens, costNow, costOfCall, factorOfHour, factorOfPlace, factorOfSpeed, mostOfCall, rightCost, type ListCost } from '../list-prices.ts';
import { enteredTokenPrices } from '../model-prices.ts';
import { getPiCatalogModels, listCostOf } from '../models-pi.ts';
import { claudeCostFactor, modelPricesOf, priceBilledTokens, priceOneRequest } from '../profile-settings.ts';

const HAIKU = listCostOf('anthropic', 'claude-haiku-5-5')!;
const MILLION = 1_000_000;
const sends = (input: number, more: Partial<Record<'output' | 'cacheRead' | 'cacheWrite' | 'cacheWriteLong', number>> = {}) => ({ input, output: 0, cacheRead: 0, cacheWrite: 0, ...more });

describe('a long question', () => {
  it('costs more, all of it, and what came from the cache counts for its length', () => {
    // https://platform.claude.com/docs/en/about-claude/pricing: up to 100,000 tokens 0.10 and 0.50, above 0.50 and 2.50
    expect(costOfCall(HAIKU, sends(100_000, { output: 1_000 }))).toBeCloseTo(0.01 + 0.0005, 9);
    expect(costOfCall(HAIKU, sends(100_001, { output: 1_000 }))).toBeCloseTo(0.0500005 + 0.0025, 9);
    expect(costOfCall(HAIKU, sends(1, { cacheRead: 100_000 }))).toBeCloseTo((0.5 + 0.05 * 100_000) / MILLION, 9);
  });

  it('can cost at most what the longest of it costs', () => {
    expect(mostOfCall(HAIKU, 100_000, 1_000)).toBeCloseTo((0.125 * 100_000 + 0.5 * 1_000) / MILLION, 9);
    expect(mostOfCall(HAIKU, 150_000, 1_000)).toBeCloseTo((0.625 * 150_000 + 2.5 * 1_000) / MILLION, 9);
  });
});

it('what Anthropic keeps for an hour costs twice the input, and never more of it than was written', () => {
  const sonnet = listCostOf('anthropic', 'claude-sonnet-5-6')!;
  expect(costOfCall(sonnet, sends(0, { cacheWrite: MILLION }))).toBeCloseTo(2.5, 9);
  expect(costOfCall(sonnet, sends(0, { cacheWrite: MILLION, cacheWriteLong: 400_000 }))).toBeCloseTo(0.6 * 2.5 + 0.4 * 4, 9);
  expect(costOfCall(sonnet, sends(0, { cacheWrite: 10, cacheWriteLong: MILLION }))).toBeCloseTo((10 * 4) / MILLION, 9);
  expect(costOfCall({ input: 1, output: 1, cacheRead: 1, cacheWrite: 0 }, sends(0, { cacheWrite: 10, cacheWriteLong: 10 }))).toBe(0);
});

describe('the hour', () => {
  const at = (text: string) => new Date(`${text}:00Z`);
  it.each([
    // 2027-01-04 is a Monday
    ['2027-01-04T00:59', 0.5], ['2027-01-04T01:00', 1], ['2027-01-04T03:59', 1], ['2027-01-04T04:00', 0.5], ['2027-01-04T06:00', 1], ['2027-01-04T09:59', 1], ['2027-01-04T10:00', 0.5],
    ['2027-01-08T09:59', 1], ['2027-01-09T02:00', 0.5], ['2027-01-10T07:00', 0.5],
  ])('DeepSeek at %s UTC asks %p of its list', (text, factor) => {
    expect(factorOfHour('deepseek', at(text))).toBe(factor);
  });

  it('halves every price of it, and leaves those of the others', () => {
    const flash = listCostOf('deepseek', 'deepseek-flash')!;
    expect(costNow('deepseek', 'deepseek-flash', flash, {}, at('2027-01-09T02:00'))).toMatchObject({ input: 0.15, output: 0.6, cacheRead: 0.003, cacheWrite: 0 });
    expect(costNow('deepseek', 'deepseek-flash', flash, {}, at('2027-01-04T02:00'))).toBe(flash);
    expect(costNow('openrouter', 'deepseek/deepseek-v4-pro', flash, {}, at('2027-01-09T02:00'))).toBe(flash);
  });
});

it('a part of the world costs a tenth more at Google and at OpenAI, for the models that came after they said so', () => {
  expect([factorOfPlace('google-vertex', 'gemini-4-neon', 'europe-west4'), factorOfPlace('google-vertex', 'gemini-4-neon', 'global'), factorOfPlace('google-vertex', 'gemini-2.5-pro', 'europe-west4'), factorOfPlace('google', 'gemini-4-neon', 'aistudio.google.com')]).toEqual([1.1, 1, 1, 1]);
  expect([factorOfPlace('openai', 'gpt-6.3-astra', 'eu.api.openai.com'), factorOfPlace('openai', 'gpt-6.3-astra', 'api.openai.com'), factorOfPlace('openai', 'gpt-5.2', 'us.api.openai.com'), factorOfPlace('openai', 'gpt-5.4', 'us.api.openai.com'), factorOfPlace('openai', 'x', undefined)]).toEqual([1.1, 1, 1, 1.1, 1]);
  expect(costNow('openai', 'gpt-6.3-astra', listCostOf('openai', 'gpt-6.3-astra')!, { place: 'eu.api.openai.com' })).toMatchObject({ input: 8.8, output: 44, cacheRead: 0.44, tiers: [{ inputTokensAbove: 272_000, input: 17.6 }] });
  expect([claudeCostFactor({ vertex: { family: 'claude', region: 'europe-west1' } }), claudeCostFactor({ vertex: { family: 'claude', region: 'global' } }), claudeCostFactor({ vertex: { family: 'gemini', region: 'europe-west1' } }), claudeCostFactor({}), claudeCostFactor(null)]).toEqual([1.1, 1, 1, 1, 1]);
});

it('a region of Amazon Bedrock has the price of that region, and a profile for the whole world its own', () => {
  const [region, row] = Object.entries(BEDROCK_REGIONS).find(([, models]) => models.startsWith('amazon.nova'))!;
  const [model, input, output, cacheRead] = row.split(', ')[0]!.split(' ') as [string, string, string, string];
  const cost: ListCost = { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 };
  expect(costNow('amazon-bedrock', model, cost, { region })).toEqual({ input: Number(input), output: Number(output), cacheRead: Number(cacheRead), cacheWrite: 0 });
  expect(costNow('amazon-bedrock', `apac.${model}`, cost, { region }).input).toBe(Number(input));
  for (const [name, where] of [[`global.${model}`, region], [model, 'xx-nowhere-1'], [model, undefined], ['anthropic.claude-sonnet-5-6', region]] as const) expect(costNow('amazon-bedrock', name, cost, { region: where })).toBe(cost);
});

it('the speed has a price only where the provider says so', () => {
  const speeds = (provider: string, model = 'x') => ['priority', 'fast', 'flex', 'default', undefined].map((speed) => factorOfSpeed(provider, model, speed));
  expect(speeds('amazon-bedrock')).toEqual([1.75, 1.75, 0.5, 1, 1]);
  expect(speeds('openai')).toEqual([2, 2, 0.5, 1, 1]);
  expect(speeds('openai', 'gpt-5.5')).toEqual([2.5, 2.5, 0.5, 1, 1]);
  // Anthropic's "priority" is capacity that was paid for before, at the same price
  expect(speeds('anthropic')).toEqual([1, 2, 1, 1, 1]);
  expect(speeds('groq')).toEqual([1, 1, 1, 1, 1]);
});

describe('where the list and the page differ', () => {
  it('the page counts', () => {
    expect(listCostOf('openai', 'gpt-5.6-sol')).toMatchObject({ input: 5, output: 30, cacheRead: 0.5, cacheWrite: 6.25, tiers: [{ inputTokensAbove: 272_000, input: 10, output: 45 }] });
    expect(listCostOf('google-vertex', 'gemini-3.1-pro-preview')?.tiers).toEqual(listCostOf('google', 'gemini-3.1-pro-preview')?.tiers);
    for (const { id, cost } of getPiCatalogModels('groq')) if (cost.cacheRead > 0) expect([id, cost.cacheRead]).toEqual([id, cost.input / 2]);
    // "200k or more": the last one below it is 199,999
    for (const { cost } of getPiCatalogModels('xai')) for (const tier of cost.tiers ?? []) expect(tier.inputTokensAbove % 1000).toBe(999);
  });

  it('a line that says what the list says can go', async () => {
    const { getModels } = await import('@earendil-works/pi-ai/compat');
    for (const [provider, model] of [['openai', 'gpt-5.6-sol'], ['openai-codex', 'gpt-5.6-sol'], ['google-vertex', 'gemini-3.1-pro-preview'], ['google-vertex', 'gemini-3.1-pro-preview-customtools']] as const) {
      const listed = getModels(provider).find(({ id }) => id === model)!.cost;
      expect([provider, model, rightCost(provider, model, listed)]).not.toEqual([provider, model, listed]);
    }
  });
});

describe('a price of a contract', () => {
  const contract = enteredTokenPrices({ inputPrice: 0.08, outputPrice: 0.4 }, HAIKU)!;
  it('follows the list for a long question: as many times more', () => {
    expect(contract).toEqual({ input: 0.08, output: 0.4, cacheRead: 0.008, cacheWrite: 0.1, tiers: [{ inputTokensAbove: 100_000, input: 0.4, output: 2, cacheRead: 0.04, cacheWrite: 0.5 }] });
  });

  it('of a turn with short and long requests is the sum of what each one costs', () => {
    const requests = [sends(50_000, { output: 100 }), sends(20_000, { cacheRead: 90_000, output: 300 }), sends(10, { cacheRead: 130_000, cacheWrite: 5_000, output: 200 }), sends(99_999)];
    const billed = new BilledTokens();
    for (const one of requests) billed.add(one, HAIKU);
    const { billedTokens, billedLong } = billed.toUsage();
    const prices = modelPricesOf({ modelPrices: { 'claude-haiku-5-5': contract } }, 'claude-haiku-5-5')!;
    expect(priceBilledTokens(billedTokens, prices, billedLong)).toBeCloseTo(requests.reduce((sum, one) => sum + costOfCall(contract, one), 0), 12);
    expect(requests.reduce((sum, one) => sum + priceOneRequest(one, prices), 0)).toBeCloseTo(priceBilledTokens(billedTokens, prices, billedLong), 12);
    // Without them it was less than a third of it
    expect(priceBilledTokens(billedTokens, prices)).toBeLessThan(priceBilledTokens(billedTokens, prices, billedLong) / 2);
    billed.clear();
    expect(billed.toUsage()).toEqual({ billedTokens: sends(0) });
  });

  it('that a person typed for a connection of their own is one price for everything', () => {
    const own = modelPricesOf({ modelSettings: { customModelInfo: { inputPrice: 1, outputPrice: 2 } } }, 'x')!;
    expect(priceBilledTokens(sends(200_000), own, [{ inputTokensAbove: 100_000, ...sends(200_000) }])).toBeCloseTo(0.2, 9);
  });
});
