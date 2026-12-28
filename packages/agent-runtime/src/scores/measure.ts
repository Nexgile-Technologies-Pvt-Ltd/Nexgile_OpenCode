/**
 * A step `classify` and many cases whose class people have marked (FLW-6): how sure is the model of each one? From that Studio sets the scores
 * right. No workflow runs. The model gets the same questions as in a run, and what the area hides, refuses or stops holds here too. Whoever
 * orders it keeps the marks of people to themselves.
 */
import type { ContentChecks, Decimal, Json, ModelAnswer, ModelClient, ModelMessage } from '../contracts/index.ts'
import { whyNotToModel } from '../evals/not-to-model.ts'
import { shortReason } from '../evals/rate.ts'
import { sum } from '../models/decimal.ts'
import { type Asked, type Asking, MOST_REPAIRS, neverUsable, readAsked, whyNoAnswer } from './ask.ts'
import { classifyBy, type Deciding } from './classify.ts'

export interface CaseToClassify {
  id: string
  /** What the step looks at. */
  of: Json
}
export interface CaseClassified {
  id: string
  /** Null: there is no result, and the reason says why. */
  said: { class: string; score: string } | null
  reason: string
}
export interface CasesClassified {
  /** In the order in which they were given. */
  cases: CaseClassified[]
  costUsd: Decimal
}

export interface ClassifyCasesOptions {
  areaId: string
  models: Pick<ModelClient, 'call'>
  /** The rules of the area for what goes to a model. */
  content: Pick<ContentChecks, 'check'>
  /** Until the time is over, or the signal has fired. */
  sleep(ms: number, signal: AbortSignal): Promise<void>
}

/** So many cases are looked at at the same time. A vendor that is asked for more says 429, and then everything waits. */
const AT_ONCE = 8
/** How long a case waits for a model that is away or has too much to do, each time. Then it has no result. */
const WAITS_MS = [5_000, 20_000, 60_000]
const LONGEST_WAIT_MS = 120_000
/** What can be over in a minute, and has cost nothing. */
const AWAY = new Set(['no_connection', 'rate_limited', 'server_error'])

/** Rejects only with the reason of `signal`: whatever else goes wrong with one case is said there. */
export async function classifyCases({ set_right: _, ...step }: Deciding, cases: readonly CaseToClassify[], { areaId, models, content, sleep }: ClassifyCasesOptions, signal: AbortSignal): Promise<CasesClassified> {
  const costs: Decimal[] = []

  const call = async (asking: Asking, messages: ModelMessage[]): Promise<ModelAnswer> => {
    const { role, instructions, mostTokens, chances } = asking
    for (let round = 0; ; round++) {
      const answer = await models.call({ areaId, releaseDigest: '', role, instructions, messages: [...messages], tools: [], maxOutputTokens: mostTokens, ...(chances && { chances }) }, signal)
      costs.push(answer.costUsd ?? '0')
      if (answer.kind !== 'failed' || !AWAY.has(answer.code) || round === WAITS_MS.length) return answer
      await sleep(Math.min(Math.max(WAITS_MS[round]!, answer.retryAfterMs ?? 0), LONGEST_WAIT_MS), signal)
      signal.throwIfAborted()
    }
  }
  const ask = async (asking: Asking): Promise<Asked> => {
    const messages: ModelMessage[] = [{ role: 'user', text: asking.text }]
    for (let asked = 1; ; asked++) {
      const answer = await call(asking, messages)
      if (answer.kind === 'failed') return whyNoAnswer(answer, AWAY.has(answer.code))
      const read = readAsked(answer, asking.form, asking.mostTokens)
      if (read.kind === 'value') return { kind: 'answered', value: read.value, model: answer.model, ...(answer.chances && { chances: answer.chances }) }
      if (asked > MOST_REPAIRS) return neverUsable(read, asked)
      messages.push(answer.message, { role: 'user', text: read.problem })
    }
  }

  const once = async ({ id, of }: CaseToClassify): Promise<Omit<CaseClassified, 'id'>> => {
    const checked = await content.check({ areaId, caseId: id, place: 'to_model', value: of }, signal)
    if (checked.verdict !== 'pass') return { said: null, reason: whyNotToModel(checked) }
    const result = await classifyBy(step, checked.value as Json, { ask: (_nth, asking) => ask(asking), sideBySide: (all) => Promise.all(all.map((one) => one())) })
    if (result.kind === 'failed') return { said: null, reason: shortReason(result.message) }
    const { class: chosen, score, reason } = result.output as { class: string; score: string; reason: string }
    return { said: { class: chosen, score }, reason }
  }

  const done: CaseClassified[] = []
  let next = 0
  const worker = async (): Promise<void> => {
    for (let index = next++; index < cases.length; index = next++) {
      signal.throwIfAborted()
      const one = cases[index]!
      const said = await once(one).catch((error: unknown) => {
        signal.throwIfAborted()
        // the signs of hidden values could not be kept, or a check of others broke: then nothing went to a model
        return { said: null, reason: shortReason(`It was not looked at: ${error instanceof Error ? error.message : 'nobody knows why'}`) }
      })
      done[index] = { id: one.id, ...said }
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, cases.length) }, worker))
  return { cases: done, costUsd: sum(costs) }
}
