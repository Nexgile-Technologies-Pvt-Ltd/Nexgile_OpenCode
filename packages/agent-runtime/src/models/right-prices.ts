/**
 * Where Pi's list says less than the vendors ask. The list has one price for a model, and some cost more in a region. A price that is too low
 * lets an agent spend more than its budget, and nobody sees it before the bill.
 *
 * Whoever takes a newer Pi reads the pages again, runs `bun scripts/bedrock-prices.ts`, and writes the day here. A line that says what the list says
 * can go: a test names it.
 */
import type { Api, Model } from '@earendil-works/pi-ai'
import { BEDROCK_REGIONS } from './bedrock-regions.ts'
import { fromNumber } from './decimal.ts'
import { profileOf, vendorHost } from './end-of-life.ts'
import type { TokenRates } from './prices.ts'
import type { WritingConnection } from './settings.ts'

type Cost = Model<Api>['cost']

export const PRICES_READ = {
  day: '2026-12-29',
  pages: ['https://platform.claude.com/docs/en/about-claude/pricing', 'https://developers.openai.com/api/docs/pricing', 'https://cloud.google.com/vertex-ai/generative-ai/pricing'],
} as const

/** At OpenAI itself. A promotion that ended in November is still in the list; in Azure it goes on (https://prices.azure.com/api/retail/prices). */
export const AT_OPENAI: Readonly<Record<string, Partial<Cost>>> = {
  'gpt-5.6-sol': { input: 5, output: 30, cacheRead: 0.5, cacheWrite: 6.25, tiers: [{ inputTokensAbove: 272_000, input: 10, output: 45, cacheRead: 1, cacheWrite: 12.5 }] },
}
/** The prices for a long input are missing in the list. */
const LONG = { tiers: [{ inputTokensAbove: 200_000, input: 4, output: 18, cacheRead: 0.4, cacheWrite: 4 }] }
export const AT_GOOGLE: Readonly<Record<string, Partial<Cost>>> = { 'gemini-3.1-pro-preview': LONG, 'gemini-3.1-pro-preview-customtools': LONG }

/** Released before 5 March 2026, so that a region costs nothing more. */
const BEFORE_REGIONS = /^(gpt-3|gpt-4|gpt-5(\.[0-3])?(-|$)|o\d)/

/** Whether a request that stays in a region costs a tenth more than what the list says. `host`: of the address, where the connection has one. */
export function isATenthMore(connection: WritingConnection, model: string, host: string | null): boolean {
  if (connection.kind === 'google-vertex') return connection.location !== 'global' && !/^gemini-[12]\b/.test(model)
  return connection.kind === 'openai-compatible' && host !== vendorHost(host) && !BEFORE_REGIONS.test(model)
}

const byRegion = new Map<string, ReadonlyMap<string, TokenRates>>()
/** Read once for each region: an area can have a thousand roles, and each of them asks. */
function pricesOfRegion(region: string): ReadonlyMap<string, TokenRates> {
  const known = byRegion.get(region)
  if (known) return known
  const rows = (BEDROCK_REGIONS[region] ?? '').split(', ').filter(Boolean).map((row): [string, TokenRates] => {
    const [model, input, output, cacheRead = input] = row.split(' ') as [string, string, string, string?]
    return [model, { input: fromNumber(Number(input)), output: fromNumber(Number(output)), cacheRead: fromNumber(Number(cacheRead)), cacheWrite: fromNumber(Number(input)) }]
  })
  const prices = new Map(rows)
  byRegion.set(region, prices)
  return prices
}

/** What a model of Amazon Bedrock costs in this region, when that is not what the list says. A profile such as `eu.` costs what the region costs that asks; `global.` has its own price. */
export function inBedrockRegion(region: string, model: string): TokenRates | null {
  const profile = profileOf(model)
  return profile === 'global' ? null : (pricesOfRegion(region).get(profile === null ? model : model.slice(profile.length + 1)) ?? null)
}
