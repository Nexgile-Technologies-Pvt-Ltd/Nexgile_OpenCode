/**
 * What a model costs in each region of Amazon Bedrock, from the price list that AWS gives to programs (no account needed):
 * https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/using-ppslong.html
 *
 *   bun scripts/bedrock-prices.ts        writes `bedrock-regions.ts` again, for the Runtime and, with the same lines, for the workspaces (`packages/shared/src/config`)
 *
 * The list of Pi has one price for a model, that of the regions in the US, and one for a profile such as `eu.`, that of Ireland. Run this whenever a newer Pi
 * is taken. Claude, and the models of OpenAI, stand in another list of AWS. They cost the same in every region, so they are not asked here.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getBuiltinModels } from '@earendil-works/pi-ai/providers/all'

const LISTS = 'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonBedrock/current'
const FILES = ['packages/agent-runtime/src/models/bedrock-regions.ts', 'packages/shared/src/config/bedrock-regions.ts'].map((file) => join(import.meta.dirname, '..', file))

interface PriceList {
  products: Record<string, { attributes: { usagetype?: string } }>
  terms: { OnDemand?: Record<string, Record<string, { priceDimensions: Record<string, { unit: string; pricePerUnit: { USD?: string } }> }>> }
}
/** Of one model, in US dollars for a million tokens. */
interface Prices { input?: number; output?: number; cacheRead?: number }

const read = async <T>(path: string): Promise<T> => {
  const answer = await fetch(`${LISTS}/${path}`)
  if (!answer.ok) throw new Error(`${LISTS}/${path} answered ${answer.status}`)
  return (await answer.json()) as T
}

/** Models that AWS calls by another name in its price list than in its API. */
const OTHER_NAME: Readonly<Record<string, string>> = { 'amazon.nova-2-lite': 'nova2.0lite', 'deepseek.v3': 'deepseek.v3.1' }
const signs = (name: string): string => name.toLowerCase().replaceAll(/[^a-z0-9]/g, '')
/** The name with its vendor, and without: `zai.glm5` and `glm5`. */
function namesOf(id: string): string[] {
  const bare = id.replace(/(-v?\d+)?:\d+$/, '')
  const name = OTHER_NAME[bare] ?? bare
  return [...new Set([signs(name), signs(name.replace(/^[a-z]+\./, ''))])]
}

/** What stands in the list as `EUC1-zai.glm5-mantle-input-tokens-standard` or `EUC1-NovaPro-input-tokens`. Batches, "flex" and "priority" cost something else. */
const LINE = /^[A-Z0-9]+-(.+?)(?:-mantle)?-(input-tokens|output-tokens|cache-read-tokens|cache-read-input-token-count)(?:-standard)?$/
const KIND = { 'input-tokens': 'input', 'output-tokens': 'output', 'cache-read-tokens': 'cacheRead', 'cache-read-input-token-count': 'cacheRead' } as const

function pricesIn({ products, terms }: PriceList): Map<string, Prices> {
  const all = new Map<string, Prices>()
  for (const [sku, { attributes }] of Object.entries(products)) {
    const [, name, kind] = LINE.exec(attributes.usagetype ?? '') ?? []
    const price = Object.values(terms.OnDemand?.[sku] ?? {}).flatMap(({ priceDimensions }) => Object.values(priceDimensions))[0]
    if (!name || !price) continue
    const usd = Math.round(Number(price.pricePerUnit.USD ?? 0) * (price.unit.toLowerCase() === '1k tokens' ? 1000 : 1) * 1e6) / 1e6
    const of = all.get(signs(name)) ?? {}, which = KIND[kind as keyof typeof KIND]
    // of two lines for one thing, the higher one counts
    all.set(signs(name), { ...of, [which]: Math.max(of[which] ?? 0, usd) })
  }
  return all
}

const { regions } = await read<{ regions: Record<string, unknown> }>('region_index.json')
const list = getBuiltinModels('amazon-bedrock').map(({ id, cost }) => ({ id: id as string, cost }))
// Some models stand in the list with a profile alone, such as `us.` and `eu.`. Their price in the US is the one to compare with, as for the others
const inTheUs = list.filter(({ id }) => id.startsWith('us.')).map(({ id, cost }) => ({ id: id.slice('us.'.length), cost }))
const plain = list.filter(({ id }) => !/^(global|us|us-gov|eu|apac|jp|au|ca|in)\./.test(id))
const models = [...new Map([...inTheUs, ...plain].map((model) => [model.id, model])).values()]
  .filter(({ id, cost }) => !/^(anthropic|openai\.gpt-\d)/.test(id) && cost.input > 0)
  .toSorted((a, b) => (a.id < b.id ? -1 : 1))
const found = new Set<string>()
const rows: string[] = []
for (const region of Object.keys(regions).toSorted()) {
  const prices = pricesIn(await read<PriceList>(`${region}/index.json`))
  const others = models.flatMap(({ id, cost }) => {
    const here = namesOf(id).map((name) => prices.get(name)).find((one) => one?.input && one.output)
    if (!here) return []
    found.add(id)
    const { input = 0, output = 0, cacheRead } = here
    const isSame = input === cost.input && output === cost.output && (cacheRead === undefined || cacheRead === cost.cacheRead)
    return isSame ? [] : [`${id} ${[input, output, ...(cacheRead === undefined ? [] : [cacheRead])].join(' ')}`]
  })
  if (others.length > 0) rows.push(`  '${region}': '${others.join(', ')}',`)
}

const text = `/**
 * Made by \`bun scripts/bedrock-prices.ts\` from the price list of AWS. Do not change it by hand.
 *
 * Where a model costs something else in a region of Amazon Bedrock than the list of Pi says: its name, and the US dollars for a million tokens of input, of
 * output, and of input from the cache.
 */
export const BEDROCK_REGIONS_DAY = '${new Date().toISOString().slice(0, 10)}'
export const BEDROCK_REGIONS: Readonly<Record<string, string>> = {
${rows.join('\n')}
}
`
for (const file of FILES) writeFileSync(file, text)
console.log(`${rows.length} regions. No price of a region was found for: ${models.filter(({ id }) => !found.has(id)).map(({ id }) => id).join(', ') || 'none'}`)
