/**
 * The models that Cowork's chat asks by itself, without a workspace, and how it asks one (docs/cloud/home.md, "Cowork begins with a chat").
 *
 * The organisation's key goes only to an address that is certain: the provider's own, which the catalog in this program
 * names, never one that a person typed. The one exception is Azure OpenAI, whose address names the customer's resource
 * below a domain of Microsoft. A connection with any other address (a gateway or a server of the company, LiteLLM, vLLM)
 * is asked by a workspace, whose network the organisation decides; `chatModelsOf` gives no model for it.
 *
 * How a provider is spoken to, which models think and how much each may write is the catalog's too, the one that the
 * workspaces use (`@earendil-works/pi-ai`), so a model answers here as it does there.
 */
import { wholeText } from '@nexgile/db'
import type { Api, AssistantMessage, FetchFunction, Message, Model, ProviderStreams, Tool } from '@earendil-works/pi-ai'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { azureOpenAIResponsesApi } from '@earendil-works/pi-ai/api/azure-openai-responses.lazy'
import { googleGenerativeAIApi } from '@earendil-works/pi-ai/api/google-generative-ai.lazy'
import { mistralConversationsApi } from '@earendil-works/pi-ai/api/mistral-conversations.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy'
import { calculateCost, getSupportedThinkingLevels } from '@earendil-works/pi-ai/models'
import { isContextOverflow } from '@earendil-works/pi-ai/utils/overflow'
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript'
import { sortPiModelsByPreference } from '@nexgile/shared/config/llm-connections'
import { enteredTokenPrices, type EnteredPrices } from '@nexgile/shared/config/model-prices'
import { costNow, mostOfCall } from '@nexgile/shared/config/list-prices'
import { getPiCatalogModels, getPiModelsForAuthProvider } from '@nexgile/shared/config/models-pi'
import { orgConnectionPresetProblem } from '@nexgile/shared/config/org-ai-connections'
import { regionalProviderBaseUrl } from '@nexgile/shared/config/pi-provider-ids'
import { fetchOut } from '../installation/gate.ts'

const APIS: Readonly<Record<string, ProviderStreams>> = {
  'anthropic-messages': anthropicMessagesApi(),
  'azure-openai-responses': azureOpenAIResponsesApi(),
  'google-generative-ai': googleGenerativeAIApi(),
  'mistral-conversations': mistralConversationsApi(),
  'openai-completions': openAICompletionsApi(),
  'openai-responses': openAIResponsesApi(),
}

const AZURE = 'azure-openai-responses'
/** Microsoft's domains for the resources of Azure OpenAI and of Azure AI Foundry. */
const AZURE_HOSTS = ['.openai.azure.com', '.cognitiveservices.azure.com', '.services.ai.azure.com']

/** An answer in the chat, with what a model thinks before it. The browser keeps answers of 64,000 characters. */
export const MOST_TOKENS = 16_000
const MOST_CHARACTERS = 60_000
/** A provider that says nothing for so long is given up. */
const SILENCE_MS = 90_000

export interface ChatAddress {
  presetId: string
  providerType: string
  baseUrl: string | null
}

/** `atListPrice`: its price is the provider's own, which can be another at night and in a part of the world. */
export type ChatModel = Model<Api> & { atListPrice?: boolean }

const bare = (id: string): string => (id.startsWith('pi/') ? id.slice(3) : id)

function httpsUrl(text: string): URL | null {
  try {
    const url = new URL(text)
    return url.protocol === 'https:' && url.username === '' && url.password === '' ? url : null
  } catch {
    return null
  }
}

/** Where the requests of a model go, or null when that is not certain (a placeholder in it, or an address of a person). */
function addressOf(model: ChatModel, connection: ChatAddress): string | null {
  if (connection.presetId === AZURE) {
    const url = connection.baseUrl === null ? null : httpsUrl(connection.baseUrl)
    return url && url.port === '' && AZURE_HOSTS.some(host => url.hostname.endsWith(host)) ? connection.baseUrl : null
  }
  if (connection.baseUrl !== null) return null
  const address = regionalProviderBaseUrl(connection.presetId) ?? model.baseUrl
  return address.includes('{') || !httpsUrl(address) ? null : address
}

/** The provider's models that the chat can ask, the ones to prefer first. None: only a workspace reaches this connection. */
export function chatModelsOf(connection: ChatAddress): ChatModel[] {
  const { presetId, providerType } = connection
  if (orgConnectionPresetProblem(presetId) !== null) return []
  if (presetId === 'anthropic' ? providerType !== 'anthropic' : providerType !== 'pi') return []
  let known: ChatModel[]
  try {
    known = getPiCatalogModels(presetId)
  } catch {
    return [] // a provider that the catalog does not have
  }
  const offered = sortPiModelsByPreference(getPiModelsForAuthProvider(presetId), presetId).map(one => bare(one.id))
  const place = new Map(offered.map((id, index) => [id, index]))
  return known
    .flatMap(model => {
      const baseUrl = Object.hasOwn(APIS, model.api) ? addressOf(model, connection) : null
      return baseUrl === null ? [] : [{ ...model, baseUrl }]
    })
    .sort((a, b) => (place.get(a.id) ?? known.length) - (place.get(b.id) ?? known.length))
}

/** The model as it is asked for, with what it costs here: at the organisation's own price, or the catalog's. `priced` false: nobody knows. */
export function pricedModel(models: readonly ChatModel[], name: string, entered: EnteredPrices | undefined): { asked: ChatModel; priced: boolean } | null {
  const asked = chatModelNamed(models, name)
  if (!asked) return null
  // The price of a relative says nothing about a newer model
  const list = models.some(model => model.id === bare(name)) ? asked.cost : undefined
  const own = enteredTokenPrices(entered, list)
  return { asked: { ...asked, cost: own ?? list ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, atListPrice: !own && Boolean(list) }, priced: Boolean(own ?? list) }
}

/** What holds for a question that goes out now. What is held for it before is counted with the dear hours, which is the most that it can cost. */
const atPriceNow = (model: ChatModel): ChatModel => (model.atListPrice ? { ...model, cost: costNow(model.provider, model.id, model.cost, { place: new URL(model.baseUrl).host }) } : model)

export const CHARS_PER_TOKEN = 3.5
const TOKENS_AROUND = 1_500

/** What a question costs at most, and what it costs in any case once it was sent. In US dollars. */
export const costOfQuestion = (model: ChatModel, question: ChatQuestion): { most: number; certain: number } => costOfChars(model, charsOf(question))

const charsOf = ({ turns, message }: ChatQuestion): number => message.length + turns.reduce((n, turn) => n + turn.question.length + turn.answer.length, 0)

export function costOfChars(model: ChatModel, chars: number): { most: number; certain: number } {
  const read = chars / CHARS_PER_TOKEN + TOKENS_AROUND
  return { certain: mostOfCall(model.cost, read, 0), most: mostOfCall(model.cost, read, Math.min(MOST_TOKENS, model.maxTokens)) }
}

/** The names to offer when the connection lists none: those that a workspace offers too, in its order. */
export function offeredModels(connection: ChatAddress, models: readonly ChatModel[]): string[] {
  const offered = new Set(getPiModelsForAuthProvider(connection.presetId).map(one => bare(one.id)))
  return models.filter(model => offered.has(model.id)).map(model => model.id)
}

/**
 * A model by the name that the organisation gave. A name that the catalog does not have (a newer model, a deployment of
 * Azure) is asked as its nearest relative there, without a word on how much it should think.
 */
export function chatModelNamed(models: readonly ChatModel[], name: string): ChatModel | null {
  const id = bare(name)
  const known = models.find(model => model.id === id)
  if (known) return known
  const vendor = id.split('/')[0]
  const relative = models.find(model => model.id.includes('/') && model.id.split('/')[0] === vendor) ?? models[0]
  return relative ? { ...relative, id, name: id, reasoning: false, thinkingLevelMap: undefined } : null
}

export type ChatFailure = 'credentials' | 'balance' | 'limited' | 'model' | 'too_long' | 'filtered' | 'timeout' | 'provider'

const NO_MODEL = /model[_ -]?not[_ -]?found|deployment[_ ]?not[_ ]?found|(model|deployment)\b.{0,100}\b(does not exist|not (found|supported|available))|supported (api )?model names|(unknown|invalid) model|decommissioned|has been retired/i

/** What a person can do about an answer that did not come. The provider's own words stay here: they may repeat the question. */
export function failureOf(status: number | null, answer: Pick<AssistantMessage, 'errorMessage' | 'rawStopReason'> | null): ChatFailure {
  const said = `${answer?.rawStopReason ?? ''} ${answer?.errorMessage ?? ''}`
  if (status === 402 || /insufficient[_ ](quota|balance|funds)|credit balance is too low|billing/i.test(said)) return 'balance'
  if (status === 401 || status === 403 || /api[_ ]key[_ ](not valid|invalid)|API_KEY_INVALID|invalid[_ ]api[_ ]key/i.test(said)) return 'credentials'
  if (status === 429) return 'limited'
  if (status === 413 || (answer !== null && isContextOverflow({ ...answer, stopReason: 'error' } as AssistantMessage))) return 'too_long'
  if (/content[_ ]?filter|refusal|safety|recitation|blocklist|prohibited_content|ResponsibleAIPolicy/i.test(said)) return 'filtered'
  if (status === 404 || NO_MODEL.test(said)) return 'model'
  return 'provider'
}

export class ChatProblem extends Error {
  constructor(
    readonly code: ChatFailure,
    readonly status: number | null,
    /** What the provider counted before it failed. */
    readonly usage: AssistantMessage['usage'] | null,
    /** It thought until its answer was full and said nothing: with more room it may answer. Nobody here can tell a model that is new how much it should think (`chatModelNamed`). */
    readonly isOnlyThought = false,
  ) {
    super(`The model did not answer: ${code}${status === null ? '' : ` (${status})`}`)
  }
}

/** `byMap`: the company map answered it with a card, and `answer` is what is known of the card. */
export type ChatTurn = { question: string; answer: string; byMap?: true }
export interface ChatQuestion {
  turns: readonly ChatTurn[]
  message: string
}

export interface ChatReply {
  usage: AssistantMessage['usage']
  /** The model offers to do it in a workspace. */
  scope: 'personal' | 'repository' | null
  /** It is a question about the organisation's own data. */
  data: boolean
  /** The answer ends before its end, at the most that an answer may have. */
  cut: boolean
}

/** The offer of a workspace. */
export const OFFER: Tool = {
  name: 'request_execution',
  description: 'Offer the user a choice to run the current task in an isolated environment. This does not run it.',
  parameters: { type: 'object', properties: { scope: { type: 'string', enum: ['personal', 'repository'] } }, required: ['scope'] },
}

/** What the databases of the organisation hold (USE-10, docs/cloud/company-map-ask.md). It has no arguments: the question is asked in the person's own words. */
export const COMPANY_DATA: Tool = {
  name: 'ask_company_data',
  description: 'Hand the last message of the user over to the company map, which asks the databases of their organisation, counts, and shows them the answer on a card.',
  parameters: { type: 'object', properties: {} },
}
export const ABOUT_COMPANY_DATA = [
  'The organisation has connected databases that this user may ask. You cannot see them.',
  'When the last message asks for a number, a total, a ranking or a comparison out of the data of their own organisation, such as customers, orders, turnover or returns, also when it only goes on from such a question before it, call ask_company_data and write nothing beside it. Never guess such a number.',
  'Do not call it for general knowledge, for numbers that stand in this conversation, or for a task.',
].join(' ')
/** What stands in a chat after an answer of the company map, in the place of words of a model. */
const ON_THE_CARD = 'The answer stands on a card that the app shows.'
const OF_THE_CARD = 'The app answered this with a card, which it counted in the sources of the organisation. You cannot ask them, and nobody counted any other number. What stands on the card:'

export const NOTHING_USED: AssistantMessage['usage'] = {
  input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
}

/**
 * What was said in a chat, as a model gets it. What the company map answered stands there as what it was: the model handed the question over, and the app said what is on the card. A model that
 * finds such an answer among its own words writes the next one like it, with a number that nobody counted and a source under it.
 */
export function messagesOf(model: ChatModel, { turns, message }: ChatQuestion, offersData = false): Message[] {
  const timestamp = Date.now()
  const asks = (content: string): Message => ({ role: 'user', content, timestamp })
  const says = (content: AssistantMessage['content'], stopReason: 'stop' | 'toolUse' = 'stop'): Message => ({
    role: 'assistant', content, api: model.api, provider: model.provider, model: model.id, usage: NOTHING_USED, stopReason, timestamp,
  })
  const messages = turns.flatMap(({ question, answer, byMap }, at): Message[] => {
    if (!byMap) return [asks(question), says([{ type: 'text', text: answer }])]
    const text = { type: 'text', text: ON_THE_CARD } as const
    // no tool stands there that nobody offers
    if (!offersData) return [asks(`${question}\n\n[${OF_THE_CARD} ${answer}]`), says([text])]
    const call = { id: `card${String(at).padStart(5, '0')}`, name: COMPANY_DATA.name }
    return [
      asks(question), says([{ type: 'toolCall', ...call, arguments: {} }], 'toolUse'),
      { role: 'toolResult', toolCallId: call.id, toolName: call.name, content: [{ type: 'text', text: answer }], isError: false, timestamp }, says([text]),
    ]
  })
  return [...messages, asks(message)]
}

export const contextOf = (model: ChatModel, instructions: string, question: ChatQuestion, tools: Tool[] = [OFFER]) =>
  talkOf(instructions, messagesOf(model, question, tools.includes(COMPANY_DATA)), tools)

export const talkOf = (instructions: string, messages: readonly Message[], tools: readonly Tool[]) =>
  normalizeContext({ systemPrompt: instructions, messages: [...messages], ...(tools.length > 0 && { tools: [...tools] }) })

/** Sends to the model's own address and to no other, so that a key can never leave with a redirect. */
export function onlyTo(model: ChatModel, send: FetchFunction = fetchOut('model')): FetchFunction {
  const { host } = new URL(model.baseUrl)
  const only = (...[input, init]: Parameters<FetchFunction>): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.protocol !== 'https:' || url.host !== host) return Promise.reject(new Error('Not the address of the provider'))
    return send(input, { ...init, redirect: 'error' })
  }
  return Object.assign(only, { preconnect: send.preconnect })
}

function atLeast(model: ChatModel, said: AssistantMessage['usage'], chars: number, size: number): AssistantMessage['usage'] {
  const isRead = said.input + said.cacheRead + said.cacheWrite > 0
  const usage = { ...said, input: isRead ? said.input : Math.ceil(chars / CHARS_PER_TOKEN), output: Math.max(said.output, Math.ceil(size / CHARS_PER_TOKEN)), cost: { ...said.cost } }
  calculateCost(model, usage)
  return usage
}

export interface AskOptions {
  apiKey: string
  signal: AbortSignal
  onText: (text: string) => void
  fetch?: FetchFunction
  silenceMs?: number
  /** An answer of at most so many tokens, below what the chat takes. */
  maxTokens?: number
}

/** What came back of one question: the whole message, with the tools that the model wants to use. */
export interface Asked {
  said: AssistantMessage
  usage: AssistantMessage['usage']
  /** Characters of the text. */
  size: number
  /** The answer ends before its end, at the most that an answer may have. */
  cut: boolean
  /** The same answer is of no use after all. */
  refused: (code: ChatFailure) => ChatProblem
}

/**
 * Asks once. Hands on only the text of the answer; what the model thinks and what a provider says of an error stay here.
 * A conversation needs a quick answer, so a model that always thinks is told to do so as little as it can.
 *
 * `chars`: how much the model reads, for a provider that is cut off before it counted. `isLast`: the model may not use its tools any more.
 */
export async function askOnce(asked: ChatModel, talk: ReturnType<typeof talkOf>, chars: number, opts: AskOptions & { isLast?: boolean }): Promise<Asked> {
  const model = atPriceNow(asked)
  const [least] = getSupportedThinkingLevels(model)
  const ended = new AbortController()
  let status: number | null = null
  let size = 0
  let isFull = false
  let isSilent = false
  const silence = opts.silenceMs ?? SILENCE_MS
  const tooQuiet = () => {
    isSilent = true
    ended.abort()
  }
  let timer = setTimeout(tooQuiet, silence)
  let last: AssistantMessage | null = null
  try {
    const stream = APIS[model.api]!.streamSimple(model, talk, {
      apiKey: opts.apiKey,
      signal: AbortSignal.any([opts.signal, ended.signal]),
      fetch: onlyTo(model, opts.fetch),
      maxTokens: Math.min(MOST_TOKENS, model.maxTokens, opts.maxTokens ?? MOST_TOKENS),
      maxRetries: 1,
      maxRetryDelayMs: 5_000,
      identity: { userAgent: { custom: 'nexgile-cloud' } },
      ...(opts.isLast && { toolChoice: 'none' as const }),
      ...(model.reasoning && least !== undefined && least !== 'off' && { reasoning: least }),
      onResponse: response => {
        status = response.status
      },
    })
    for await (const event of stream) {
      clearTimeout(timer)
      timer = setTimeout(tooQuiet, silence)
      if (event.type === 'done') last = event.message
      else if (event.type === 'error') last = event.error
      else if (event.type === 'text_delta' && event.delta && !isFull) {
        const room = MOST_CHARACTERS - size
        const text = event.delta.length > room ? wholeText(event.delta.slice(0, room)) : event.delta
        size += text.length
        if (text) opts.onText(text)
        if (event.delta.length > room) {
          isFull = true
          ended.abort()
        }
      }
    }
  } finally {
    clearTimeout(timer)
  }

  // A provider that was cut off in the middle has not said all it counted: at least what was read and what arrived counts
  const isCut = isFull || isSilent || opts.signal.aborted
  const usage = isCut && status !== null && status < 400 ? atLeast(model, last?.usage ?? NOTHING_USED, chars, size) : (last?.usage ?? null)
  const refused = (code: ChatFailure) => new ChatProblem(code, status, usage)
  if (isFull) return { said: last ?? nothingSaid(model), usage: usage ?? NOTHING_USED, size, cut: true, refused }
  if (isSilent || opts.signal.aborted) throw refused('timeout')
  if (!last || last.stopReason === 'error' || last.stopReason === 'aborted') throw refused(failureOf(status, last))
  if (size === 0 && !last.content.some(part => part.type === 'toolCall')) throw new ChatProblem('provider', status, usage, last.stopReason === 'length')
  return { said: last, usage: last.usage, size, cut: last.stopReason === 'length', refused }
}

const nothingSaid = (model: ChatModel): AssistantMessage => ({ role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id, usage: NOTHING_USED, stopReason: 'length', timestamp: Date.now() })

/** The workspace that the model offers. The arguments are never a command: they only choose between two offers. */
export function offerIn(said: AssistantMessage): 'personal' | 'repository' | null {
  const call = said.content.find(part => part.type === 'toolCall' && part.name === OFFER.name)
  const scope = call?.type === 'toolCall' ? call.arguments['scope'] : undefined
  return scope === 'personal' || scope === 'repository' ? scope : null
}

export const wantsData = (said: AssistantMessage): boolean => said.content.some(part => part.type === 'toolCall' && part.name === COMPANY_DATA.name)

/** A question of the chat and its answer. `isPlain`: only words are wanted, so the model has no tool, not even the offer of a workspace. `offersData`: the person may ask the databases of the organisation. */
export async function askModel(model: ChatModel, question: ChatQuestion, opts: AskOptions & { instructions: string; isPlain?: boolean; offersData?: boolean }): Promise<ChatReply> {
  const tools = opts.isPlain ? [] : opts.offersData ? [OFFER, COMPANY_DATA] : undefined
  const { said, usage, size, cut, refused } = await askOnce(model, contextOf(model, opts.instructions, question, tools), charsOf(question), opts)
  const isToolUse = !cut && said.stopReason === 'toolUse'
  const scope = isToolUse ? offerIn(said) : null
  const data = isToolUse && !scope && opts.offersData === true && wantsData(said)
  if (!scope && !data && size === 0) throw refused('provider')
  return { usage, scope, data, cut }
}
