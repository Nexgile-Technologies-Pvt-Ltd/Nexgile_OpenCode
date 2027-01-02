/**
 * AGT-7: the model of an Ask the agent chat.
 *
 * A chat answers on the organisation's default shared AI connection (WEB-17, ACC-2), unless its person chose a model:
 * one of the models of a shared connection that reaches the project's agent workspace (a scope of `all`, or `selected`
 * with that workspace; never `selected` before the project has a workspace, as `defaultConnectionFacts` reads it) and
 * that the organisation's **Allowed models** match (`isModelAllowed`, the globs the runner enforces too).
 *
 * - `modelsToChoose` lists them for the picker (`specs.agentModels.list`), with the default first (`agentModelsOf`): the default
 *   connection's default model when allowed, else its first allowed model, else none (the runner picks then). A connection that
 *   was made with a key alone has the models that are known of its provider, the same that stand behind the words (`namesOf`). A guest has
 *   none to choose from: which connections the organisation has is not theirs to know, so their chats take the default.
 * - `refuseUnofferedModel` holds `create` and `update` to that list: 400 `validation_failed` at `body.model` with the
 *   key `specs.agent.chat.model.notAllowed`, so a forged choice is refused like a stale one.
 * - `turnModelOf` checks the chat's choice again when a turn starts: still offered, the turn names the connection
 *   (`org-<slug>`) and the model to the runner; no longer offered (a connection deleted or no longer shared with the
 *   workspace, a model removed from it, or the policy changed), the default answers and the answer says so
 *   (`model_fallback`). With the kill switch `specs.agent_chat_models` off, every turn uses the default and nothing is
 *   noted: the choice is kept for when the switch is back on.
 *
 * TIM-2, with `specs.full_depth`: a chat has a word (Recommended, Strong, Quick) in place of a name, and keeps a named model that it has.
 * - `modelOfChat` turns the word into a model when the turn starts, by the kind of work (`workOfTurn`): writing and checking go to the strong one,
 *   finding and sorting to the quick one, the rest to the one between them. The helpers of an answer only find and read, so with Recommended
 *   they get the quick one, unless it is on another connection that may not have what the answer's model may, or the other way round (SRC-15).
 * - The answer keeps what its word stood for (`StoredAnswerModel`), and what was different: a stand-in for a model that is away, or another one than
 *   the person's last answer of that kind had.
 *
 * Nothing here reads a key: the names, slugs and model ids only.
 */
import type { ModelReader, OrgTx } from '@nexgile/db'
import { MODEL_KIND_OF_WORK, MODEL_WORD_OF_KIND, modelKindFor, ORG_CONNECTION_SLUG_PREFIX, type AgentChatModelChoice, type AgentModelOption, type AgentModels, type ModelKind, type ModelWord, type ModelWordsFor, type ModelWork, type ProjectModelWords } from '@nexgile/platform-client'
import { isModelAllowed } from '@nexgile/shared/managed-settings/match'
import { ApiError } from '../../http/errors.ts'
import { modelOfConnection } from '../../knowledge/labels/model.ts'
import { HOSTED_RUNNER_SLUG, type HostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import { chosenWords, modelForWork, namesOf, offerOf, wordsOf } from '../../modules/ai-settings/model-words.ts'
import { readAiPolicy } from '../../modules/ai-settings/service.ts'
import { workOfQuestion } from '@nexgile/spec-model/question-work'
import { readSkillFrontMatter } from '@nexgile/spec-model/skills'
import type { StoredAnswerModel } from '../agent-jobs/answer-model.ts'
import { agentReadiness, agentWorkspaceOf } from '../agent-jobs/readiness.ts'
import { pricesOfAnswers, pricesOfRuns } from '../agent-jobs/work-price.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import type { LongRun } from './workflow-caps.ts'
import { seesPictures, type ModelAddress } from './sees-pictures.ts'
import { readableSkill } from './skills.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** The message key of a model a chat may not name (the web app's sentence). */
export const MODEL_NOT_ALLOWED = 'specs.agent.chat.model.notAllowed'

interface ConnectionRow {
  slug: string
  name: string
  models: unknown
  default_model: string | null
  provider_type: string
  preset_id: string
  base_url: string | null
  model_details: ModelAddress['details']
  reaches: boolean
}

/** The models the project's agent may answer with, and the default (see the module's comment). */
export async function agentModelsOf(tx: OrgTx, projectId: string): Promise<AgentModels> {
  const workspaceId = await agentWorkspaceOf(tx, projectId)
  const policy = await readAiPolicy(tx)
  const rows = await tx.named('specs.agent_models.connections')<ConnectionRow>`
    select c.slug, c.name, c.models, c.default_model, c.provider_type, c.preset_id, c.base_url, c.model_details,
      (c.workspace_scope = 'all' or (${workspaceId}::uuid is not null and exists (
        select 1 from org_ai_connection_workspaces w
        where w.org_id = ${tx.orgId} and w.connection_id = c.id and w.workspace_id = ${workspaceId}::uuid))) as reaches
    from org_ai_connections c
    where c.org_id = ${tx.orgId}
    order by ${nameOrder(tx, tx.fragment`c.name`)}, c.slug`
  const allowed = (model: string) => isModelAllowed({ ...(policy.allowedModels !== null ? { allowedModels: policy.allowedModels } : {}) }, model)
  const models: AgentModelOption[] = []
  let fallback: AgentModels['default'] = null
  for (const r of rows) {
    if (!r.reaches) continue
    const usable = namesOf(r).filter(allowed)
    // DPH-8: which of them can look at a picture, where that is known
    const sight = (model: string | null) => {
      const sees = model === null ? undefined : seesPictures({ presetId: r.preset_id, baseUrl: r.base_url, details: r.model_details }, model)
      return sees === undefined ? {} : { seesPictures: sees }
    }
    for (const model of usable) models.push({ connection: r.slug, connectionName: r.name, model, ...sight(model) })
    if (r.slug === policy.defaultConnectionSlug) {
      const model = r.default_model && allowed(r.default_model) ? r.default_model : (usable[0] ?? null)
      fallback = { connection: r.slug, connectionName: r.name, model, ...sight(model) }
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
export async function quickModelOf(tx: OrgTx, projectId: string, wordsOn: boolean, { suggests = false }: { suggests?: boolean } = {}): Promise<NamedModel | null> {
  const chosen = wordsOn ? await modelForWork(tx, await agentWorkspaceOf(tx, projectId), 'recommended', 'summary', { suggests }) : null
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
  const byWord = wordsOn ? await modelForWork(tx, await agentWorkspaceOf(tx, projectId), word, work, { may: (model) => offersModel(list, model) }) : null
  if (byWord) return { connection: byWord.connection, model: byWord.model }
  return MODEL_KIND_OF_WORK[work] === 'quick' ? pickQuickModel(list) : null
}

/** The model of a job that an automation started, or of an answer that follows a skill, by its word; null: the default. */
export async function modelByWord(tx: OrgTx, projectId: string, { word, work }: WordedWork, { suggests = false }: { suggests?: boolean } = {}): Promise<NamedModel | null> {
  const model = await modelForWork(tx, await agentWorkspaceOf(tx, projectId), word, work, { suggests })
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

/** The project works on Nexgile's own model (ACC-5): there is only that one, whatever a word stands for. */
export const isOnHosted = async (tx: OrgTx, projectId: string, hosted: HostedModelGate | null): Promise<boolean> =>
  (await agentReadiness(tx, projectId, { flagOn: true, canFix: false, hosted })).hostedModel === 'in_use'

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
  const isHosted = !chosen.llmConnection && (await isOnHosted(tx, projectId, opts.hosted))
  const named = chosen.llmConnection && chosen.model ? { llmConnection: chosen.llmConnection, model: chosen.model } : isHosted ? { llmConnection: HOSTED_RUNNER_SLUG } : (opts.otherwise ?? {})
  return { named, fallback: chosen.fallback, model: await modelOfConnection(tx, named.llmConnection) }
}

/** The model a chat names, or null (the default). */
export const choiceOfChat = (chat: { modelConnection: string | null; modelId: string | null } | null): AgentChatModelChoice | null =>
  chat && chat.modelConnection !== null && chat.modelId !== null ? { connection: chat.modelConnection, model: chat.modelId } : null

// ── the words (TIM-2) ───────────────────────────────────────────────────────

/** Whether a chat has the three words: `specs.full_depth`, while both the words and the choice for a chat are on. */
export const chatWordsOn = (isOn: (flag: typeof FULL_DEPTH_FLAG | 'specs.model_words' | 'specs.agent_chat_models', who: { orgId: string; userId: string }) => boolean, who: { orgId: string; userId: string }): boolean =>
  isOn(FULL_DEPTH_FLAG, who) && isOn('specs.model_words', who) && isOn('specs.agent_chat_models', who)

/** 403 `feature_disabled` for a word while a chat has none. */
export function refuseWord(isOn: boolean, word: ModelWord | null | undefined): void {
  if (word && !isOn) throw new ApiError('feature_disabled', undefined, { details: { flag: FULL_DEPTH_FLAG } })
}

/** The word whose model does this work whatever the question says: for a chat that begins with work that is known, such as sorting feedback. */
export const wordForWork = ({ word, work }: WordedWork): ModelWord => MODEL_WORD_OF_KIND[modelKindFor(word, work)]

const CHECKING: ReadonlySet<LongRun> = new Set<LongRun>(['review', 'parity', 'missing_topics', 'compare_releases'])

/** What a turn does: longer work is writing, unless its skill checks something; else the words of the question say it. */
export function workOfTurn(longWork: LongRun | null, question: string): ModelWork {
  if (longWork === null || longWork === 'helpers') return workOfQuestion(question)
  return CHECKING.has(longWork) ? 'check' : 'build'
}

/** CWK-7: the word of a skill that says how hard its work is, for a person who may read it. */
export async function wordOfSkill(tx: OrgTx, who: { userId: string; projectId: string }, skillId: string): Promise<ModelWord | null> {
  const skill = await readableSkill(tx, who, skillId)
  return (skill && readSkillFrontMatter(skill.markdown).model) ?? null
}

export interface ModelByWord {
  named: NamedModel
  stored: StoredAnswerModel
}
export interface ModelOfChat extends ModelByWord {
  /** The model of the answer's helpers, when they have another one. */
  helpers: NamedModel | null
}

/** The model behind a word now, with what the answer keeps of it. `before`: what the same word stood for the last time. */
async function modelNow(tx: OrgTx, workspaceId: string | null, { word, work }: WordedWork, before: (kind: ModelKind) => Promise<string | null>): Promise<ModelByWord | null> {
  const now = await modelForWork(tx, workspaceId, word, work, { suggests: true })
  if (!now) return null
  const last = await before(now.kind)
  return {
    named: namedModel(now),
    stored: {
      word,
      work,
      kind: now.kind,
      connection: now.connection,
      model: now.model,
      ...(now.insteadOf ? { insteadOf: now.insteadOf } : {}),
      ...(last !== null && last !== now.model && last !== now.insteadOf ? { before: last } : {}),
    },
  }
}

/** The person's last answer of this kind in the project, in one of the chats that they used last. */
async function modelBefore(tx: OrgTx, turn: { projectId: string; userId: string; messageId: string }, word: ModelWord, kind: ModelKind): Promise<string | null> {
  const [row] = await tx.named('specs.agent_chat.model_before')<{ model: string | null }>`
    select a.model from (
      select id from spec_agent_chats where org_id = ${tx.orgId} and project_id = ${turn.projectId} and user_id = ${turn.userId} and deleted_at is null order by updated_at desc limit 20
    ) c cross join lateral (
      select m.answer_model ->> 'model' as model, m.created_at from spec_agent_chat_messages m
      where m.org_id = ${tx.orgId} and m.chat_id = c.id and m.role = 'agent' and m.id <> ${turn.messageId}
        and m.answer_model ->> 'kind' = ${kind} and m.answer_model ->> 'word' = ${word}
      order by m.created_at desc, m.id desc limit 1
    ) a order by a.created_at desc limit 1`
  return row?.model ?? null
}

/** The model that a chat's word stands for in this turn (see the module's comment). Null while nothing is on offer: the default answers. */
export async function modelOfChat(tx: OrgTx, turn: { projectId: string; userId: string; messageId: string }, { word, work }: WordedWork): Promise<ModelOfChat | null> {
  const workspaceId = await agentWorkspaceOf(tx, turn.projectId)
  const now = await modelNow(tx, workspaceId, { word, work }, (kind) => modelBefore(tx, turn, word, kind))
  if (!now) return null
  const quick = word === 'recommended' && now.stored.kind !== 'quick' ? await modelForWork(tx, workspaceId, 'quick', 'read', { suggests: true }) : null
  const isOther = quick !== null && (quick.connection !== now.stored.connection || quick.model !== now.stored.model)
  const mayRead = isOther && (await modelOfConnection(tx, namedModel(quick).llmConnection)) === (await modelOfConnection(tx, now.named.llmConnection))
  return mayRead ? { ...now, helpers: namedModel(quick), stored: { ...now.stored, helpers: quick.model } } : { ...now, helpers: null }
}

/** The same for a draft beside a page, or another job: what the word stood for in the person's last job of this kind is said too. */
export const modelOfJob = async (tx: OrgTx, job: { id: string; projectId: string; requestedBy: string | null }, { word, work }: WordedWork): Promise<ModelByWord | null> =>
  modelNow(tx, await agentWorkspaceOf(tx, job.projectId), { word, work }, async (kind) => {
    const [row] = await tx.named('specs.agent_jobs.model_before')<{ model: string | null }>`
      select answer_model ->> 'model' as model from agent_jobs
      where org_id = ${tx.orgId} and project_id = ${job.projectId} and requested_by = ${job.requestedBy} and id <> ${job.id} and created_at > now() - interval '60 days'
        and answer_model ->> 'kind' = ${kind} and answer_model ->> 'word' = ${word}
      order by created_at desc limit 1`
    return row?.model ?? null
  })

/**
 * `specs.modelWords.get` with `for`: what each word stands for there and what it costs. For the project's agent only the models that reach its
 * workspace count, and there is nothing to choose while it works on Nexgile's own model. A guest is told no price.
 */
export async function pricedWords(tx: OrgTx, projectId: string, of: ModelWordsFor, hosted: HostedModelGate | null): Promise<ProjectModelWords> {
  const { words: chosen } = await chosenWords(tx)
  const isAgent = of === 'agent'
  const offer = await offerOf(tx, isAgent ? await agentWorkspaceOf(tx, projectId) : undefined)
  const words = wordsOf(offer, chosen, { suggests: isAgent })
  if (isAgent && words.canChoose && (await isOnHosted(tx, projectId, hosted))) return { ...words, canChoose: false }
  const [person] = words.words ? await tx.named('specs.model_words.no_guest')<{ member: boolean }>`select public.no_guest() as member` : []
  return person?.member ? { ...words, prices: await (isAgent ? pricesOfAnswers : pricesOfRuns)(tx, offer, chosen) } : words
}
