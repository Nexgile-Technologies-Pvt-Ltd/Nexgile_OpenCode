/**
 * AGT-7: the model of an Ask the agent chat.
 *
 * A chat answers on the organisation's default shared AI connection (WEB-17, ACC-2), unless its person chose a model:
 * one of the models of a shared connection that reaches the project's agent workspace (a scope of `all`, or `selected`
 * with that workspace; never `selected` before the project has a workspace, as `defaultConnectionFacts` reads it) and
 * that the organisation's **Allowed models** match (`isModelAllowed`, the globs the runner enforces too).
 *
 * - `modelsToChoose` lists them for the picker (`specs.agentModels.list`), with the default first (`agentModelsOf`): the default
 *   connection's default model when allowed, else its first allowed model, else none (the runner picks then). A guest has
 *   none to choose from: which connections the organisation has is not theirs to know, so their chats take the default.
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
import type { ModelReader, OrgTx } from '@nexgile/db'
import { MODEL_KIND_OF_WORK, ORG_CONNECTION_SLUG_PREFIX, type AgentChatModelChoice, type AgentModelOption, type AgentModels, type ModelWord, type ModelWork } from '@nexgile/platform-client'
import { isModelAllowed } from '@nexgile/shared/managed-settings/match'
import { ApiError } from '../../http/errors.ts'
import { modelOfConnection } from '../../knowledge/labels/model.ts'
import { HOSTED_RUNNER_SLUG, type HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { modelForWork } from '../../modules/ai-settings/model-words.ts'
import { readAiPolicy } from '../../modules/ai-settings/service.ts'
import { agentReadiness, agentWorkspaceOf } from '../agent-jobs/readiness.ts'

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

/** The models that the person of this transaction may choose from: those of the project's agent, and none for a guest (see the module's comment). */
export async function modelsToChoose(tx: OrgTx, projectId: string): Promise<AgentModels> {
  const [person] = await tx.named('specs.agent_models.no_guest')<{ member: boolean }>`select public.no_guest() as member`
  return person?.member ? agentModelsOf(tx, projectId) : { default: null, models: [] }
}

/** The names of the small models of the providers: whole words, so that a Gemini is no "mini". */
const QUICK = /(^|[^a-z])(haiku|mini|flash|small|lite|nano)([^a-z]|$)/i
/** Small by its name, made for writing code in an editor: not what reads and sorts text. */
const NOT_QUICK = /codex|embed|audio|image|tts|transcribe|realtime/i

/** The quick model among `list`'s of the default connection: the default itself when it is one, else the first; null without one. */
export function pickQuickModel(list: AgentModels): AgentChatModelChoice | null {
  const by = list.default
  if (!by) return null
  const isQuick = (model: string) => QUICK.test(model) && !NOT_QUICK.test(model)
  const own = list.models.filter((m) => m.connection === by.connection).map((m) => m.model)
  const model = by.model !== null && isQuick(by.model) ? by.model : own.find(isQuick)
  return model ? { connection: by.connection, model } : null
}

/** A model as a request names it to the runner. */
export interface NamedModel {
  llmConnection: string
  model: string
}
export const namedModel = (choice: AgentChatModelChoice): NamedModel => ({ llmConnection: `${ORG_CONNECTION_SLUG_PREFIX}${choice.connection}`, model: choice.model })

/**
 * FDB-1: the quick model that short, frequent work runs on (sorting feedback, saying what a theme is): the one that the organisation
 * put behind **Quick** (CWK-7, `wordsOn`: `specs.model_words`), else a small model of the project's default connection that it allows.
 * Null when it has none, or no connection: the turn then runs on the default.
 */
export async function quickModelOf(tx: OrgTx, projectId: string, wordsOn: boolean): Promise<NamedModel | null> {
  const chosen = wordsOn ? await modelForWork(tx, await agentWorkspaceOf(tx, projectId), 'recommended', 'summary') : null
  const quick = chosen ?? pickQuickModel(await agentModelsOf(tx, projectId))
  return quick ? namedModel(quick) : null
}

/** CWK-7: how hard a piece of work is: the word that a person chose for it, and what it is where the word leaves that open. */
export interface WordedWork {
  word: ModelWord
  work: ModelWork
}

/**
 * The model that a chat names for an automation's run: by its word, else, for short work that comes often (FDB-1), a small one of the default
 * connection. Null: the default. Only one that a chat may name (`agentModelsOf`), so that a person who goes on with the chat finds it in the list.
 */
export async function modelOfAutomation(tx: OrgTx, projectId: string, { word, work }: WordedWork, wordsOn: boolean): Promise<AgentChatModelChoice | null> {
  const list = await agentModelsOf(tx, projectId)
  const byWord = wordsOn ? await modelForWork(tx, await agentWorkspaceOf(tx, projectId), word, work, (model) => offersModel(list, model)) : null
  if (byWord) return { connection: byWord.connection, model: byWord.model }
  return MODEL_KIND_OF_WORK[work] === 'quick' ? pickQuickModel(list) : null
}

/** The model of a job that an automation started, or of an answer that follows a skill, by its word; null: the default. */
export async function modelByWord(tx: OrgTx, projectId: string, { word, work }: WordedWork): Promise<NamedModel | null> {
  const model = await modelForWork(tx, await agentWorkspaceOf(tx, projectId), word, work)
  return model ? namedModel(model) : null
}

/** Whether `choice` is one of the listed models. */
export function offersModel(list: Pick<AgentModels, 'models'>, choice: AgentChatModelChoice): boolean {
  return list.models.some((m) => m.connection === choice.connection && m.model === choice.model)
}

/** 400 `validation_failed` at `body.model` unless the chat may name `choice` (null names the default: always). */
export async function refuseUnofferedModel(tx: OrgTx, projectId: string, choice: AgentChatModelChoice | null): Promise<void> {
  if (choice === null) return
  if (offersModel(await modelsToChoose(tx, projectId), choice)) return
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
  if (!offersModel(await modelsToChoose(tx, projectId), choice)) return { fallback: true }
  return { llmConnection: `${ORG_CONNECTION_SLUG_PREFIX}${choice.connection}`, model: choice.model, fallback: false }
}

/** The AI connection an answer runs on. */
export interface TurnConnection {
  /** As the request names it to the runner; nothing for the workspace's default. */
  named: { llmConnection?: string; model?: string }
  /** The chat's model is no longer offered. */
  fallback: boolean
  /** SRC-15: who gets what the answer reads. */
  model: ModelReader
}

/**
 * The connection an answer of a chat runs on: the chat's own model while it is offered, else Nexgile's when the project is on it
 * (ACC-5: it is never the workspace's default, so the request names it), else `otherwise`, the workspace's default.
 */
export async function connectionOfTurn(
  tx: OrgTx,
  projectId: string,
  choice: AgentChatModelChoice | null,
  opts: { modelsOn: boolean; hosted: HostedModelGate | null; otherwise?: TurnConnection['named'] },
): Promise<TurnConnection> {
  const chosen = await turnModelOf(tx, projectId, choice, opts.modelsOn)
  const isHosted = !chosen.llmConnection && (await agentReadiness(tx, projectId, { flagOn: true, canFix: false, hosted: opts.hosted })).hostedModel === 'in_use'
  const named = chosen.llmConnection && chosen.model ? { llmConnection: chosen.llmConnection, model: chosen.model } : isHosted ? { llmConnection: HOSTED_RUNNER_SLUG } : (opts.otherwise ?? {})
  return { named, fallback: chosen.fallback, model: await modelOfConnection(tx, named.llmConnection) }
}

/** The model a chat names, or null (the default). */
export const choiceOfChat = (chat: { modelConnection: string | null; modelId: string | null } | null): AgentChatModelChoice | null =>
  chat && chat.modelConnection !== null && chat.modelId !== null ? { connection: chat.modelConnection, model: chat.modelId } : null
