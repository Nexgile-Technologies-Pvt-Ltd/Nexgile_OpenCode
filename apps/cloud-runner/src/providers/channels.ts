/**
 * The runner's provider channels (RUN-11): its overrides over core's connection and sign-in handlers, and
 * `cloud-workspace:get-provider-policy`.
 *
 * - The four channels that take an address (`settings:setupLlmConnection`, `settings:testLlmConnectionSetup`,
 *   `LLM_Connection:save`, `LLM_Connection:listProviderModels`) and `LLM_Connection:duplicate` run `setup-checks.ts`
 *   first; a refusal answers `{ success: false, error, reasonKey? }` before any request leaves the runner and stores
 *   nothing. Who may call them is RUN-10's table (the owner for all five, D11).
 * - Connection tests (`settings:testLlmConnectionSetup`, `LLM_Connection:test`) go through the
 *   `ConnectionTestLimiter` (2 at once per runner, 20 per person in 10 minutes).
 * - The sign-ins' start and complete channels answer `NOT_OFFERED_IN_CLOUD` with "This sign-in is not available in
 *   the cloud yet. Use an API key." while the sign-in is not offered (`signin-policy.ts`: off in
 *   `CLOUD_SIGNIN_POLICY`, or every one while OPS-16's `cloud.signin` is off). Cancel, status and sign-out stay, so a
 *   connection that holds tokens keeps working.
 * - A saved, duplicated or deleted connection sends `llm_connection.saved` or `llm_connection.deleted` (PLT-15 runner
 *   events, PLT-10's audit rows) with the person's `userId`, the slug, provider type, auth type and host: never a key,
 *   token, code or path.
 * - WEB-17's guard rules, before any of the above: a connection whose slug starts with `org-` is the organisation's
 *   (`org-ai-settings.ts`), so `LLM_Connection:save`, `LLM_Connection:delete` and `settings:setupLlmConnection` of
 *   such a slug, and `LLM_Connection:duplicate` of one or into one (the slug `uniqueProfileSlug` would give the new
 *   name), throw `FORBIDDEN_ROLE` "This connection is managed by your organisation."; while the organisation's policy
 *   has `allowWorkspaceConnections` off, a new connection (a save or setup of a slug the workspace does not have, a
 *   duplicate) throws `FORBIDDEN_ROLE` "Your organisation only allows its shared AI connections.". A connection the
 *   workspace already has can still be changed, tested and deleted.
 * - Log events (component `providers`): `provider.setup`, `provider.test`, `provider.endpoint_refused` and
 *   `provider.signin`; their metrics are counted where they are logged (`telemetry/metrics.ts`).
 */
import { randomUUID } from 'node:crypto'
import type { RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { getLlmConnection, getLlmConnections, uniqueProfileSlug } from '@nexgile/shared/config'
import { isOrgConnectionSlug } from '@nexgile/shared/config/org-ai-connections'
import { cloudEndpointHost } from '@nexgile/shared/config/cloud-endpoint-url'
import { getCatalogProvider } from '@nexgile/shared/config/provider-catalog'
import { API_KEY_PRESETS } from '@nexgile/shared/config/provider-presets'
import { providerInputOfSetup, type CloudProviderPolicy, type CloudSignInKind } from '@nexgile/shared/config/provider-availability'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { ChannelOverride } from '../channel-guard.ts'
import { isFeatureDisabled } from '../disabled-features.ts'
import { enqueueRunnerEvents, type RunnerEventEntry } from '../events-outbox.ts'
import { logEvent } from '../log.ts'
import { metricsRegistry } from '../telemetry/metrics.ts'
import type { EndpointCheckOptions } from './endpoint-check.ts'
import {
  addressFields,
  duplicateRefusal,
  listModelsRefusal,
  saveRefusal,
  setupRefusal,
  setupShapeOf,
  setupTestRefusal,
  type ProviderRefusal,
  type SetupCheckContext,
} from './setup-checks.ts'
import { enabledSignIns, isSignInOffered, SIGNIN_FEATURE, SIGNIN_NOT_OFFERED_MESSAGE } from './signin-policy.ts'
import { ConnectionTestLimiter, TOO_MANY_TESTS_MESSAGE } from './test-limiter.ts'
import { MANAGED_CONNECTION_MESSAGE, orgAiSettings, WORKSPACE_CONNECTIONS_OFF_MESSAGE } from './org-ai-settings.ts'

export interface ProviderChannelOptions {
  /** `NEXGILE_DEV_ENDPOINT_HOSTS` (config.ts). */
  devEndpointHosts?: readonly string[]
  /** Tests: the address check's DNS, allow-list and direct hosts. */
  endpoint?: Omit<EndpointCheckOptions, 'devHosts'>
  /** Where `llm_connection.*` events go (default: the events outbox). */
  emit?: (events: RunnerEventEntry[]) => void
  /** Tests: another limiter. */
  tests?: ConnectionTestLimiter
  /** Tests: the workspace's connections. */
  connections?: Pick<SetupCheckContext, 'connection' | 'connectionCount'>
  /** Tests: every connection's slug (default: the engine's). */
  connectionSlugs?: () => string[]
  /** Tests: whether the organisation lets the workspace add connections (default: `org-ai-settings.ts`'s applied policy). */
  allowWorkspaceConnections?: () => boolean
  now?: () => Date
}

/** A sign-in's start and complete channels, and the step each is. */
export const SIGNIN_CHANNELS: Readonly<Record<string, { kind: CloudSignInKind; step: 'start' | 'complete' }>> = {
  [RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH]: { kind: 'claude', step: 'start' },
  [RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE]: { kind: 'claude', step: 'complete' },
  [RPC_CHANNELS.chatgpt.START_OAUTH]: { kind: 'chatgpt', step: 'start' },
  [RPC_CHANNELS.chatgpt.COMPLETE_OAUTH]: { kind: 'chatgpt', step: 'complete' },
  [RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL]: { kind: 'chatgpt', step: 'complete' },
  [RPC_CHANNELS.copilot.START_OAUTH]: { kind: 'copilot', step: 'start' },
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})
const short = (value: unknown, max = 100): string | null => (typeof value === 'string' && value.length > 0 ? value.slice(0, max) : null)

/** What a refused call answers: the shape of the channel's own failures, plus the key WEB-06 words it with. */
function refusedAnswer(refusal: ProviderRefusal): { success: false; error: string; reasonKey?: string } {
  return { success: false, error: refusal.message, ...(refusal.reasonKey ? { reasonKey: refusal.reasonKey } : {}) }
}

/** The hosts of the sign-ins' Pi providers, which have no preset address. */
const SIGNIN_HOSTS: Readonly<Record<string, string>> = { 'openai-codex': 'chatgpt.com', 'github-copilot': 'api.githubcopilot.com' }

/**
 * The host a connection sends its requests to, for the audit row and the log: its address, Foundry's resource,
 * Bedrock's or Vertex AI's regional host, its catalog provider's or Pi preset's default, or Anthropic's.
 */
export function connectionHost(connection: Record<string, unknown> | null): string | null {
  if (!connection) return null
  for (const [, url] of addressFields(connection)) {
    const host = cloudEndpointHost(url)
    if (host) return host
  }
  const resource = record(connection.foundry).resource
  if (typeof resource === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(resource)) return `${resource.toLowerCase()}.services.ai.azure.com`
  const catalog = getCatalogProvider(typeof connection.providerPreset === 'string' ? connection.providerPreset : undefined)
  const vertex = record(connection.vertex)
  if (catalog?.id === 'vertex' || Object.keys(vertex).length > 0) {
    const region = typeof vertex.region === 'string' ? vertex.region.trim() : ''
    return /^[a-z]+-[a-z]+\d{1,2}$/.test(region) ? `${region}-aiplatform.googleapis.com` : 'aiplatform.googleapis.com'
  }
  if (catalog?.defaultBaseUrl) return cloudEndpointHost(catalog.defaultBaseUrl)
  const pi = typeof connection.piAuthProvider === 'string' ? connection.piAuthProvider : undefined
  if (pi === 'amazon-bedrock') {
    const region = connection.awsRegion ?? record(record(connection.providerOptions).bedrock).region
    return typeof region === 'string' && /^[a-z]{2}(?:-gov)?-[a-z]+-\d{1,2}$/.test(region.trim()) ? `bedrock-runtime.${region.trim()}.amazonaws.com` : null
  }
  if (pi && SIGNIN_HOSTS[pi]) return SIGNIN_HOSTS[pi]!
  if (pi) {
    const preset = API_KEY_PRESETS.find(p => p.key === pi)
    return preset?.url ? cloudEndpointHost(preset.url) : null
  }
  return connection.providerType === 'anthropic' ? 'api.anthropic.com' : null
}

/** The provider row's id of a request (`anthropic`, `openrouter`, `custom`, …), for the metric's label. */
function providerOf(input: Record<string, unknown>): string {
  const row = providerInputOfSetup(setupShapeOf(input, null))
  const named = row.catalogId ?? row.preset ?? 'unknown'
  // A saved connection (`LLM_Connection:save`) with no provider or address yet is only its type (a `pi` one before
  // its key is set up), not the Anthropic default the setup screen's shape falls back to
  if (named === 'anthropic' && typeof input.providerType === 'string' && !input.providerType.startsWith('anthropic')) return input.providerType.slice(0, 48)
  return named.slice(0, 48)
}

/** A sign-in failure as a code for logs and the metric (never the error's words, which may quote a code). */
export function signInFailureCode(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  if (/expired|start again/i.test(message)) return 'expired'
  if (/state/i.test(message)) return 'state_mismatch'
  if (/different client|another client/i.test(message)) return 'other_client'
  if (/cancel/i.test(message)) return 'cancelled'
  return 'failed'
}

/** The overrides `runnerOverrides` installs over core's handlers (`overrides.ts`). */
export function providerOverrides(options: ProviderChannelOptions = {}): Record<string, ChannelOverride> {
  const limiter = options.tests ?? new ConnectionTestLimiter(undefined, undefined, running => metricsRegistry()?.set('runner_connection_tests_running', undefined, running))
  const emit = options.emit ?? enqueueRunnerEvents
  const now = options.now ?? (() => new Date())
  const connections: Pick<SetupCheckContext, 'connection' | 'connectionCount'> = options.connections ?? {
    connection: slug => getLlmConnection(slug) as unknown as Record<string, unknown> | null,
    connectionCount: () => getLlmConnections().length,
  }
  const connectionSlugs = options.connectionSlugs ?? (() => getLlmConnections().map(c => c.slug))
  const allowWorkspaceConnections = options.allowWorkspaceConnections ?? (() => orgAiSettings()?.providerPolicy().allowWorkspaceConnections ?? true)
  const checks: SetupCheckContext = {
    ...connections,
    enabledSignIns: () => enabledSignIns(),
    endpoint: { ...(options.endpoint ?? {}), devHosts: options.devEndpointHosts ?? [] },
  }

  const refused = (ctx: RequestContext, channel: string, refusal: ProviderRefusal, input: Record<string, unknown>) => {
    if (refusal.host !== undefined) {
      logEvent('provider.endpoint_refused', { channel, host: refusal.host, reason: refusal.reason, field: refusal.field ?? null, sub: ctx.principal?.sub ?? null }, 'warn')
    }
    if (channel === RPC_CHANNELS.settings.SETUP_LLM_CONNECTION || channel === RPC_CHANNELS.llmConnections.SAVE || channel === RPC_CHANNELS.llmConnections.DUPLICATE) {
      logEvent('provider.setup', { channel, slug: short(input.slug), provider: providerOf(input), providerType: short(input.providerType, 40), authType: short(input.authType ?? input.bedrockAuthMethod, 40), host: refusal.host ?? null, result: 'refused', reason: refusal.reason, field: refusal.field ?? null }, 'warn')
    }
    return refusedAnswer(refusal)
  }

  /**
   * WEB-17: the organisation's connections and its policy, before the provider checks. `creates` is whether the call
   * would add a connection the workspace does not have.
   */
  const orgGuard = (ctx: RequestContext, channel: string, input: Record<string, unknown>, slugs: unknown[], creates: boolean) => {
    const managed = slugs.some(isOrgConnectionSlug)
    if (!managed && (!creates || allowWorkspaceConnections())) return
    const reason = managed ? 'org_managed' : 'org_policy'
    if (channel !== RPC_CHANNELS.llmConnections.DELETE) {
      logEvent('provider.setup', { channel, slug: short(input.slug), provider: providerOf(input), providerType: short(input.providerType, 40), authType: short(input.authType ?? input.bedrockAuthMethod, 40), host: null, result: 'refused', reason, field: null, sub: ctx.principal?.sub ?? null }, 'warn')
    }
    throw new CodedError('FORBIDDEN_ROLE', managed ? MANAGED_CONNECTION_MESSAGE : WORKSPACE_CONNECTIONS_OFF_MESSAGE)
  }
  const isNewSlug = (slug: unknown) => typeof slug !== 'string' || connections.connection(slug) === null

  const savedEvent = (ctx: RequestContext, slug: unknown, type: 'llm_connection.saved' | 'llm_connection.deleted', stored: Record<string, unknown> | null) => {
    if (typeof slug !== 'string' || !stored) return
    const host = connectionHost(stored)
    const data: Record<string, unknown> = {
      slug: slug.slice(0, 100),
      providerType: String(stored.providerType ?? 'unknown').slice(0, 40),
      authType: String(stored.authType ?? 'unknown').slice(0, 40),
      ...(host ? { host: host.slice(0, 253) } : {}),
    }
    const userId = ctx.principal?.sub
    try {
      emit([{ id: randomUUID(), type, at: now().toISOString(), ...(userId ? { userId: userId.slice(0, 200) } : {}), data }])
    } catch (error) {
      logEvent('runner.events_outbox', { result: 'enqueue_failed', type, error: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }, 'error')
    }
  }

  const setupLog = (channel: string, input: Record<string, unknown>, slug: unknown, result: unknown) => {
    const ok = record(result).success === true
    const stored = typeof slug === 'string' ? connections.connection(slug) : null
    logEvent('provider.setup', {
      channel,
      slug: short(slug),
      provider: providerOf({ ...(stored ?? {}), ...input }),
      providerType: short(stored?.providerType ?? input.providerType, 40),
      authType: short(stored?.authType ?? input.authType ?? input.bedrockAuthMethod, 40),
      host: connectionHost(stored ?? input),
      result: ok ? 'ok' : 'failed',
      reason: ok ? null : 'core',
    }, ok ? 'info' : 'warn')
    return { ok, stored }
  }

  /** Runs a connection test inside the limiter: refused without starting one when over it. */
  const limitedTest = async (ctx: RequestContext, channel: string, logged: { providerType: string | null; host: string | null }, run: () => Promise<unknown>) => {
    const started = limiter.tryStart(ctx.principal?.sub ?? `client:${ctx.clientId}`)
    if ('refused' in started) {
      logEvent('provider.test', { channel, ...logged, result: 'limited', limit: started.refused, seconds: 0 }, 'warn')
      return { success: false, error: TOO_MANY_TESTS_MESSAGE }
    }
    const at = Date.now()
    try {
      const result = await run()
      logEvent('provider.test', { channel, ...logged, result: record(result).success === true ? 'ok' : 'failed', seconds: Math.round((Date.now() - at) / 100) / 10 })
      return result
    } catch (error) {
      logEvent('provider.test', { channel, ...logged, result: 'error', seconds: Math.round((Date.now() - at) / 100) / 10 }, 'warn')
      throw error
    } finally {
      started.end()
    }
  }

  const out: Record<string, ChannelOverride> = {
    [RPC_CHANNELS.settings.SETUP_LLM_CONNECTION]: core => async (ctx, setup: unknown, ...rest: unknown[]) => {
      const input = record(setup)
      orgGuard(ctx, RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, input, [input.slug], isNewSlug(input.slug))
      const refusal = await setupRefusal(setup, checks)
      if (refusal) return refused(ctx, RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, refusal, input)
      const result = await core(ctx, setup, ...rest)
      const { ok, stored } = setupLog(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, input, input.slug, result)
      if (ok) savedEvent(ctx, input.slug, 'llm_connection.saved', stored)
      return result
    },
    [RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP]: core => async (ctx, params: unknown, ...rest: unknown[]) => {
      const input = record(params)
      const refusal = await setupTestRefusal(params, checks)
      if (refusal) {
        refused(ctx, RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP, refusal, input)
        logEvent('provider.test', { channel: RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP, providerType: providerOf(input), host: refusal.host ?? null, result: 'refused', reason: refusal.reason, seconds: 0 }, 'warn')
        return refusedAnswer(refusal)
      }
      return limitedTest(ctx, RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP, { providerType: providerOf(input), host: connectionHost(input) }, () => Promise.resolve(core(ctx, params, ...rest)))
    },
    [RPC_CHANNELS.llmConnections.TEST]: core => async (ctx, slug: unknown, ...rest: unknown[]) => {
      const stored = typeof slug === 'string' ? connections.connection(slug) : null
      return limitedTest(ctx, RPC_CHANNELS.llmConnections.TEST, { providerType: short(stored?.providerType, 40), host: connectionHost(stored) }, () => Promise.resolve(core(ctx, slug, ...rest)))
    },
    [RPC_CHANNELS.llmConnections.LIST_PROVIDER_MODELS]: core => async (ctx, params: unknown, ...rest: unknown[]) => {
      const refusal = await listModelsRefusal(params, checks)
      if (refusal) return refused(ctx, RPC_CHANNELS.llmConnections.LIST_PROVIDER_MODELS, refusal, record(params))
      return core(ctx, params, ...rest)
    },
    [RPC_CHANNELS.llmConnections.SAVE]: core => async (ctx, connection: unknown, ...rest: unknown[]) => {
      const input = record(connection)
      orgGuard(ctx, RPC_CHANNELS.llmConnections.SAVE, input, [input.slug], isNewSlug(input.slug))
      const refusal = await saveRefusal(connection, checks)
      if (refusal) return refused(ctx, RPC_CHANNELS.llmConnections.SAVE, refusal, input)
      const result = await core(ctx, connection, ...rest)
      const { ok, stored } = setupLog(RPC_CHANNELS.llmConnections.SAVE, input, input.slug, result)
      if (ok) savedEvent(ctx, input.slug, 'llm_connection.saved', stored)
      return result
    },
    [RPC_CHANNELS.llmConnections.DUPLICATE]: core => async (ctx, sourceSlug: unknown, name: unknown, ...rest: unknown[]) => {
      // The slug the copy would get (`duplicateLlmConnection`'s rule), so a name like "Org Acme" cannot make an org- one
      const newSlug = typeof name === 'string' ? uniqueProfileSlug(name.trim(), new Set(connectionSlugs())) : null
      orgGuard(ctx, RPC_CHANNELS.llmConnections.DUPLICATE, { ...(typeof sourceSlug === 'string' ? connections.connection(sourceSlug) ?? {} : {}), slug: newSlug }, [sourceSlug, newSlug], true)
      const refusal = duplicateRefusal(name, checks)
      if (refusal) return refused(ctx, RPC_CHANNELS.llmConnections.DUPLICATE, refusal, { ...(connections.connection(String(sourceSlug)) ?? {}), slug: null })
      const result = await core(ctx, sourceSlug, name, ...rest)
      const slug = record(result).slug
      if (record(result).success === true && typeof slug === 'string') savedEvent(ctx, slug, 'llm_connection.saved', connections.connection(slug))
      return result
    },
    [RPC_CHANNELS.llmConnections.DELETE]: core => async (ctx, slug: unknown, ...rest: unknown[]) => {
      orgGuard(ctx, RPC_CHANNELS.llmConnections.DELETE, { slug }, [slug], false)
      // Read before the delete, which removes it
      const stored = typeof slug === 'string' ? connections.connection(slug) : null
      const result = await core(ctx, slug, ...rest)
      if (record(result).success === true) savedEvent(ctx, slug, 'llm_connection.deleted', stored)
      return result
    },
  }

  for (const [channel, { kind, step }] of Object.entries(SIGNIN_CHANNELS)) {
    out[channel] = core => async (ctx, ...args: unknown[]) => {
      if (!isSignInOffered(kind)) {
        const reason = isFeatureDisabled(SIGNIN_FEATURE) ? 'switched_off' : 'not_offered'
        logEvent('provider.signin', { kind, step, result: 'refused', reason, sub: ctx.principal?.sub ?? null }, 'warn')
        throw new CodedError('NOT_OFFERED_IN_CLOUD', SIGNIN_NOT_OFFERED_MESSAGE)
      }
      try {
        const result = await core(ctx, ...args)
        const failed = record(result).success === false
        logEvent('provider.signin', { kind, step, result: failed ? 'failed' : 'ok', reason: failed ? signInFailureCode(record(result).error) : null })
        return result
      } catch (error) {
        logEvent('provider.signin', { kind, step, result: 'failed', reason: signInFailureCode(error) }, 'warn')
        throw error
      }
    }
  }
  return out
}

/**
 * `cloud-workspace:get-provider-policy`'s answer now: the sign-ins offered, and the organisation's part (WEB-17) as
 * applied (`org-ai-settings.ts`; without a platform: workspace connections allowed, none shared, version 0). Never a key.
 */
export function providerPolicy(): CloudProviderPolicy {
  const org = orgAiSettings()?.providerPolicy() ?? { allowWorkspaceConnections: true, orgConnectionSlugs: [], aiSettingsVersion: 0 }
  return { enabledSignIns: [...enabledSignIns()].sort(), allowWorkspaceConnections: org.allowWorkspaceConnections, orgConnectionSlugs: [...org.orgConnectionSlugs], aiSettingsVersion: org.aiSettingsVersion }
}

/** The runner's own channel (viewer): what WEB-06 reads at run time to show the provider setup. */
export function registerProviderPolicyHandler(server: RpcServer): void {
  server.handle(RPC_CHANNELS.cloudWorkspace.GET_PROVIDER_POLICY, () => providerPolicy())
}
