/**
 * The makers of models that are ready to choose (BLD-1, #2200): where each one is asked, where its key is found, what its interface can, which limits it has, and
 * what it says about the data that it gets. Everything here was read on the day that stands beside it, in the pages that stand beside it, and nothing is asked over
 * the network. Whoever reads the pages again writes the new day. Prices are beside the list of the models (`packages/agent-runtime/src/models/maker-prices.ts`).
 */
import { ANYWHERE, type DataPlace } from './places.ts'

export const MAKER_IDS = ['google-gemini', 'deepseek', 'groq', 'hugging-face', 'nvidia-nim', 'xai', 'openai', 'mistral', 'cohere', 'openrouter', 'together'] as const
export type MakerId = (typeof MAKER_IDS)[number]
export const isMaker = (id: unknown): id is MakerId => (MAKER_IDS as readonly unknown[]).includes(id)

/** `some`: only some of its models. */
export const CAN = ['yes', 'some', 'no'] as const
export type Can = (typeof CAN)[number]
/** `json`: it writes JSON and does not hold it to a shape. */
export type CanShape = Can | 'json'
/** How the thinking of a model comes: in a field of its own, as pieces of a kind of their own inside the answer, or not at all beside the number of its tokens. */
export const THINKING_WAYS = ['field', 'pieces', 'hidden'] as const
export type ThinkingWay = (typeof THINKING_WAYS)[number]
export const LIMIT_KINDS = ['requests_minute', 'tokens_minute', 'requests_day', 'tokens_day', 'at_once', 'money'] as const
export type LimitKind = (typeof LIMIT_KINDS)[number]
/** `unless_off`: yes, until somebody turns it off at the maker. `free`: only what comes in without paying. `behind`: whoever answers behind it says so. */
export const LEARNS = ['no', 'free', 'unless_off', 'yes', 'behind'] as const
export type Learns = (typeof LEARNS)[number]

/** `hosted`: the usual one. `own`: a server of the customer, whose address somebody types. */
export const ADDRESS_IDS = ['hosted', 'us', 'eu', 'own'] as const
export type AddressId = (typeof ADDRESS_IDS)[number]
export interface MakerAddress {
  id: AddressId
  /** Null: somebody types it. */
  address: string | null
  /** For `own`: how one looks. */
  example?: string
  /** Where the text can be worked on or kept, as far as the maker says it. */
  places: readonly DataPlace[]
  /** Every model costs so many percent more there. */
  morePercent?: number
}

export interface ModelMaker {
  id: MakerId
  name: string
  /** One letter for the card. It is no logo. */
  sign: string
  /** The kind of the connection in the settings, and for `openai-compatible` its `api`. */
  kind: 'openai-compatible' | 'google-gemini'
  api?: 'chat' | 'responses'
  addresses: readonly MakerAddress[]
  /** Where one makes a key. */
  keyAt: string
  can: { tools: Can; pictures: Can; pieces: Can; shape: CanShape; thinking: ThinkingWay; cache: Can }
  limits: { by: readonly LimitKind[]; page: string }
  data: {
    /** The most days for which it keeps the texts. 0: it keeps none by itself. Null: it names no number. */
    keepsDays: number | null
    learns: Learns
    /** Where it says where the data goes, and whether it learns from it. */
    where: string
    learnsPage: string
  }
  /** Only for trying things out, as the maker says there. Its own server is not meant. */
  onlyTries?: string
  /** The pages about its interface from which this comes. */
  docs: string
}

/** The day on which the pages of the makers were read. */
export const MAKERS_READ = '2026-12-31'

const GEMINI: ModelMaker = {
  id: 'google-gemini', name: 'Google Gemini', sign: 'G', kind: 'google-gemini',
  addresses: [{ id: 'hosted', address: 'https://generativelanguage.googleapis.com/v1beta', places: ['eu', 'us', 'others'] }],
  keyAt: 'https://aistudio.google.com/api-keys',
  can: { tools: 'yes', pictures: 'yes', pieces: 'yes', shape: 'yes', thinking: 'field', cache: 'yes' },
  limits: { by: ['requests_minute', 'tokens_minute', 'requests_day', 'money'], page: 'https://aistudio.google.com/docs/rate-limits' },
  data: { keepsDays: null, learns: 'free', where: 'https://aistudio.google.com/docs/terms', learnsPage: 'https://aistudio.google.com/docs/terms' },
  docs: 'https://aistudio.google.com/docs/models',
}
const DEEPSEEK: ModelMaker = {
  id: 'deepseek', name: 'DeepSeek', sign: 'D', kind: 'openai-compatible', api: 'chat',
  addresses: [{ id: 'hosted', address: 'https://api.deepseek.com', places: ['china'] }],
  keyAt: 'https://platform.deepseek.com/api_keys',
  can: { tools: 'yes', pictures: 'some', pieces: 'yes', shape: 'json', thinking: 'field', cache: 'yes' },
  limits: { by: ['at_once'], page: 'https://api-docs.deepseek.com/quick_start/rate_limit' },
  data: { keepsDays: null, learns: 'unless_off', where: 'https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html', learnsPage: 'https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html' },
  docs: 'https://api-docs.deepseek.com/quick_start/pricing',
}
const GROQ: ModelMaker = {
  id: 'groq', name: 'Groq', sign: 'G', kind: 'openai-compatible', api: 'chat',
  addresses: [{ id: 'hosted', address: 'https://api.groq.com/openai/v1', places: ['us', 'others'] }],
  keyAt: 'https://console.groq.com/keys',
  can: { tools: 'yes', pictures: 'some', pieces: 'yes', shape: 'some', thinking: 'field', cache: 'some' },
  limits: { by: ['requests_minute', 'tokens_minute', 'requests_day', 'tokens_day'], page: 'https://console.groq.com/docs/rate-limits' },
  data: { keepsDays: 30, learns: 'no', where: 'https://console.groq.com/docs/your-data', learnsPage: 'https://console.groq.com/docs/your-data' },
  docs: 'https://console.groq.com/docs/models',
}
const HUGGING_FACE: ModelMaker = {
  id: 'hugging-face', name: 'Hugging Face', sign: 'H', kind: 'openai-compatible', api: 'chat',
  addresses: [
    { id: 'hosted', address: 'https://router.huggingface.co/v1', places: ANYWHERE },
    { id: 'own', address: null, example: 'https://abc123.eu-west-1.aws.endpoints.huggingface.cloud/v1', places: ['unknown'] },
  ],
  keyAt: 'https://huggingface.co/settings/tokens',
  can: { tools: 'some', pictures: 'some', pieces: 'yes', shape: 'some', thinking: 'field', cache: 'some' },
  limits: { by: ['money'], page: 'https://huggingface.co/docs/inference-providers/pricing' },
  data: { keepsDays: 0, learns: 'behind', where: 'https://huggingface.co/docs/inference-providers/security', learnsPage: 'https://huggingface.co/docs/inference-providers/security' },
  docs: 'https://huggingface.co/docs/inference-providers/tasks/chat-completion',
}
const NVIDIA: ModelMaker = {
  id: 'nvidia-nim', name: 'Nvidia NIM', sign: 'N', kind: 'openai-compatible', api: 'chat',
  addresses: [
    { id: 'hosted', address: 'https://integrate.api.nvidia.com/v1', places: ['us', 'others'] },
    { id: 'own', address: null, example: 'http://nim.example.com:8000/v1', places: ['unknown'] },
  ],
  keyAt: 'https://build.nvidia.com/settings/api-keys',
  can: { tools: 'some', pictures: 'some', pieces: 'yes', shape: 'some', thinking: 'field', cache: 'no' },
  limits: { by: ['requests_minute'], page: 'https://docs.api.nvidia.com/nim/docs/product' },
  data: {
    keepsDays: 30, learns: 'yes',
    where: 'https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf',
    learnsPage: 'https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf',
  },
  onlyTries: 'https://docs.api.nvidia.com/nim/docs/product',
  docs: 'https://docs.nvidia.com/nim/large-language-models/latest/api-reference.html',
}
const XAI: ModelMaker = {
  id: 'xai', name: 'xAI', sign: 'x', kind: 'openai-compatible', api: 'responses',
  addresses: [
    { id: 'hosted', address: 'https://api.grok.com/v1', places: ['us', 'others'] },
    { id: 'us', address: 'https://us.api.grok.com/v1', places: ['us'], morePercent: 10 },
  ],
  keyAt: 'https://console.x.ai/team/default/api-keys',
  can: { tools: 'yes', pictures: 'yes', pieces: 'yes', shape: 'yes', thinking: 'hidden', cache: 'yes' },
  limits: { by: ['requests_minute', 'tokens_minute'], page: 'https://docs.grok.com/developers/rate-limits' },
  data: { keepsDays: 30, learns: 'no', where: 'https://docs.grok.com/developers/advanced-api-usage/regions', learnsPage: 'https://docs.grok.com/developers/faq/security' },
  docs: 'https://docs.grok.com/developers/models',
}
const OPENAI: ModelMaker = {
  id: 'openai', name: 'OpenAI', sign: 'O', kind: 'openai-compatible', api: 'responses',
  addresses: [
    { id: 'hosted', address: 'https://api.openai.com/v1', places: ['us', 'others'] },
    // not every model costs more there: `right-prices.ts` of the Runtime knows which
    { id: 'eu', address: 'https://eu.api.openai.com/v1', places: ['eu'] },
    { id: 'us', address: 'https://us.api.openai.com/v1', places: ['us'] },
  ],
  keyAt: 'https://platform.openai.com/api-keys',
  can: { tools: 'yes', pictures: 'yes', pieces: 'yes', shape: 'yes', thinking: 'hidden', cache: 'yes' },
  limits: { by: ['requests_minute', 'tokens_minute', 'requests_day', 'money'], page: 'https://developers.openai.com/api/docs/guides/rate-limits' },
  data: { keepsDays: 30, learns: 'no', where: 'https://developers.openai.com/api/docs/guides/data-residency', learnsPage: 'https://developers.openai.com/api/docs/guides/your-data' },
  docs: 'https://developers.openai.com/api/docs/models',
}
const MISTRAL: ModelMaker = {
  id: 'mistral', name: 'Mistral', sign: 'M', kind: 'openai-compatible', api: 'chat',
  addresses: [
    { id: 'hosted', address: 'https://api.mistral.ai/v1', places: ['eu', 'us', 'others'] },
    { id: 'eu', address: 'https://api.eu.mistral.ai/v1', places: ['eu'], morePercent: 10 },
    { id: 'us', address: 'https://api.us.mistral.ai/v1', places: ['us'], morePercent: 10 },
  ],
  keyAt: 'https://console.mistral.ai/api-keys',
  can: { tools: 'yes', pictures: 'some', pieces: 'yes', shape: 'yes', thinking: 'pieces', cache: 'yes' },
  limits: { by: ['requests_minute', 'tokens_minute'], page: 'https://docs.mistral.ai/admin/billing-usage/usage-limits' },
  data: { keepsDays: null, learns: 'free', where: 'https://docs.mistral.ai/inference/regional-inference', learnsPage: 'https://help.mistral.ai/en/articles/347617-do-you-use-my-user-data-to-train-your-artificial-intelligence-models' },
  docs: 'https://docs.mistral.ai/models',
}
const COHERE: ModelMaker = {
  id: 'cohere', name: 'Cohere', sign: 'C', kind: 'openai-compatible', api: 'chat',
  addresses: [{ id: 'hosted', address: 'https://api.cohere.ai/compatibility/v1', places: ['us', 'canada', 'others'] }],
  keyAt: 'https://dashboard.cohere.com/api-keys',
  can: { tools: 'yes', pictures: 'some', pieces: 'yes', shape: 'yes', thinking: 'field', cache: 'no' },
  limits: { by: ['requests_minute'], page: 'https://docs.cohere.com/docs/rate-limits' },
  data: { keepsDays: 30, learns: 'unless_off', where: 'https://cohere.com/enterprise-data-commitments', learnsPage: 'https://cohere.com/enterprise-data-commitments' },
  docs: 'https://docs.cohere.com/docs/compatibility-api',
}
const OPENROUTER: ModelMaker = {
  id: 'openrouter', name: 'OpenRouter', sign: 'O', kind: 'openai-compatible', api: 'chat',
  addresses: [{ id: 'hosted', address: 'https://openrouter.ai/api/v1', places: ANYWHERE }],
  keyAt: 'https://openrouter.ai/settings/keys',
  can: { tools: 'some', pictures: 'some', pieces: 'yes', shape: 'some', thinking: 'field', cache: 'some' },
  limits: { by: ['money'], page: 'https://openrouter.ai/docs/api/reference/limits' },
  data: { keepsDays: 0, learns: 'behind', where: 'https://openrouter.ai/docs/guides/privacy/provider-logging', learnsPage: 'https://openrouter.ai/docs/guides/privacy/data-collection' },
  docs: 'https://openrouter.ai/docs/api/reference/overview',
}
const TOGETHER: ModelMaker = {
  id: 'together', name: 'Together', sign: 'T', kind: 'openai-compatible', api: 'chat',
  addresses: [
    { id: 'hosted', address: 'https://api.together.ai/v1', places: ['us', 'canada', 'others'] },
    { id: 'us', address: 'https://us-api.together.ai/v1', places: ['us'], morePercent: 25 },
  ],
  keyAt: 'https://api.together.ai/settings/projects/~current/api-keys',
  can: { tools: 'some', pictures: 'some', pieces: 'yes', shape: 'some', thinking: 'field', cache: 'some' },
  limits: { by: ['requests_minute', 'tokens_minute', 'money'], page: 'https://docs.together.ai/docs/serverless/rate-limits' },
  data: { keepsDays: 0, learns: 'no', where: 'https://docs.together.ai/docs/serverless/geo-specific-inference', learnsPage: 'https://docs.together.ai/docs/administration/privacy' },
  docs: 'https://docs.together.ai/docs/serverless/models',
}

/** In the order in which a page shows them. */
export const MODEL_MAKERS: readonly ModelMaker[] = [GEMINI, DEEPSEEK, GROQ, HUGGING_FACE, NVIDIA, XAI, OPENAI, MISTRAL, COHERE, OPENROUTER, TOGETHER]
const byId = new Map(MODEL_MAKERS.map((one) => [one.id, one]))
export const makerOf = (id: MakerId): ModelMaker => byId.get(id)!
