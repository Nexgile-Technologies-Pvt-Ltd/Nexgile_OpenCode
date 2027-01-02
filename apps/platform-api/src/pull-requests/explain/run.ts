/**
 * Has a model write the explanation of a pull request (PRQ-4, docs/cloud/read-pull-requests.md): one question for one commit, in a job, so that the page does
 * not wait and a program that stops takes nothing with it.
 *
 * What the model wrote is paid: it is saved through a short outage of the database. A model or a Git host that does not answer now is asked again, three times
 * in all. When the pull request has a new commit before the model was asked, nothing is asked: nobody reads about the old one.
 */
import { throughOutage, type OrgTx } from '@nexgile/db'
import { PULL_REQUEST_EXPLANATION_PROBLEMS, type PullRequestExplanation, type PullRequestExplanationProblem } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { isKeptFrom, ModelRefused } from '../../wiki/model.ts'
import type { PullRequestsEnv } from '../env.ts'
import { problemOf, type Change, type PullRequestReader } from '../read.ts'
import { repositoryById } from '../store.ts'
import { explainedIn, saidView, stillThere } from './answer.ts'
import { forModel, QUESTION_LIMITS, questionOf } from './question.ts'
import { dropExplanation, holdExplanation, letExplanationGo, saveExplanation, type ExplanationRow, type HeldExplanation, type Spent } from './store.ts'

export const EXPLAIN_JOB = 'pull_requests.explain'

const SECOND = 1_000
/** Longer than a question may take (wiki/model.ts). */
const HELD_MS = 7 * 60 * SECOND
const TRIES = 3
const PAUSES_MS = [10 * SECOND, 40 * SECOND] as const
/** So long the job may not have begun before somebody who looks orders it once more. */
const FORGOTTEN_MS = 90 * SECOND

export const orderExplanation = (env: PullRequestsEnv, orgId: string, id: string, at: Date, tx?: OrgTx): Promise<string> => {
  const isSoon = at.getTime() <= env.now()
  return env.queue.enqueue({ kind: EXPLAIN_JOB, orgId, payload: { explanationId: id }, dedupeKey: `${EXPLAIN_JOB}:${id}:${Math.floor(at.getTime() / SECOND)}`, maxAttempts: 3, ...(isSoon ? { isSoon } : { runAt: at }) }, tx)
}

/** It waits, and nobody works on it: the program that had it is gone, or its job never came. */
export const isForgotten = (row: ExplanationRow, now: number): boolean =>
  (row.state === 'writing' && row.heldUntil !== null && row.heldUntil.getTime() < now) || (row.state === 'waiting' && row.askedAt.getTime() < now - FORGOTTEN_MS - PAUSES_MS[1])

/** It ends here: with a reason that the page says, or for its next try. */
class Ends extends Error {
  override readonly name = 'ExplanationEnds'
  constructor(readonly problem: PullRequestExplanationProblem, readonly isPassing = false) {
    super(`No explanation: ${problem}`)
  }
}

const NO_SPEND: Spent = { tokensIn: 0, tokensOut: 0, usd: 0 }
const isProblem = (code: string): code is PullRequestExplanationProblem => (PULL_REQUEST_EXPLANATION_PROBLEMS as readonly string[]).includes(code)

export async function explain(env: PullRequestsEnv, reader: PullRequestReader, orgId: string, id: string, signal: AbortSignal): Promise<void> {
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, run, { name: `pull_requests.${name}` })
  const now = env.now()
  const held = await inOrg('explanation_hold', (tx) => holdExplanation(tx, id, new Date(now), new Date(now + HELD_MS)))
  if (!held) return
  let spent = NO_SPEND
  try {
    const { content, model } = await write(env, reader, orgId, held, signal, (s) => {
      spent = { tokensIn: spent.tokensIn + s.tokensIn, tokensOut: spent.tokensOut + s.tokensOut, usd: spent.usd + s.usd }
    })
    await throughOutage(() => inOrg('explanation_save', (tx) => saveExplanation(tx, held, content, model, spent, new Date(env.now()))))
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'conflict' || err.code === 'not_found')) return throughOutage(() => inOrg('explanation_drop', (tx) => dropExplanation(tx, held)))
    const ends = err instanceof Ends ? err : isHostTrouble(err) ? new Ends('host', true) : null
    // each answer that could not be used was paid: one more try is enough
    const isLast = held.tries >= (ends?.problem === 'answer' ? 2 : TRIES) || !(ends?.isPassing ?? true)
    env.log.warn('A pull request was not explained', { event: 'pull_requests.not_explained', org_id: orgId, repository_id: held.repositoryId, problem: ends?.problem ?? 'internal', tries: held.tries, error: err instanceof Error ? err.name : 'unknown' })
    await throughOutage(() => inOrg('explanation_let_go', async (tx) => {
      await letExplanationGo(tx, held, isLast ? (ends?.problem ?? 'busy') : null, spent)
      if (!isLast) await orderExplanation(env, orgId, held.id, new Date(env.now() + (PAUSES_MS[held.tries - 1] ?? PAUSES_MS[1])), tx)
    }))
    // something of ours went wrong: the job says so, and what is above has settled the row
    if (!ends && isLast) throw err
  }
}
const isHostTrouble = (err: unknown): boolean => (err instanceof ApiError && err.code === 'unavailable') || problemOf(err) !== null

async function write(env: PullRequestsEnv, reader: PullRequestReader, orgId: string, held: HeldExplanation, signal: AbortSignal, spend: (spent: Spent) => void) {
  if (!env.isAiOn(orgId)) throw new Ends('no_model')
  const { repositoryId, number, headSha } = held
  const repository = await env.db.withOrg(orgId, (tx) => repositoryById(tx, repositoryId, env.gitHubUrl), { name: 'pull_requests.repository' })
  if (!repository || !env.isHostOn(orgId, repository.provider)) throw new ApiError('not_found')
  const { request } = await reader.at(orgId, repository, number, headSha)
  const { files, groups } = await reader.differences(orgId, repository, number, headSha)
  // what the commits say helps, and is not worth to fail for
  const commits = await reader.commits(orgId, repository, number, headSha).then((c) => c.commits, () => [])
  const model = await env.models.of(orgId, null, { userId: held.askedBy, repositoryIds: [repositoryId] })
  const question = questionOf({ title: request.title, body: request.body, headRef: request.headRef, baseRef: request.baseRef, commits }, forModel(files, (path) => model !== null && isKeptFrom(model, path)), groups)
  if (!question) throw new Ends('nothing')
  if (!model) throw new Ends('no_model')
  try {
    const answer = await model.ask(question, { signal, maxTokens: QUESTION_LIMITS.answerTokens })
    spend(answer)
    const content = explainedIn(answer.text, files, question)
    if (!content) throw new Ends('answer', true)
    return { content, model: model.name }
  } catch (err) {
    if (!(err instanceof ModelRefused)) throw err
    spend({ ...NO_SPEND, usd: err.usd })
    throw new Ends(isProblem(err.problem) ? err.problem : 'busy', err.isPassing && err.problem !== 'budget')
  }
}

export const NOTHING_YET: PullRequestExplanation = { state: 'none', problem: null, head: null, what: [], order: [], risks: [], untested: [], leftOut: 0, model: null, writtenAt: null }

/** `files`: the difference of the commit that the page shows, to find the lines of an explanation of another one; null: it cannot be had now. */
export function explanationView(rows: { here: ExplanationRow | null; before: ExplanationRow | null }, files: readonly Change[] | null): PullRequestExplanation {
  const { here, before } = rows
  const state = here === null ? 'none' : here.state === 'waiting' ? 'writing' : here.state
  const from = here?.content ? here : files ? before : null
  if (!from?.content) return { ...NOTHING_YET, state, problem: here?.problem ?? null }
  const content = from === here ? from.content : stillThere(from.content, files!)
  return {
    state, problem: here?.problem ?? null, head: from.headSha, what: saidView(content.what), order: content.order, risks: saidView(content.risks), untested: saidView(content.untested), leftOut: content.leftOut,
    model: from.model, writtenAt: from.writtenAt?.toISOString() ?? null,
  }
}

export function registerExplainJob(registry: JobRegistry, envOf: () => PullRequestsEnv, readerOf: () => PullRequestReader): void {
  if (registry.has(EXPLAIN_JOB)) return
  registry.register(EXPLAIN_JOB, {
    samplePayload: { explanationId: '01a2273d-97a2-7000-9e62-918f72541c84' },
    maxAttempts: 3,
    // somebody waits for it in front of the page
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)), isFirst: true, isWaiting: true },
    async handler(payload, ctx) {
      const env = envOf()
      const { explanationId } = payload as { explanationId: string }
      if (!ctx.orgId || !env.isOn(ctx.orgId)) return
      await explain(env, readerOf(), ctx.orgId, explanationId, ctx.signal)
    },
  })
}
