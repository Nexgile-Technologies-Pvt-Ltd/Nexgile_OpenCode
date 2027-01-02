/**
 * Has a model answer a question about a pull request (PRQ-5, docs/cloud/review-pull-requests.md): in a job, so that the page does not wait. No workspace starts for
 * it: the model gets the change, and the files that it names come from the Git host, at the commit of the question, as long as the person may open the repository.
 *
 * What it wrote is paid: it is saved through a short outage of the database. A model or a Git host that does not answer now is asked again, three times in all.
 */
import { throughOutage, type OrgTx } from '@nexgile/db'
import { PULL_REQUEST_EXPLANATION_PROBLEMS, type PullRequestExplanationProblem, type PullRequestQuestion } from '@nexgile/platform-client'
import { standingIn } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { filePage } from '../../specs/repo-sync/host-pages.ts'
import { ownerAndName } from '../../specs/repo-sync/store.ts'
import { isKeptFrom, ModelRefused } from '../../wiki/model.ts'
import { mayRead } from '../access.ts'
import type { Spent } from '../explain/store.ts'
import { ChangedLines, linesAt } from '../lines.ts'
import { problemOf, type PullRequestReader } from '../read.ts'
import type { PeopleReviewsEnv } from '../review/env.ts'
import { repositoryById, type RepositoryRow } from '../store.ts'
import { forModel } from '../explain/question.ts'
import { answeredIn, ASK_LIMITS, askOf, sourceOf, wantedFile, type SourceFile } from './question.ts'
import { holdOn, holdQuestion, letQuestionGo, questionsOf, saveAnswer, type HeldQuestion, type KeptAnswer, type QuestionRow } from './store.ts'

export const ANSWER_JOB = 'pull_requests.answer'

const SECOND = 1_000
/** Longer than one request to a model may take (wiki/model.ts). */
const HELD_MS = 7 * 60 * SECOND
const TRIES = 3
const PAUSES_MS = [10 * SECOND, 40 * SECOND] as const
const FORGOTTEN_MS = 90 * SECOND
const NAMES_MS = 15 * SECOND
const FILE_MAX_BYTES = 1_000_000

export const orderAnswer = (env: Pick<PeopleReviewsEnv, 'queue' | 'now'>, tx: OrgTx, id: string, at: Date): Promise<string> => {
  const isSoon = at.getTime() <= env.now()
  return env.queue.enqueue({ kind: ANSWER_JOB, orgId: tx.orgId, payload: { questionId: id }, dedupeKey: `${ANSWER_JOB}:${id}:${Math.floor(at.getTime() / SECOND)}`, maxAttempts: 3, ...(isSoon ? { isSoon } : { runAt: at }) }, tx)
}

/** It waits, and nobody works on it: the program that had it is gone, or its job never came. */
export const isForgotten = (row: QuestionRow, now: number): boolean =>
  (row.state === 'writing' && row.heldUntil!.getTime() < now) || (row.state === 'waiting' && row.askedAt.getTime() < now - FORGOTTEN_MS - PAUSES_MS[1])

export const questionView = (row: QuestionRow): PullRequestQuestion => ({
  id: row.id, question: row.question, place: row.place, head: row.headSha, askedAt: row.askedAt.toISOString(), state: row.state === 'waiting' ? 'writing' : row.state, problem: row.problem,
  answer: row.answer?.text ?? null, places: row.answer?.places ?? [], read: row.answer?.read ?? [], model: row.model,
})

/** It ends here: with a reason that the page says, or for its next try. */
class Ends extends Error {
  override readonly name = 'AnswerEnds'
  constructor(readonly problem: PullRequestExplanationProblem, readonly isPassing = false) {
    super(`No answer: ${problem}`)
  }
}
const NO_SPEND: Spent = { tokensIn: 0, tokensOut: 0, usd: 0 }
const isProblem = (code: string): code is PullRequestExplanationProblem => (PULL_REQUEST_EXPLANATION_PROBLEMS as readonly string[]).includes(code)

export async function answer(env: PeopleReviewsEnv, reader: PullRequestReader, orgId: string, id: string, signal: AbortSignal): Promise<void> {
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, run, { name: `pull_requests.${name}` })
  const now = env.now()
  const held = await inOrg('question_hold', (tx) => holdQuestion(tx, id, new Date(now), new Date(now + HELD_MS)))
  if (!held) return
  let spent = NO_SPEND
  try {
    const { content, model } = await write(env, reader, orgId, held, signal, (s) => {
      spent = { tokensIn: spent.tokensIn + s.tokensIn, tokensOut: spent.tokensOut + s.tokensOut, usd: spent.usd + s.usd }
    })
    await throughOutage(() => inOrg('question_save', (tx) => saveAnswer(tx, held, content, model, spent, new Date(env.now()))))
  } catch (err) {
    const ends = err instanceof Ends ? err : isHostTrouble(err) ? new Ends('host', true) : null
    // each answer that could not be used was paid: one more try is enough
    const isLast = held.tries >= (ends?.problem === 'answer' ? 2 : TRIES) || !(ends?.isPassing ?? true)
    env.log.warn('A question about a pull request was not answered', { event: 'pull_requests.not_answered', org_id: orgId, repository_id: held.repositoryId, problem: ends?.problem ?? 'internal', tries: held.tries, error: err instanceof Error ? err.name : 'unknown' })
    await throughOutage(() => inOrg('question_let_go', async (tx) => {
      const isMine = await letQuestionGo(tx, held, isLast ? (ends?.problem ?? 'busy') : null, spent)
      if (!isLast && isMine) await orderAnswer(env, tx, held.id, new Date(env.now() + (PAUSES_MS[held.tries - 1] ?? PAUSES_MS[1])))
    }))
    // something of ours went wrong: the job says so, and what is above has settled the row
    if (!ends && isLast) throw err
  }
}
const isHostTrouble = (err: unknown): boolean => (err instanceof ApiError && (err.code === 'unavailable' || err.code === 'conflict' || err.code === 'not_found')) || problemOf(err) !== null

async function write(env: PeopleReviewsEnv, reader: PullRequestReader, orgId: string, held: HeldQuestion, signal: AbortSignal, spend: (spent: Spent) => void): Promise<{ content: KeptAnswer; model: string }> {
  const { repositoryId, number, headSha, userId } = held
  const { repository, isMember, earlier } = await env.db.withOrg(orgId, async (tx) => ({
    repository: await repositoryById(tx, repositoryId, env.gitHubUrl), isMember: (await standingIn(tx, userId)) !== null,
    earlier: (await questionsOf(tx, held, 20)).flatMap((q) => (q.id !== held.id && q.askedAt < held.askedAt && q.answer ? [{ question: q.question, answer: q.answer.text }] : [])).slice(-ASK_LIMITS.earlier),
  }), { userId, name: 'pull_requests.question_about' })
  if (!env.isOn(orgId) || !env.isAiOn(orgId)) throw new Ends('no_model')
  if (!repository || !isMember || !env.isHostOn(orgId, repository.provider) || !(await mayRead(env, { orgId, userId }, repositoryId))) throw new Ends('host')
  // of a commit that is not the newest any more only what is still in memory can be had: then it is about the newest one
  const { request } = await reader.request(orgId, repository, number)
  const head = request.headSha
  const [{ files: all, groups }, commits, names] = await Promise.all([
    reader.differences(orgId, repository, number, head), reader.commits(orgId, repository, number, head).then((c) => c.commits, () => []), namesAt(env, orgId, repository, head),
  ])
  const model = await env.answers.of(orgId, null, { userId, repositoryIds: [repositoryId] })
  if (!model) throw new Ends('no_model')
  const isKept = (path: string): boolean => isKeptFrom(model, path)
  const files = forModel(all, isKept)
  const changed = new ChangedLines(files)
  const marked = held.place && head === headSha ? linesAt(held.place, changed) : null
  const read: SourceFile[] = []
  const missing: string[] = []
  const about = { title: request.title, body: request.body, headRef: request.headRef, baseRef: request.baseRef, commits }
  for (let round = 1; round <= ASK_LIMITS.rounds; round += 1) {
    if (round > 1 && !(await env.db.withOrg(orgId, (tx) => holdOn(tx, held, new Date(env.now() + HELD_MS)), { name: 'pull_requests.question_hold_on' }))) throw new Ends('busy')
    const isLast = round === ASK_LIMITS.rounds
    const question = askOf({ about, files, groups, names, place: marked && held.place, marked: marked?.lines ?? null, question: held.question, earlier, read, missing, isLast })
    let said
    try {
      const reply = await model.ask(question, { signal, maxTokens: ASK_LIMITS.answerTokens })
      spend(reply)
      said = answeredIn(reply.text, { changed, read, mask: question.mask })
    } catch (err) {
      if (!(err instanceof ModelRefused)) throw err
      spend({ ...NO_SPEND, usd: err.usd })
      throw new Ends(isProblem(err.problem) ? err.problem : 'busy', err.isPassing && err.problem !== 'budget')
    }
    if (!said || ('read' in said && isLast)) throw new Ends('answer', true)
    if (!('read' in said)) {
      const at = { provider: repository.provider, htmlUrl: repository.htmlUrl }
      const places = said.places.map((p) => {
        const commit = p.side === 'new' ? head : request.baseSha
        return { ...p, url: commit === null ? null : filePage(at, { path: p.path, commit, from: p.from, to: p.to > p.from ? p.to : null }) }
      })
      return { content: { text: said.text, places, read: [...new Set(read.map((f) => f.path))].slice(0, 40) }, model: model.name }
    }
    missing.push(...said.read.filter((name) => isKept(wantedFile(name)?.path ?? '')))
    await more(env, orgId, repository, head, said.read.filter((name) => !isKept(wantedFile(name)?.path ?? '')), read, missing)
  }
  throw new Ends('answer')
}

/** Reads what the model asked for, as long as there is room. */
async function more(env: PeopleReviewsEnv, orgId: string, repository: RepositoryRow, head: string, wanted: readonly string[], read: SourceFile[], missing: string[]): Promise<void> {
  const host = env.files(orgId, repository)
  const ref = { orgId, repositoryId: repository.id, ...ownerAndName(repository.fullName) }
  const files = wanted.flatMap((said) => wantedFile(said) ?? [])
  const found = await Promise.all(files.map(async (file) => ({ file, bytes: (await host.readFileAt(ref, head, file.path, FILE_MAX_BYTES))?.bytes ?? null })))
  for (const { file, bytes } of found) {
    const left = ASK_LIMITS.readChars - read.reduce((n, f) => n + f.lines.reduce((m, l) => m + Math.min(l.length, 1_000) + 8, 0), 0)
    const source = bytes ? sourceOf(bytes, file, left) : null
    if (source && !read.some((f) => f.path === source.path && f.from <= source.from && f.to >= source.to)) read.push(source)
    else if (!source) missing.push(file.path)
  }
}

/** The names of the files at a commit; null: the host does not give them in time. */
async function namesAt(env: PeopleReviewsEnv, orgId: string, repository: RepositoryRow, head: string): Promise<string[] | null> {
  const host = env.files(orgId, repository)
  const ref = { orgId, repositoryId: repository.id, ...ownerAndName(repository.fullName) }
  const read = async (): Promise<string[] | null> => {
    const commit = await host.getCommit(ref, head)
    return commit && (await host.readTreeListing(ref, commit.treeSha)).entries.flatMap((e) => (e.type === 'blob' ? [e.path] : []))
  }
  const late = Promise.withResolvers<null>()
  const timer = setTimeout(() => late.resolve(null), NAMES_MS)
  try {
    return await Promise.race([read().catch(() => null), late.promise])
  } finally {
    clearTimeout(timer)
  }
}

export function registerAnswerJob(registry: JobRegistry, of: () => { env: PeopleReviewsEnv; reader: PullRequestReader }): void {
  if (registry.has(ANSWER_JOB)) return
  registry.register(ANSWER_JOB, {
    samplePayload: { questionId: '01a2273d-97a2-7000-9e62-918f72541c84' },
    maxAttempts: 3,
    // somebody waits for it in front of the page
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)), isFirst: true, isWaiting: true },
    async handler(payload, ctx) {
      if (!ctx.orgId) return
      const { env, reader } = of()
      await answer(env, reader, ctx.orgId, (payload as { questionId: string }).questionId, ctx.signal)
    },
  })
}
