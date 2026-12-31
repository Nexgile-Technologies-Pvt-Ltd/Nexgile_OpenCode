/**
 * What the models of the makers that are ready to choose (BLD-1, `@nexgile/agent-spec/model-makers`) cost, read and can, where the list of Pi says less, says
 * something else, or has nothing. Each price has a day and a page. Whoever reads a page again writes the new day here, and runs `bun scripts/maker-prices.ts`
 * for the two makers that send a request on to others.
 */
import { MAKERS_READ, type MakerId } from '@nexgile/agent-spec/model-makers'
import type { Api, Model } from '@earendil-works/pi-ai'
import { HUGGING_FACE_LIST, HUGGING_FACE_MODELS, MAKER_LISTS_DAY, OPENROUTER_LIST, OPENROUTER_MODELS } from './maker-lists.ts'
import type { OffPeak, TokenRates } from './prices.ts'
import { AT_OPENAI } from './right-prices.ts'

/** Who says what a model costs, and on which day somebody read it. */
export interface PriceSource {
  day: string
  page: string
}
export const MAKER_SOURCES: Readonly<Record<MakerId, PriceSource>> = {
  'google-gemini': { day: MAKERS_READ, page: 'https://aistudio.google.com/docs/pricing' },
  deepseek: { day: MAKERS_READ, page: 'https://api-docs.deepseek.com/quick_start/pricing' },
  groq: { day: MAKERS_READ, page: 'https://console.groq.com/docs/models' },
  'hugging-face': { day: MAKER_LISTS_DAY, page: HUGGING_FACE_LIST },
  // it names no price: its service is free for tries, and its own server costs what the machine costs
  'nvidia-nim': { day: MAKERS_READ, page: 'https://docs.api.nvidia.com/nim/docs/product' },
  xai: { day: MAKERS_READ, page: 'https://docs.grok.com/developers/models' },
  openai: { day: MAKERS_READ, page: 'https://developers.openai.com/api/docs/pricing' },
  mistral: { day: MAKERS_READ, page: 'https://docs.mistral.ai/inference/pricing' },
  cohere: { day: MAKERS_READ, page: 'https://cohere.com/pricing' },
  openrouter: { day: MAKER_LISTS_DAY, page: OPENROUTER_LIST },
  together: { day: MAKERS_READ, page: 'https://docs.together.ai/docs/serverless/models' },
}

/** The names under which Pi has their models. It has none of Cohere. */
export const PI_NAMES = {
  'google-gemini': 'google', deepseek: 'deepseek', groq: 'groq', 'hugging-face': 'huggingface', 'nvidia-nim': 'nvidia', xai: 'xai', openai: 'openai', mistral: 'mistral', openrouter: 'openrouter', together: 'together',
} as const satisfies Partial<Record<MakerId, string>>

/** One model, as its maker describes it. Null: nobody says it. */
export interface MakerModel {
  model: string
  /** All of it null: its price is not known. */
  rates: TokenRates | null
  above: ReadonlyArray<TokenRates & { inputTokens: number }>
  reads: number | null
  writes: number | null
  sees: boolean
  tools: boolean | null
  /** It holds its answer to a JSON Schema. */
  shape: boolean | null
  reasons: boolean
  thinkingLevelMap?: Model<Api>['thinkingLevelMap']
  /** The last day on which it answers. */
  ends?: string
  /** Its maker says that it is there for tries, and can go without a word. */
  onlyTries?: true
}

const numberOr = (text: string | undefined): number | null => (text === undefined || text === '-' ? null : Number(text))
/** `in/out/from cache/into cache`. Whoever names no price for a cache takes that of the input. */
function ratesIn(text: string | undefined): TokenRates | null {
  if (text === undefined || text === '-') return null
  const [input, output, cacheRead = input, cacheWrite = input] = text.split('/') as [string, string, string?, string?]
  return { input, output, cacheRead: cacheRead!, cacheWrite: cacheWrite! }
}
const EFFORTS = { minimal: 'i', low: 'l', medium: 'm', high: 'h', xhigh: 'x', max: 'a' } as const
/** `r` and a letter for each step of thinking that its maker takes. `n`: it can be turned off. */
function thinkingIn(can: string): Pick<MakerModel, 'reasons' | 'thinkingLevelMap'> {
  const [, steps] = /r([nilmhxa]*)$/.exec(can) ?? []
  if (steps === undefined) return { reasons: false }
  if (steps === '') return { reasons: true }
  return { reasons: true, thinkingLevelMap: { off: steps.includes('n') ? 'none' : null, ...Object.fromEntries(Object.entries(EFFORTS).map(([name, letter]) => [name, steps.includes(letter) ? name : null])) } }
}

/** `name in/out/from cache/into cache reads writes can last-day >tokens in/out/…`: with so many tokens in its input, all of a call costs what stands behind the `>`. */
export function modelOfRow(row: string): MakerModel {
  const [usual, ...longer] = row.split(' >') as [string, ...string[]]
  const [model, price, reads, writes, can = '', ends] = usual.split(' ') as [string, string?, string?, string?, string?, string?]
  const abilities = can.replace(/r.*$/, '')
  return {
    model, rates: ratesIn(price), reads: numberOr(reads), writes: numberOr(writes), sees: abilities.includes('v'), tools: can === '?' ? null : abilities.includes('t'), shape: can === '?' ? null : abilities.includes('j'),
    ...thinkingIn(can), ...(ends !== undefined && { ends }),
    above: longer.map((one) => {
      const [from, price] = one.split(' ') as [string, string]
      return { inputTokens: Number(from) - 1, ...ratesIn(price)! }
    }),
  }
}

/** The models that the list of Pi does not have, or for which it has another price. */
const OWN_ROWS: Partial<Record<MakerId, readonly string[]>> = {
  // the old name is still taken, and is billed as the new one
  deepseek: ['deepseek-v4-flash 0.3/1.2/0.006 1000000 384000 tvrnlha'],
  xai: ['grok-4.20-0309-reasoning 1.25/2.5/0.2 1000000 - tjvr >200000 2.5/5/0.4', 'grok-4.20-0309-non-reasoning 1.25/2.5/0.2 1000000 - tjv >200000 2.5/5/0.4'],
  // the page names a price for the older models alone
  cohere: [
    'command-a-plus-05-2026 - 128000 64000 tjvrnh', 'command-a-03-2025 - 256000 8000 tj', 'command-a-reasoning-08-2025 - 256000 32000 tjrnh', 'command-a-vision-07-2025 - 128000 8000 jv', 'command-r7b-12-2024 - 128000 4000 tj',
    'command-r-plus-08-2024 2.5/10 128000 4000 tj', 'command-r-08-2024 - 128000 4000 tj', 'north-mini-code-1.0 - 256000 64000 t',
  ],
  together: ['deepseek-ai/DeepSeek-V4.1-Flash-1214-spot 0.075/0.3/0.0015 1048576 384000 tvr', 'Prism-ML/Ternary-Bonsai-27B 0/0 262144 - tj'],
}

/** What a maker says of its interface, model by model, beside what the list of Pi says: whether an answer is held to a JSON Schema. */
const HOLDS_SHAPE: Partial<Record<MakerId, (model: string) => boolean>> = {
  'google-gemini': (model) => /^gemini-/.test(model), // https://aistudio.google.com/docs/structured-output
  deepseek: () => false, // it writes JSON, and no more: https://api-docs.deepseek.com/guides/json_mode
  groq: (model) => /^openai\/gpt-oss-(20|120)b$/.test(model), // https://console.groq.com/docs/structured-outputs
  xai: () => true,
  openai: () => true,
  mistral: () => true,
  together: (model) => !/step-5$|-spot$/i.test(model),
}
export const holdsShape = (maker: MakerId, model: string): boolean | null => HOLDS_SHAPE[maker]?.(model) ?? null

/** Models that a maker names "preview": they can go at short notice (https://console.groq.com/docs/models#preview-models). */
const PREVIEWS_AT_GROQ = /^(qwen\/|meta-models\/|minimaxai\/|canopylabs\/|openai\/gpt-oss-safeguard-|meta-llama\/llama-prompt-guard-)/
/** Whether its maker says that a model is there for tries alone. `isOwn`: it runs on a server of the customer. */
export function isForTries(maker: MakerId, model: string, isOwn = false): boolean {
  if (maker === 'nvidia-nim') return !isOwn
  if (maker === 'groq') return PREVIEWS_AT_GROQ.test(model)
  return maker === 'openrouter' && /[:/]free$/.test(model)
}

/** The hours in which DeepSeek takes twice as much, in UTC. It names the holidays of China as well, which nobody here knows: on those a call counts as dearer than it is. */
const DEEPSEEK_PEAK: OffPeak['peak'] = { days: [1, 2, 3, 4, 5], hours: [[1, 4], [6, 10]] }
const DEEPSEEK_OFF_PEAK: Readonly<Record<string, OffPeak>> = {
  'deepseek-flash': { input: '0.15', output: '0.6', cacheRead: '0.003', cacheWrite: '0.15', peak: DEEPSEEK_PEAK },
  'deepseek-v4-flash': { input: '0.15', output: '0.6', cacheRead: '0.003', cacheWrite: '0.15', peak: DEEPSEEK_PEAK },
  'deepseek-v4-pro': { input: '0.66', output: '1.98', cacheRead: '0.022', cacheWrite: '0.66', peak: DEEPSEEK_PEAK },
}
export const offPeakOf = (maker: MakerId, model: string): OffPeak | null => (maker === 'deepseek' && Object.hasOwn(DEEPSEEK_OFF_PEAK, model) ? DEEPSEEK_OFF_PEAK[model]! : null)

/** What Pi's list says less exactly than the page of the maker. */
export function rightedCost(maker: MakerId, { id, cost }: Model<Api>): Model<Api>['cost'] {
  if (maker === 'openai') return { ...cost, ...AT_OPENAI[id] }
  // half of the input, and the list has it with two places alone: https://console.groq.com/docs/prompt-caching
  if (maker === 'groq' && cost.cacheRead > 0) return { ...cost, cacheRead: cost.input / 2 }
  // "200k prompt tokens or more", and the list begins after them
  return maker === 'xai' && cost.tiers ? { ...cost, tiers: cost.tiers.map((tier) => ({ ...tier, inputTokensAbove: tier.inputTokensAbove - 1 })) } : cost
}

let atOpenRouter: ReadonlyMap<string, MakerModel> | undefined
let atHuggingFace: ReadonlyMap<string, string> | undefined
const ofRows = new Map<MakerId, ReadonlyMap<string, MakerModel>>()

/** The models of a maker that stand here, by their names. Those of Hugging Face without anybody behind the name. */
export function modelsOfMaker(maker: MakerId): ReadonlyMap<string, MakerModel> {
  if (maker === 'openrouter') return (atOpenRouter ??= new Map(OPENROUTER_MODELS.map(modelOfRow).map((one) => [one.model, one])))
  const known = ofRows.get(maker)
  if (known) return known
  const rows = maker === 'hugging-face' ? HUGGING_FACE_MODELS.map((row) => ofHuggingFace(row, null)!) : (OWN_ROWS[maker] ?? []).map(modelOfRow)
  const read = new Map(rows.map((one) => [one.model, one]))
  ofRows.set(maker, read)
  return read
}

/** One model of a maker, by the name that is sent. At Hugging Face it can end with who answers, such as `openai/gpt-oss-120b:groq`. */
export function modelOfMaker(maker: MakerId, name: string): MakerModel | null {
  if (maker !== 'hugging-face') return modelsOfMaker(maker).get(name) ?? null
  atHuggingFace ??= new Map(HUGGING_FACE_MODELS.map((row) => [row.slice(0, row.indexOf(' ')), row]))
  const [model, who] = name.split(':') as [string, string?]
  const row = atHuggingFace.get(model)
  return row === undefined ? null : ofHuggingFace(row, who === undefined || CHOSEN_BY_IT.has(who) ? null : who)
}
/** Behind a name these say how the service chooses, and not who answers. */
const CHOSEN_BY_IT: ReadonlySet<string> = new Set(['fastest', 'cheapest', 'preferred'])

/**
 * `who` null: Hugging Face chooses who answers, so nobody knows it before. Then the highest price counts, and the smallest sizes, and it can only what all of
 * them can. Null: nobody with this name answers for the model.
 */
export function ofHuggingFace(row: string, who: string | null): MakerModel | null {
  const [head, all] = row.split('|') as [string, string]
  const [model, can] = head.split(' ') as [string, string]
  const each = all.split(', ').map((one) => {
    const [provider, price, reads, writes, does = ''] = one.split(' ') as [string, string, string, string, string?]
    return { provider, rates: ratesIn(price), reads: numberOr(reads), writes: numberOr(writes), tools: does.includes('t'), shape: does.includes('j') }
  })
  const those = who === null ? each : each.filter(({ provider }) => provider === who)
  if (those.length === 0) return null
  const every = (name: 'tools' | 'shape'): boolean | null => (those.every((one) => one[name]) ? true : those.some((one) => one[name]) ? null : false)
  const least = (name: 'reads' | 'writes'): number | null => (those.some((one) => one[name] === null) ? null : Math.min(...those.map((one) => one[name]!)))
  const dearest = (name: keyof TokenRates): string => those.map(({ rates }) => rates![name]).reduce((a, b) => (Number(b) > Number(a) ? b : a))
  const isPriced = those.every(({ rates }) => rates !== null)
  return {
    model: who === null ? model : `${model}:${who}`, sees: can.startsWith('v'), ...thinkingIn(can), above: [], reads: least('reads'), writes: least('writes'), tools: every('tools'), shape: every('shape'),
    rates: isPriced ? { input: dearest('input'), output: dearest('output'), cacheRead: dearest('cacheRead'), cacheWrite: dearest('cacheWrite') } : null,
  }
}
