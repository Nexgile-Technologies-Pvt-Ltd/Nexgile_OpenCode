/**
 * ACC-5 (#636): Nexgile's own model for the Specs agent (docs/adr/0018-hosted-default-model.md, docs/cloud/organisation-ai.md
 * "Nexgile's model").
 *
 * - **Offered** to an organisation when the platform has a key (`PLATFORM_HOSTED_MODEL_API_KEY`, config.ts
 *   `hostedModel`) and the rollout flag `specs.hosted_model` is on for it (off by default: the owner turns it on once
 *   prices exist). While it is not offered nothing about it is read, shown or handed out.
 * - **Enabled** unless an owner turned it off (`org_ai_policies.hosted_model_enabled`, Settings > AI).
 * - **In use** when offered, enabled, the AI policy names no default shared connection (or one that is gone), and its
 *   allowed models (when it manages them) let at least one of the platform's models through: the organisation's own
 *   default connection always wins, and its allow-list holds for Nexgile's model too (the runner gets only the models
 *   it allows). ACC-2's readiness is then ready on it, the dispatcher and Ask
 *   the agent name it in their runner requests (`llmConnection: org-platform-default`), and PLT-15's `ai-settings`
 *   answer for the organisation's Specs agent workspaces (`workspaces.kind = 'specs_agent'`, never another) carries it
 *   with the key. The runner's key proxy keeps the key out of the agent processes (RUN-20), and the runner meters its
 *   turns as `connectionKind: platform` (PLT-11).
 * - **Running agent workspaces learn of a change** at their next heartbeat: `syncHostedDelivery` compares what the
 *   organisation's agent workspaces were last told (`org_ai_settings.hosted_delivered`: null, or a fingerprint of the
 *   settings that never holds the key) with now, and raises the AI settings version when they differ (the flag turned on
 *   or off, the owner's switch, a new key or other models), so the runner fetches its settings again.
 *
 * The key leaves this module only inside `hostedRunnerConnection`, for PLT-15's answer to a runner: never in an answer
 * to a person, a log line or an audit row.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { filterAllowedModels } from '@nexgile/shared/managed-settings/match'
import type { AiHostedModel } from '@nexgile/platform-client'
import { HOSTED_RUNNER_CONNECTION_SLUG, type RunnerAiConnection } from '@nexgile/platform-client/internal'
import type { HostedModelConfig } from '../../config.ts'

/** The rollout flag that offers the hosted model to an organisation (default off, ADR 0018). */
export const HOSTED_MODEL_FLAG = 'specs.hosted_model'
/** The connection's slug in a Specs agent workspace. */
export const HOSTED_RUNNER_SLUG = HOSTED_RUNNER_CONNECTION_SLUG
/** The connection's name in the workspace (what the runner's own messages call it). */
export const HOSTED_CONNECTION_NAME = "Nexgile's model"

/** What decides whether the platform offers its model to an organisation. */
export interface HostedModelGate {
  config: HostedModelConfig | null
  /** `specs.hosted_model` for the organisation. */
  flagOn(orgId: string): boolean
}

export interface HostedModelState {
  offered: boolean
  enabled: boolean
  inUse: boolean
  /** The platform's models the organisation's allowed models let through (all of them while it manages none). */
  models: string[]
}

const NOT_OFFERED: HostedModelState = { offered: false, enabled: false, inUse: false, models: [] }

/** The gate from the app's settings and flags. */
export function hostedModelGate(deps: { config: { hostedModel: HostedModelConfig | null }; flags: { isEnabled(key: typeof HOSTED_MODEL_FLAG, ctx: { orgId: string }): boolean } }): HostedModelGate {
  return { config: deps.config.hostedModel, flagOn: (orgId) => deps.flags.isEnabled(HOSTED_MODEL_FLAG, { orgId }) }
}

/** Whether the platform offers its model to the organisation (a key and the flag); no database read. */
export function hostedModelOffered(gate: HostedModelGate | null | undefined, orgId: string): gate is HostedModelGate & { config: HostedModelConfig } {
  return !!gate?.config && gate.flagOn(orgId)
}

/**
 * The organisation's state, in its transaction: offered, enabled by its owners, and in use (it uses AI, and has no default shared
 * connection). Nothing is read while it is not offered.
 */
export async function hostedModelState(tx: OrgTx, gate: HostedModelGate | null | undefined): Promise<HostedModelState> {
  if (!hostedModelOffered(gate, tx.orgId)) return NOT_OFFERED
  const rows = await tx.named('ai_settings.hosted_state')<{ enabled: boolean; usesAi: boolean; hasDefault: boolean; allowedModels: string[] | null }>`
    select p.hosted_model_enabled as enabled, p.uses_ai as "usesAi", p.allowed_models as "allowedModels",
      (p.default_connection_slug is not null and exists (
        select 1 from org_ai_connections c where c.org_id = p.org_id and c.slug = p.default_connection_slug)) as "hasDefault"
    from org_ai_policies p where p.org_id = ${tx.orgId}`
  const enabled = rows[0]?.enabled ?? true
  const hasDefault = rows[0]?.hasDefault ?? false
  const models = filterAllowedModels({ allowedModels: rows[0]?.allowedModels ?? undefined }, gate.config.models)
  return { offered: true, enabled, inUse: enabled && (rows[0]?.usesAi ?? true) && !hasDefault && models.length > 0, models }
}

/** What Settings > AI shows (no key, no address). */
export function hostedModelAnswer(state: HostedModelState, gate: HostedModelGate | null | undefined, canChange: boolean): AiHostedModel {
  const config = state.offered ? (gate?.config ?? null) : null
  return {
    offered: state.offered,
    enabled: state.offered && state.enabled,
    inUse: state.inUse,
    modelsAllowed: !config || state.models.length > 0,
    canChange: state.offered && canChange,
    provider: 'anthropic',
    models: config ? [...state.models] : [],
    dailyCostUsd: config ? config.dailyCostUsd : 0,
  }
}

/**
 * The connection PLT-15's answer carries for a Specs agent workspace: Anthropic's API with the platform's key and the
 * models the organisation allows (`state.models`, the first the default); in development and tests with `fakeUrl`, the
 * fake model as an OpenAI-compatible address (so no test calls the provider).
 */
export function hostedRunnerConnection(config: HostedModelConfig, allowed: readonly string[]): RunnerAiConnection {
  const models = [...allowed]
  const base = { slug: HOSTED_RUNNER_SLUG, name: HOSTED_CONNECTION_NAME, models, ...(models[0] ? { defaultModel: models[0] } : {}), apiKey: config.apiKey }
  return config.fakeUrl
    ? { ...base, providerType: 'pi_compat', presetId: 'custom', baseUrl: config.fakeUrl }
    : { ...base, providerType: 'anthropic', presetId: 'anthropic' }
}

/**
 * A fingerprint of what the runners get (22 characters of a SHA-256 over a label, the key, the address and the
 * models they get): it changes with any of them and cannot give the key back.
 */
export function hostedFingerprint(config: HostedModelConfig, models: readonly string[]): string {
  return createHash('sha256')
    .update(`nexgile-hosted-model-v1\n${config.apiKey}\n${config.fakeUrl ?? ''}\n${models.join(',')}`)
    .digest('base64url')
    .slice(0, 22)
}

/**
 * The heartbeat of a Specs agent workspace: when what its organisation's agent workspaces were last told differs from
 * now, `org_ai_settings.version` rises (and `hosted_delivered` records the new state) before the heartbeat reads it,
 * so the runner fetches its AI settings again. One statement, which changes no row while nothing changed.
 */
export async function syncHostedDelivery(tx: OrgTx, gate: HostedModelGate | null | undefined, now: Date): Promise<void> {
  const state = await hostedModelState(tx, gate)
  const want = state.inUse && gate?.config ? hostedFingerprint(gate.config, state.models) : null
  if (want === null) {
    await tx.named('ai_settings.hosted_delivered_clear')`
      update org_ai_settings set hosted_delivered = null, version = version + 1, updated_at = ${now}
      where org_id = ${tx.orgId} and hosted_delivered is not null`
    return
  }
  await tx.named('ai_settings.hosted_delivered_set')`
    insert into org_ai_settings (org_id, version, updated_at, hosted_delivered) values (${tx.orgId}, 1, ${now}, ${want})
    on conflict (org_id) do update set version = org_ai_settings.version + 1, updated_at = excluded.updated_at, hosted_delivered = excluded.hosted_delivered
    where org_ai_settings.hosted_delivered is distinct from excluded.hosted_delivered`
}

/** Whether a workspace is a Specs agent workspace (the only kind the hosted model reaches). */
export async function isSpecsAgentWorkspace(tx: OrgTx, workspaceId: string): Promise<boolean> {
  const rows = await tx.named('ai_settings.workspace_kind')<{ kind: string }>`select kind from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
  return rows[0]?.kind === 'specs_agent'
}
