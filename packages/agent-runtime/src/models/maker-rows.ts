/**
 * The rows of `maker-lists.ts`, made from the lists that Hugging Face and OpenRouter give (BLD-1): https://huggingface.co/docs/inference-providers/hub-api and
 * https://openrouter.ai/docs/api/api-reference/models/get-models. `scripts/maker-prices.ts` writes them down, and whoever connects one of the two sees the list
 * of today read in the same way (`maker-list.ts`). `maker-prices.ts` reads the rows.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the lists of others, of which each part is looked at here
type Loose = Record<string, any>
const CHAT = '/api/v1/chat/completions'

/** Without the sign for a new line of the file, and without what would end a row or a part of it. */
const isPlain = (name: unknown): name is string => typeof name === 'string' && /^[\w~./:@+-]+$/.test(name)
const rounded = (usd: number): string => String(Math.round(usd * 1e6) / 1e6)
const rates = (all: readonly number[]): string => all.map(rounded).join('/')
const EFFORTS: ReadonlyArray<readonly [string, string]> = [['none', 'n'], ['minimal', 'i'], ['low', 'l'], ['medium', 'm'], ['high', 'h'], ['xhigh', 'x'], ['max', 'a']]
/** A number of tokens. Whatever else stands there would end a part of the row. */
const tokens = (value: unknown): string => (Number.isSafeInteger(value) && (value as number) > 0 ? String(value) : '-')
const reasoningOf = (reasoning: Loose | null | undefined): string => (reasoning ? `r${EFFORTS.flatMap(([name, letter]) => (((reasoning.supported_efforts ?? []) as string[]).includes(name) ? [letter] : [])).join('')}` : '')

/** One model with everybody who answers for it: `name, sees and thinks, provider in/out/from cache reads writes can`. */
export function rowsOfHuggingFace(model: Loose): string[] {
  const providers = (model.providers as Loose[]).filter(({ status, provider }) => status === 'live' && isPlain(provider))
  if (!isPlain(model.id) || providers.length === 0 || !((model.architecture?.output_modalities ?? ['text']) as string[]).includes('text')) return []
  const rows = providers.map((one) => {
    const { input, output, input_cache_read: cached } = (one.pricing ?? {}) as Loose
    const price = typeof input === 'number' && typeof output === 'number' && (input + output > 0 || one.is_free) ? rates([input, output, typeof cached === 'number' ? cached : input]) : '-'
    return `${one.provider} ${price} ${tokens(one.context_length)} ${tokens(one.max_completion_tokens)} ${one.supports_tools ? 't' : ''}${one.supports_structured_output ? 'j' : ''}`.trimEnd()
  })
  const sees = ((model.architecture?.input_modalities ?? []) as string[]).includes('image') ? 'v' : ''
  return [`${model.id} ${sees}${reasoningOf(model.reasoning) || '-'}|${rows.join(', ')}`]
}

/** `name in/out/from cache/into cache reads writes can last-day`, and after each `>` the prices of a longer input. */
export function rowsOfOpenRouter(model: Loose): string[] {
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
  const longer = (overrides as Loose[]).filter((one) => tokens(one.min_prompt_tokens) !== '-').map((one) => ` >${one.min_prompt_tokens} ${rates(four(one))}`)
  const supports = (model.supported_parameters ?? []) as string[]
  const can = [supports.includes('tools') ? 't' : '', supports.includes('structured_outputs') ? 'j' : '', ((model.architecture?.input_modalities ?? []) as string[]).includes('image') ? 'v' : '', reasoningOf(model.reasoning)].join('')
  const { context_length: reads = model.context_length, max_completion_tokens: writes } = (model.top_provider ?? {}) as Loose
  return [`${model.id} ${isKnown ? rates(usual) : '-'} ${tokens(reads ?? model.context_length)} ${tokens(writes)} ${can || '-'}${/^\d{4}-\d{2}-\d{2}/.test(String(model.expiration_date)) ? ` ${String(model.expiration_date).slice(0, 10)}` : ''}${isKnown ? longer.join('') : ''}`]
}
