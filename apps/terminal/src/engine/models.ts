/** The models that the person can use: those of the connections that the app and the program share, and a first one from a key. */
import type { LlmConnectionWithStatus } from '@nexgile/shared/config/llm-connections'
import { getModelShortName } from '@nexgile/shared/config/models'
import { filterAllowedModels } from '@nexgile/shared/managed-settings/match'
import type { ManagedSettings } from '@nexgile/shared/managed-settings/types'
import type { EngineApi } from './connection'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { overwriteFileSync } from '@nexgile/shared/utils/overwrite'

export interface Provider {
  id: string
  name: string
  /** Where a key of this provider usually stands */
  env: string[]
}

export const PROVIDERS: readonly Provider[] = [
  { id: 'anthropic', name: 'Anthropic', env: ['ANTHROPIC_API_KEY'] },
  { id: 'openai', name: 'OpenAI', env: ['OPENAI_API_KEY'] },
  { id: 'google', name: 'Google', env: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] },
  { id: 'openrouter', name: 'OpenRouter', env: ['OPENROUTER_API_KEY'] },
  { id: 'deepseek', name: 'DeepSeek', env: ['DEEPSEEK_API_KEY'] },
  { id: 'mistral', name: 'Mistral', env: ['MISTRAL_API_KEY'] },
  { id: 'groq', name: 'Groq', env: ['GROQ_API_KEY'] },
  { id: 'xai', name: 'xAI', env: ['XAI_API_KEY'] },
  { id: 'cerebras', name: 'Cerebras', env: ['CEREBRAS_API_KEY'] },
  { id: 'huggingface', name: 'Hugging Face', env: ['HF_TOKEN', 'HUGGINGFACE_API_KEY'] },
]

/** The well-known ones first, then all others that the engine knows. */
export async function allProviders(api: EngineApi): Promise<Provider[]> {
  const more = await api.getPiApiKeyProviders().catch(() => [])
  return [...PROVIDERS, ...more.filter((one) => !PROVIDERS.some((known) => known.id === one.key)).map((one) => ({ id: one.key, name: one.label, env: [] }))]
}

export interface KeyInEnv {
  provider: Provider
  variable: string
  key: string
}

/** Keys that stand in the environment of the terminal, in the order of the list. */
export function keysInEnv(env: NodeJS.ProcessEnv): KeyInEnv[] {
  return PROVIDERS.flatMap((provider) => {
    const variable = provider.env.find((name) => env[name]?.trim())
    return variable ? [{ provider, variable, key: env[variable]!.trim() }] : []
  })
}

export const LOCKED = 'The saved keys are locked: the key store of this system, which protects them, does not open here. nexgile doctor says what to do.'

export const areKeysLocked = (api: EngineApi): Promise<boolean> => api.getCredentialStorageStatus().then((storage) => storage?.mode === 'locked', () => false)

export interface ModelChoice {
  model: string
  name: string
  connection: string
  connectionName: string
}

export const usable = (connections: LlmConnectionWithStatus[]): LlmConnectionWithStatus[] => connections.filter((one) => one.isAuthenticated)

/** A connection with the models that the organisation allows. The engine refuses the others, so nobody is to choose them. */
export function offered<T extends LlmConnectionWithStatus>(connection: T, managed: ManagedSettings | undefined): T {
  if (!managed?.allowedModels) return connection
  return { ...connection, models: filterAllowedModels(managed, connection.models ?? (connection.defaultModel ? [connection.defaultModel] : [])) }
}

export function choicesOf(connections: LlmConnectionWithStatus[]): ModelChoice[] {
  return usable(connections).flatMap((connection) => (connection.models ?? (connection.defaultModel ? [connection.defaultModel] : [])).map((one) => {
    const model = typeof one === 'string' ? one : one.id
    return { model, name: typeof one === 'string' ? getModelShortName(one) : one.name || getModelShortName(model), connection: connection.slug, connectionName: connection.name }
  }))
}

/** The choice that somebody means by `text`: the id, the name, or a part that fits only one. Several or none: null and what was near. */
export function findModel(choices: ModelChoice[], text: string): { found: ModelChoice | null; near: ModelChoice[] } {
  const wanted = text.trim().toLowerCase()
  const exact = choices.find((one) => one.model.toLowerCase() === wanted || one.name.toLowerCase() === wanted || `${one.connection}/${one.model}`.toLowerCase() === wanted)
  if (exact) return { found: exact, near: [] }
  const near = choices.filter((one) => `${one.connection} ${one.connectionName} ${one.model} ${one.name}`.toLowerCase().includes(wanted))
  const names = new Set(near.map((one) => one.model))
  return { found: names.size === 1 ? near[0]! : null, near }
}

const fileOfMarks = (configDir: string): string => join(configDir, 'terminal', 'keys-of-env.json')
const markOf = (key: string): string => createHash('sha256').update(`nexgile key of env:${key}`).digest('hex').slice(0, 16)
function marksIn(file: string): Record<string, string> {
  try { return (JSON.parse(readFileSync(file, 'utf8')) ?? {}) as Record<string, string> } catch { return {} /* the first time */ }
}

/**
 * A run without a person takes a key from the environment by itself: where no model can be used yet, and again when the key that it took
 * before is another one now. The mark of the key (never the key) stands beside the chats, so that a new one is noticed.
 */
export async function useKeyOfEnv(api: EngineApi, configDir: string, env: Record<string, string>): Promise<KeyInEnv | null> {
  const found = keysInEnv(env)
  if (!found.length) return null
  const file = fileOfMarks(configDir)
  const marks = marksIn(file)
  const connections = usable(await api.listLlmConnectionsWithStatus())
  const known = new Set(connections.map((one) => one.slug))
  const isTaken = (one: KeyInEnv) => known.has(slugOf(one.provider)) && marks[one.provider.id] !== undefined
  const isStale = (one: KeyInEnv) => isTaken(one) && marks[one.provider.id] !== markOf(one.key)
  const wanted = connections.length ? found.filter(isStale) : found.slice(0, 1)
  for (const one of wanted) {
    // Without a try: the work itself says at once when the key is wrong, and a run starts faster
    await setUpProvider(api, { ...one, isTried: false })
    marks[one.provider.id] = markOf(one.key)
  }
  if (wanted.length) {
    mkdirSync(join(configDir, 'terminal'), { recursive: true, mode: 0o700 })
    overwriteFileSync(file, JSON.stringify(marks), { mode: 0o600 })
  }
  return wanted[0] ?? null
}

/** The environment for the agent's commands: without the keys that a run took out of it for the model. Under another name a command can have one all the same. */
export function withoutTakenKeys(configDir: string, env: Record<string, string>): Record<string, string> {
  const marks = marksIn(fileOfMarks(configDir))
  const taken = new Set(PROVIDERS.flatMap((provider) => provider.env.filter((name) => env[name]?.trim() && marks[provider.id] === markOf(env[name]!.trim()))))
  return Object.fromEntries(Object.entries(env).filter(([name]) => !taken.has(name)))
}

export const slugOf = (provider: Provider): string => `${provider.id}-terminal`

/** A model server that no list knows: one of the own network, or on this computer. */
export interface OwnAddress {
  url: string
  model: string
}

/** The two ways that model servers talk, and whose rules each follows; the first that works is the one. */
const WAYS = [{ way: 'openai-completions', as: 'openai' }, { way: 'anthropic-messages', as: 'anthropic' }] as const

async function tryAddress(api: EngineApi, { url, model }: OwnAddress, key: string): Promise<(typeof WAYS)[number]> {
  let problem = ''
  for (const one of WAYS) {
    const answer = await api.testLlmConnectionSetup({ provider: 'pi', apiKey: key, baseUrl: url, model, piAuthProvider: one.as, customEndpoint: { api: one.way } })
    if (answer.success) return one
    problem ||= answer.error ?? ''
  }
  throw new Error(problem || `${url} does not answer.`)
}

/**
 * Saves a key as a connection, as the settings of the app do, and makes it the standard one when there was none. It is tried first: a key
 * with a typing mistake is told now, and not with the first message.
 */
export async function setUpProvider(api: EngineApi, { provider, key, address, isTried = true }: { provider?: Provider; key: string; address?: OwnAddress; isTried?: boolean }): Promise<string> {
  if (!provider && !address) throw new Error('A provider or an address is needed.')
  const isAnthropic = !address && provider!.id === 'anthropic'
  const way = address ? await tryAddress(api, address, key) : null
  if (!address && isTried) {
    const answer = await api.testLlmConnectionSetup(isAnthropic ? { provider: 'anthropic', apiKey: key } : { provider: 'pi', apiKey: key, piAuthProvider: provider!.id })
    if (!answer.success) throw new Error(answer.error ?? `${provider!.name} did not take the key.`)
  }
  const before = await api.listLlmConnectionsWithStatus()
  const names = new Set(before.map((one) => one.slug))
  // The same provider again with another key takes the place of the one that this program made
  const slug = address ? freeName('own-address', names) : slugOf(provider!)
  await api.saveLlmConnection({
    slug,
    name: address ? new URL(address.url).host : provider!.name,
    providerType: address ? 'pi_compat' : isAnthropic ? 'anthropic' : 'pi',
    authType: address ? (key ? 'api_key_with_endpoint' : 'none') : 'api_key',
    createdAt: Date.now(),
  })
  const answer = await api.setupLlmConnection({
    slug,
    ...(key ? { credential: key } : {}),
    ...(address ? { baseUrl: address.url, piAuthProvider: way!.as, customEndpoint: { api: way!.way }, defaultModel: address.model, models: [address.model] } : isAnthropic ? {} : { piAuthProvider: provider!.id }),
  })
  if (!answer.success) {
    if (!names.has(slug)) await api.deleteLlmConnection(slug).catch(() => {})
    throw new Error(answer.error ?? 'The key was not taken.')
  }
  if (!usable(before).length) await api.setDefaultLlmConnection(slug)
  return slug
}

function freeName(base: string, taken: Set<string>): string {
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}-${i}`
    if (!taken.has(name)) return name
  }
}
