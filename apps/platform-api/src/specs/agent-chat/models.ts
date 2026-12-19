/**
 * AGT-7: the model of an Ask the agent chat.
 *
 * A chat answers on the organisation's default shared AI connection (WEB-17, ACC-2), unless its person chose a model:
 * one of the models of a shared connection that reaches the project's agent workspace (a scope of `all`, or `selected`
 * with that workspace; never `selected` before the project has a workspace, as `defaultConnectionFacts` reads it) and
 * that the organisation's **Allowed models** match (`isModelAllowed`, the globs the runner enforces too).
 *
 * - `agentModelsOf` lists them for the picker (`specs.agentModels.list`), with the default first: the default
 *   connection's default model when allowed, else its first allowed model, else none (the runner picks then).
 * - `refuseUnofferedModel` holds `create` and `update` to that list: 400 `validation_failed` at `body.model` with the
 *   key `specs.agent.chat.model.notAllowed`, so a forged choice is refused like a stale one.
 * - `turnModelOf` checks the chat's choice again when a turn starts: still offered, the turn names the connection
 *   (`org-<slug>`) and the model to the runner; no longer offered (a connection deleted or no longer shared with the
 *   workspace, a model removed from it, or the policy changed), the default answers and the answer says so
 *   (`model_fallback`). With the kill switch `specs.agent_chat_models` off, every turn uses the default and nothing is
 *   noted: the choice is kept for when the switch is back on.
 *
 * Nothing here reads a key: the names, slugs and model ids only.
 */
import type { OrgTx } from '@nexgile/db'
import { ORG_CONNECTION_SLUG_PREFIX, type AgentChatModelChoice, type AgentModelOption, type AgentModels } from '@nexgile/platform-client'
import { isModelAllowed } from '@nexgile/shared/managed-settings/match'
import { ApiError } from '../../http/errors.ts'
import { readAiPolicy } from '../../modules/ai-settings/service.ts'
import { agentWorkspaceOf } from '../agent-jobs/readiness.ts'

/** The message key of a model a chat may not name (the web app's sentence). */
export const MODEL_NOT_ALLOWED = 'specs.agent.chat.model.notAllowed'

interface ConnectionRow {
  slug: string
  name: string
  models: unknown
  default_model: string | null
  reaches: boolean
}

/** The models the project's agent may answer with, and the default (see the module's comment). */
export async function agentModelsOf(tx: OrgTx, projectId: string): Promise<AgentModels> {
  const workspaceId = await agentWorkspaceOf(tx, projectId)
  const policy = await readAiPolicy(tx)
  const rows = await tx.named('specs.agent_models.connections')<ConnectionRow>`
    select c.slug, c.name, c.models, c.default_model,
      (c.workspace_scope = 'all' or (${workspaceId}::uuid is not null and exists (
        select 1 from org_ai_connection_workspaces w
        where w.org_id = ${tx.orgId} and w.connection_id = c.id and w.workspace_id = ${workspaceId}::uuid))) as reaches
    from org_ai_connections c
    where c.org_id = ${tx.orgId}
    order by lower(c.name), c.slug`
  const allowed = (model: string) => isModelAllowed({ ...(policy.allowedModels !== null ? { allowedModels: policy.allowedModels } : {}) }, model)
  const models: AgentModelOption[] = []
  let fallback: AgentModels['default'] = null
  for (const r of rows) {
    if (!r.reaches) continue
    const listed = Array.isArray(r.models) ? r.models.filter((m): m is string => typeof m === 'string' && m.length > 0) : []
    const usable = [...new Set(listed)].filter(allowed)
    for (const model of usable) models.push({ connection: r.slug, connectionName: r.name, model })
    if (r.slug === policy.defaultConnectionSlug) {
      const model = r.default_model && allowed(r.default_model) ? r.default_model : (usable[0] ?? null)
      fallback = { connection: r.slug, connectionName: r.name, model }
    }
  }
  return { default: fallback, models }
}

/** Whether `choice` is one of the listed models. */
export function offersModel(list: Pick<AgentModels, 'models'>, choice: AgentChatModelChoice): boolean {
  return list.models.some((m) => m.connection === choice.connection && m.model === choice.model)
}

/** 400 `validation_failed` at `body.model` unless the chat may name `choice` (null names the default: always). */
export async function refuseUnofferedModel(tx: OrgTx, projectId: string, choice: AgentChatModelChoice | null): Promise<void> {
  if (choice === null) return
  if (offersModel(await agentModelsOf(tx, projectId), choice)) return
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.model', message: MODEL_NOT_ALLOWED }] })
}

/** What a turn names to the runner: the chat's model, or nothing (the default) and whether that is a fallback. */
export interface TurnModel {
  llmConnection?: string
  model?: string
  /** The chat named a model that is no longer offered: the default answers. */
  fallback: boolean
}

/** The model of a chat's turn (see the module's comment); `on` is the kill switch `specs.agent_chat_models`. */
export async function turnModelOf(tx: OrgTx, projectId: string, choice: AgentChatModelChoice | null, on: boolean): Promise<TurnModel> {
  if (choice === null || !on) return { fallback: false }
  if (!offersModel(await agentModelsOf(tx, projectId), choice)) return { fallback: true }
  return { llmConnection: `${ORG_CONNECTION_SLUG_PREFIX}${choice.connection}`, model: choice.model, fallback: false }
}
