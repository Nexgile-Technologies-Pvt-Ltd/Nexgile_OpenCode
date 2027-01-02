/**
 * The organisation's AI settings in the workspace (WEB-17 step 4): its shared connections and its policies, fetched
 * from PLT-15's `GET /internal/v1/runner/ai-settings` (`RunnerAiSettingsResponse`) at start, before `/ready`, and again
 * whenever the heartbeat answer's `aiSettingsVersion` differs from the version applied.
 *
 * - **Connections.** Each listed `org-*` connection is added or replaced in the engine's config
 *   (`upsertManagedLlmConnection`, which `addLlmConnection` would add and `updateLlmConnection` could not clear a field
 *   of) as the setup screen would have saved it for its preset ({@link orgLlmConnection}), and its key stored with
 *   `setLlmApiKey` (RUN-04's protector encrypts it in `credentials.enc`) when it changed. An `org-*` connection no
 *   longer listed is removed with `removeManagedLlmConnection`, which also removes the only connection and awaits
 *   `deleteLlmCredentials`; never `deleteLlmProfile`, which hands a deleted profile's key to a profile sharing its
 *   sign-in. The organisation's default connection becomes the workspace's when the workspace has none of its own: no
 *   default, one that no longer exists, or an `org-` one (read before any change).
 * - **Policy.** `{ allowedModels, allowedMcpServers, defaultPermissionMode, allowBypassPermissions }` (the managed ones
 *   only) go to the policy file, mode 0600 (`/run/nexgile/managed-settings.json`, the runner's tmpfs, hidden from every
 *   sandbox and refused to the agents' file tools; `<config>/managed-settings.json` where `/run/nexgile` is not
 *   writable), which the engine reads through `NEXGILE_MANAGED_SETTINGS_FILE`; then `refreshManagedSettings()`, so `managedSettings:changed`
 *   reaches open tabs at once. `allowWorkspaceConnections` and the `org-` slugs answer RUN-11's
 *   `cloud-workspace:get-provider-policy` and drive the channel guard (`channels.ts`).
 * - **Kept.** What was applied (version and policy, never a key) is kept in `<config>/org-ai-settings.json`, so a
 *   restart writes the policy file again before anything else runs, even while platform-api cannot be reached.
 * - **Failures.** A fetch or apply that fails keeps what was applied and is tried again after 1 s, doubling up to
 *   60 s, until it succeeds; a runner that never applied any version sends `runner.warning`
 *   (`org_ai_settings_unavailable`) once and runs with no organisation connection.
 *
 * Log events: `org_ai_settings.apply` (`result`, `settings_version`, `connections`, `added`, `updated`, `removed`,
 * `keys`, the policy's managed keys; never a key or a model list) and `org_ai_settings.fetch` on a failure. Metrics:
 * `runner_org_ai_settings_apply_total{result}`, `runner_org_ai_settings_version`.
 */
import { randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AiModelDetails } from '@nexgile/platform-client'
import { AI_SETTINGS_ROUTE, RunnerAiSettingsResponse, type RunnerAiConnection, type RunnerAiPolicy } from '@nexgile/platform-client/internal'
import { enteredTokenPrices, type TokenPrices } from '@nexgile/shared/config/model-prices'
import { isOrgConnectionSlug } from '@nexgile/shared/config/org-ai-connections'
import { getCatalogProvider } from '@nexgile/shared/config/provider-catalog'
import { OPENAI_COMPAT_CUSTOM_URL_PRESETS, ORG_PRESETS } from '@nexgile/shared/config/provider-presets'
import type { LlmConnection } from '@nexgile/shared/config'
import { ANY_DICTATION_PLACE, type DictationPlace } from '@nexgile/shared/dictation'
import type { ModelDefinition } from '@nexgile/shared/config/models'
import type { CloudProviderPolicy } from '@nexgile/shared/config/provider-availability'
import { atomicWriteJson } from '../atomic-json.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { logEvent, registerSecretValue } from '../log.ts'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'
import { listPrices } from '../spending/prices.ts'

/** The policy file on the runner's tmpfs (RUN-01's `/run/nexgile`). */
export const POLICY_FILE = '/run/nexgile/managed-settings.json'
/** What was applied, beside the engine's config. */
export const APPLIED_STATE_FILE_NAME = 'org-ai-settings.json'
export const RETRY_FIRST_MS = 1_000
export const RETRY_MAX_MS = 60_000
/** A shared key that is refused sends the runner to the platform once in this time. */
export const KEY_REFUSED_GAP_MS = 5_000
const KEY_REFUSED_WAIT_MS = 5_000
export const UNAVAILABLE_WARNING = 'org_ai_settings_unavailable'
export const MANAGED_CONNECTION_MESSAGE = 'This connection is managed by your organisation.'
export const WORKSPACE_CONNECTIONS_OFF_MESSAGE = 'Your organisation only allows its shared AI connections.'

/** The policy file: `NEXGILE_MANAGED_SETTINGS_FILE`'s format, the managed keys only. */
export interface ManagedPolicyFile {
  allowedModels?: string[]
  allowedMcpServers?: string[]
  defaultPermissionMode?: string
  allowBypassPermissions?: false
}

/** What the runner keeps between starts (no key). */
export interface AppliedOrgAiSettings {
  version: number
  policy: RunnerAiPolicy
  slugs: string[]
}

/** The engine's connection store, as the runner uses it (the shared storage in the runner; a fake in tests). */
export interface OrgConnectionStore {
  list(): LlmConnection[]
  /** `upsertManagedLlmConnection`. */
  upsert(connection: LlmConnection): 'added' | 'updated'
  /** `removeManagedLlmConnection`. */
  remove(slug: string): Promise<boolean>
  getKey(slug: string): Promise<string | null>
  setKey(slug: string, key: string): Promise<void>
  getDefault(): string | null
  setDefault(slug: string): boolean
}

/** What the setup of a connection needs from the engine, besides the store (passed in by index.ts; tests pass their own). */
export interface OrgConnectionEngine {
  /** server-core's `resolveCatalogProviderSetup` (a catalog provider's routing, base URL, headers and models). */
  catalogSetup(input: { providerPreset: string; baseUrl?: string; credential: string; models: string[]; defaultModel?: string }): { ok: true; updates: Partial<LlmConnection> } | { ok: false; error: string } | null
  /** `getDefaultModelsForConnection` (Anthropic's models; a Pi provider's from the Pi catalog, when registered). */
  defaultModels(providerType: LlmConnection['providerType'], piAuthProvider?: string): Array<NonNullable<LlmConnection['models']>[number]>
  /** `defaultMidStreamBehavior`. */
  midStreamBehavior(providerType: LlmConnection['providerType']): LlmConnection['midStreamBehavior']
}

export interface OrgAiSettingsOptions {
  api: PlatformApi
  token: () => string
  store: OrgConnectionStore
  engine: OrgConnectionEngine
  /** The policy file (see {@link policyFilePath}). */
  policyFile: string
  /** Where the applied state is kept (`<config>/org-ai-settings.json`). */
  stateFile: string
  /** `refreshManagedSettings()` of `@nexgile/shared/managed-settings`. */
  refreshManagedSettings: () => void
  /** After each apply that changed something: the slugs added or changed, and those removed. */
  onApplied?: (change: { changed: string[]; removed: string[]; defaultChanged: boolean }) => void
  /** Where `runner.warning` goes (the events outbox). */
  emit?: (events: RunnerEventEntry[]) => void
  /** Multiplies the retry delays (`NEXGILE_RUNNER_TEST_TIME_SCALE`). */
  timeScale?: number
  setTimer?: (fn: () => void, ms: number) => { unref?: () => void } | number
  clearTimer?: (handle: unknown) => void
  now?: () => Date
}

export interface OrgAiSettings {
  /** The version applied, or null before any (none fetched, none kept). */
  readonly version: number | null
  /** RUN-11's policy answer's WEB-17 fields. */
  providerPolicy(): Pick<CloudProviderPolicy, 'allowWorkspaceConnections' | 'orgConnectionSlugs' | 'aiSettingsVersion'>
  /** EVR-3: where the organisation lets speech be turned into text. */
  dictationPlace(): DictationPlace
  /** WIS-6: whether chats may be looked back at. */
  allowsLookBack(): boolean
  /** Writes the policy file from what the last run applied (start, before the first fetch). */
  restore(): void
  /** Fetches and applies once; throws on a failure (what was applied stays). */
  refresh(): Promise<void>
  /**
   * A provider refused the key of a connection. Whoever replaced a shared one may have done so since the last heartbeat, so the settings are fetched
   * now, but not at each refusal: a key that nobody replaced fails every request. Nothing for a connection of the workspace's own.
   * Never throws, and waits 5 s at most.
   */
  keyRefused(slug: string): Promise<void>
  /** The first fetch at start: never throws; a failure is retried in the background. */
  start(): Promise<boolean>
  /** The heartbeat answer's `aiSettingsVersion` (absent: 0): fetches again when it differs from the applied one. */
  onHeartbeat(version: number | undefined): Promise<void>
  /** The retry delay now (0 when none is waiting), for tests and the log. */
  retryDelayMs(): number
  stop(): void
}

/** `/run/nexgile/managed-settings.json`, or the config folder's where `/run/nexgile` is not writable (a development runner). */
export function policyFilePath(configDir: string, canWrite: (dir: string) => boolean = writable): string {
  return canWrite('/run/nexgile') ? POLICY_FILE : join(configDir, 'managed-settings.json')
}

function writable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** The policy file's content: the managed keys of the answer's policy, none other. */
export function managedPolicyFile(policy: RunnerAiPolicy): ManagedPolicyFile {
  return {
    ...(policy.allowedModels ? { allowedModels: [...policy.allowedModels] } : {}),
    ...(policy.allowedMcpServers ? { allowedMcpServers: [...policy.allowedMcpServers] } : {}),
    ...(policy.defaultPermissionMode ? { defaultPermissionMode: policy.defaultPermissionMode } : {}),
    ...(policy.allowBypassPermissions === false ? { allowBypassPermissions: false } : {}),
  }
}

const PI_AUTH_PROVIDER_ALIASES: Readonly<Record<string, string>> = { 'minimax-global': 'minimax' }
const piModelId = (id: string) => (id.startsWith('pi/') ? id : `pi/${id}`)

/** What the engine takes a model of an unknown server for, when nothing says better (pi-agent-server's `buildCustomEndpointModelDef`). */
const UNKNOWN_CONTEXT_WINDOW = 131_072

/** A model of the organisation's own server, with what the organisation said about it. */
function withDetails(id: string, details: AiModelDetails | undefined): ModelDefinition | string {
  if (!details) return id
  const { contextWindow, maxOutputTokens, readsImages, inputPrice, outputPrice, cachedInputPrice } = details
  const pricing = enteredTokenPrices({ inputPrice, outputPrice, cachedInputPrice })
  return {
    id,
    name: id,
    shortName: id,
    description: '',
    provider: 'pi',
    contextWindow: contextWindow ?? UNKNOWN_CONTEXT_WINDOW,
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    ...(readsImages !== undefined ? { supportsImages: readsImages } : {}),
    // Without a price of its own, input from the server's cache costs what other input costs
    ...(pricing ? { pricing } : {}),
  }
}

/** What the organisation's contract with a provider says that its models cost, where that is not what the provider's list says (CTL-1). */
function contractPrices(entry: RunnerAiConnection, provider: string | undefined): Record<string, TokenPrices> | undefined {
  const prices = Object.entries(entry.modelDetails ?? {}).flatMap(([model, details]) => {
    const price = enteredTokenPrices(details, provider ? listPrices(provider, model) : undefined)
    return price ? [[model.replace(/^pi\//, ''), price] as const] : []
  })
  return prices.length > 0 ? Object.fromEntries(prices) : undefined
}

/**
 * A shared connection as the engine keeps it, the way the setup screen saves its preset (server-core's
 * `SETUP_LLM_CONNECTION`): a custom address or Manifest / OpenCode Go / Cohere as `pi_compat` with its protocol, a catalog
 * provider through the catalog's own routing, Anthropic at its own address as `anthropic`, every other preset as its
 * Pi provider with `pi/` model ids. Listed models are the organisation's choice (`userDefined3Tier`); a Pi provider
 * without listed models follows the provider's list (`automaticallySyncedFromProvider`). Throws when the preset
 * cannot be set up (platform-api's rules refuse those first).
 */
export function orgLlmConnection(entry: RunnerAiConnection, engine: OrgConnectionEngine, createdAt = Date.now()): LlmConnection {
  const connection = connectionOf(entry, engine, createdAt)
  // The models of their own server carry their prices themselves (`withDetails`)
  const modelPrices = connection.customEndpoint ? undefined : contractPrices(entry, connection.providerType === 'anthropic' ? 'anthropic' : connection.piAuthProvider)
  return modelPrices ? { ...connection, modelPrices } : connection
}

function connectionOf(entry: RunnerAiConnection, engine: OrgConnectionEngine, createdAt: number): LlmConnection {
  const listed = [...new Set(entry.models)]
  const chosenDefault = entry.defaultModel && (listed.length === 0 || listed.includes(entry.defaultModel)) ? entry.defaultModel : listed[0]
  const base = { slug: entry.slug, name: entry.name, createdAt }
  const withMid = (connection: LlmConnection): LlmConnection => ({ ...connection, midStreamBehavior: engine.midStreamBehavior(connection.providerType) })

  const branded = OPENAI_COMPAT_CUSTOM_URL_PRESETS.has(entry.presetId)
  const customAddress = entry.presetId === 'custom' || branded || (entry.presetId === 'anthropic' && !!entry.baseUrl)
  if (customAddress) {
    const baseUrl = entry.baseUrl ?? ORG_PRESETS.find(p => p.key === entry.presetId)?.url
    if (!baseUrl) throw new Error(`${entry.presetId} needs a base URL`)
    if (!chosenDefault) throw new Error(`${entry.presetId} needs a model`)
    const api = !branded && (entry.providerType === 'anthropic' || entry.presetId === 'anthropic') ? 'anthropic-messages' as const : 'openai-completions' as const
    return withMid({
      ...base,
      providerType: 'pi_compat',
      authType: 'api_key_with_endpoint',
      piAuthProvider: api === 'anthropic-messages' ? 'anthropic' : 'openai',
      baseUrl,
      customEndpoint: { api },
      models: listed.map(model => withDetails(model, entry.modelDetails?.[model])),
      defaultModel: chosenDefault,
      modelSelectionMode: 'userDefined3Tier',
    })
  }

  if (getCatalogProvider(entry.presetId)) {
    const setup = engine.catalogSetup({ providerPreset: entry.presetId, ...(entry.baseUrl ? { baseUrl: entry.baseUrl } : {}), credential: 'set', models: listed, ...(chosenDefault ? { defaultModel: chosenDefault } : {}) })
    if (!setup) throw new Error(`${entry.presetId} is not a catalog provider`)
    if (!setup.ok) throw new Error(setup.error)
    const updates = Object.fromEntries(Object.entries(setup.updates).filter(([, value]) => value !== undefined)) as Partial<LlmConnection>
    const connection = { ...base, ...updates, name: entry.name } as LlmConnection
    if (connection.providerType === 'pi') {
      connection.models = (connection.models ?? []).map(m => (typeof m === 'string' ? piModelId(m) : { ...m, id: piModelId(m.id) }))
      if (connection.defaultModel) connection.defaultModel = piModelId(connection.defaultModel)
    }
    return withMid(connection)
  }

  if (entry.presetId === 'anthropic') {
    const models = listed.length > 0 ? listed : engine.defaultModels('anthropic')
    const first = models[0]
    return withMid({
      ...base,
      providerType: 'anthropic',
      authType: 'api_key',
      models,
      defaultModel: chosenDefault ?? (typeof first === 'string' ? first : first?.id),
      ...(listed.length > 0 ? { modelSelectionMode: 'userDefined3Tier' as const } : {}),
    })
  }

  const piAuthProvider = PI_AUTH_PROVIDER_ALIASES[entry.presetId] ?? entry.presetId
  if (listed.length > 0) {
    return withMid({
      ...base,
      providerType: 'pi',
      authType: 'api_key',
      piAuthProvider,
      ...(entry.baseUrl ? { baseUrl: entry.baseUrl } : {}),
      models: listed.map(piModelId),
      defaultModel: piModelId(chosenDefault!),
      modelSelectionMode: 'userDefined3Tier',
    })
  }
  const models = engine.defaultModels('pi', piAuthProvider)
  const first = models[0]
  return withMid({
    ...base,
    providerType: 'pi',
    authType: 'api_key',
    piAuthProvider,
    ...(entry.baseUrl ? { baseUrl: entry.baseUrl } : {}),
    models,
    ...(first ? { defaultModel: typeof first === 'string' ? first : first.id } : {}),
    modelSelectionMode: 'automaticallySyncedFromProvider',
  })
}

/** The fields the organisation decides; anything else on the stored connection (its last use, refreshed models of an
 *  automatically synced one) is the workspace's. */
function sameAsStored(stored: LlmConnection, next: LlmConnection): boolean {
  const pick = (c: LlmConnection) => JSON.stringify([
    c.name, c.providerType, c.authType, c.piAuthProvider ?? null, c.baseUrl ?? null, c.customEndpoint ?? null, c.providerPreset ?? null,
    c.modelSelectionMode === 'automaticallySyncedFromProvider' ? null : (c.models ?? []), c.defaultModel && c.modelSelectionMode !== 'automaticallySyncedFromProvider' ? c.defaultModel : null,
    c.modelSelectionMode ?? null, c.credentialsFrom ?? null, c.modelPrices ?? null,
  ])
  return pick(stored) === pick(next)
}

function readApplied(file: string): AppliedOrgAiSettings | null {
  try {
    if (!existsSync(file)) return null
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<AppliedOrgAiSettings>
    if (typeof raw.version !== 'number' || !raw.policy || typeof raw.policy !== 'object' || !Array.isArray(raw.slugs)) return null
    return { version: raw.version, policy: raw.policy as RunnerAiPolicy, slugs: raw.slugs.filter(isOrgConnectionSlug) }
  } catch {
    return null
  }
}

export function createOrgAiSettings(opts: OrgAiSettingsOptions): OrgAiSettings {
  const scale = opts.timeScale ?? 1
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const clearTimer = opts.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  const now = opts.now ?? (() => new Date())
  let applied: AppliedOrgAiSettings | null = null
  let running: Promise<void> | null = null
  let retryTimer: unknown = null
  let nextDelay = 0
  let warned = false
  let stopped = false
  let askedForKeyAt = -Infinity

  const writePolicy = (policy: RunnerAiPolicy) => {
    atomicWriteJson(opts.policyFile, managedPolicyFile(policy))
    opts.refreshManagedSettings()
  }

  const managedKeys = (policy: RunnerAiPolicy) => Object.keys(managedPolicyFile(policy)).sort()

  const apply = async (answer: RunnerAiSettingsResponse) => {
    for (const connection of answer.connections) registerSecretValue(connection.apiKey)
    const wanted = new Map(answer.connections.map(c => [c.slug, c]))
    // Whether the workspace chose a default of its own, before a removal moves the default elsewhere
    const defaultBefore = opts.store.getDefault()
    const ownDefault = defaultBefore !== null && !isOrgConnectionSlug(defaultBefore) && opts.store.list().some(c => c.slug === defaultBefore)
    // The policy first: a narrower model list is in force before a new connection can be used
    writePolicy(answer.policy)

    const removed: string[] = []
    for (const stored of opts.store.list()) {
      if (isOrgConnectionSlug(stored.slug) && !wanted.has(stored.slug)) {
        await opts.store.remove(stored.slug)
        removed.push(stored.slug)
      }
    }
    const changed: string[] = []
    let added = 0
    let keys = 0
    for (const entry of answer.connections) {
      const stored = opts.store.list().find(c => c.slug === entry.slug) ?? null
      const next = orgLlmConnection(entry, opts.engine, stored?.createdAt ?? now().getTime())
      if (!stored) {
        opts.store.upsert(next)
        added++
        changed.push(entry.slug)
      } else if (!sameAsStored(stored, next)) {
        // An automatically synced connection keeps the models the provider gave it until the next refresh
        const keep = next.modelSelectionMode === 'automaticallySyncedFromProvider' && stored.modelSelectionMode === 'automaticallySyncedFromProvider'
        opts.store.upsert(keep ? { ...next, models: stored.models, defaultModel: stored.defaultModel } : next)
        changed.push(entry.slug)
      }
      if (await opts.store.getKey(entry.slug) !== entry.apiKey) {
        await opts.store.setKey(entry.slug, entry.apiKey)
        keys++
        if (!changed.includes(entry.slug)) changed.push(entry.slug)
      }
    }

    // The organisation's default where the workspace has none of its own
    let defaultChanged = false
    const orgDefault = answer.policy.defaultConnectionSlug
    if (orgDefault && wanted.has(orgDefault) && !ownDefault && opts.store.getDefault() !== orgDefault) {
      defaultChanged = opts.store.setDefault(orgDefault)
    }

    const previous = applied?.version ?? null
    applied = { version: answer.version, policy: answer.policy, slugs: [...wanted.keys()].sort() }
    atomicWriteJson(opts.stateFile, applied)
    logEvent('org_ai_settings.apply', {
      result: 'ok',
      settings_version: answer.version,
      previous,
      connections: answer.connections.length,
      added,
      updated: changed.length - added,
      removed: removed.length,
      keys,
      defaultChanged,
      managed: managedKeys(answer.policy),
      allowWorkspaceConnections: answer.policy.allowWorkspaceConnections,
    })
    if (changed.length > 0 || removed.length > 0 || defaultChanged) opts.onApplied?.({ changed, removed, defaultChanged })
  }

  const fetchAndApply = async () => {
    let answer: RunnerAiSettingsResponse
    try {
      answer = await opts.api.call({ method: 'GET', route: AI_SETTINGS_ROUTE, token: opts.token(), schema: RunnerAiSettingsResponse })
    } catch (error) {
      logEvent('org_ai_settings.fetch', { result: 'failed', status: error instanceof PlatformApiError ? error.status : null, code: error instanceof PlatformApiError ? error.code : null, settings_version: applied?.version ?? null }, 'warn')
      throw error
    }
    try {
      await apply(answer)
    } catch (error) {
      logEvent('org_ai_settings.apply', { result: 'failed', settings_version: answer.version, previous: applied?.version ?? null, error: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }, 'error')
      throw error
    }
  }

  const scheduleRetry = () => {
    if (stopped || retryTimer !== null) return
    nextDelay = nextDelay === 0 ? RETRY_FIRST_MS : Math.min(RETRY_MAX_MS, nextDelay * 2)
    const handle = setTimer(() => {
      retryTimer = null
      // A failure was logged and schedules the next try: nothing to hand on
      run().catch(() => {})
    }, Math.max(1, Math.round(nextDelay * scale)))
    if (typeof handle === 'object' && handle && 'unref' in handle) handle.unref?.()
    retryTimer = handle
  }

  const warnOnce = () => {
    if (warned || applied !== null) return
    warned = true
    try {
      opts.emit?.([{ id: randomUUID(), type: 'runner.warning', at: now().toISOString(), data: { code: UNAVAILABLE_WARNING } }])
    } catch (error) {
      logEvent('runner.events_outbox', { result: 'enqueue_failed', type: 'runner.warning', error: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }, 'error')
    }
  }

  /** One fetch at a time; a failure keeps what was applied and schedules the next try. */
  const run = (): Promise<void> => {
    if (running) return running
    running = (async () => {
      try {
        await fetchAndApply()
        nextDelay = 0
        if (retryTimer !== null) {
          clearTimer(retryTimer)
          retryTimer = null
        }
      } catch (error) {
        warnOnce()
        scheduleRetry()
        throw error
      } finally {
        running = null
      }
    })()
    return running
  }

  return {
    get version() { return applied?.version ?? null },
    providerPolicy: () => ({
      allowWorkspaceConnections: applied?.policy.allowWorkspaceConnections ?? true,
      orgConnectionSlugs: opts.store.list().map(c => c.slug).filter(isOrgConnectionSlug).sort(),
      aiSettingsVersion: applied?.version ?? 0,
    }),
    dictationPlace: () => applied?.policy.dictation ?? ANY_DICTATION_PLACE,
    allowsLookBack: () => applied?.policy.allowLookBack !== false,
    restore() {
      const kept = readApplied(opts.stateFile)
      if (kept) {
        applied = kept
        writePolicy(kept.policy)
        logEvent('org_ai_settings.restore', { settings_version: kept.version, managed: managedKeys(kept.policy), connections: kept.slugs.length })
      } else {
        // Nothing managed until the organisation's answer: an empty policy file, never one left by another run
        atomicWriteJson(opts.policyFile, {})
        opts.refreshManagedSettings()
      }
    },
    refresh: run,
    async keyRefused(slug) {
      if (!isOrgConnectionSlug(slug)) return
      const at = now().getTime()
      if (running === null) {
        if (stopped || retryTimer !== null || at - askedForKeyAt < KEY_REFUSED_GAP_MS * scale) return
        askedForKeyAt = at
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([run().catch(() => {}), new Promise<void>(done => { timer = setTimeout(done, KEY_REFUSED_WAIT_MS) })])
      clearTimeout(timer)
    },
    async start() {
      try {
        await run()
        return true
      } catch {
        return false
      }
    },
    async onHeartbeat(version) {
      const wanted = version ?? 0
      if (applied !== null && applied.version === wanted) return
      // A retry is already waiting: it fetches the newest version when it runs
      if (retryTimer !== null) return
      await run().catch(() => {})
    },
    retryDelayMs: () => (retryTimer === null ? 0 : nextDelay),
    stop() {
      stopped = true
      if (retryTimer !== null) clearTimer(retryTimer)
      retryTimer = null
    },
  }
}

/** The process's settings (index.ts sets them in platform mode); `channels.ts` reads them. */
let current: OrgAiSettings | null = null

export function setOrgAiSettings(settings: OrgAiSettings | null): void {
  current = settings
}

export function orgAiSettings(): OrgAiSettings | null {
  return current
}
