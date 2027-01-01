/**
 * WHL-2: the agent job `change_feature_tree`: a person says in words what the tree of the product should be, and the agent makes the
 * changes (docs/specs/recovery-runs.md#the-tree-of-the-product; `@nexgile/spec-model/product-tree-asks`).
 *
 * - Only `askTree` creates it; SAG-01's create route does not list the kind. One at a time changes a tree, and nobody approves it meanwhile.
 * - The agent gets the tree and the person's words, and nothing else: no file and no tool.
 * - Its changes are made on the tree of the moment in which it answers, in one transaction, as the change of the person who asked. What a
 *   person changed since stays, and what is approved stays. The whole answer is one step that can be taken back.
 * - A job that ends without an answer says so beside the tree, and the tree is as it was.
 */
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { decideTree, type ProductFeature, type ProductTreeContext } from '@nexgile/spec-model/product-tree'
import { buildTreeAskPrompt, makeAskedChanges, parseTreeAskAnswer, type AskedTreeChange } from '@nexgile/spec-model/product-tree-asks'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { RECOVERY_TREE_LIMITS, type AgentJobErrorCode, type AnswerRecoveryTreeBody } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { AgentJobTargetGone } from '../agent-jobs/document-kinds.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { refuseOtherFields, saveReport } from '../agent-jobs/kinds/report.ts'
import { configuredAgentJobsEnv, createAgentJobWith, invalid, registerAgentJobKind, type AgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { authorizeSpecs } from '../authz.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { projectWritingStandard } from '../templates.ts'
import { filesLeftOut } from './left-out.ts'
import { RECOVERY_FLAG, said } from './service.ts'
import { modelByStep } from './step-models.ts'
import { decisionOf, toldAgent } from './tree-decisions.ts'
import { readRun, type RunRow } from './store.ts'
import { contextOf, isOpen, openTree, refused, storeTree, type OpenTree } from './tree-service.ts'
import { endAsk, insertAsk, insertChange, readAsk, readAskOfJob, readBeside, readFeatures, setAskJob, writeQuestions, type TreeQuestionRow } from './tree-store.ts'

export const TREE_ASK_KIND = 'change_feature_tree'
const L = RECOVERY_TREE_LIMITS

export interface TreeAskEnv {
  jobs: () => AgentJobsEnv
  /** The switches, for the organisation and the person who asked. */
  isOn: (ctx: { orgId: string; userId: string }) => boolean
}

let own: { deps: AppDeps; env: AgentJobsEnv } | null = null

export const treeAskEnv = (deps: AppDeps): TreeAskEnv => ({
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  jobs: () => configuredAgentJobsEnv() ?? (own?.deps === deps ? own : (own = { deps, env: agentJobsEnvOf(deps) })).env,
  isOn: (ctx) => ([RECOVERY_FLAG, FULL_DEPTH_FLAG] as const).every((flag) => deps.flags.isEnabled(flag, ctx)),
})

/** The agent job's kind (API and worker roles). Returns the function that removes it. */
export const startTreeAsks = (deps: AppDeps): (() => void) => registerAgentJobKind(treeAskKind(() => treeAskEnv(deps)))

/** Asks the agent; 409 `tree_asked` while it changes the tree already. */
export async function askTree(env: TreeAskEnv, tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, words: string): Promise<RunRow> {
  const tree = await openTree(tx, projectId, runId)
  await askAgent(env, tx, ctx, actor, tree, words)
  return tree.run
}

/** The id of what it was asked for. */
async function askAgent(env: TreeAskEnv, tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, { run, features }: OpenTree, words: string): Promise<string> {
  if (features.length > 0 && features.every((f) => f.approvedAt !== null)) throw refused('tree_approved', 'Every feature is approved, so the tree stays as it is.')
  const text = await enforceText(tx, words, L.askChars)
  const id = Bun.randomUUIDv7()
  const at = new Date(ctx.now())
  if (!(await insertAsk(tx, run, { id, userId: actor.userId, text }, at))) throw refused('tree_asked', 'The agent is changing the tree already.')
  const job = await createAgentJobWith(env.jobs(), tx, { projectId: run.projectId, kind: TREE_ASK_KIND, treeAsk: { runId: run.id, features: features.length }, requestedBy: actor.userId, source: 'person', leftOutFiles: await filesLeftOut(tx, run), ...(run.modelWord ? { model: run.modelWord } : {}), ...(actor.meta ? { meta: actor.meta } : {}) })
  await setAskJob(tx, id, job.id)
  await said(tx, ctx, actor, run, 'tree_asked')
  return id
}

/**
 * WHL-7: an answer to one of the questions beside the tree of a product without code. The tree was made as if the recommended answer was
 * given, so that one needs no agent; any other has the agent change the tree, as if the person had said it in words. An answer can be another
 * one later, also when a part of the tree is approved already: what is approved stays, and the pages to come are written with the answer.
 *
 * #2421: a feature that the answer asks for is no idea of the agent any more, and it is in the tree again when somebody had left it out. That is a
 * change that can be taken back, and the answer goes back with it.
 */
export async function answerTree(env: TreeAskEnv, tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, body: AnswerRecoveryTreeBody): Promise<RunRow> {
  const tree = await openTree(tx, projectId, runId)
  const { run, features } = tree
  const questions = (await readBeside(tx, run.id)).questions ?? []
  const question = questions.find((q) => q.id === body.questionId)
  const option = body.option ?? null
  if (!question || (option !== null && !question.options[option])) throw refused('tree_question_gone', 'The tree has no such question or answer.')
  const text = option === null ? await enforceText(tx, body.text!, L.answerTextChars) : question.options[option]!.label
  const before = question.answer
  const ask = before?.askId ? await readAsk(tx, run.id, before.askId) : null
  // the same answer once more, from another tab or a second press
  if (before && before.option === option && before.text === text && ask?.state !== 'failed') return run
  if (body.seen !== undefined && (before?.at ?? null) !== body.seen) throw refused('tree_question_answered', 'Somebody else answered this question meanwhile. Look at that answer, then answer again.')
  const isSo = option === question.recommended && !before?.askId
  const mayChange = features.length === 0 || features.some((f) => f.approvedAt === null)
  const askId = isSo || !mayChange ? null : await askAgent(env, tx, ctx, actor, tree, `${question.text}\n→ ${text}`)
  const at = new Date(ctx.now())
  const answered: TreeQuestionRow = { ...question, answer: { option, text, userId: actor.userId, at: at.toISOString(), askId } }
  const decision = decisionOf(answered)
  // what the agent changes for it comes with the answer of the agent, as one step
  const stored = askId !== null || decision === null ? null : await storeTree(tx, run, features, decideTree(features, decision, await contextOf(tx, projectId, 'person')), at)
  const stepId = stored ? await insertChange(tx, run, { userId: actor.userId, ...stored }, at) : null
  if (stepId !== null) answered.answer!.stepId = stepId
  if (before && (askId ?? stepId) !== null) answered.answer!.was = before
  await writeQuestions(tx, run.id, questions.map((q) => (q === question ? answered : q)), at)
  if (askId === null) await said(tx, ctx, actor, run, 'tree_question_answered', stored ? { features: stored.featureIds.length } : {})
  return stored ? { ...run, treeVersion: stored.treeVersion } : run
}

/**
 * What the changes of the agent make of the tree. In a product without code they are made because a person decided something: that is what asks for the
 * features that they add or want. An answer to a question of the tree then does what it does by itself, and the features that the agent added
 * for it are named with it, so that the same answer finds them once it was another one meanwhile.
 */
async function madeFor(tx: OrgTx, run: RunRow, asked: AskedTree, features: readonly ProductFeature[], changes: readonly AskedTreeChange[], at: Date): Promise<ReturnType<typeof makeAskedChanges<ProductFeature>>> {
  const ctx: ProductTreeContext = await contextOf(tx, run.projectId, 'agent')
  if (!run.isNew) return makeAskedChanges(features, asked.then, changes, ctx)
  const { questions = [] } = await readBeside(tx, run.id)
  const question = questions.find((q) => q.answer?.askId === asked.askId)
  const decision = question ? decisionOf(question) : null
  const made = makeAskedChanges(features, asked.then, changes, { ...ctx, decision: decision?.source ?? toldAgent(asked.text) })
  if (!question || !decision) return made
  const option = question.answer!.option
  if (option !== null) {
    const there = new Set(features.map((f) => f.id))
    const added = made.features.flatMap((f) => (there.has(f.id) ? [] : [f.id]))
    const wants = [...(question.options[option]!.wants ?? []), ...added].slice(-L.answerWants)
    if (added.length > 0) await writeQuestions(tx, run.id, questions.map((q) => (q === question ? { ...q, options: q.options.map((o, i) => (i === option ? { ...o, wants } : o)) } : q)), at)
  }
  return { ...made, features: decideTree(made.features, decision, ctx) }
}

/** What `onResult` needs from the time the prompt was made. */
interface AskedTree {
  runId: string
  askId: string
  /** What the person asked. */
  text: string
  /** The tree that the agent was shown. */
  then: ProductFeature[]
}

/** The agent's texts as they may be stored; the refusal of the organisation's rules for personal data comes back as null. */
async function clean(tx: OrgTx, answer: string, changes: readonly AskedTreeChange[]): Promise<{ answer: string; changes: AskedTreeChange[] } | null> {
  const text = (s: string, max: number) => enforceText(tx, redactSecretsInText(s), max)
  const own = async (c: AskedTreeChange): Promise<AskedTreeChange> => {
    switch (c.do) {
      case 'add':
        return { ...c, name: await text(c.name, L.nameChars), sentence: await text(c.sentence, L.sentenceChars) }
      case 'rename':
        return { ...c, ...(c.name === undefined ? {} : { name: await text(c.name, L.nameChars) }), ...(c.sentence === undefined ? {} : { sentence: await text(c.sentence, L.sentenceChars) }) }
      case 'divide': {
        const parts = []
        for (const p of c.parts) parts.push({ ...p, name: await text(p.name, L.nameChars), sentence: await text(p.sentence, L.sentenceChars) })
        return { ...c, parts }
      }
      case 'leave_out':
        return c.reason === undefined ? c : { ...c, reason: await text(c.reason, L.reasonChars) }
      default:
        return c
    }
  }
  try {
    const out = []
    for (const c of changes) out.push(await own(c))
    return { answer: await text(answer, L.answerChars), changes: out }
  } catch (err) {
    if (err instanceof ApiError && err.code === 'personal_data_refused') return null
    throw err
  }
}

export function treeAskKind(envOf: () => TreeAskEnv): AgentJobKind {
  return {
    kind: TREE_ASK_KIND,
    automatable: false,
    modelOf: modelByStep('tree'),

    async authorize(tx, actor, input, env) {
      refuseOtherFields(input, ['target', 'instruction', 'selection', 'specId', 'documentId', 'workItemIds', 'sources'])
      if (!input.treeAsk) throw invalid('body.kind', 'is not a kind of agent job')
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId: input.projectId })
      const { runId, features } = input.treeAsk
      return { specId: null, documentId: null, target: null, baseVersions: [], result: { kind: TREE_ASK_KIND, runId, counts: { features } } }
    },

    async buildRequest(tx, job) {
      const { requestedBy } = job
      if (!requestedBy) throw new AgentJobTargetGone('requester_deleted')
      if (!envOf().isOn({ orgId: job.orgId, userId: requestedBy })) throw new AgentJobTargetGone('turned_off', 'feature_disabled')
      const ask = await readAskOfJob(tx, job.id)
      if (!ask?.ask || ask.state !== 'working') throw new AgentJobTargetGone('run_deleted')
      const run = await readRun(tx, ask.runId, { projectId: job.projectId })
      if (!run || !isOpen(run)) throw new AgentJobTargetGone('run_ended')
      const features = await readFeatures(tx, run.id)
      const { language } = await projectWritingStandard(tx, job.projectId)
      return { prompt: buildTreeAskPrompt({ text: ask.ask, features, language: EARS_LANGUAGES[language].englishName, isNew: run.isNew }), context: { runId: run.id, askId: ask.id, text: ask.ask, then: features } satisfies AskedTree, noFiles: true }
    },

    async onResult(jobs, job, result, raw) {
      const { runId, askId, then } = raw as AskedTree
      const { requestedBy, orgId, projectId } = job
      if (!requestedBy) return { error: 'target_gone', detail: 'requester_deleted' }
      if (!envOf().isOn({ orgId, userId: requestedBy })) return { error: 'feature_disabled', status: 'canceled' }
      const read = parseTreeAskAnswer(result.reply, { sentenceChars: L.sentenceChars })
      if (!read) return { error: 'no_verdict', detail: 'no_tree_changes_block' }
      const ended = await jobs.db.withOrg(
        orgId,
        async (tx): Promise<{ made: number; skipped: number } | { error: AgentJobErrorCode; detail: string }> => {
          const run = await readRun(tx, runId, { projectId, lock: true })
          if (!run || !isOpen(run)) return { error: 'target_gone', detail: 'run_ended' }
          try {
            await (jobs.checkSpecs ?? authorizeSpecs)(tx, { userId: requestedBy, source: 'person' }, 'document.edit', { projectId })
          } catch (err) {
            if (err instanceof ApiError) return { error: 'target_gone', detail: 'no_access' }
            throw err
          }
          const said = await clean(tx, read.answer, read.changes)
          if (!said) return { error: 'no_verdict', detail: 'personal_data' }
          const features = await readFeatures(tx, runId)
          const at = new Date(jobs.now())
          const { features: after, skipped } = await madeFor(tx, run, raw as AskedTree, features, said.changes, at)
          const left = read.unusable + skipped.filter((s) => s.why !== 'no_change').length
          const stored = await storeTree(tx, run, features, after, at)
          const ends = stored ? ({ state: 'made', ...stored } as const) : ({ state: 'nothing' } as const)
          if (!(await endAsk(tx, runId, askId, { ...ends, answer: said.answer || null, skipped: left }, at))) return { error: 'target_gone', detail: 'run_deleted' }
          await tellPeople(tx, jobs, run, stored ? 'tree_changed' : 'tree_answered', stored?.featureIds.length ?? 0, requestedBy)
          return { made: stored?.featureIds.length ?? 0, skipped: left }
        },
        { userId: requestedBy, name: 'specs.recovery.tree_ask_result' },
      )
      if ('error' in ended) return ended
      await saveReport(jobs, job, (r) => ({ ...r, counts: { features: then.length, changed: ended.made, skipped: ended.skipped } }))
      return { suggestionCount: 0, skippedCount: ended.skipped }
    },

    async onEndedWithout(tx, job) {
      const ask = await readAskOfJob(tx, job.id)
      if (!ask) return
      const jobs = envOf().jobs()
      const run = await readRun(tx, ask.runId, { projectId: job.projectId })
      if (!run || !(await endAsk(tx, run.id, ask.id, { state: 'failed', error: job.errorCode ?? (job.status === 'canceled' ? 'canceled' : 'turn_failed') }, new Date(jobs.now())))) return
      await tellPeople(tx, jobs, run, 'tree_answered', 0, job.requestedBy)
    },
  }
}

const tellPeople = (tx: OrgTx, jobs: AgentJobsEnv, run: RunRow, change: 'tree_changed' | 'tree_answered', features: number, userId: string | null) =>
  said(tx, jobs.events, userId === null ? null : { userId, source: 'agent' }, run, change, { features })
