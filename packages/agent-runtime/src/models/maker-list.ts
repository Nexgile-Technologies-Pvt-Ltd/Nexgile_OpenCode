/**
 * The models that a maker itself names to whoever has a key (BLD-1): one of its connections is asked for them, in the form that this maker has. Nothing is kept
 * here, and the key goes in a header to the address of the connection and nowhere else. Each form was read on the day of `MAKERS_READ`, in the pages that
 * `docs/agents/models.md` names. A server that no maker is behind is asked as OpenAI is.
 */
import { makerAt, type MakerId, makerOf } from '@nexgile/agent-spec/model-makers'
import type { ModelFailure } from '../contracts/index.ts'
import { whyHeldBack } from '../http/broken.ts'
import type { Fetch } from '../http/index.ts'
import { SecretMissing, type SecretSource } from '../secrets/local.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'
import { withoutMasked, withoutSecrets } from '../secrets/without.ts'
import { compare, fromNumber, perMillion } from './decimal.ts'
import { failureOf, withAnswer } from './failures.ts'
import { morePercent } from './maker-models.ts'
import { isForTries, modelOfRow, ofHuggingFace, type PriceSource } from './maker-prices.ts'
import { rowsOfHuggingFace, rowsOfOpenRouter } from './maker-rows.ts'
import { listedModel, listedModels, type ModelOfList } from './price-list.ts'
import type { ModelPrices, TokenRates } from './prices.ts'
import { type ConnectionSettings, type MakerConnection, makerFor } from './settings.ts'

/** What its maker says of a model in its list. Null: nothing. */
interface Named {
  model: string
  title: string | null
  contextTokens: number | null
  maxOutputTokens: number | null
  sees: boolean | null
  tools: boolean | null
  shape: boolean | null
  prices: Pick<ModelPrices, keyof TokenRates | 'above'> | null
  ends: string | null
  /** In seconds since 1970. */
  madeAt: number
}

/** One model of the list of a maker, with what the list of this program knows of it. */
export interface ModelAtMaker extends Omit<Named, 'prices' | 'madeAt'> {
  /** The price with which this program counts, and who says it on which day. */
  prices: ModelPrices | null
  source: PriceSource | null
  /** What its maker says now, where that is another price or the only one. */
  now: Pick<ModelPrices, keyof TokenRates | 'above'> | null
  /** The list of this program has it. */
  isKnown: boolean
  onlyTries: boolean
}
export type MakerAnswer =
  /** `others`: so many of the list make no texts. `isWhole`: not cut. `provesKey`: only somebody with a key gets the list. */
  | { kind: 'list'; models: ModelAtMaker[]; others: number; isWhole: boolean; provesKey: boolean }
  /** It gives no list. These are the ones that the list of this program has. */
  | { kind: 'no_list'; models: ModelAtMaker[]; message: string }
  | { kind: 'failed'; code: ModelFailure | 'not_set_up'; message: string }

/** Nobody has more, and a page with more is no list for a person. */
const MOST_MODELS = 5_000
const MOST_BYTES = 30_000_000
const MOST_PAGES = 20
/** They give their list to everybody: https://openrouter.ai/docs/api/api-reference/models/get-models, https://huggingface.co/docs/inference-providers/hub-api. */
const FOR_EVERYBODY: ReadonlySet<MakerId | null> = new Set<MakerId | null>(['openrouter', 'hugging-face', 'nvidia-nim', null])

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the answers of others, of which each part is looked at here
type Loose = Record<string, any>
const isObject = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value)
const objectOf = (value: unknown): Loose => (isObject(value) ? value : {})
const textOr = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, 200).toWellFormed() : null)
const tokensOr = (...values: readonly unknown[]): number | null => (values.find((value) => Number.isSafeInteger(value) && (value as number) > 0) as number | undefined) ?? null
const dayOr = (value: unknown): string | null => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null)
const has = (list: unknown, word: string): boolean | null => (Array.isArray(list) ? list.includes(word) : null)

/** A price for a million tokens. `times`: what one number of the list is for so many tokens, over a million. */
const priceOf = (value: unknown, times = 1_000_000): string | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? perMillion(fromNumber(value), times) : null)
function pricesOf([input, output, cacheRead]: ReadonlyArray<string | null>): Named['prices'] {
  return input == null || output == null ? null : { input, output, cacheRead: cacheRead ?? input, cacheWrite: input, above: [] }
}

/** A list of names alone does not say which of them write texts. These do not, and nobody would find the others among them. */
const NO_TEXTS =
  /embed|rerank|whisper|transcri|(^|[-/_.])(tts|asr|ocr|image|imagine|images|video|audio|speech|realtime|moderation|clip|vae|sora|dall-e|lyria|veo|imagen|parakeet|orpheus|reward|guard|retriever|nvclip|detector)([-/_.\d]|$)|^(babbage|davinci)-|prompt-guard|safeguard|safety-guard|content-safety|live-(translate|audio)/i

const NOTHING = { title: null, contextTokens: null, maxOutputTokens: null, sees: null, tools: null, shape: null, prices: null, ends: null, madeAt: 0 } as const

/** How each maker writes a model. Null: it makes no texts. A field that is not there says nothing. `isKnown`: the list of this program has it, so it writes. */
type Reader = (one: Loose, id: string, isKnown: boolean) => Omit<Named, 'model'> | null
const usual: Reader = (one, id, isKnown) =>
  (NO_TEXTS.test(id) && !isKnown) || one.active === false
    ? null
    : { ...NOTHING, title: textOr(one.display_name), contextTokens: tokensOr(one.context_window, one.context_length, one.max_context_length, one.max_model_len), maxOutputTokens: tokensOr(one.max_completion_tokens), madeAt: tokensOr(one.created) ?? 0 }

const READERS: Partial<Record<MakerId, Reader>> = {
  // https://docs.grok.com/developers/rest-api-reference/inference/models: cents of a US dollar for a hundred million tokens
  xai: (one, id, isKnown) => {
    const found = usual(one, id, isKnown)
    return found && { ...found, prices: pricesOf([one.prompt_text_token_price, one.completion_text_token_price, one.cached_prompt_text_token_price].map((price) => priceOf(price, 100))) }
  },
  // https://docs.mistral.ai/api/endpoint/models
  mistral: (one, id) => {
    const can = objectOf(one.capabilities)
    return can.completion_chat === false ? null : { ...usual(one, id, true)!, title: textOr(one.name) === id ? null : textOr(one.name), sees: typeof can.vision === 'boolean' ? can.vision : null, tools: typeof can.function_calling === 'boolean' ? can.function_calling : null, ends: dayOr(one.deprecation) }
  },
  // https://docs.cohere.com/reference/list-models
  cohere: (one) => (has(one.endpoints, 'chat') === false || one.is_deprecated === true ? null : { ...NOTHING, contextTokens: tokensOr(one.context_length), tools: has(one.features, 'tools'), sees: has(one.features, 'vision') === true ? true : null, shape: has(one.features, 'json_schema') }),
  // https://docs.together.ai/reference/models: US dollars for a million tokens, and 0 for what it sells in another way
  together: (one, id) => {
    if (one.type !== undefined && one.type !== 'chat') return null
    const { input, output } = objectOf(one.pricing)
    return { ...usual(one, id, true)!, title: textOr(one.display_name) === id ? null : textOr(one.display_name), prices: Number(input) + Number(output) > 0 ? pricesOf([priceOf(input), priceOf(output)]) : null }
  },
  // https://aistudio.google.com/docs/api/models
  'google-gemini': (one, id, isKnown) =>
    has(one.supportedGenerationMethods, 'generateContent') === false || (NO_TEXTS.test(id) && !isKnown) ? null : { ...NOTHING, title: textOr(one.displayName) === id ? null : textOr(one.displayName), contextTokens: tokensOr(one.inputTokenLimit), maxOutputTokens: tokensOr(one.outputTokenLimit) },
  'hugging-face': (one, id, isKnown) => {
    // a server of one's own there answers as OpenAI does
    if (!Array.isArray(one.providers)) return usual(one, id, isKnown)
    const [row] = rowsOfHuggingFace(one)
    return row === undefined ? null : asRow(ofHuggingFace(row, null)!, one)
  },
  openrouter: (one) => {
    const [row] = rowsOfOpenRouter(one)
    return row === undefined ? null : asRow(modelOfRow(row), one)
  },
}
const asRow = ({ reads, writes, sees, tools, shape, rates, above, ends }: ReturnType<typeof modelOfRow>, one: Loose): Omit<Named, 'model'> => ({
  title: textOr(one.name), contextTokens: reads, maxOutputTokens: writes, sees, tools, shape, prices: rates && { ...rates, above: [...above] }, ends: ends ?? null, madeAt: tokensOr(one.created) ?? 0,
})

/** Where the list is. `next`: what the page before said about the one after it. */
function addressOf(maker: MakerId | null, address: string, next: string | null): URL {
  const base = address.replace(/\/+$/, '')
  // the interface that is like OpenAI's has no list of its own there: https://docs.cohere.com/reference/list-models
  const url = new URL(maker === 'cohere' ? `${base.replace(/\/compatibility\/v1$/, '/v1')}/models` : `${base}/models`)
  if (maker === 'cohere') url.searchParams.set('page_size', '1000')
  if (maker === 'google-gemini') url.searchParams.set('pageSize', '1000')
  if (next !== null) url.searchParams.set(maker === 'cohere' ? 'page_token' : 'pageToken', next)
  return url
}

const itemsOf = (body: unknown): unknown[] | null => (Array.isArray(body) ? body : isObject(body) ? ([body.data, body.models].find(Array.isArray) ?? null) : null)

export interface AskForList {
  /** For the sentences: the name that somebody has given it, or wants to. */
  name: string
  connection: ConnectionSettings
  secrets: SecretSource
  fetch: Fetch
  signal: AbortSignal
  /** Such as `2026-12-31`. */
  today: string
}

export async function askMaker({ name, connection, secrets, fetch, signal, today }: AskForList): Promise<MakerAnswer> {
  if (connection.kind !== 'openai-compatible' && connection.kind !== 'google-gemini') return { kind: 'no_list', models: await ofThisProgram(connection, today), message: `A connection of the kind "${connection.kind}" gives no list of its models here.` }
  const maker = makerFor(connection)
  const its = maker === null ? 'The server' : makerOf(maker).name
  let key: string | null
  try {
    key = connection.key === 'none' ? null : await secrets.read(connection.key)
  } catch (error) {
    if (error instanceof SecretMissing || error instanceof SecretUnreadable) return { kind: 'failed', code: 'not_set_up', message: error.message }
    throw error
  }
  const clean = (text: string): string => (key === null ? text : withoutMasked(withoutSecrets(text, [key]), [key]))
  const headers = { accept: 'application/json', 'user-agent': 'nexgile-agent-runtime', ...(key !== null && (connection.kind === 'google-gemini' ? { 'x-goog-api-key': key } : { authorization: `Bearer ${key}` })) }

  const all: Loose[] = []
  let next: string | null = null
  for (let page = 0; page < MOST_PAGES; page++) {
    const answer = await readPage(addressOf(maker, connection.address, next), its, { headers, fetch, signal })
    if (answer.kind === 'none') return { kind: 'no_list', models: await ofThisProgram(connection, today), message: clean(withAnswer(`${its} gives no list of its models at this address.`, answer.said)) }
    if (answer.kind === 'failed') return { kind: 'failed', code: answer.code, message: clean(answer.why ?? withAnswer(sentenceOf(answer.code, its, name), answer.said)) }
    all.push(...answer.items.filter(isObject))
    next = answer.next
    if (next === null || all.length > MOST_MODELS) break
  }
  const known = new Map((await listedModels(connection)).map((one) => [one.model, one]))
  const models = await withOwn(connection, maker, known, namedIn(maker, known, all.slice(0, MOST_MODELS)))
  return { kind: 'list', models: models.found, others: models.others, isWhole: next === null && all.length <= MOST_MODELS, provesKey: key !== null && !FOR_EVERYBODY.has(maker) }
}

type Page = { kind: 'page'; items: unknown[]; next: string | null } | { kind: 'none'; said: string } | { kind: 'failed'; code: ModelFailure; said: string; /** More than the usual sentence for the code says. */ why?: string | null }

async function readPage(address: URL, its: string, { headers, fetch, signal }: Pick<AskForList, 'fetch' | 'signal'> & { headers: Record<string, string> }): Promise<Page> {
  let status: number | null = null
  let text: string
  try {
    // a key goes to the address that somebody has written, and to no other one that this one names
    const response = await fetch(address, { headers, redirect: 'manual', signal })
    status = response.status
    if (status >= 300 && status < 400) {
      await response.body?.cancel()
      return { kind: 'failed', code: 'bad_request', said: `${status}, another address: ${response.headers.get('location') ?? ''}` }
    }
    text = await textOf(response)
  } catch (error) {
    if (error instanceof TooMuch) return { kind: 'failed', code: 'broken_answer', said: `more than ${MOST_BYTES / 1_000_000} MB` }
    // the text of the error can hold the address with a login in it
    const isLate = signal.aborted
    return { kind: 'failed', code: status === null ? (isLate ? 'server_error' : 'no_connection') : 'broken_answer', said: isLate ? 'none in time' : '', why: status === null && !isLate ? whyHeldBack(error, its.replace(/^The /, 'the ')) : null }
  }
  if (status === 404 || status === 405 || status === 501) return { kind: 'none', said: said(text, status) }
  if (status !== 200) return { kind: 'failed', code: codeOf(status, text), said: said(text, status) }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return { kind: 'none', said: 'no JSON' }
  }
  const items = itemsOf(body)
  return items === null ? { kind: 'none', said: 'JSON without a list' } : { kind: 'page', items, next: isObject(body) ? textOr(body.nextPageToken ?? body.next_page_token) : null }
}

/** xAI says with 400 that it does not know a key (https://docs.grok.com/developers/debugging). */
const codeOf = (status: number, text: string): ModelFailure => failureOf({ status, code: null, text, stopReason: null, begun: false })
/** The sentence of its answer, where it has one: the rest of a page for an error tells a person nothing. */
function said(text: string, status: number): string {
  try {
    const body = JSON.parse(text) as unknown
    const { error, message, detail } = objectOf(Array.isArray(body) ? body[0] : body)
    const sentence = [objectOf(error).message, error, message, detail].find((one) => typeof one === 'string' && one !== '') as string | undefined
    if (sentence !== undefined) return `${status}, ${sentence}`
  } catch {
    // no JSON
  }
  return /^\s*</.test(text) ? String(status) : `${status} ${text}`.trim()
}

function sentenceOf(code: ModelFailure, its: string, name: string): string {
  switch (code) {
    case 'not_allowed':
      return `${its} does not take the key of the connection "${name}".`
    case 'no_connection':
      return `There is no connection to ${its.replace(/^The /, 'the ')} at this address.`
    case 'rate_limited':
      return `${its} takes no more requests for now.`
    case 'server_error':
      return `${its} does not answer now.`
    default:
      return `${its} did not give the list of its models.`
  }
}

class TooMuch extends Error {}
async function textOf(response: Response): Promise<string> {
  const pieces: Uint8Array[] = []
  let bytes = 0
  for await (const piece of response.body ?? []) {
    bytes += piece.length
    if (bytes > MOST_BYTES) throw new TooMuch()
    pieces.push(piece)
  }
  return Buffer.concat(pieces).toString('utf8')
}

/** By their names, each once. One of another form than the maker writes is left out as a model that nobody can choose. */
function namedIn(maker: MakerId | null, known: ReadonlyMap<string, unknown>, items: readonly Loose[]): Array<Named | null> {
  const read = (maker !== null && READERS[maker]) || usual
  const byName = new Map<string, Named | null>()
  for (const one of items) {
    const id = String(one.id ?? one.name ?? '').replace(maker === 'google-gemini' ? /^models\// : /^$/, '')
    if (id === '' || id.length > 2048 || id.trim() !== id || byName.has(id)) continue
    let found: ReturnType<Reader>
    try {
      found = read(one, id, known.has(id))
    } catch {
      found = null
    }
    byName.set(id, found && { model: id, ...found })
  }
  return [...byName.values()]
}

/** With what the list of this program says of each: that comes first, and its maker says the rest. */
async function withOwn(connection: MakerConnection, maker: MakerId | null, known: ReadonlyMap<string, ModelOfList>, named: ReadonlyArray<Named | null>): Promise<{ found: ModelAtMaker[]; others: number }> {
  const all = named.filter((one) => one !== null)
  const at = makerAt(connection.address)
  const isOwn = at === null || at.id === 'own'
  const found = await Promise.all(
    all.map(async ({ prices, madeAt, ...one }) => {
      const listed = await listedModel(connection, one.model)
      const now = prices !== null && (listed?.prices == null || !isSamePrice(listed.prices, prices, at?.morePercent ?? 0)) ? prices : null
      return {
        madeAt,
        model: {
          model: one.model, title: nameFor(known.get(one.model), one),
          contextTokens: listed?.contextTokens ?? one.contextTokens, maxOutputTokens: listed?.maxOutputTokens ?? one.maxOutputTokens,
          sees: listed?.sees ?? one.sees, tools: listed?.tools ?? one.tools, shape: listed?.shape ?? one.shape,
          prices: listed?.prices ?? null, source: listed?.source ?? null, now, ends: one.ends ?? listed?.ends ?? null, isKnown: listed !== null,
          onlyTries: listed?.onlyTries ?? (maker !== null && isForTries(maker, one.model, isOwn)),
        } satisfies ModelAtMaker,
      }
    }),
  )
  return { found: found.toSorted((a, b) => orderOf(a.model) - orderOf(b.model) || b.madeAt - a.madeAt || BY_NAME.compare(b.model.model, a.model.model)).map(({ model }) => model), others: named.length - all.length }
}
/** The newest version has the highest number in its name, and stands first. */
const BY_NAME = new Intl.Collator('en', { numeric: true })
/** First what an agent can work with, as far as anybody knows. */
const orderOf = ({ isKnown, tools, onlyTries, ends }: ModelAtMaker): number => (tools === false ? 3 : !isKnown ? 2 : onlyTries || ends !== null ? 1 : 0)
const nameFor = (listed: ModelOfList | undefined, { title, model }: Pick<Named, 'title' | 'model'>): string | null => (listed && listed.title !== model ? listed.title : title === model ? null : title)
/** A list says nothing about writing into a cache, and few say what a text from there costs. `more`: every model costs so many percent more at this address, which no list says. */
function isSamePrice(own: ModelPrices, now: NonNullable<Named['prices']>, more: number): boolean {
  const isSame = ({ input, output }: Pick<TokenRates, 'input' | 'output'>): boolean => compare(own.input, input) === 0 && compare(own.output, output) === 0
  return isSame(now) || (more > 0 && isSame(morePercent({ ...now, from: 'list' }, more)))
}

const ofThisProgram = async (connection: ConnectionSettings, today: string): Promise<ModelAtMaker[]> =>
  (await listedModels(connection, today)).map(({ model, title, prices, contextTokens, maxOutputTokens, sees, tools, shape, source = null, onlyTries = false, ends = null }) => ({
    model, title: title === model ? null : title, prices, contextTokens, maxOutputTokens, sees, tools, shape, source, onlyTries, ends, now: null, isKnown: true,
  })).toSorted((a, b) => orderOf(a) - orderOf(b) || BY_NAME.compare(b.model, a.model))
