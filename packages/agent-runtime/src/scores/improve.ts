/**
 * The step `improve` (FLW-6, docs/agents/scores.md): several answers to the same input, a score for each, and the best one goes on. Each round
 * gets the best answer so far with what was missing in it. It ends when an answer is good enough, when all are made, when two rounds bring
 * nothing better, or when the budget has no room for another one. Then the best one so far counts.
 */
import { afterRound, NO_ROUNDS, sizeOfRound, whyStop } from '@nexgile/agent-spec/scores'
import { compareDecimals, type ImproveStep } from '@nexgile/agent-spec/schema'
import { isUsedUp, type SharedBudget } from '../agent-step/budget.ts'
import { CallRecord } from '../agent-step/call-record.ts'
import type { AgentStepResult, Draft } from '../agent-step/types.ts'
import type { DurableContext, Json, JudgeSaid, RunRecord, RunScope } from '../contracts/index.ts'
import { shortReason } from '../evals/rate.ts'
import type { NotAsked } from './ask.ts'

/** What an answer is worth. `code` of `none`: that of whoever could not say it. */
export type Scored = { kind: 'scored'; score: string; /** What was said about it, whole. */ said: string; judges: readonly JudgeSaid[] } | { kind: 'none'; code: string; message: string }

export interface ImproveServices {
  ctx: DurableContext
  record: Pick<RunRecord, 'append'>
  /** One answer of the agent. `key`: its place in the run. */
  make(key: string, draft: Draft, rests: readonly string[]): Promise<AgentStepResult>
  /** `writers`: the models that have written this answer, and those before it that it knows. */
  score(key: string, made: Extract<AgentStepResult, { kind: 'done' }>, writers: ReadonlySet<string>): Promise<Scored>
  /** The best answer goes on, unless somebody has to decide about it first. `output`: what goes on. */
  decide(key: string): Promise<{ kind: 'done'; output: Json } | { kind: 'failed'; code: string; message: string; attemptId: string | null }>
}

export interface Improving {
  scope: RunScope
  workflowId: string
  /** The key of the step, for the record. */
  step: string
  /** The highest score that there is, or null for a rule that names none. */
  most: string | null
  /** What the input rests on. */
  rests: readonly string[]
  /** That of the step, and those of its case. An answer that they have no room for ends the step. */
  budgets: readonly SharedBudget[]
  /** The failures that every other answer would have too. */
  isFinal(code: string): boolean
}

export type Improved = { kind: 'done'; output: Json; rests: string[] } | (NotAsked & { attemptId?: string | null })

/** `score` and `said` are missing for an answer that failed, or that nobody could score. */
interface One {
  number: number
  round: number
  answer?: Json
  score?: string
  said?: string
  writers: readonly string[]
  problem?: { code: string; message: string; attemptId?: string | null }
}

/** `keyOf`: the place of an answer in the run, by its number. */
export async function improve(step: Pick<ImproveStep, 'good_from' | 'at_once' | 'max' | 'without_gain'>, keyOf: (number: number) => string, of: Improving, services: ImproveServices): Promise<Improved> {
  const { ctx } = services
  const { most } = of
  const actor = { kind: 'workflow', id: of.workflowId } as const
  const written = new CallRecord({ ctx, record: services.record, scope: of.scope, step: of.step, actor })
  const rests = new Set(of.rests)
  const all: One[] = []
  let rounds = NO_ROUNDS
  let best: One | null = null

  const one = async (number: number, round: number, known: One | null): Promise<One> => {
    const place = keyOf(number)
    const made = await services.make(place, { number, most: step.max, best: known && { answer: known.answer!, score: outOf(known.score!, most), said: known.said! } }, [...rests])
    const own = { number, round, writers: [...new Set([...(known?.writers ?? []), ...made.models])] }
    for (const id of made.observationIds) seen.add(id)
    if (made.kind === 'failed') return { ...own, problem: { code: made.code, message: made.message, attemptId: made.attemptId } }
    const scored = await services.score(place, made, new Set(own.writers))
    const { output: answer } = made
    if (scored.kind === 'none') return { ...own, answer, problem: { code: scored.code, message: `Nobody could score it. ${scored.message}` } }
    const { score, said, judges } = scored
    await written.write(`${place}/scored`, [{ type: 'answer.scored', v: 1, step: of.step, number, round, answer, score, most, reason: shortReason(said), judges: [...judges] }])
    return { ...own, answer, score, said }
  }

  /** What the answers of a round have read. It counts from the next round on, so each answer of a round begins with the same. */
  const seen = new Set<string>()
  for (let round = 1; ; round++) {
    const known: One | null = best
    const made: One[] = await ctx.all(Array.from({ length: sizeOfRound(rounds, step) }, (_, index) => () => one(all.length + index + 1, round, known)), { atOnce: step.at_once })
    for (const id of seen) rests.add(id)
    all.push(...made)
    const problems = made.flatMap(({ problem }) => problem ?? [])
    const ends = problems.find(({ code }) => code === 'overdue' || code === 'action_unknown')
    if (ends) return { kind: 'failed', ...ends } as Improved
    for (const each of made) if (each.score !== undefined && (best === null || compareDecimals(each.score, best.score!) > 0)) best = each
    const spent = problems.find(({ code, message }) => isUsedUp({ code, message }, of.budgets))
    rounds = afterRound(rounds, made.map(({ score }) => score ?? null), spent !== undefined)
    const stopped = whyStop(rounds, step)
    if (best === null) {
      const [first] = problems
      const isOver = stopped !== null || problems.every(({ code }) => of.isFinal(code))
      if (isOver) return { kind: 'failed', ...(spent ?? first!), message: `${all.length === 1 ? 'The answer has no score.' : `None of the ${all.length} answers has a score.`} ${(spent ?? first!).message}` } as Improved
      continue
    }
    if (stopped === null) continue
    const decided = await services.decide(keyOf(best.number))
    if (decided.kind === 'failed') return decided as Improved
    return {
      kind: 'done',
      rests: [...rests],
      output: {
        best: decided.output,
        score: best.score!,
        ...(most !== null && { most }),
        stopped,
        answers: all.map(({ number, round: at, score, said, problem }) => ({ number, round: at, ...(score !== undefined && { score, reason: shortReason(said!) }), ...(problem && { problem: shortReason(problem.message) }) })),
      },
    }
  }
}

/** "3.8 of 5" */
const outOf = (score: string, most: string | null): string => (most === null ? score : `${score} of ${most}`)
