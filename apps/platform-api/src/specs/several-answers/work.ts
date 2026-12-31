/**
 * NXT-2: the work itself: each model answers alone, each judges all answers without their names, and one of them writes what is left
 * (docs/specs/ask-the-agent.md#ask-several).
 *
 * - **What one says is kept at once**, so a program that is killed goes on with what is there. Only when the sources or the question read
 *   otherwise now does it begin anew: answers from different sources cannot be held beside each other.
 * - **One that fails is missing, and nothing more.** It gets a second try when it failed soon. With one answer left, that is the answer. A judge
 *   that gives no order is not counted. When the strongest cannot write what is left, the next one does; when none can, the answer in the first
 *   place stands for it.
 * - **No model is told of another one**: not that others are asked, not whose an answer is, and not that one of those that it judges is its own.
 */
import { throughOutage } from '@nexgile/db'
import type { SeveralAnswerKey, SeveralAnswersReason } from '@nexgile/platform-client'
import { buildAnswerPrompt, buildJudgePrompt, buildResultPrompt, joinJudgements, orderFor, parseAnswer, parseJudgement, parseResult, withoutModelNames, type AskedQuestion, type OneAnswer } from '@nexgile/spec-model/several-answers'
import { noteFiles } from '../../knowledge/labels/kept.ts'
import { agentModelsOf, namedModel, offersModel } from '../agent-chat/models.ts'
import { readChat, readMessages } from '../agent-chat/store.ts'
import type { AgentJobOutcome } from '../agent-jobs/service.ts'
import { TurnNotAnswered, TurnsOver, type JobTurns, type OneQuestion, type TurnProblem } from '../agent-jobs/turns.ts'
import { afterEnd, endIn, settleCost, type SeveralEnd } from './end.ts'
import type { SeveralEnv } from './env.ts'
import { linked } from './links.ts'
import { collectSources } from './sources.ts'
import { answeredOf, changeSeveral, heldRow, isOver, NOTHING_SAID, paidIn, readSeveral, type Said, type SeveralChange, type SeveralRow } from './store.ts'

export interface SeveralJob {
  orgId: string
  jobId: string
  userId: string
}

/** How long one may take for each step. All three together stay below four minutes. */
const ANSWER_MS = 120_000
const JUDGE_MS = 60_000
const RESULT_MS = 55_000
/** One that failed so soon is asked again. */
const SOON = 0.25

const OF_PROBLEM: Readonly<Record<TurnProblem, SeveralAnswersReason>> = { cost_limit: 'cost_limit', timeout: 'timeout', turn_failed: 'not_answered', runner_unavailable: 'runner_unavailable' }
const OF_REASON = { cost_limit: 'cost_limit', timeout: 'timeout', runner_unavailable: 'runner_unavailable' } as const
const OVER: AgentJobOutcome = { error: 'canceled', status: 'canceled' }

export async function answerTogether(env: SeveralEnv, job: SeveralJob, turns: JobTurns): Promise<AgentJobOutcome> {
  try {
    return await work(env, job, turns)
  } catch (err) {
    if (err instanceof TurnsOver) await settleCost(env, job.orgId, job.jobId)
    throw err
  }
}

async function work(env: SeveralEnv, job: SeveralJob, turns: JobTurns): Promise<AgentJobOutcome> {
  const begun = await begin(env, job)
  if (!begun) return OVER
  const { asked } = begun
  let row = begun.row
  const keep = async (change: (now: SeveralRow) => SeveralChange) => {
    row = await write(env, job, change)
  }
  const factor = (env.answerMs ?? ANSWER_MS) / ANSWER_MS

  // each alone
  await everyone(row.models.filter((m) => !row.course.answers[m.key]), async (model) => {
    const said = await say(turns, { prompt: buildAnswerPrompt(asked), model: namedModel(model), timeoutMs: ANSWER_MS * factor }, parseAnswer, { again: true })
    await keep(({ course }) => ({ course: { ...course, answers: { ...course.answers, [model.key]: said } } }))
  })
  const keys = answeredOf(row)
  if (keys.length === 0) return ended(env, job, { state: 'failed', reason: worst(Object.values(row.course.answers)) })
  if (keys.length === 1) return ended(env, job, { state: 'done', text: linked(row.course.answers[keys[0]!]!.said!.text, row.sources.list) })

  // each judges all of them
  const names = row.models.flatMap((m) => [m.model, m.connectionName])
  const matter = [asked.question, ...asked.sources.map((s) => `${s.name}\n${s.text}`)].join('\n')
  const without = new Map(keys.map((key): [SeveralAnswerKey, OneAnswer] => {
    const { headline, points, text } = row.course.answers[key]!.said!
    const clean = (words: string) => withoutModelNames(words, names, matter)
    return [key, { headline: clean(headline), points: points.map(clean), text: clean(text) }]
  }))
  await everyone(row.models.filter((m) => without.has(m.key) && !row.course.judgements[m.key]), async (model) => {
    const order = orderFor(keys, model.key, row.id)
    const said = await say(turns, { prompt: buildJudgePrompt(asked, order.map((key) => without.get(key)!)), model: namedModel(model), thinking: 'low', timeoutMs: JUDGE_MS * factor }, (reply) => parseJudgement(reply, order))
    await keep(({ course }) => ({ course: { ...course, judgements: { ...course.judgements, [model.key]: said } } }))
  })

  // what is left, from the strongest that can say it
  if (row.course.result === null) {
    const { judgements } = row.course
    const prompt = buildResultPrompt(asked, { answers: keys.map((key) => ({ key, ...without.get(key)! })), judgements: keys.flatMap((key) => judgements[key]?.said ?? []) })
    let costUsd = 0
    let last: Awaited<ReturnType<typeof say<NonNullable<ReturnType<typeof parseResult>>>>> | null = null
    for (const model of row.models.filter((m) => without.has(m.key))) {
      last = await say(turns, { prompt, model: namedModel(model), thinking: 'low', timeoutMs: RESULT_MS * factor }, (reply) => parseResult(reply, keys))
      costUsd += last.costUsd
      // what no other one can help with either
      if (last.said || last.reason === 'cost_limit' || last.reason === 'runner_unavailable') break
    }
    await keep(({ course }) => ({ course: { ...course, result: { ...last!, costUsd } } }))
  }
  const { result, judgements } = row.course
  const [first] = joinJudgements(keys, Object.fromEntries(keys.map((key) => [key, judgements[key]?.said ?? null]))).toSorted((a, b) => a.place - b.place)
  const missing = [...Object.values(judgements), result!].some((s) => s.reason === 'cost_limit') ? 'cost_limit' : null
  return ended(env, job, { state: 'done', text: linked(result?.said?.recommendation ?? row.course.answers[first!.key]!.said!.text, row.sources.list), reason: missing })
}

/** Runs them beside each other, and waits for all: one that is stopped has to say what it cost. */
async function everyone<T>(all: readonly T[], run: (one: T) => Promise<void>): Promise<void> {
  const ends = await Promise.allSettled(all.map(run))
  for (const end of ends) if (end.status === 'rejected') throw end.reason
}

/** What one model says to one question, as far as it can be read. */
async function say<T>(turns: JobTurns, question: OneQuestion & { timeoutMs: number }, read: (reply: string) => T | null, { again = false }: { again?: boolean } = {}): Promise<Said<T>> {
  const began = Date.now()
  let costUsd = 0
  for (let isFirst = true; ; isFirst = false) {
    try {
      const { reply, costUsd: cost } = await turns.askOne({ ...question, timeoutMs: question.timeoutMs - (Date.now() - began) })
      costUsd += cost
      const said = read(reply)
      return { said, reason: said ? null : 'not_answered', costUsd }
    } catch (err) {
      if (!(err instanceof TurnNotAnswered)) throw err
      costUsd += err.costUsd
      const isSoon = Date.now() - began < question.timeoutMs * SOON
      if (!again || !isFirst || !isSoon || err.problem !== 'turn_failed') return { said: null, reason: OF_PROBLEM[err.problem], costUsd }
    }
  }
}

/** Why nobody answered: what a person can do something about goes first. */
function worst(said: ReadonlyArray<Said<unknown>>): SeveralAnswersReason {
  const reasons = said.flatMap((s) => s.reason ?? [])
  return (['cost_limit', 'runner_unavailable', 'timeout', 'refused'] as const).find((r) => reasons.includes(r)) ?? 'not_answered'
}

// ── the row ─────────────────────────────────────────────────────────────────

/** Changes the row, unless it is over: then nothing goes on. Safe to do twice. */
async function write(env: SeveralEnv, { orgId, jobId, userId }: SeveralJob, change: (now: SeveralRow) => SeveralChange): Promise<SeveralRow> {
  return throughOutage(() =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const held = await heldRow(tx, { jobId })
        if (!held || isOver(held.row.state)) throw new TurnsOver()
        return changeSeveral(tx, held.row, change(held.row))
      },
      { userId, name: 'specs.several_answers.keep' },
    ),
  )
}

async function begin(env: SeveralEnv, job: SeveralJob): Promise<{ row: SeveralRow; asked: AskedQuestion } | null> {
  const { orgId, jobId, userId } = job
  const about = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readSeveral(tx, { jobId })
      if (!row || isOver(row.state)) return null
      const chat = await readChat(tx, row.chatId)
      const all = await readMessages(tx, row.chatId)
      const at = all.findIndex((m) => m.id === row.questionId)
      const question = all[at]
      if (!chat || !question) return null
      const offered = await agentModelsOf(tx, row.projectId)
      return { row, question, context: question.context === undefined ? chat.context : question.context, before: all.slice(0, at), away: row.models.filter((m) => !offersModel(offered, m)) }
    },
    { userId, name: 'specs.several_answers.question' },
  )
  if (!about) return null
  const { row: before, question, context, away } = about
  const { asked, kept, sha, given, keptFiles } = await collectSources(env, orgId, {
    projectId: before.projectId, userId, text: question.text, context, references: question.references, connections: before.models.map((m) => m.connection), before: about.before, question,
  })
  const at = new Date(env.now())
  // the organisation may have taken a model away since it was asked
  const refused = Object.fromEntries(away.map((m) => [m.key, { said: null, reason: 'refused', costUsd: 0 } satisfies Said<OneAnswer>]))
  const row = await write(env, job, (now) => {
    const isSame = now.sourcesSha === sha
    const course = isSame ? now.course : NOTHING_SAID
    return {
      state: 'working', startedAt: now.startedAt ?? at, sourcesSha: sha, sources: { list: kept, leftOut: asked.leftOut },
      costUsd: now.costUsd + (isSame ? 0 : paidIn(now.course)),
      course: { ...course, answers: { ...refused, ...course.answers } },
    }
  })
  await env.db.withOrg(orgId, (tx) => tx.readFilesAs({ userId }, () => noteFiles(tx, { messageId: row.messageId }, { given, kept: keptFiles })), { userId, name: 'specs.several_answers.note_files' })
  return { row, asked }
}

async function ended(env: SeveralEnv, { orgId, jobId, userId }: SeveralJob, end: SeveralEnd): Promise<AgentJobOutcome> {
  const over = await throughOutage(() =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const held = await heldRow(tx, { jobId })
        return held ? endIn(env, tx, held, end) : null
      },
      { userId, name: 'specs.several_answers.finish' },
    ),
  )
  afterEnd(env.chats(), over)
  if (!over) {
    // the line to the database can be lost after it was written and before anybody heard of it
    const row = await env.db.withOrg(orgId, (tx) => readSeveral(tx, { jobId }), { userId, name: 'specs.several_answers.finished' })
    if (row?.state !== end.state) return OVER
  }
  if (end.state !== 'failed') return { suggestionCount: 0, skippedCount: 0 }
  return { error: end.reason in OF_REASON ? OF_REASON[end.reason as keyof typeof OF_REASON] : 'turn_failed' }
}
