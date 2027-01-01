/**
 * WEB-17's organisation AI settings (docs/cloud/organisation-ai.md): shared AI connections and the policies of the
 * organisation's cloud workspaces, over migration 0043.
 *
 * - Every write runs in the binder's organisation transaction, takes the organisation's AI settings lock (so the
 *   50-connection limit, the slug rule and the versions hold), raises `org_ai_settings.version` (the heartbeat's
 *   `aiSettingsVersion`) and writes its audit row in the same transaction.
 * - A connection's key is encrypted with PLT-09's `encryptForOrg` (label `org-ai-connection`, the row id as the value's
 *   id) and stored packed (`packEncrypted`); only `forRunner` decrypts it, for one answer. `key_last4` is what owners
 *   and admins see; no answer and no audit row carries the key.
 * - `PATCH` and `PUT ai-policy` compare `expectedVersion` with the row's version first: another answers 409
 *   `conflict` with `{ reason: 'version_conflict', currentVersion }` and changes nothing.
 * - Deleting the connection the policy names as its default clears that default (and raises the policy's version).
 * - The first connection, when it reaches every workspace, becomes the default by itself: without one no agent of Specs could answer,
 *   although somebody has just connected a model. Nobody has looked at the policies by that (`updatedAt` stays null).
 * - The last error a workspace reported for a connection (`lastError`, errors.ts) is shown to owners and admins. A new
 *   key, or a change of the provider, address or models, clears it and sets `errors_from_version` to the new version,
 *   so a report from a runner still on the settings before does not count.
 */
import type { OrgTx } from '@nexgile/db'
import {
  AI_CONNECTION_ERROR_CODES,
  AI_CONNECTIONS_PER_ORG,
  HOSTED_CONNECTION_SLUG,
  MODEL_KINDS,
  MODEL_WORD_OF_KIND,
  MODEL_WORDS,
  ORG_CONNECTION_SLUG_PREFIX,
  type AiConnection,
  type AiHostedModel,
  type AiModelDetails,
  type AiConnectionErrorCode,
  type AiPermissionMode,
  type AiPolicy,
  type AiProviderType,
  type AiWorkspaceScope,
  type CreateAiConnectionBody,
  type OrgDictation,
  type OrgModelWords,
  type PutAiPolicyBody,
  type PutOrgDictationBody,
  type OrgTalk,
  type PutOrgTalkBody,
  type PutOrgModelWordsBody,
  type UpdateAiConnectionBody,
  type ValidationIssue,
} from '@nexgile/platform-client'
import { ORG_MAKER_PRESETS } from '@nexgile/shared/config/provider-presets'
import type { RunnerAiConnection, RunnerAiPolicy, RunnerAiSettingsResponse } from '@nexgile/platform-client/internal'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import type { NexgileEnv } from '../../config.ts'
import { AI_FLAG } from '../../flags/flags.ts'
import { FLAGS_CHANNEL } from '../../flags/store.ts'
import { ApiError } from '../../http/errors.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { bytes } from '../keys/crypto.ts'
import type { KeyServices } from '../keys/index.ts'
import { textArray } from '../oauth/clients.ts'
import { dictationConnections, dictationPlaceOf, getDictation } from '../dictation/place.ts'
import { hostedModelAnswer, hostedModelState, hostedRunnerConnection, isSpecsAgentWorkspace, type HostedModelGate } from './hosted-model.ts'
import { chosenWords, gone, isSame, offerOf, standing, suggestWords } from './model-words.ts'
import { getTalk, talkChoiceOf, talkVoices } from '../../cowork/talk/place.ts'
import { connectionIssues, last4, modelDetailsFor, refuseIssues, scopeIssues, uniqueList } from './validate.ts'

/** PLT-09's label of a connection key (associated data `org-ai-connection:<orgId>:<connectionId>:<keyVersion>`). */
export const AI_KEY_LABEL = 'org-ai-connection'

export interface AiSettingsActor {
  userId: string
  requestId: string
  ip: string
  userAgent: string | null
}

export interface AiSettingsServiceOptions {
  keys: Pick<KeyServices, 'encryptForOrg' | 'decryptForOrg'>
  audit: AuditSink
  now: () => number
  env: NexgileEnv
  /** At most this many connections an organisation (default `AI_CONNECTIONS_PER_ORG`; tests lower it). */
  connectionsPerOrg?: number
  /** Whether the organisation may choose the makers that only the switch `studio.gaps.mdl` offers (`ORG_MAKER_PRESETS`, BLD-1); absent: never. One that is there stays. */
  offersMakers?: (orgId: string) => boolean
  /** ACC-5: Nexgile's own model (hosted-model.ts); absent: never offered. */
  hostedModel?: HostedModelGate
}

interface ConnectionRow {
  id: string
  slug: string
  name: string
  provider_type: AiProviderType
  preset_id: string
  base_url: string | null
  models: string[]
  default_model: string | null
  model_details: Record<string, AiModelDetails>
  key_last4: string
  workspace_scope: AiWorkspaceScope
  version: number
  created_at: Date
  updated_at: Date
  last_error_code: string | null
  last_error_at: Date | null
  last_error_workspace_id: string | null
}

interface PolicyRow {
  allowed_models: string[] | null
  allowed_mcp_servers: string[] | null
  default_permission_mode: AiPermissionMode | null
  allow_bypass_permissions: boolean
  allow_workspace_connections: boolean
  allow_look_back: boolean
  default_connection_slug: string | null
  uses_ai: boolean
  version: number
  updated_by: string | null
  updated_at: Date
}

const iso = (d: Date) => new Date(d).toISOString()

const ERROR_CODES: ReadonlySet<string> = new Set(AI_CONNECTION_ERROR_CODES)

/** Workspace id → its name, for the workspaces that reported the last errors. */
type WorkspaceNames = ReadonlyMap<string, string>

function lastErrorOf(r: ConnectionRow, names: WorkspaceNames): AiConnection['lastError'] {
  if (!r.last_error_code || !r.last_error_at || !ERROR_CODES.has(r.last_error_code)) return null
  const workspaceId = r.last_error_workspace_id
  return { code: r.last_error_code as AiConnectionErrorCode, at: iso(r.last_error_at), workspaceId, workspaceName: workspaceId ? (names.get(workspaceId) ?? null) : null }
}

function connectionOf(r: ConnectionRow, workspaceIds: string[], showKey: boolean, names: WorkspaceNames = new Map()): AiConnection {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    providerType: r.provider_type,
    presetId: r.preset_id,
    baseUrl: r.base_url,
    models: Array.isArray(r.models) ? r.models : [],
    defaultModel: r.default_model,
    modelDetails: r.model_details ?? {},
    keyLast4: showKey ? r.key_last4 : null,
    workspaceScope: r.workspace_scope,
    workspaceIds: r.workspace_scope === 'selected' ? workspaceIds : [],
    version: Number(r.version),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    lastError: showKey ? lastErrorOf(r, names) : null,
  }
}

/** The policy, and beside it whether the organisation uses AI at all. */
export type OrgAiPolicy = AiPolicy & { usesAi: boolean }

function policyOf(r: PolicyRow | undefined): OrgAiPolicy {
  if (!r) return { allowedModels: null, allowedMcpServers: null, defaultPermissionMode: null, allowBypassPermissions: true, allowWorkspaceConnections: true, allowLookBack: true, defaultConnectionSlug: null, usesAi: true, version: 0, updatedAt: null }
  return {
    allowedModels: r.allowed_models,
    allowedMcpServers: r.allowed_mcp_servers,
    defaultPermissionMode: r.default_permission_mode,
    allowBypassPermissions: r.allow_bypass_permissions,
    allowWorkspaceConnections: r.allow_workspace_connections,
    allowLookBack: r.allow_look_back,
    defaultConnectionSlug: r.default_connection_slug,
    usesAi: r.uses_ai,
    version: Number(r.version),
    updatedAt: r.updated_by === null ? null : iso(r.updated_at),
  }
}

/**
 * Whether the stored policy holds nothing: no row, or a row with every policy as it is before the first save. The
 * switch of Nexgile's model makes such a row in an organisation that never saved a policy (ACC-5, `putHostedModel`).
 */
function holdsNoPolicy(p: AiPolicy): boolean {
  return (
    p.allowedModels === null &&
    p.allowedMcpServers === null &&
    p.defaultPermissionMode === null &&
    p.allowBypassPermissions &&
    p.allowWorkspaceConnections &&
    p.allowLookBack !== false &&
    p.defaultConnectionSlug === null
  )
}

function versionConflict(currentVersion: number): ApiError {
  return new ApiError('conflict', 'Someone else changed these settings; nothing was changed.', { details: { reason: 'version_conflict', currentVersion } })
}

const textList = (list: readonly string[] | null) => (list === null ? null : textArray(list))

const columns = (tx: OrgTx) =>
  tx.fragment`id, slug, name, provider_type, preset_id, base_url, models, default_model, model_details, key_last4, workspace_scope, version, created_at, updated_at,
    last_error_code, last_error_at, last_error_workspace_id`

/** The organisation's AI policy (the defaults before its first change), in the caller's transaction. */
export async function readAiPolicy(tx: OrgTx): Promise<OrgAiPolicy> {
  const rows = await tx.named('ai_settings.policy_get')<PolicyRow>`
    select allowed_models, allowed_mcp_servers, default_permission_mode, allow_bypass_permissions, allow_workspace_connections, allow_look_back, default_connection_slug, uses_ai, version, updated_by, updated_at
    from org_ai_policies where org_id = ${tx.orgId}`
  return policyOf(rows[0])
}

/**
 * ACC-2: the organisation's default shared connection as the Specs agent's readiness reads it, with no key data: its
 * name, whether it reaches `workspaceId` (a scope of `all`, or `selected` with that workspace; never without a
 * workspace), and the last error a workspace reported, with how long ago that was and whether it was a workspace the
 * agent works in. Null when the policy names no connection, or one that is gone.
 */
export async function defaultConnectionFacts(
  tx: OrgTx,
  workspaceId: string | null,
): Promise<{ name: string; reachesWorkspace: boolean; lastError: { code: AiConnectionErrorCode; at: string; ageMs: number; byAgent: boolean } | null } | null> {
  const policy = await readAiPolicy(tx)
  if (policy.defaultConnectionSlug === null) return null
  const rows = await tx.named('ai_settings.default_connection')<{
    id: string
    name: string
    workspace_scope: AiWorkspaceScope
    last_error_code: string | null
    last_error_at: Date | null
    error_age_ms: number | null
    error_by_agent: boolean
  }>`
    select c.id, c.name, c.workspace_scope, c.last_error_code, c.last_error_at,
      (extract(epoch from now() - c.last_error_at) * 1000)::float8 as error_age_ms,
      exists (select 1 from workspaces w where w.org_id = c.org_id and w.id = c.last_error_workspace_id and w.kind not in ('interactive', 'thread')) as error_by_agent
    from org_ai_connections c where c.org_id = ${tx.orgId} and c.slug = ${policy.defaultConnectionSlug}`
  const row = rows[0]
  if (!row) return null
  let reachesWorkspace = row.workspace_scope === 'all'
  if (!reachesWorkspace && workspaceId) {
    const held = await tx.named('ai_settings.default_connection_workspace')`
      select 1 from org_ai_connection_workspaces where org_id = ${tx.orgId} and connection_id = ${row.id} and workspace_id = ${workspaceId}`
    reachesWorkspace = held.length > 0
  }
  const lastError =
    row.last_error_code && row.last_error_at && ERROR_CODES.has(row.last_error_code)
      ? { code: row.last_error_code as AiConnectionErrorCode, at: iso(row.last_error_at), ageMs: row.error_age_ms ?? 0, byAgent: row.error_by_agent }
      : null
  return { name: row.name, reachesWorkspace, lastError }
}

/**
 * BRN-4: the workspace whose place in a `selected` connection's list counts for `workspaceId`: for an agent workspace of
 * only some people's repositories (`workspaces.spec_access_key`), its spec project's own agent workspace (the one an
 * admin picks in the list); for any other, itself.
 */
export async function connectionScopeWorkspace(tx: OrgTx, workspaceId: string): Promise<string> {
  const rows = await tx.named('ai_settings.connection_scope_workspace')<{ id: string | null }>`
    select p.agent_workspace_id as id from workspaces w join spec_projects p on p.id = w.spec_project_id and p.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.id = ${workspaceId} and w.spec_access_key is not null`
  return rows[0]?.id ?? workspaceId
}

/** The organisation's `aiSettingsVersion` (0 before its first change), in the caller's transaction. */
export async function aiSettingsVersion(tx: OrgTx): Promise<number> {
  const rows = await tx.named('ai_settings.version')<{ version: number }>`select version from org_ai_settings where org_id = ${tx.orgId}`
  return Number(rows[0]?.version ?? 0)
}

/** One change of the organisation's AI settings after the other, until the end of the transaction. */
export async function lockAiSettings(tx: OrgTx): Promise<void> {
  await tx.named('ai_settings.lock')`select pg_advisory_xact_lock(hashtextextended(${`ai-settings:${tx.orgId}`}, 0))`
}

export class AiSettingsService {
  private readonly o: AiSettingsServiceOptions
  readonly connectionsPerOrg: number

  constructor(options: AiSettingsServiceOptions) {
    this.o = options
    this.connectionsPerOrg = options.connectionsPerOrg ?? AI_CONNECTIONS_PER_ORG
  }

  /** Every connection of the organisation, by name; `showKey` adds each key's last four characters. */
  async list(tx: OrgTx, showKey: boolean): Promise<AiConnection[]> {
    const rows = await tx.named('ai_settings.connections_list')<ConnectionRow>`
      select ${columns(tx)} from org_ai_connections where org_id = ${tx.orgId} order by lower(name), slug`
    const scoped = await this.workspacesOf(tx, null)
    const names = showKey ? await this.workspaceNames(tx, rows) : new Map<string, string>()
    return rows.map((r) => connectionOf(r, scoped.get(r.id) ?? [], showKey, names))
  }

  async create(tx: OrgTx, actor: AiSettingsActor, body: CreateAiConnectionBody): Promise<AiConnection> {
    const models = [...new Set(body.models ?? [])]
    const workspaceIds = [...new Set(body.workspaceIds ?? [])]
    refuseIssues(this.makerIssues(tx, body.presetId))
    refuseIssues([
      ...connectionIssues({ presetId: body.presetId, providerType: body.providerType, baseUrl: body.baseUrl ?? null, models, defaultModel: body.defaultModel ?? null }, this.o.env),
      ...scopeIssues(body.workspaceScope, workspaceIds),
      // ACC-5: the slug of Nexgile's own model in a workspace (`org-platform-default`)
      ...(body.slug === HOSTED_CONNECTION_SLUG ? [{ path: 'body.slug', message: 'web.settings.ai.slugReserved' }] : []),
    ])
    await this.lock(tx)
    await this.checkWorkspaces(tx, workspaceIds)
    const [count] = await tx.named('ai_settings.connections_count')<{ n: number }>`select count(*)::int as n from org_ai_connections where org_id = ${tx.orgId}`
    if (Number(count?.n ?? 0) >= this.connectionsPerOrg) {
      throw new ApiError('quota_exceeded', `This organisation has ${this.connectionsPerOrg} AI connections, the most it can hold.`, {
        details: { limit: 'ai_connections_per_org', max: this.connectionsPerOrg },
      })
    }
    const taken = await tx.named('ai_settings.slug_taken')`select 1 from org_ai_connections where org_id = ${tx.orgId} and slug = ${body.slug}`
    if (taken.length > 0) throw new ApiError('conflict', 'Another AI connection of this organisation has this slug.', { details: { reason: 'slug_taken' } })

    const id = Bun.randomUUIDv7()
    const now = new Date(this.o.now())
    const sealed = await this.o.keys.encryptForOrg(tx, { label: AI_KEY_LABEL, id }, body.apiKey)
    const version = await this.bump(tx, now)
    const [row] = await tx.named('ai_settings.connection_insert')<ConnectionRow>`
      insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, base_url, models, default_model, model_details, key_ciphertext, key_last4,
        workspace_scope, errors_from_version, created_by, updated_by, created_at, updated_at)
      values (${id}, ${tx.orgId}, ${body.slug}, ${body.name}, ${body.providerType}, ${body.presetId}, ${body.baseUrl ?? null}, (${{ v: models }}::jsonb)->'v',
        ${body.defaultModel ?? null}, ${modelDetailsFor({ presetId: body.presetId, baseUrl: body.baseUrl ?? null, models }, body.modelDetails)}::jsonb, ${packEncrypted(sealed)}, ${last4(body.apiKey)}, ${body.workspaceScope}, ${version}, ${actor.userId}, ${actor.userId}, ${now}, ${now})
      returning ${columns(tx)}`
    if (!row) throw new Error('ai_settings.connection_insert returned no row')
    await this.setWorkspaces(tx, id, body.workspaceScope === 'selected' ? workspaceIds : [])
    await this.record(tx, actor, 'ai_connection.created', id, {
      slug: row.slug,
      preset_id: row.preset_id,
      provider_type: row.provider_type,
      workspace_scope: row.workspace_scope,
      workspaces: row.workspace_scope === 'selected' ? workspaceIds.length : 0,
      models: models.length,
    })
    if (Number(count?.n ?? 0) === 0 && body.workspaceScope === 'all') await this.takeAsDefault(tx, actor, body.slug, now)
    return connectionOf(row, workspaceIds, true)
  }

  /** With the switch off, the server knows these makers no more than before they were there. */
  private makerIssues(tx: OrgTx, presetId: string): ValidationIssue[] {
    const isNew = ORG_MAKER_PRESETS.some(({ key }) => key === presetId)
    return isNew && !this.o.offersMakers?.(tx.orgId) ? [{ path: 'body.presetId', message: 'cloud.ai.unknownProvider' }] : []
  }

  /** The organisation's first connection answers for the agents, unless the policy names another one or Nexgile's own model does it already. */
  private async takeAsDefault(tx: OrgTx, actor: AiSettingsActor, slug: string, now: Date): Promise<void> {
    if ((await hostedModelState(tx, this.o.hostedModel)).inUse) return
    const taken = await tx.named('ai_settings.policy_first_default')`
      insert into org_ai_policies (org_id, default_connection_slug, version, updated_by, updated_at) values (${tx.orgId}, ${slug}, 1, null, ${now})
      on conflict (org_id) do update set default_connection_slug = excluded.default_connection_slug, version = org_ai_policies.version + 1, updated_at = excluded.updated_at
        where org_ai_policies.default_connection_slug is null
      returning version`
    if (taken.length > 0) await this.audit(tx, actor, 'ai_policy.updated', { type: 'organization', id: tx.orgId }, { changed: ['default_connection_slug'], default_connection_slug: slug })
  }

  async update(tx: OrgTx, actor: AiSettingsActor, connectionId: string, body: UpdateAiConnectionBody): Promise<AiConnection> {
    await this.lock(tx)
    const current = await this.find(tx, connectionId, true)
    if (Number(current.version) !== body.expectedVersion) throw versionConflict(Number(current.version))
    const before = (await this.workspacesOf(tx, connectionId)).get(connectionId) ?? []
    const next = {
      name: body.name ?? current.name,
      presetId: body.presetId ?? current.preset_id,
      providerType: body.providerType ?? current.provider_type,
      baseUrl: body.baseUrl === undefined ? current.base_url : body.baseUrl,
      models: body.models === undefined ? (current.models ?? []) : [...new Set(body.models)],
      defaultModel: body.defaultModel === undefined ? current.default_model : body.defaultModel,
      workspaceScope: body.workspaceScope ?? current.workspace_scope,
    }
    const modelDetails = modelDetailsFor(next, body.modelDetails ?? current.model_details)
    const scopeChanged = body.workspaceScope !== undefined && body.workspaceScope !== current.workspace_scope
    // The workspaces kept when only the scope's list is left out: a scope that stays `selected` keeps its list.
    const workspaceIds = next.workspaceScope === 'all' ? [] : body.workspaceIds !== undefined ? [...new Set(body.workspaceIds)] : scopeChanged ? [] : before
    if (next.presetId !== current.preset_id) refuseIssues(this.makerIssues(tx, next.presetId))
    refuseIssues([
      ...connectionIssues({ presetId: next.presetId, providerType: next.providerType, baseUrl: next.baseUrl, models: next.models, defaultModel: next.defaultModel }, this.o.env),
      ...scopeIssues(next.workspaceScope, next.workspaceScope === 'all' ? body.workspaceIds : workspaceIds),
    ])
    await this.checkWorkspaces(tx, workspaceIds)

    const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i])
    const changed: AuditDetailsOf<'ai_connection.updated'>['changed'] = []
    if (next.name !== current.name) changed.push('name')
    if (next.presetId !== current.preset_id) changed.push('preset_id')
    if (next.providerType !== current.provider_type) changed.push('provider_type')
    if (next.baseUrl !== current.base_url) changed.push('base_url')
    if (!same(next.models, current.models ?? [])) changed.push('models')
    if (next.defaultModel !== current.default_model) changed.push('default_model')
    if (!Bun.deepEquals(modelDetails, current.model_details ?? {})) changed.push('model_details')
    if (next.workspaceScope !== current.workspace_scope) changed.push('workspace_scope')
    const workspacesChanged = !same([...workspaceIds].sort(), [...before].sort())
    if (workspacesChanged) changed.push('workspaces')
    if (changed.length === 0) return connectionOf(current, before, true, await this.workspaceNames(tx, [current]))

    const now = new Date(this.o.now())
    const version = await this.bump(tx, now)
    // A new provider, address or model list may have fixed what failed: errors count again from this version
    const resetErrors = changed.some((c) => c === 'preset_id' || c === 'provider_type' || c === 'base_url' || c === 'models' || c === 'default_model')
    const [row] = await tx.named('ai_settings.connection_update')<ConnectionRow>`
      update org_ai_connections set name = ${next.name}, preset_id = ${next.presetId}, provider_type = ${next.providerType}, base_url = ${next.baseUrl},
        models = (${{ v: next.models }}::jsonb)->'v', default_model = ${next.defaultModel}, model_details = ${modelDetails}::jsonb, workspace_scope = ${next.workspaceScope},
        version = version + 1, updated_by = ${actor.userId}, updated_at = ${now},
        last_error_code = case when ${resetErrors} then null else last_error_code end,
        last_error_at = case when ${resetErrors} then null else last_error_at end,
        last_error_workspace_id = case when ${resetErrors} then null else last_error_workspace_id end,
        errors_from_version = case when ${resetErrors} then ${version} else errors_from_version end
      where org_id = ${tx.orgId} and id = ${connectionId}
      returning ${columns(tx)}`
    if (!row) throw new Error('ai_settings.connection_update: the locked row is gone')
    if (workspacesChanged) await this.setWorkspaces(tx, connectionId, workspaceIds)
    await this.record(tx, actor, 'ai_connection.updated', connectionId, { slug: row.slug, changed, workspace_scope: row.workspace_scope, workspaces: workspaceIds.length })
    return connectionOf(row, workspaceIds, true, await this.workspaceNames(tx, [row]))
  }

  async rotateKey(tx: OrgTx, actor: AiSettingsActor, connectionId: string, apiKey: string): Promise<AiConnection> {
    await this.lock(tx)
    await this.find(tx, connectionId, true)
    const now = new Date(this.o.now())
    const sealed = await this.o.keys.encryptForOrg(tx, { label: AI_KEY_LABEL, id: connectionId }, apiKey)
    const version = await this.bump(tx, now)
    const [row] = await tx.named('ai_settings.connection_rotate')<ConnectionRow>`
      update org_ai_connections set key_ciphertext = ${packEncrypted(sealed)}, key_last4 = ${last4(apiKey)}, version = version + 1,
        updated_by = ${actor.userId}, updated_at = ${now},
        last_error_code = null, last_error_at = null, last_error_workspace_id = null, errors_from_version = ${version}
      where org_id = ${tx.orgId} and id = ${connectionId}
      returning ${columns(tx)}`
    if (!row) throw new Error('ai_settings.connection_rotate: the locked row is gone')
    await this.record(tx, actor, 'ai_connection.key_rotated', connectionId, { slug: row.slug })
    return connectionOf(row, (await this.workspacesOf(tx, connectionId)).get(connectionId) ?? [], true)
  }

  /** Deletes a connection (and its workspace list); clears the policy's default when it named this one. */
  async remove(tx: OrgTx, actor: AiSettingsActor, connectionId: string): Promise<void> {
    await this.lock(tx)
    const [row] = await tx.named('ai_settings.connection_delete')<{ slug: string }>`
      delete from org_ai_connections where org_id = ${tx.orgId} and id = ${connectionId} returning slug`
    if (!row) throw new ApiError('not_found')
    const now = new Date(this.o.now())
    await tx.named('ai_settings.policy_default_cleared')`
      update org_ai_policies set default_connection_slug = null, version = version + 1, updated_at = ${now}
      where org_id = ${tx.orgId} and default_connection_slug = ${row.slug}`
    await this.bump(tx, now)
    await this.record(tx, actor, 'ai_connection.deleted', connectionId, { slug: row.slug })
  }

  getPolicy(tx: OrgTx): Promise<OrgAiPolicy> {
    return readAiPolicy(tx)
  }

  async putPolicy(tx: OrgTx, actor: AiSettingsActor, body: PutAiPolicyBody): Promise<OrgAiPolicy> {
    await this.lock(tx)
    const current = await this.getPolicy(tx)
    // A form that read no policy (version 0) overwrites nobody's change while the stored one holds nothing, whatever
    // its version: the row the switch of Nexgile's model made must not refuse the organisation's first policy
    const readNothingAndNothingIsThere = body.expectedVersion === 0 && holdsNoPolicy(current)
    // nor does one that names the default itself, while the first connection alone made it (`takeAsDefault`)
    const choosesTheFirstDefault = body.expectedVersion === 0 && body.defaultConnectionSlug !== null && holdsNoPolicy({ ...current, defaultConnectionSlug: null }) && current.updatedAt === null
    if (current.version !== body.expectedVersion && !readNothingAndNothingIsThere && !choosesTheFirstDefault) throw versionConflict(current.version)
    if (body.defaultConnectionSlug !== null) {
      const found = await tx.named('ai_settings.policy_default_exists')`select 1 from org_ai_connections where org_id = ${tx.orgId} and slug = ${body.defaultConnectionSlug}`
      if (found.length === 0) refuseIssues([{ path: 'body.defaultConnectionSlug', message: 'web.settings.ai.defaultConnectionUnknown' }])
    }
    const next = {
      allowedModels: uniqueList(body.allowedModels),
      allowedMcpServers: uniqueList(body.allowedMcpServers),
      defaultPermissionMode: body.defaultPermissionMode,
      allowBypassPermissions: body.allowBypassPermissions ?? current.allowBypassPermissions,
      allowWorkspaceConnections: body.allowWorkspaceConnections,
      allowLookBack: body.allowLookBack ?? current.allowLookBack ?? true,
      defaultConnectionSlug: body.defaultConnectionSlug,
    }
    // New sessions cannot start with the level that nothing may run with
    if (!next.allowBypassPermissions && next.defaultPermissionMode === 'allow-all') {
      refuseIssues([{ path: 'body.defaultPermissionMode', message: 'web.settings.ai.permissionModeForbidden' }])
    }
    const sameList = (a: readonly string[] | null, b: readonly string[] | null) => (a === null || b === null ? a === b : a.length === b.length && a.every((v, i) => v === b[i]))
    const details: AuditDetailsOf<'ai_policy.updated'> = { changed: [] }
    if (!sameList(next.allowedModels, current.allowedModels)) {
      details.changed.push('allowed_models')
      details.allowed_models = next.allowedModels
    }
    if (!sameList(next.allowedMcpServers, current.allowedMcpServers)) {
      details.changed.push('allowed_mcp_servers')
      details.allowed_mcp_servers = next.allowedMcpServers
    }
    if (next.defaultPermissionMode !== current.defaultPermissionMode) {
      details.changed.push('default_permission_mode')
      details.default_permission_mode = next.defaultPermissionMode
    }
    if (next.allowBypassPermissions !== current.allowBypassPermissions) {
      details.changed.push('allow_bypass_permissions')
      details.allow_bypass_permissions = next.allowBypassPermissions
    }
    if (next.allowWorkspaceConnections !== current.allowWorkspaceConnections) {
      details.changed.push('allow_workspace_connections')
      details.allow_workspace_connections = next.allowWorkspaceConnections
    }
    if (next.allowLookBack !== current.allowLookBack) {
      details.changed.push('allow_look_back')
      details.allow_look_back = next.allowLookBack
    }
    if (next.defaultConnectionSlug !== current.defaultConnectionSlug) {
      details.changed.push('default_connection_slug')
      details.default_connection_slug = next.defaultConnectionSlug
    }
    if (details.changed.length === 0 && current.updatedAt !== null) return current

    const now = new Date(this.o.now())
    const [row] = await tx.named('ai_settings.policy_put')<PolicyRow>`
      insert into org_ai_policies (org_id, allowed_models, allowed_mcp_servers, default_permission_mode, allow_bypass_permissions, allow_workspace_connections,
        allow_look_back, default_connection_slug, version, updated_by, updated_at)
      values (${tx.orgId}, ${textList(next.allowedModels)}::text[], ${textList(next.allowedMcpServers)}::text[], ${next.defaultPermissionMode},
        ${next.allowBypassPermissions}, ${next.allowWorkspaceConnections}, ${next.allowLookBack}, ${next.defaultConnectionSlug}, 1, ${actor.userId}, ${now})
      on conflict (org_id) do update set allowed_models = excluded.allowed_models, allowed_mcp_servers = excluded.allowed_mcp_servers,
        default_permission_mode = excluded.default_permission_mode, allow_bypass_permissions = excluded.allow_bypass_permissions,
        allow_workspace_connections = excluded.allow_workspace_connections, allow_look_back = excluded.allow_look_back, default_connection_slug = excluded.default_connection_slug, version = org_ai_policies.version + 1, updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
      returning allowed_models, allowed_mcp_servers, default_permission_mode, allow_bypass_permissions, allow_workspace_connections, allow_look_back, default_connection_slug, uses_ai, version,
        updated_by, updated_at`
    await this.bump(tx, now)
    await this.audit(tx, actor, 'ai_policy.updated', { type: 'organization', id: tx.orgId }, details)
    return policyOf(row)
  }

  /**
   * Whether the organisation uses AI at all (Settings > AI). While it uses none, every feature where an agent works or a model is asked is
   * off for it (`cloud.ai` in flags/flags.ts), its runners get no connection and no model, and the connections and policies stay as they
   * are for the day it uses AI again. The policy's version stays, so an open policy form still saves. Every instance hears of it at once
   * (`feature_flags`). Audited `ai_use.updated` when it changed.
   */
  async putUse(tx: OrgTx, actor: AiSettingsActor, usesAi: boolean): Promise<OrgAiPolicy> {
    await this.lock(tx)
    const before = await this.getPolicy(tx)
    if (before.usesAi !== usesAi) {
      const now = new Date(this.o.now())
      await tx.named('ai_settings.use_put')`
        insert into org_ai_policies (org_id, uses_ai, updated_by, updated_at) values (${tx.orgId}, ${usesAi}, ${actor.userId}, ${now})
        on conflict (org_id) do update set uses_ai = excluded.uses_ai`
      await this.bump(tx, now)
      await this.audit(tx, actor, 'ai_use.updated', { type: 'organization', id: tx.orgId }, { uses_ai: usesAi })
      await tx.named('ai_settings.use_notify')`select pg_notify(${FLAGS_CHANNEL}, ${AI_FLAG})`
    }
    return this.getPolicy(tx)
  }

  /**
   * ACC-5: Nexgile's own model as Settings > AI shows it (`hostedModelAnswer`): `offered: false` and nothing else while
   * the platform has no key or the flag is off for the organisation.
   */
  async getHostedModel(tx: OrgTx, canChange: boolean): Promise<AiHostedModel> {
    return hostedModelAnswer(await hostedModelState(tx, this.o.hostedModel), this.o.hostedModel, canChange)
  }

  /**
   * ACC-5: an owner turns Nexgile's model on or off. 404 while it is not offered (nothing to turn). The policy's own
   * version stays (an open policy form still saves; in an organisation that never saved a policy this makes its row,
   * at version 1 with no policy in it, which `putPolicy` takes from a form that read none); the AI settings version
   * rises so the organisation's agent workspaces drop or take the connection at their next heartbeat. Audited
   * `ai_hosted_model.updated` when it changed.
   */
  async putHostedModel(tx: OrgTx, actor: AiSettingsActor, enabled: boolean): Promise<AiHostedModel> {
    await this.lock(tx)
    const before = await hostedModelState(tx, this.o.hostedModel)
    if (!before.offered) throw new ApiError('not_found', "Nexgile's model is not offered to this organisation.")
    if (before.enabled !== enabled) {
      const now = new Date(this.o.now())
      await tx.named('ai_settings.hosted_put')`
        insert into org_ai_policies (org_id, hosted_model_enabled, updated_by, updated_at) values (${tx.orgId}, ${enabled}, ${actor.userId}, ${now})
        on conflict (org_id) do update set hosted_model_enabled = excluded.hosted_model_enabled`
      await this.bump(tx, now)
      await this.audit(tx, actor, 'ai_hosted_model.updated', { type: 'organization', id: tx.orgId }, { enabled })
    }
    return this.getHostedModel(tx, true)
  }

  /** CWK-7: what stands behind Recommended, Strong and Quick, and what may (model-words.ts). */
  async getModelWords(tx: OrgTx, mayChange: boolean): Promise<OrgModelWords> {
    const [offer, { words, version, at }] = [await offerOf(tx), await chosenWords(tx)]
    const lost = gone(words, offer)
    return {
      chosen: words,
      suggested: suggestWords(offer),
      gone: lost,
      standIns: Object.fromEntries(
        MODEL_KINDS.flatMap((kind) => {
          const now = lost.includes(MODEL_WORD_OF_KIND[kind]) ? standing(kind, offer, words) : null
          return now ? [[MODEL_WORD_OF_KIND[kind], { connection: now.connection, model: now.model }]] : []
        }),
      ),
      models: offer.models.map(({ connection, connectionName, model }) => ({ connection, connectionName, model })),
      mayChange,
      version,
      updatedAt: at ? iso(at) : null,
    }
  }

  /**
   * CWK-7: an admin says which model stands behind each word, or takes that back (null). Each must be on offer now: 400 at the word's own
   * field otherwise. The policy's version stays, so an open policy form still saves; the workspaces are told nothing, because a run
   * names its models itself. Audited `ai_model_words.updated` when it changed.
   */
  async putModelWords(tx: OrgTx, actor: AiSettingsActor, body: PutOrgModelWordsBody): Promise<OrgModelWords> {
    await this.lock(tx)
    const current = await chosenWords(tx)
    if (current.version !== body.expectedVersion) throw versionConflict(current.version)
    const { models } = body
    if (models) {
      const refused = gone(models, await offerOf(tx)).filter((word) => !isSame(models[word], current.words?.[word]))
      if (refused.length) refuseIssues(refused.map((word) => ({ path: `body.models.${word}`, message: 'web.settings.ai.words.notOffered' })))
    }
    const changed = MODEL_WORDS.filter((word) => (models === null) !== (current.words === null) || (models !== null && !isSame(models[word], current.words?.[word])))
    if (changed.length) {
      const now = new Date(this.o.now())
      await tx.named('ai_settings.model_words.put')`
        insert into org_ai_policies (org_id, model_words, model_words_version, model_words_at, updated_by, updated_at)
        values (${tx.orgId}, ${models}::jsonb, 1, ${now}, ${actor.userId}, ${now})
        on conflict (org_id) do update set model_words = excluded.model_words, model_words_version = org_ai_policies.model_words_version + 1, model_words_at = excluded.model_words_at`
      await this.audit(tx, actor, 'ai_model_words.updated', { type: 'organization', id: tx.orgId }, models ? { changed, ...Object.fromEntries(MODEL_WORDS.map((word) => [word, `${models[word].connection}/${models[word].model}`.slice(0, 200)])) } : { changed, cleared: true })
    }
    return this.getModelWords(tx, true)
  }

  /**
   * EVR-3: an admin says where speech is turned into text. A connection must be one that can listen now: 400 at `body.place.connection` otherwise.
   * The workspaces hear of it as of every change of these settings. Audited `ai_dictation.updated` when it changed.
   */
  async putDictation(tx: OrgTx, actor: AiSettingsActor, body: PutOrgDictationBody): Promise<OrgDictation> {
    await this.lock(tx)
    const current = await dictationPlaceOf(tx)
    if (current.version !== body.expectedVersion) throw versionConflict(current.version)
    const { place } = body
    const named = (one: PutOrgDictationBody['place']) => (one.kind === 'connection' ? one.connection : null)
    if (place.kind !== current.place.kind || named(place) !== named(current.place)) {
      if (place.kind === 'connection' && !(await dictationConnections(tx)).some((one) => one.connection === place.connection)) {
        refuseIssues([{ path: 'body.place.connection', message: 'web.settings.ai.dictation.notOffered' }])
      }
      const now = new Date(this.o.now())
      await tx.named('ai_settings.dictation.put')`
        insert into org_ai_policies (org_id, dictation, dictation_version, dictation_at, updated_by, updated_at)
        values (${tx.orgId}, ${place.kind === 'any' ? null : place}::jsonb, 1, ${now}, ${actor.userId}, ${now})
        on conflict (org_id) do update set dictation = excluded.dictation, dictation_version = org_ai_policies.dictation_version + 1, dictation_at = excluded.dictation_at`
      await this.bump(tx, now)
      await this.audit(tx, actor, 'ai_dictation.updated', { type: 'organization', id: tx.orgId }, { place: place.kind, ...(place.kind === 'connection' ? { connection: place.connection } : {}) })
    }
    return getDictation(tx, { send: true, change: true })
  }

  /**
   * EVR-4: who speaks the answers of a talk, and how long each person may talk in a day. It has a version of its own, as the dictation has. No runner hears of it.
   * Audited `ai_talk.updated` when it changed.
   */
  async putTalk(tx: OrgTx, actor: AiSettingsActor, body: PutOrgTalkBody): Promise<OrgTalk> {
    await this.lock(tx)
    const current = await talkChoiceOf(tx)
    if (current.version !== body.expectedVersion) throw versionConflict(current.version)
    const { place, minutesPerDay } = body
    const named = (one: PutOrgTalkBody['place']) => (one.kind === 'connection' ? one.connection : null)
    if (place.kind !== current.place.kind || named(place) !== named(current.place) || minutesPerDay !== current.minutesPerDay) {
      if (place.kind === 'connection' && !(await talkVoices(tx)).some((one) => one.connection === place.connection)) {
        refuseIssues([{ path: 'body.place.connection', message: 'web.settings.ai.talk.notOffered' }])
      }
      const now = new Date(this.o.now())
      await tx.named('ai_settings.talk.put')`
        insert into org_ai_policies (org_id, talk, talk_version, talk_at, updated_by, updated_at)
        values (${tx.orgId}, ${{ place, minutesPerDay }}::jsonb, 1, ${now}, ${actor.userId}, ${now})
        on conflict (org_id) do update set talk = excluded.talk, talk_version = org_ai_policies.talk_version + 1, talk_at = excluded.talk_at`
      await this.audit(tx, actor, 'ai_talk.updated', { type: 'organization', id: tx.orgId }, { place: place.kind, ...(place.kind === 'connection' ? { connection: place.connection } : {}), minutesPerDay })
    }
    return getTalk(tx, { userId: actor.userId, mayTalk: true, mayChange: true }, this.o.now())
  }

  /**
   * PLT-15's `ai-settings` answer for one workspace's runner, in the caller's transaction: the connections whose scope
   * includes the workspace with their keys decrypted, the policy's managed keys, and the version of that moment. A key
   * that fails to decrypt fails the whole answer (`KeyUnavailableError`, 503): never a partial list.
   */
  async forRunner(tx: OrgTx, workspaceId: string): Promise<{ answer: RunnerAiSettingsResponse; connectionIds: string[]; hostedModel: boolean }> {
    const version = await aiSettingsVersion(tx)
    const p = await this.getPolicy(tx)
    // an organisation without AI: no key leaves the store, and no connection of a member counts either; no agent works in the machine of a build (MCH-3) or of the code index (WIS-1)
    const [build] = await tx.named('ai_settings.is_build')`select 1 from workspaces where org_id = ${tx.orgId} and id = ${workspaceId} and kind in ('environment_build', 'code_index')`
    if (!p.usesAi || build) return { answer: { version, connections: [], policy: { allowedModels: [], allowWorkspaceConnections: false } }, connectionIds: [], hostedModel: false }
    // BRN-4: an agent workspace of only some people's repositories uses the connections of its project's own
    const scoped = await connectionScopeWorkspace(tx, workspaceId)
    const rows = await tx.named('ai_settings.runner_connections')<ConnectionRow & { key_ciphertext: Uint8Array }>`
      select c.id, c.slug, c.name, c.provider_type, c.preset_id, c.base_url, c.models, c.default_model, c.model_details, c.key_ciphertext
      from org_ai_connections c
      where c.org_id = ${tx.orgId}
        and (c.workspace_scope = 'all' or exists (
          select 1 from org_ai_connection_workspaces w where w.org_id = ${tx.orgId} and w.connection_id = c.id and w.workspace_id = ${scoped}))
      order by c.slug`
    const decoder = new TextDecoder()
    const connections: RunnerAiConnection[] = []
    for (const r of rows) {
      const plain = await this.o.keys.decryptForOrg(tx, { label: AI_KEY_LABEL, id: r.id }, unpackEncrypted(bytes(r.key_ciphertext)))
      const apiKey = decoder.decode(plain)
      plain.fill(0)
      connections.push({
        slug: `${ORG_CONNECTION_SLUG_PREFIX}${r.slug}`,
        name: r.name,
        providerType: r.provider_type,
        presetId: r.preset_id,
        ...(r.base_url ? { baseUrl: r.base_url } : {}),
        models: Array.isArray(r.models) ? r.models : [],
        ...(r.default_model ? { defaultModel: r.default_model } : {}),
        ...(Object.keys(r.model_details ?? {}).length > 0 ? { modelDetails: r.model_details } : {}),
        apiKey,
      })
    }
    // ACC-5: Nexgile's own model, for a Specs agent workspace of an organisation that uses it (never its default)
    // (an organisation that made a connection with the slug before it was reserved keeps it, and gets no hosted model)
    const hosted = await hostedModelState(tx, this.o.hostedModel)
    const hostedModel = hosted.inUse && !!this.o.hostedModel?.config && !rows.some((r) => r.slug === HOSTED_CONNECTION_SLUG) && (await isSpecsAgentWorkspace(tx, workspaceId))
    if (hostedModel && this.o.hostedModel?.config) connections.push(hostedRunnerConnection(this.o.hostedModel.config, hosted.models))
    const listed = new Set(rows.map((r) => r.slug))
    const { place } = await dictationPlaceOf(tx)
    const policy: RunnerAiPolicy = {
      ...(p.allowedModels !== null ? { allowedModels: p.allowedModels } : {}),
      ...(p.allowedMcpServers !== null ? { allowedMcpServers: p.allowedMcpServers } : {}),
      ...(p.defaultPermissionMode !== null ? { defaultPermissionMode: p.defaultPermissionMode } : {}),
      ...(p.allowBypassPermissions ? {} : { allowBypassPermissions: false }),
      allowWorkspaceConnections: p.allowWorkspaceConnections,
      ...(p.allowLookBack === false ? { allowLookBack: false } : {}),
      ...(p.defaultConnectionSlug !== null && listed.has(p.defaultConnectionSlug) ? { defaultConnectionSlug: `${ORG_CONNECTION_SLUG_PREFIX}${p.defaultConnectionSlug}` } : {}),
      ...(place.kind === 'connection' ? { dictation: { kind: place.kind, connection: `${ORG_CONNECTION_SLUG_PREFIX}${place.connection}` } } : place.kind === 'browser' ? { dictation: place } : {}),
    }
    return { answer: { version, connections, policy }, connectionIds: rows.map((r) => r.id), hostedModel }
  }

  /** One writer of an organisation's AI settings at a time: the limit, the slugs and the versions stay true until commit. */
  private lock = lockAiSettings

  private async find(tx: OrgTx, connectionId: string, forUpdate: boolean): Promise<ConnectionRow> {
    const rows = forUpdate
      ? await tx.named('ai_settings.connection_lock')<ConnectionRow>`
          select ${columns(tx)} from org_ai_connections where org_id = ${tx.orgId} and id = ${connectionId} for update`
      : await tx.named('ai_settings.connection_get')<ConnectionRow>`
          select ${columns(tx)} from org_ai_connections where org_id = ${tx.orgId} and id = ${connectionId}`
    const row = rows[0]
    if (!row) throw new ApiError('not_found')
    return row
  }

  /** The names of the workspaces that reported the rows' last errors (a deleted workspace has none). */
  private async workspaceNames(tx: OrgTx, rows: readonly ConnectionRow[]): Promise<WorkspaceNames> {
    const ids = [...new Set(rows.flatMap((r) => (r.last_error_code && r.last_error_workspace_id ? [r.last_error_workspace_id] : [])))]
    if (ids.length === 0) return new Map()
    const found = await tx.named('ai_settings.error_workspace_names')<{ id: string; name: string }>`
      select id, name from workspaces where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[]) and state <> 'deleted'`
    return new Map(found.map((w) => [w.id, w.name]))
  }

  /** Connection id → its workspaces (one connection, or every one with `null`). */
  private async workspacesOf(tx: OrgTx, connectionId: string | null): Promise<Map<string, string[]>> {
    const rows = await tx.named('ai_settings.connection_workspaces')<{ connection_id: string; workspace_id: string }>`
      select connection_id, workspace_id from org_ai_connection_workspaces
      where org_id = ${tx.orgId} and (${connectionId}::uuid is null or connection_id = ${connectionId}::uuid)
      order by connection_id, workspace_id`
    const out = new Map<string, string[]>()
    for (const r of rows) out.set(r.connection_id, [...(out.get(r.connection_id) ?? []), r.workspace_id])
    return out
  }

  /** 400 naming `body.workspaceIds` when one is not a workspace of this organisation (or is being deleted). */
  private async checkWorkspaces(tx: OrgTx, workspaceIds: readonly string[]): Promise<void> {
    if (workspaceIds.length === 0) return
    const rows = await tx.named('ai_settings.workspaces_check')<{ id: string }>`
      select id from workspaces where org_id = ${tx.orgId} and id = any(${textArray(workspaceIds)}::uuid[]) and kind <> 'thread' and state <> 'deleted' and desired_state <> 'deleted'`
    if (rows.length !== workspaceIds.length) refuseIssues([{ path: 'body.workspaceIds', message: 'web.settings.ai.workspaceUnknown' }])
  }

  private async setWorkspaces(tx: OrgTx, connectionId: string, workspaceIds: readonly string[]): Promise<void> {
    await tx.named('ai_settings.connection_workspaces_clear')`delete from org_ai_connection_workspaces where org_id = ${tx.orgId} and connection_id = ${connectionId}`
    if (workspaceIds.length === 0) return
    await tx.named('ai_settings.connection_workspaces_set')`
      insert into org_ai_connection_workspaces (org_id, connection_id, workspace_id)
      select ${tx.orgId}, ${connectionId}, w from unnest(${textArray(workspaceIds)}::uuid[]) as w`
  }

  /** Raises the organisation's `aiSettingsVersion`. */
  private async bump(tx: OrgTx, now: Date): Promise<number> {
    const [row] = await tx.named('ai_settings.version_bump')<{ version: number }>`
      insert into org_ai_settings (org_id, version, updated_at) values (${tx.orgId}, 1, ${now})
      on conflict (org_id) do update set version = org_ai_settings.version + 1, updated_at = excluded.updated_at
      returning version`
    return Number(row?.version ?? 0)
  }

  private record<A extends 'ai_connection.created' | 'ai_connection.updated' | 'ai_connection.key_rotated' | 'ai_connection.deleted'>(
    tx: OrgTx,
    actor: AiSettingsActor,
    action: A,
    connectionId: string,
    details: AuditDetailsOf<A>,
  ): Promise<void> {
    return this.audit(tx, actor, action, { type: 'org_ai_connection', id: connectionId }, details)
  }

  private audit<A extends AuditAction>(tx: OrgTx, actor: AiSettingsActor, action: A, target: { type: string; id: string }, details: AuditDetailsOf<A>): Promise<void> {
    return this.o.audit.record(
      {
        orgId: tx.orgId,
        actor: { type: 'user', id: actor.userId },
        action,
        target,
        outcome: 'success',
        requestId: actor.requestId,
        ip: actor.ip,
        userAgent: actor.userAgent,
        details,
      },
      tx,
    )
  }
}
