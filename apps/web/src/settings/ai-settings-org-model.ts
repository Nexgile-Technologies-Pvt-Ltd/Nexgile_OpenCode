/**
 * The organisation's AI page (WEB-17 step 6), without React: who may change what, the presets an organisation can
 * share, the connection and policy forms with their checks, the bodies they send, the words for the server's refusals,
 * and the words for the last error a workspace reported about a shared connection.
 *
 * Every check of a connection's provider fields is the shared `orgConnectionProblems`
 * (`@nexgile/shared/config/org-ai-connections`), the one platform-api runs, so the form refuses before any request with
 * the reason the server would give (RUN-11's `providerAvailability` and `checkCloudEndpointUrl`). The rest follows
 * platform-client's schemas (`AI_*` limits): a key of 8 to 4,096 printable characters without spaces, at most 100
 * models of an id without spaces, 100 globs of 200 characters per policy list, 500 chosen workspaces, 50 connections.
 *
 * The form never keeps a key beyond its dialog: the bodies are built when Save is pressed and the dialog empties its
 * field after it.
 */
import { AI_API_KEY_MAX, AI_API_KEY_MIN, AI_CONNECTION_MODELS_MAX, AI_CONNECTION_WORKSPACES_MAX, AI_CONNECTIONS_PER_ORG, AI_MODEL_CONTEXT_MIN, AI_MODEL_OUTPUT_MIN, AI_MODEL_PRICE_MAX, AI_MODEL_TOKENS_MAX, AI_PERMISSION_MODES, AI_POLICY_GLOB_MAX, AI_POLICY_LIST_MAX, HOSTED_CONNECTION_SLUG, memberAllows, type AiConnection, type AiConnectionErrorCode, type AiConnectionLastError, type AiModelDetails, type AiPermissionMode, type AiPolicy, type AiProviderType, type AiWorkspaceScope, type CreateAiConnectionBody, type MemberStanding, type PutAiPolicyBody, type UpdateAiConnectionBody } from '@nexgile/platform-client'
import { isModelAllowed } from '@nexgile/shared/managed-settings/match'
import {
  ORG_CONNECTION_SLUG_PREFIX,
  orgConnectionNeedsAddress,
  orgConnectionNeedsModels,
  orgConnectionPresetProblem,
  orgConnectionProblems,
  orgConnectionProviderTypes,
  orgConnectionTakesModelDetails,
} from '@nexgile/shared/config/org-ai-connections'
import { API_KEY_PRESETS, ORG_PRESETS } from '@nexgile/shared/config/provider-presets'
import { getCatalogProvider } from '@nexgile/shared/config/provider-catalog'
import { PI_PREFERRED_DEFAULTS } from '@nexgile/shared/config/preferred-models'
import { toPiProviderId } from '@nexgile/shared/config/pi-provider-ids'
import { codeOf, detailString, reasonOf, statusOf } from '../shell/errors'
import { keepEdits, mergeLists } from './keep-edits'
import { typedNumber } from '../format'
import { COHERE_MODELS } from './makers'
import { settingsProblem, type SettingsProblem } from './settings-errors'

// ---------------------------------------------------------------------------------------------------------------------
// Who may do what
// ---------------------------------------------------------------------------------------------------------------------

export interface AiPageControls {
  /** Add, Edit, Replace key and Delete a shared connection (`secret.org.manage`: owners and admins). */
  manageConnections: boolean
  /** Change the policies (`org.update`: owners and admins). */
  editPolicy: boolean
}

/** Every member reads the page; owners and admins change it (the server answers 403 to the others). */
export function aiPageControls(who: MemberStanding): AiPageControls {
  return { manageConnections: memberAllows(who, 'secret.org.manage'), editPolicy: memberAllows(who, 'org.update') }
}

// ---------------------------------------------------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------------------------------------------------

export interface OrgPresetOption {
  id: string
  label: string
  /** The provider's own address (placeholder of the base URL field); empty when the organisation types one. */
  url: string
  urlPlaceholder?: string
  /** What its keys look like (`sk-ant-...`), the placeholder of the short form's key field. */
  keyPlaceholder: string
  /** Why it cannot be shared (a reason key), or null. */
  problem: string | null
  /** The provider types its connections use; more than one: the form asks which API the address speaks. */
  providerTypes: readonly AiProviderType[]
  /** Model ids the app knows for it (a catalog provider's own list, else the ones Nexgile prefers), offered as buttons. */
  knownModels: readonly string[]
}

/** At most this many of the preferred models: they come best first, and the rest are older generations. */
const MOST_PREFERRED = 8

function knownModelsOf(presetId: string): readonly string[] {
  const catalog = getCatalogProvider(presetId)
  if (catalog) return catalog.models.kind === 'static' ? catalog.models.models.map(model => model.id) : []
  // Azure's are the customer's own deployment names
  if (presetId === 'azure-openai-responses') return []
  if (presetId === 'cohere') return COHERE_MODELS
  return (PI_PREFERRED_DEFAULTS[toPiProviderId(presetId)] ?? []).slice(0, MOST_PREFERRED)
}

/**
 * The setup screen's API-key presets (`API_KEY_PRESETS`, in its order), the ones an organisation can share first; the
 * others keep the reason the form shows when one is picked (a sign-in is not an API-key preset, so it is not listed).
 * `offers`: with the makers that only `studio.gaps.mdl` offers. A connection that has one is named and checked either way.
 */
export function orgPresetOptions({ offers = true }: { offers?: boolean } = {}): OrgPresetOption[] {
  const options = (offers ? ORG_PRESETS : API_KEY_PRESETS).map((preset): OrgPresetOption => ({
    id: preset.key,
    label: preset.label,
    url: preset.url,
    ...(preset.urlPlaceholder ? { urlPlaceholder: preset.urlPlaceholder } : {}),
    keyPlaceholder: preset.placeholder ?? '',
    problem: orgConnectionPresetProblem(preset.key),
    providerTypes: orgConnectionProviderTypes(preset.key),
    knownModels: knownModelsOf(preset.key),
  }))
  return [...options.filter(option => !option.problem), ...options.filter(option => option.problem)]
}

export function presetOption(presetId: string, options: readonly OrgPresetOption[] = orgPresetOptions()): OrgPresetOption | undefined {
  return options.find(option => option.id === presetId)
}

/** A preset's label, or its id when this build does not list it. */
export function presetLabel(presetId: string, options: readonly OrgPresetOption[] = orgPresetOptions()): string {
  return presetOption(presetId, options)?.label ?? presetId
}

/** The provider's part of a key: `sk-ant-` of `sk-ant-...`. A plain `sk-` is several providers', so it says nothing. */
function keyStartOf(option: OrgPresetOption): string | null {
  const start = option.keyPlaceholder.endsWith('...') && !option.keyPlaceholder.includes(' ') ? option.keyPlaceholder.slice(0, -3) : ''
  return start.length > 2 && start !== 'sk-' ? start : null
}

/** The provider whose key this is by the way it starts, among those an organisation can share; undefined when it says none. */
export function presetOfKey(apiKey: string, options: readonly OrgPresetOption[] = orgPresetOptions()): OrgPresetOption | undefined {
  return options.find((option) => {
    const start = option.problem ? null : keyStartOf(option)
    return start !== null && apiKey.startsWith(start)
  })
}

/** The words for a provider type the form asks about (a custom endpoint's API). */
export const PROVIDER_TYPE_KEYS: Readonly<Record<AiProviderType, string>> = {
  pi_compat: 'web.settings.ai.apiOpenAi',
  anthropic: 'web.settings.ai.apiAnthropic',
  pi: 'web.settings.ai.apiProvider',
}

// ---------------------------------------------------------------------------------------------------------------------
// Lists typed one entry a line
// ---------------------------------------------------------------------------------------------------------------------

/** The entries of a text, one a line, trimmed, without empty lines or repeats (order kept). */
export function linesOf(text: string): string[] {
  return [...new Set(text.split(/\r?\n/).map(line => line.trim()).filter(Boolean))]
}

export function linesText(list: readonly string[] | null | undefined): string {
  return (list ?? []).join('\n')
}

/** `text` with `entry` added on a line of its own, unless it is already listed. */
export function addLine(text: string, entry: string): string {
  const lines = linesOf(text)
  if (lines.includes(entry)) return text
  return [...lines, entry].join('\n')
}

// ---------------------------------------------------------------------------------------------------------------------
// The connection form
// ---------------------------------------------------------------------------------------------------------------------

export interface ConnectionForm {
  name: string
  presetId: string
  providerType: AiProviderType
  baseUrl: string
  /** One model id a line. */
  models: string
  /** '' : the first listed model, or the provider's own default. */
  defaultModel: string
  /** What the models of a server of the organisation's own can do and cost, by model id, as typed; one taken off the list is kept until Save. */
  modelDetails: Readonly<Record<string, ModelDetailsForm>>
  /** Only when adding; Replace key changes it afterwards. */
  apiKey: string
  scope: AiWorkspaceScope
  workspaceIds: string[]
}

export type ConnectionField = 'name' | 'presetId' | 'providerType' | 'baseUrl' | 'models' | 'modelDetails' | 'defaultModel' | 'apiKey' | 'workspaceIds'

/** A reason key, with its values. */
export interface FieldProblem {
  key: string
  values?: Record<string, string | number>
}

export type ConnectionProblems = Partial<Record<ConnectionField, FieldProblem>>

export const DEFAULT_PRESET = 'openai'

export function emptyConnectionForm(presetId = DEFAULT_PRESET): ConnectionForm {
  return { name: '', presetId, providerType: orgConnectionProviderTypes(presetId)[0] ?? 'pi', baseUrl: '', models: '', defaultModel: '', modelDetails: {}, apiKey: '', scope: 'all', workspaceIds: [] }
}

/** The form of a stored connection (Edit): its key stays with the platform. */
export function connectionFormOf(connection: AiConnection): ConnectionForm {
  return {
    name: connection.name,
    presetId: connection.presetId,
    providerType: connection.providerType,
    baseUrl: connection.baseUrl ?? '',
    models: linesText(connection.models),
    defaultModel: connection.defaultModel ?? '',
    modelDetails: Object.fromEntries(Object.entries(connection.modelDetails).map(([model, details]) => [model, modelDetailsFormOf(details)])),
    apiKey: '',
    scope: connection.workspaceScope,
    workspaceIds: [...connection.workspaceIds],
  }
}

/** Another preset: the provider type becomes its usual one, unless the one picked is also the new preset's. */
export function withPreset(form: ConnectionForm, presetId: string): ConnectionForm {
  const types = orgConnectionProviderTypes(presetId)
  return { ...form, presetId, providerType: types.includes(form.providerType as never) ? form.providerType : (types[0] ?? 'pi') }
}

// ---- what a model of the organisation's own server can do and costs ----

/** The number fields, in the order of the form. */
export const MODEL_DETAIL_NUMBERS = ['contextWindow', 'maxOutputTokens', 'inputPrice', 'cachedInputPrice', 'outputPrice'] as const
export type ModelDetailNumber = (typeof MODEL_DETAIL_NUMBERS)[number]
/** As typed: '' says nothing about it. */
export type ModelDetailsForm = Readonly<Record<ModelDetailNumber, string>> & { readonly readsImages: boolean }

export const EMPTY_MODEL_DETAILS: ModelDetailsForm = { contextWindow: '', maxOutputTokens: '', inputPrice: '', cachedInputPrice: '', outputPrice: '', readsImages: false }

function modelDetailsFormOf(details: AiModelDetails): ModelDetailsForm {
  const typed = Object.fromEntries(MODEL_DETAIL_NUMBERS.map(field => [field, details[field] === undefined ? '' : String(details[field])])) as Record<ModelDetailNumber, string>
  return { ...typed, readsImages: details.readsImages === true }
}

const isPrice = (field: ModelDetailNumber) => field !== 'contextWindow' && field !== 'maxOutputTokens'

/** The number typed: tokens with or without separators (131,072), a price with a point or a comma; null when it is none. */
export function modelDetailNumber(field: ModelDetailNumber, typed: string): number | null {
  const text = typedNumber(typed)
  // 1,200 is a thousand and more to some and little more than one to others: it is asked for again
  if (isPrice(field)) return /^\d{1,9}(?:[.,]\d{0,9})?$/.test(text) && !/^[1-9]\d{0,2},\d{3}$/.test(text) ? Number(text.replace(',', '.')) : null
  return /^\d{1,3}(?:([ ,.'_])\d{3})(?:\1\d{3})*$|^\d{1,12}$/.test(text) ? Number(text.replace(/\D/g, '')) : null
}

export function modelDetailProblem(field: ModelDetailNumber, typed: string): FieldProblem | null {
  if (!typed.trim()) return null
  const value = modelDetailNumber(field, typed)
  if (isPrice(field)) return value !== null && value <= AI_MODEL_PRICE_MAX ? null : { key: 'web.settings.ai.modelPriceInvalid', values: { max: AI_MODEL_PRICE_MAX } }
  const min = field === 'contextWindow' ? AI_MODEL_CONTEXT_MIN : AI_MODEL_OUTPUT_MIN
  return value !== null && value >= min && value <= AI_MODEL_TOKENS_MAX ? null : { key: 'web.settings.ai.modelTokensInvalid', values: { min, max: AI_MODEL_TOKENS_MAX } }
}

/** Whether the form asks what the models can do: a server of the organisation's own, with models listed. */
export function takesModelDetails(form: Pick<ConnectionForm, 'presetId' | 'baseUrl' | 'models'>): boolean {
  return orgConnectionTakesModelDetails({ presetId: form.presetId, baseUrl: form.baseUrl.trim() || null }) && linesOf(form.models).length > 0
}

/** CTL-1: while budgets in money are on, the form of a provider's own models asks what the organisation's contract says that they cost. */
export interface DetailOptions {
  prices?: boolean
}

export const MODEL_PRICES = MODEL_DETAIL_NUMBERS.filter(isPrice)

/** Whether the form asks for the prices of a contract with a provider whose models are known by their names. */
export const takesContractPrices = (form: Pick<ConnectionForm, 'presetId' | 'baseUrl'>, { prices = false }: DetailOptions): boolean =>
  prices && !orgConnectionTakesModelDetails({ presetId: form.presetId, baseUrl: form.baseUrl.trim() || null })

/** The models that the form holds details of: those it lists; of a provider without a list, which offers all of its models, those that were given a price. */
const modelsWithDetails = (form: Pick<ConnectionForm, 'models' | 'modelDetails'>, isContract: boolean): string[] => {
  const listed = linesOf(form.models)
  return isContract && listed.length === 0 ? Object.keys(form.modelDetails) : listed
}

/** What the form says about its models, without the models it says nothing about. */
export function modelDetailsOf(form: Pick<ConnectionForm, 'presetId' | 'baseUrl' | 'models' | 'modelDetails'>, options: DetailOptions = {}): Record<string, AiModelDetails> {
  const isContract = takesContractPrices(form, options)
  if (!isContract && !takesModelDetails(form)) return {}
  const found: Record<string, AiModelDetails> = {}
  for (const model of modelsWithDetails(form, isContract)) {
    const typed = form.modelDetails[model]
    if (!typed) continue
    const numbers = (isContract ? MODEL_PRICES : MODEL_DETAIL_NUMBERS).flatMap(field => {
      const value = modelDetailNumber(field, typed[field])
      return value === null ? [] : [[field, value] as const]
    })
    const details: AiModelDetails = { ...Object.fromEntries(numbers), ...(typed.readsImages && !isContract ? { readsImages: true } : {}) }
    if (Object.keys(details).length > 0) found[model] = details
  }
  return found
}

function sameDetails(a: Readonly<Record<string, AiModelDetails>>, b: Readonly<Record<string, AiModelDetails>>): boolean {
  const flat = (list: Readonly<Record<string, AiModelDetails>>) =>
    JSON.stringify(Object.keys(list).sort().map(model => [model, list[model]!.readsImages === true, ...MODEL_DETAIL_NUMBERS.map(field => list[model]![field] ?? null)]))
  return flat(a) === flat(b)
}

const NO_CONTROL = /^[^\u0000-\u001f\u007f]+$/
const MODEL_ID = /^[^\s\u0000-\u001f\u007f]{1,200}$/
const API_KEY = /^[\x21-\x7e]+$/

/** The key's problem, or null (8 to 4,096 printable characters without spaces). */
export function apiKeyProblem(apiKey: string): FieldProblem | null {
  if (apiKey.length === 0) return { key: 'web.settings.ai.keyRequired' }
  if (apiKey.length < AI_API_KEY_MIN) return { key: 'web.settings.ai.keyTooShort', values: { min: AI_API_KEY_MIN } }
  if (apiKey.length > AI_API_KEY_MAX) return { key: 'web.settings.ai.keyTooLong', values: { max: AI_API_KEY_MAX } }
  if (!API_KEY.test(apiKey)) return { key: 'web.settings.ai.keyInvalid' }
  return null
}

export interface ConnectionCheckOptions extends DetailOptions {
  mode: 'add' | 'edit'
  /** RUN-11's development exception (the local stack's fake model), as the server gets it in development and test. */
  allowHosts?: readonly string[]
}

/** Every problem of the form, by field: Save is offered only when there is none. */
export function connectionProblems(form: ConnectionForm, opts: ConnectionCheckOptions): ConnectionProblems {
  const problems: ConnectionProblems = {}
  const name = form.name.trim()
  if (!name) problems.name = { key: 'web.settings.ai.nameRequired' }
  else if (name.length > 100) problems.name = { key: 'web.settings.ai.nameTooLong', values: { max: 100 } }
  else if (!NO_CONTROL.test(name)) problems.name = { key: 'web.settings.ai.nameInvalid' }

  const models = linesOf(form.models)
  const shape = {
    presetId: form.presetId,
    providerType: form.providerType,
    baseUrl: form.baseUrl.trim() || null,
    models,
    defaultModel: form.defaultModel || null,
  }
  for (const problem of orgConnectionProblems(shape, opts.allowHosts ? { allowHosts: opts.allowHosts } : {})) {
    problems[problem.field] ??= { key: problem.reasonKey }
  }
  if (!problems.models) {
    if (models.length > AI_CONNECTION_MODELS_MAX) problems.models = { key: 'web.settings.ai.tooManyModels', values: { max: AI_CONNECTION_MODELS_MAX } }
    else {
      const bad = models.find(model => !MODEL_ID.test(model))
      if (bad !== undefined) problems.models = { key: 'web.settings.ai.modelInvalid', values: { model: shorten(bad) } }
    }
  }
  const isContract = takesContractPrices(form, opts)
  if (isContract || takesModelDetails(form)) {
    for (const model of modelsWithDetails(form, isContract)) {
      const typed = form.modelDetails[model]
      if (typed && (isContract ? MODEL_PRICES : MODEL_DETAIL_NUMBERS).some(field => modelDetailProblem(field, typed[field]))) {
        problems.modelDetails = { key: 'web.settings.ai.modelDetailsInvalid', values: { model: shorten(model) } }
        break
      }
    }
  }
  if (opts.mode === 'add') {
    const key = apiKeyProblem(form.apiKey)
    if (key) problems.apiKey = key
  }
  if (form.scope === 'selected') {
    if (form.workspaceIds.length === 0) problems.workspaceIds = { key: 'web.settings.ai.chooseWorkspaces' }
    else if (form.workspaceIds.length > AI_CONNECTION_WORKSPACES_MAX) problems.workspaceIds = { key: 'web.settings.ai.tooManyWorkspaces', values: { max: AI_CONNECTION_WORKSPACES_MAX } }
  }
  return problems
}

export function hasProblems(problems: object): boolean {
  return Object.keys(problems).length > 0
}

/** What the address field says: a provider without an address of its own in the cloud needs one, the others may have one. */
export function baseUrlKeysOf(presetId: string): { label: string; hint: string } {
  return orgConnectionNeedsAddress(presetId)
    ? { label: 'web.settings.ai.baseUrl', hint: 'web.settings.ai.baseUrlHint' }
    : { label: 'web.settings.ai.baseUrlOptional', hint: 'web.settings.ai.baseUrlOptionalHint' }
}

/** Whether a connection of this form needs its models listed (the hint under Models). */
export function modelsRequired(form: Pick<ConnectionForm, 'presetId' | 'providerType' | 'baseUrl'>): boolean {
  return orgConnectionNeedsModels({ presetId: form.presetId, providerType: form.providerType, baseUrl: form.baseUrl.trim() || null })
}

/**
 * A connection's slug from its name: lower-case letters, digits and -, at most 40 characters, not one already used
 * (`-2`, `-3`, … added) and not `platform-default`, Nexgile's own model's (ACC-5). In a workspace it is `org-<slug>`.
 */
export function slugFromName(name: string, taken: readonly string[]): string {
  const base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '') || 'connection'
  const used = new Set([...taken, HOSTED_CONNECTION_SLUG])
  if (!used.has(base)) return base
  for (let n = 2; ; n++) {
    const suffix = `-${n}`
    const candidate = `${base.slice(0, 40 - suffix.length).replace(/-+$/g, '')}${suffix}`
    if (!used.has(candidate)) return candidate
  }
}

/** The name the short form gives a connection: its provider's, with a number (`OpenAI 2`) when there is one already. */
export function suggestedName(presetId: string, taken: readonly string[], options?: readonly OrgPresetOption[]): string {
  const label = presetLabel(presetId, options)
  const used = new Set(taken)
  if (!used.has(slugFromName(label, []))) return label
  for (let n = 2; ; n++) {
    const name = `${label} ${n}`
    if (!used.has(slugFromName(name, []))) return name
  }
}

/** Whether a provider's key alone is not enough: it needs models listed, or it has no address of its own (Azure's is the customer's). */
export function needsMoreThanKey(form: Pick<ConnectionForm, 'presetId' | 'providerType' | 'baseUrl'>, options?: readonly OrgPresetOption[]): boolean {
  return modelsRequired(form) || !presetOption(form.presetId, options)?.url
}

/** What a workspace calls the connection. */
export function workspaceSlugOf(slug: string): string {
  return `${ORG_CONNECTION_SLUG_PREFIX}${slug}`
}

/** A connection's name in a list to choose from. Two may have one name: those also say their name in the workspaces. */
export function connectionChoiceName(connection: Pick<AiConnection, 'slug' | 'name'>, connections: readonly Pick<AiConnection, 'slug' | 'name'>[]): string {
  const shared = connections.some(other => other.slug !== connection.slug && other.name === connection.name)
  return shared ? `${connection.name} (${workspaceSlugOf(connection.slug)})` : connection.name
}

/** The body of Add connection. */
export function createBody(form: ConnectionForm, taken: readonly string[], options: DetailOptions = {}): CreateAiConnectionBody {
  const models = linesOf(form.models)
  const baseUrl = form.baseUrl.trim()
  const modelDetails = modelDetailsOf(form, options)
  return {
    slug: slugFromName(form.name, taken),
    name: form.name.trim(),
    presetId: form.presetId,
    providerType: form.providerType,
    ...(baseUrl ? { baseUrl } : {}),
    ...(models.length > 0 ? { models } : {}),
    ...(form.defaultModel ? { defaultModel: form.defaultModel } : {}),
    ...(Object.keys(modelDetails).length > 0 ? { modelDetails } : {}),
    apiKey: form.apiKey,
    workspaceScope: form.scope,
    ...(form.scope === 'selected' ? { workspaceIds: [...form.workspaceIds] } : {}),
  }
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

/** The body of Edit: only what changed, with the version the page read; null when nothing changed. */
export function updateBody(form: ConnectionForm, stored: AiConnection, options: DetailOptions = {}): UpdateAiConnectionBody | null {
  const body: UpdateAiConnectionBody = { expectedVersion: stored.version }
  const name = form.name.trim()
  if (name !== stored.name) body.name = name
  if (form.presetId !== stored.presetId) body.presetId = form.presetId
  if (form.providerType !== stored.providerType) body.providerType = form.providerType
  const baseUrl = form.baseUrl.trim() || null
  if (baseUrl !== stored.baseUrl) body.baseUrl = baseUrl
  const models = linesOf(form.models)
  if (!sameList(models, stored.models)) body.models = models
  const defaultModel = form.defaultModel || null
  if (defaultModel !== stored.defaultModel) body.defaultModel = defaultModel
  const modelDetails = modelDetailsOf(form, options)
  // prices of a contract that this form does not show (the switch is off again) stay as they are
  const isShown = takesContractPrices(form, options) || orgConnectionTakesModelDetails(form) || orgConnectionTakesModelDetails(stored)
  if (isShown && !sameDetails(modelDetails, stored.modelDetails)) body.modelDetails = modelDetails
  if (form.scope !== stored.workspaceScope) body.workspaceScope = form.scope
  const ids = form.scope === 'selected' ? [...form.workspaceIds].sort() : []
  if (!sameList(ids, [...stored.workspaceIds].sort()) || body.workspaceScope) body.workspaceIds = ids
  return Object.keys(body).length > 1 ? body : null
}

/** The key column: its last four characters (`••••abcd`), `••••` without them. */
export function keyHint(keyLast4: string | null): string {
  return `••••${keyLast4 ?? ''}`
}

/** Whether another connection can be added (the 51st is refused before any request). */
export function atConnectionLimit(count: number, limit: number = AI_CONNECTIONS_PER_ORG): boolean {
  return count >= limit
}

// ---------------------------------------------------------------------------------------------------------------------
// The last error a workspace reported (WEB-17)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The words for each code a workspace's runner reports about a shared connection: what went wrong and, where the
 * admin can fix it here, what to do. The runner sends the code only (never the provider's text), so this is all the
 * page knows.
 */
export const LAST_ERROR_KEYS: Readonly<Record<AiConnectionErrorCode, string>> = {
  invalid_api_key: 'web.settings.ai.lastErrorInvalidApiKey',
  invalid_credentials: 'web.settings.ai.lastErrorInvalidCredentials',
  expired_oauth_token: 'web.settings.ai.lastErrorExpired',
  token_expired: 'web.settings.ai.lastErrorExpired',
  billing_error: 'web.settings.ai.lastErrorBilling',
  rate_limited: 'web.settings.ai.lastErrorRateLimited',
  invalid_model: 'web.settings.ai.lastErrorInvalidModel',
  model_no_tool_support: 'web.settings.ai.lastErrorNoToolSupport',
  data_policy_error: 'web.settings.ai.lastErrorDataPolicy',
  service_error: 'web.settings.ai.lastErrorService',
  service_unavailable: 'web.settings.ai.lastErrorUnavailable',
  provider_error: 'web.settings.ai.lastErrorProvider',
  network_error: 'web.settings.ai.lastErrorNetwork',
  proxy_error: 'web.settings.ai.lastErrorProxy',
}

export interface LastErrorView {
  code: AiConnectionErrorCode
  /** The words for the code. */
  messageKey: string
  /** The workspace's name, or null when the workspace was deleted since. */
  workspaceName: string | null
  /** When the runner saw it (ISO 8601). */
  at: string
}

/**
 * What the "Last error" column shows: null when no workspace reported one since the connection's key, provider, address
 * or models last changed, or when the reader may not see it (the platform sends null to editors and viewers).
 */
export function lastErrorView(lastError: AiConnectionLastError | null): LastErrorView | null {
  if (!lastError) return null
  return {
    code: lastError.code,
    messageKey: LAST_ERROR_KEYS[lastError.code] ?? 'web.settings.ai.lastErrorProvider',
    workspaceName: lastError.workspaceName,
    at: lastError.at,
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The policy form
// ---------------------------------------------------------------------------------------------------------------------

export interface PolicyForm {
  /** Off: not managed (`null`), every model. */
  limitModels: boolean
  models: string
  limitMcpServers: boolean
  mcpServers: string
  /** '' : not managed. */
  permissionMode: AiPermissionMode | ''
  /** Off: nothing runs with Bypass permissions, so it cannot be the default either. */
  allowBypassPermissions: boolean
  allowWorkspaceConnections: boolean
  /** '' : none. */
  defaultConnectionSlug: string
}

export type PolicyField = 'allowedModels' | 'allowedMcpServers' | 'defaultPermissionMode' | 'defaultConnectionSlug'
export type PolicyProblems = Partial<Record<PolicyField, FieldProblem>>

/** The levels the default can be set to: Bypass permissions only while it may be used, or while it is what is set. */
export function defaultPermissionModes(form: Pick<PolicyForm, 'permissionMode' | 'allowBypassPermissions'>): readonly AiPermissionMode[] {
  return AI_PERMISSION_MODES.filter(mode => mode !== 'allow-all' || form.allowBypassPermissions || form.permissionMode === 'allow-all')
}

/** Turning Bypass permissions off takes it away as the default too: new sessions then start in Auto, what it becomes anyway. */
export function withBypassPermissions(form: PolicyForm, allowed: boolean): Partial<PolicyForm> {
  return { allowBypassPermissions: allowed, ...(!allowed && form.permissionMode === 'allow-all' ? { permissionMode: 'guarded' as const } : {}) }
}

export function policyFormOf(policy: AiPolicy): PolicyForm {
  return {
    limitModels: policy.allowedModels !== null,
    models: linesText(policy.allowedModels),
    limitMcpServers: policy.allowedMcpServers !== null,
    mcpServers: linesText(policy.allowedMcpServers),
    permissionMode: policy.defaultPermissionMode ?? '',
    allowBypassPermissions: policy.allowBypassPermissions,
    allowWorkspaceConnections: policy.allowWorkspaceConnections,
    defaultConnectionSlug: policy.defaultConnectionSlug ?? '',
  }
}

const GLOB = /^\S(?:[^\u0000-\u001f\u007f]*\S)?$/

/** The problem of one policy list, or null. */
export function globListProblem(entries: readonly string[]): FieldProblem | null {
  if (entries.length > AI_POLICY_LIST_MAX) return { key: 'web.settings.ai.tooManyGlobs', values: { max: AI_POLICY_LIST_MAX, n: entries.length } }
  const long = entries.findIndex(entry => entry.length > AI_POLICY_GLOB_MAX)
  if (long >= 0) return { key: 'web.settings.ai.globTooLong', values: { line: long + 1, max: AI_POLICY_GLOB_MAX } }
  const bad = entries.findIndex(entry => !GLOB.test(entry))
  if (bad >= 0) return { key: 'web.settings.ai.globInvalid', values: { line: bad + 1 } }
  return null
}

export function policyProblems(form: PolicyForm, connectionSlugs: readonly string[]): PolicyProblems {
  const problems: PolicyProblems = {}
  if (form.limitModels) {
    const problem = globListProblem(linesOf(form.models))
    if (problem) problems.allowedModels = problem
  }
  if (form.limitMcpServers) {
    const problem = globListProblem(linesOf(form.mcpServers))
    if (problem) problems.allowedMcpServers = problem
  }
  // Two people at once: one set it as the default, the other forbade it
  if (!form.allowBypassPermissions && form.permissionMode === 'allow-all') {
    problems.defaultPermissionMode = { key: 'web.settings.ai.permissionModeForbidden' }
  }
  if (form.defaultConnectionSlug && !connectionSlugs.includes(form.defaultConnectionSlug)) {
    problems.defaultConnectionSlug = { key: 'web.settings.ai.defaultConnectionUnknown' }
  }
  return problems
}

export function policyBody(form: PolicyForm, expectedVersion: number): PutAiPolicyBody {
  return {
    expectedVersion,
    allowedModels: form.limitModels ? linesOf(form.models) : null,
    allowedMcpServers: form.limitMcpServers ? linesOf(form.mcpServers) : null,
    defaultPermissionMode: form.permissionMode || null,
    allowBypassPermissions: form.allowBypassPermissions,
    allowWorkspaceConnections: form.allowWorkspaceConnections,
    defaultConnectionSlug: form.defaultConnectionSlug || null,
  }
}

/** Whether the form differs from the stored policy. */
export function policyChanged(form: PolicyForm, stored: AiPolicy): boolean {
  const body = policyBody(form, stored.version)
  return !(
    sameNullableList(body.allowedModels ?? null, stored.allowedModels)
    && sameNullableList(body.allowedMcpServers ?? null, stored.allowedMcpServers)
    && (body.defaultPermissionMode ?? null) === stored.defaultPermissionMode
    && body.allowBypassPermissions === stored.allowBypassPermissions
    && body.allowWorkspaceConnections === stored.allowWorkspaceConnections
    && (body.defaultConnectionSlug ?? null) === stored.defaultConnectionSlug
  )
}

function sameNullableList(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === null || b === null) return a === b
  return sameList(a, b)
}

/** "Test a model id": what the allowed models typed in the form say of `modelId` (the engine's own matcher). */
export function modelIdVerdict(form: Pick<PolicyForm, 'limitModels' | 'models'>, modelId: string): 'allowed' | 'notAllowed' | 'notManaged' | null {
  const id = modelId.trim()
  if (!id) return null
  if (!form.limitModels) return 'notManaged'
  return isModelAllowed({ allowedModels: linesOf(form.models) }, id) ? 'allowed' : 'notAllowed'
}

// ---------------------------------------------------------------------------------------------------------------------
// Two people at once
// ---------------------------------------------------------------------------------------------------------------------

/** The lines of a list that two people changed: the changes of both. */
const mergeText = (mine: string, base: string, theirs: string): string => linesText(mergeLists(linesOf(mine), linesOf(base), linesOf(theirs)))

/** The form of Edit after Reload, when somebody else saved first (409 `version_conflict`): their change, with this person's edits kept. */
export function reloadedConnectionForm(form: ConnectionForm, before: AiConnection, stored: AiConnection): ConnectionForm {
  return keepEdits(form, connectionFormOf(before), connectionFormOf(stored), { models: mergeText })
}

/** The policy form after Reload, the same way. */
export function reloadedPolicyForm(form: PolicyForm, before: AiPolicy, stored: AiPolicy): PolicyForm {
  return keepEdits(form, policyFormOf(before), policyFormOf(stored), { models: mergeText, mcpServers: mergeText })
}

// ---------------------------------------------------------------------------------------------------------------------
// The server's refusals
// ---------------------------------------------------------------------------------------------------------------------

export interface AiProblem extends SettingsProblem {
  /** 409 `version_conflict`: someone else saved first; the form keeps what was typed. */
  conflict?: boolean
  /** `validation_failed` reasons by field, when the server named WEB-17's reason keys. */
  fieldReasons?: Partial<Record<string, FieldProblem>>
}

const REASON_KEY = /^(?:web\.settings\.ai|cloud\.ai)\.[A-Za-z.]+$/

function detailsOf(error: unknown): unknown[] {
  const details = error && typeof error === 'object' ? (error as { details?: unknown }).details : undefined
  return Array.isArray(details) ? details : []
}

/** The words for a failed call of the page. */
export function aiProblem(error: unknown): AiProblem {
  const code = codeOf(error)
  if ((code === 'conflict' || statusOf(error) === 409) && reasonOf(error) === 'version_conflict') {
    return { key: 'web.settings.ai.changedElsewhere', conflict: true }
  }
  if ((code === 'quota_exceeded' || statusOf(error) === 402) && detailString(error, 'limit') === 'ai_connections_per_org') {
    return { key: 'web.settings.ai.limitReached', values: { max: AI_CONNECTIONS_PER_ORG } }
  }
  if (code === 'validation_failed') {
    const fieldReasons: Partial<Record<string, FieldProblem>> = {}
    for (const issue of detailsOf(error)) {
      if (!issue || typeof issue !== 'object') continue
      const { path, message } = issue as { path?: unknown; message?: unknown }
      if (typeof path !== 'string' || typeof message !== 'string' || !REASON_KEY.test(message)) continue
      const field = path.replace(/^body\./, '').split('.')[0]!
      fieldReasons[field] ??= { key: message }
    }
    if (Object.keys(fieldReasons).length > 0) return { key: 'web.settings.ai.checkFields', fieldReasons }
  }
  return settingsProblem(error)
}

function shorten(text: string): string {
  return text.length > 40 ? `${text.slice(0, 18)}…${text.slice(-18)}` : text
}
