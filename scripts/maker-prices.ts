/**
 * What the models of Hugging Face and OpenRouter cost, read and can, from the lists that both give to everybody without a key (BLD-1, #2200):
 * https://huggingface.co/docs/inference-providers/hub-api and https://openrouter.ai/docs/api/api-reference/models/get-models
 *
 *   bun scripts/maker-prices.ts        writes packages/agent-runtime/src/models/maker-lists.ts again
 *
 * Both send a request on to somebody else, and their prices change every day. The list of Pi has the lowest price of a model there, and a call can cost ten times
 * as much. The prices of the other makers stand on pages for people: `packages/agent-runtime/src/models/maker-prices.ts` names them, and somebody reads them.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const FILE = join(import.meta.dirname, '../packages/agent-runtime/src/models/maker-lists.ts')
const HUGGING_FACE = 'https://router.huggingface.co/v1/models'
const OPENROUTER = 'https://openrouter.ai/api/v1/models'
const CHAT = '/api/v1/chat/completions'

type Loose = Record<string, any>
const read = async (address: string): Promise<Loose[]> => {
  const answer = await fetch(address, { headers: { 'user-agent': 'agent-runtime-price-list' } })
  if (!answer.ok) throw new Error(`${address} answered ${answer.status}`)
  return ((await answer.json()) as { data: Loose[] }).data
}

/** Without the sign for a new line of the file, and without what would end a row or a part of it. */
const isPlain = (name: unknown): name is string => typeof name === 'string' && /^[\w~./:@+-]+$/.test(name)
const rounded = (usd: number): string => String(Math.round(usd * 1e6) / 1e6)
const rates = (all: readonly number[]): string => all.map(rounded).join('/')
const EFFORTS: ReadonlyArray<readonly [string, string]> = [['none', 'n'], ['minimal', 'i'], ['low', 'l'], ['medium', 'm'], ['high', 'h'], ['xhigh', 'x'], ['max', 'a']]
const reasoningOf = (reasoning: Loose | null | undefined): string => (reasoning ? `r${EFFORTS.flatMap(([name, letter]) => (((reasoning.supported_efforts ?? []) as string[]).includes(name) ? [letter] : [])).join('')}` : '')

/** One model with everybody who answers for it: `name, sees and thinks, provider in/out/from cache reads writes can`. */
function ofHuggingFace(model: Loose): string[] {
  const providers = (model.providers as Loose[]).filter(({ status, provider }) => status === 'live' && isPlain(provider))
  if (!isPlain(model.id) || providers.length === 0 || !((model.architecture?.output_modalities ?? ['text']) as string[]).includes('text')) return []
  const rows = providers.map((one) => {
    const { input, output, input_cache_read: cached } = (one.pricing ?? {}) as Loose
    const price = typeof input === 'number' && typeof output === 'number' && (input + output > 0 || one.is_free) ? rates([input, output, typeof cached === 'number' ? cached : input]) : '-'
    return `${one.provider} ${price} ${one.context_length ?? '-'} ${one.max_completion_tokens ?? '-'} ${one.supports_tools ? 't' : ''}${one.supports_structured_output ? 'j' : ''}`.trimEnd()
  })
  const sees = ((model.architecture?.input_modalities ?? []) as string[]).includes('image') ? 'v' : ''
  return [`${model.id} ${sees}${reasoningOf(model.reasoning) || '-'}|${rows.join(', ')}`]
}

/** `name in/out/from cache/into cache reads writes can last-day`, and after each `>` the prices of a longer input. */
function ofOpenRouter(model: Loose): string[] {
  const { prompt, completion, request = 0, overrides = [] } = model.pricing as Loose
  const makes = (model.architecture?.output_modalities ?? ['text']) as string[]
  // a name with ":batch" answers hours later, and has another way in
  if (!isPlain(model.id) || makes.some((one) => one !== 'text') || !((model.endpoints ?? [CHAT]) as string[]).includes(CHAT) || model.id.endsWith(':batch')) return []
  const million = (value: unknown): number => Number(value) * 1e6
  const four = (of: Loose): number[] => [million(of.prompt ?? prompt), million(of.completion ?? completion), million(of.input_cache_read ?? model.pricing.input_cache_read ?? of.prompt ?? prompt), million(of.input_cache_write ?? model.pricing.input_cache_write ?? of.prompt ?? prompt)]
  // it chooses the model by itself, or takes something for each request: nobody knows the price before
  const isKnown = Number(prompt) >= 0 && Number(completion) >= 0 && Number(request) === 0
  const byTime = (overrides as Loose[]).filter((one) => one.min_prompt_tokens === undefined)
  // the hours of the day have other prices at some makers. The highest one counts for a limit, and what a call has cost stands in its answer
  const usual = [model.pricing as Loose, ...byTime].map(four).reduce((a, b) => a.map((one, at) => Math.max(one, b[at]!)))
  const longer = (overrides as Loose[]).filter((one) => one.min_prompt_tokens !== undefined).map((one) => ` >${one.min_prompt_tokens} ${rates(four(one))}`)
  const supports = (model.supported_parameters ?? []) as string[]
  const can = [supports.includes('tools') ? 't' : '', supports.includes('structured_outputs') ? 'j' : '', ((model.architecture?.input_modalities ?? []) as string[]).includes('image') ? 'v' : '', reasoningOf(model.reasoning)].join('')
  const { context_length: reads = model.context_length, max_completion_tokens: writes } = (model.top_provider ?? {}) as Loose
  return [`${model.id} ${isKnown ? rates(usual) : '-'} ${reads ?? model.context_length ?? '-'} ${writes ?? '-'} ${can || '-'}${model.expiration_date ? ` ${String(model.expiration_date).slice(0, 10)}` : ''}${isKnown ? longer.join('') : ''}`]
}

const [huggingFace, openRouter] = [(await read(HUGGING_FACE)).flatMap(ofHuggingFace), (await read(OPENROUTER)).flatMap(ofOpenRouter)]
if (huggingFace.length < 50 || openRouter.length < 200) throw new Error(`Only ${huggingFace.length} and ${openRouter.length} models: the lists have another form now, and nothing was written.`)
const listed = (rows: readonly string[]): string => rows.toSorted().map((row) => `  '${row}',`).join('\n')

writeFileSync(FILE, `/**
 * Made by \`bun scripts/maker-prices.ts\` from the lists of Hugging Face and OpenRouter. Do not change it by hand: the script says what stands in a row, and
 * \`maker-prices.ts\` reads it. Prices are US dollars for a million tokens.
 */
export const MAKER_LISTS_DAY = '${new Date().toISOString().slice(0, 10)}'
export const HUGGING_FACE_LIST = '${HUGGING_FACE}'
export const HUGGING_FACE_MODELS: readonly string[] = [
${listed(huggingFace)}
]
export const OPENROUTER_LIST = '${OPENROUTER}'
export const OPENROUTER_MODELS: readonly string[] = [
${listed(openRouter)}
]
`)
console.log(`${huggingFace.length} models at Hugging Face and ${openRouter.length} at OpenRouter.`)
