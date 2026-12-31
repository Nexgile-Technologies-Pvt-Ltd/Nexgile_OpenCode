/**
 * PAS-1: the job `specs.past_work.collect` reads the history of one repository, the newest first, without asking an agent:
 *
 * 1. **What was merged**, from the runner of the project's agent workspace, whose clone has every commit (`codeHistory:merged`,
 *    docs/cloud/code-history.md#what-was-merged): some at a time, back to the day that a person said, or to the commit up to which
 *    it was read before.
 * 2. **Its pull requests**, from the repository's Git host: their titles and texts say more than a merge does, and an item leads
 *    to them. Where the host cannot list them, the items lead to the commits, and the repository says so.
 *
 * Each part is written with the place where the next one begins, in one transaction: a host that limits its calls, a runner that
 * starts, or a worker that stops costs nothing that was read. After `PARTS_PER_RUN` parts another job goes on. When every
 * repository is read, work.ts goes on.
 *
 * It reads as the person who started it: a repository that they may not open is not read (BRN-4). Texts are kept until they are
 * joined, without contact data, secrets and the names of those who wrote the commits. Logs hold ids, codes and counts.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { PAST_WORK_LIMITS } from '@nexgile/platform-client'
import type { CodeHistoryRequest, MergedWork, MergedWorkAnswer, MergedWorkRequest } from '@nexgile/shared/protocol'
import { MERGED_WORK_LIMITS } from '@nexgile/shared/protocol'
import { ApiError } from '../../http/errors.ts'
import { RetryJobAt, type JobContext, type JobRegistry } from '../../jobs/registry.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { isUnreachableForGood, runnerWorkspaceId, unreachableCode } from '../agent-jobs/runner-workspace.ts'
import { notAnswered, startAgent } from '../code-uses/machine.ts'
import { projectRepositories } from '../design-docs/project-repositories.ts'
import { errorOrWait } from '../recovery/jobs.ts'
import { mergedAnswer } from './answer.ts'
import type { PastWorkEnv } from './env.ts'
import { requestsFound } from './requests.ts'
import { cut, daysOf, kept, People } from './sources.ts'
import {
  countSources,
  insertSources,
  oldestLoose,
  readPastWork,
  readRepository,
  sourcesOfRequests,
  topPlace,
  writePastWork,
  writeRepository,
  writeRequests,
  type NewSource,
  type PastWorkRow,
  type RawText,
  type RepositoryRow,
} from './store.ts'
import { pauseWith, queueWork, whyUnavailable } from './work.ts'

export const PAST_WORK_COLLECT_JOB = 'specs.past_work.collect'
/** Most of them are waits for a machine that starts, or for a host that limits its calls. */
const COLLECT_ATTEMPTS = 60
/** Parts that one job reads before another goes on. */
export const PARTS_PER_RUN = 40
/** A fetch and a part of the history. */
const CALL_MS = 240_000
const STARTING_WAIT_MS = 20_000
const AGAIN_WAIT_MS = 60_000
/** Tries of a runner that does not answer about one repository. */
const TRIES = 6
/** The places of one reading are above those of the reading before it. */
const PLACES_OF_ROUND = 1_000_000
const PEOPLE = 5_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the reading of a history is queued in the transaction of the change only')
    },
  }),
)

/** Has a repository's history read. `why` names the reason once: a second call with the same one adds nothing. */
export async function queueCollect(tx: OrgTx, repositoryRow: string, why: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: PAST_WORK_COLLECT_JOB, payload: { repositoryId: repositoryRow }, dedupeKey: `past-work-collect:${repositoryRow}:${why}`, maxAttempts: COLLECT_ATTEMPTS, ...(at ? { runAt: at } : {}) }, tx)
}

/** Whether a day is before another; null is the beginning of time. */
export const isEarlier = (a: string | null, b: string | null): boolean => b !== null && (a === null || a < b)

/** The commit before which everything is known: none when somebody wants to look further back than the last time. */
const untilOf = (r: RepositoryRow, p: PastWorkRow) => (r.commitSha === null || isEarlier(p.since, r.since) ? null : r.commitSha)

function sourceOf(work: MergedWork, at: Date, place: number, repositoryRow: string, people: People): NewSource {
  const text = (s: string, max: number) => cut(kept(s, people), max)
  const raw: RawText = {
    message: text(work.message, MERGED_WORK_LIMITS.messageChars),
    subjects: work.subjects.slice(0, MERGED_WORK_LIMITS.subjects).map((s) => text(s, MERGED_WORK_LIMITS.subjectChars)),
    isMerge: work.isMerge,
    joins: work.joins,
    commits: work.commits,
    fileCount: work.fileCount,
    request: null,
  }
  return {
    id: Bun.randomUUIDv7(),
    kind: work.isMerge || work.request !== null ? 'merge' : 'commit',
    repositoryRow,
    trackerItemId: null,
    sha: work.commit,
    place,
    at,
    title: '',
    note: '',
    // of a change to files that agents may not read nothing is kept but that it was there
    raw: work.isHidden ? null : raw,
    requestNumber: work.isHidden ? null : work.request,
    name: null,
    url: null,
    tickets: [],
    files: work.files.slice(0, 40).map((f) => f.slice(0, MERGED_WORK_LIMITS.fileChars)),
    leftOut: work.isHidden ? 'hidden' : null,
  }
}

type Answered = Extract<MergedWorkAnswer, { state: 'answered' }>
const samePlace = (a: RepositoryRow, b: RepositoryRow) => a.cursorSha === b.cursorSha && a.cursorSkip === b.cursorSkip && a.worksOver === b.worksOver && a.requestsCursor === b.requestsCursor && a.since === b.since

/** The repository's row while its history is being read, under the lock of the reading; null when that is over, or another job went on meanwhile. */
async function mine(tx: OrgTx, was: RepositoryRow): Promise<{ row: RepositoryRow; past: PastWorkRow } | null> {
  const past = await readPastWork(tx, was.pastWorkId, { lock: true })
  const row = past?.state === 'collecting' ? await readRepository(tx, was.id) : null
  return past && row && (row.state === 'waiting' || row.state === 'reading') && samePlace(row, was) ? { row, past } : null
}

/** Keeps a part of what was merged. */
async function keepWorks(env: PastWorkEnv, tx: OrgTx, was: RepositoryRow, asked: MergedWorkRequest, answer: Answered): Promise<boolean> {
  const now = await mine(tx, was)
  if (!now || (now.past.since !== asked.since)) return false
  const { row, past } = now
  const isFirst = asked.cursor === null
  const room = PAST_WORK_LIMITS.works - (await countSources(tx, past.id))
  const works = answer.works.slice(0, Math.max(0, room))
  const names = [...new Set([...row.people, ...answer.people])].slice(0, PEOPLE)
  const people = new People(names)
  const top = isFirst ? (await topPlace(tx, row.id)) + PLACES_OF_ROUND : row.nextPlace
  const days = daysOf(works, env.now())
  await insertSources(tx, past, works.map((w, i) => sourceOf(w, days[i]!, top - i, row.id, people)), new Date(env.now()))
  const isFull = works.length < answer.works.length
  await writeRepository(tx, {
    ...row,
    state: 'reading',
    error: null,
    headSha: isFirst ? answer.head : row.headSha,
    cursorSha: answer.next?.commit ?? null,
    cursorSkip: answer.next?.skip ?? 0,
    worksOver: isFull || answer.next === null,
    nextPlace: top - works.length,
    people: names,
    releases: isFirst ? answer.releases.slice(0, MERGED_WORK_LIMITS.releases).map((r) => ({ name: cut(kept(r.name, people), 100), at: r.at })) : row.releases,
  })
  if (isFull && !past.truncated) await writePastWork(tx, { ...past, truncated: true }, new Date(env.now()))
  return true
}

/** This repository is over: read, or not to be read for this reason. The last one lets the work go on. */
async function over(env: PastWorkEnv, tx: OrgTx, was: RepositoryRow, error: string | null): Promise<void> {
  const now = await mine(tx, was)
  if (!now) return
  const { row, past } = now
  const begin = { cursorSha: null, cursorSkip: 0, worksOver: false, requestsCursor: null, headSha: null }
  await writeRepository(
    tx,
    error === null
      ? // one that somebody read further back before stays known as far back as that
        { ...row, ...begin, state: 'read', error: null, commitSha: row.headSha ?? row.commitSha, since: row.readAt !== null && isEarlier(row.since, past.since) ? row.since : past.since, readAt: new Date(env.now()) }
      : { ...row, ...begin, state: 'failed', error },
  )
  await queueWork(tx, past.id)
}

/** What the runner said when it gave no history: the repository is not read for this reason, or it is asked again. */
class NotRead extends Error {
  constructor(readonly reason: string) {
    super(`the history of a repository is not read: ${reason}`)
  }
}
/** No machine can say it now, and trying again by itself does not help. */
export class NoMachine extends Error {
  constructor(readonly reason: string) {
    super(`no agent workspace to read a history: ${reason}`)
  }
}

export async function collectHistory(env: PastWorkEnv, orgId: string, id: string, job: Pick<JobContext, 'jobId' | 'attempt' | 'maxAttempts' | 'signal'>): Promise<void> {
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const row = await readRepository(tx, id)
      const past = row && (await readPastWork(tx, row.pastWorkId))
      return past?.state === 'collecting' && row && (row.state === 'waiting' || row.state === 'reading') ? { row, past, repo: (await projectRepositories(tx, row.projectId)).find((r) => r.id === row.repositoryId) } : null
    },
    { name: 'specs.past_work.collect_read' },
  )
  if (!found) return
  const { past, repo } = found
  const userId = past.startedBy
  const unavailable = whyUnavailable(env, orgId, userId)
  if (unavailable || !userId) return pauseWith(env, orgId, past.id, 'agent_unavailable', unavailable ?? 'no_person')
  const inOrg = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, fn, { userId, name: `specs.past_work.${name}` })
  const again = (why: string, at?: Date) => inOrg('collect_on', (tx) => queueCollect(tx, id, `${why}:${job.jobId}`, at))
  const end = (row: RepositoryRow, error: string | null) => inOrg('collect_over', (tx) => over(env, tx, row, error))

  let row = found.row
  if (!repo || repo.removed) return end(row, 'repository_removed')
  const scope = await env.personScope({ orgId, projectId: past.projectId, userId })
  if (scope && !scope.readable.has(repo.gitRepositoryId.toLowerCase())) return end(row, 'not_yours')

  let parts = 0
  const next = async (): Promise<boolean> => {
    parts++
    const now = await inOrg('collect_next', (tx) => readRepository(tx, id))
    if (!now || job.signal.aborted) return false
    row = now
    return true
  }
  try {
    const ask = row.worksOver ? null : askMerged(await historyRunner(env, { orgId, projectId: past.projectId, userId, scope }, 'specs.past_work'))
    while (ask && !row.worksOver) {
      if (parts >= PARTS_PER_RUN) return void (await again('more'))
      const cursor = row.cursorSha === null ? null : { commit: row.cursorSha, skip: row.cursorSkip }
      const request: MergedWorkRequest = { repository: repo.fullName, repositoryId: repo.gitRepositoryId, session: `job:${row.id}`, cursor, until: untilOf(row, past), since: past.since, most: MERGED_WORK_LIMITS.works }
      const answer = await ask(request)
      if (answer.state === 'none') {
        if (answer.code === 'empty') return end(row, null)
        // somebody rewrote the branch meanwhile: it is read from its head again, and what is there already is not taken twice
        if (answer.code === 'commit_not_found' && cursor) {
          const from = row
          await inOrg('collect_from_head', async (tx) => {
            const now = await mine(tx, from)
            if (now) await writeRepository(tx, { ...now.row, cursorSha: null, cursorSkip: 0, headSha: null })
          })
          return void (await again('head'))
        }
        if (answer.code === 'off' || answer.code === 'not_opened') throw new NotRead(answer.code === 'off' ? 'feature_disabled' : 'not_opened')
        throw new RunnerCallError('runner_error', 'The runner could not read the history', answer.code)
      }
      const was = row
      if (!(await inOrg('collect_keep', (tx) => keepWorks(env, tx, was, request, answer)))) return
      if (!(await next())) return
    }
    const host = row.withoutRequests ? null : env.host(orgId, repo)
    const since = host?.mergedRequests ? await inOrg('collect_oldest', (tx) => oldestLoose(tx, id)) : null
    while (host?.mergedRequests && since) {
      if (parts >= PARTS_PER_RUN) return void (await again('more'))
      const was = row
      // the day of a piece of work is when it was written, and the host asks for the moment of its merge
      const page = await host.mergedRequests({ orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, new Date(since.getTime() - 86_400_000), was.requestsCursor)
      const goesOn = await inOrg('collect_requests', async (tx) => {
        const now = await mine(tx, was)
        if (!now) return false
        const sources = await sourcesOfRequests(tx, id, page.requests.map((r) => r.number), page.requests.flatMap((r) => (r.commit ? [r.commit.toLowerCase()] : [])))
        await writeRequests(tx, requestsFound(sources, page.requests))
        await writeRepository(tx, { ...now.row, requestsCursor: page.next, people: [...new Set([...now.row.people, ...page.requests.flatMap((r) => r.people)])].slice(0, PEOPLE) })
        return true
      })
      if (!goesOn || page.next === null) {
        if (!goesOn) return
        break
      }
      if (!(await next())) return
    }
    const last = await inOrg('collect_last', (tx) => readRepository(tx, id))
    if (last) await end(last, null)
    env.logger.info('Past work: the history of a repository was read', { event: 'specs.past_work.collected', repository_id: repo.id, parts })
  } catch (err) {
    if (err instanceof NotRead) return end(row, err.reason)
    if (err instanceof NoMachine) return pauseWith(env, orgId, past.id, 'agent_unavailable', err.reason)
    const isLast = job.attempt >= job.maxAttempts
    if (err instanceof RunnerCallError) {
      env.logger.warn('Past work: the runner did not give the history', { event: 'specs.past_work.collect_failed', repository_id: repo.id, reason: err.reason, detail: err.detail, attempt: job.attempt })
      const waits = notAnswered(err).state === 'starting'
      // a part that was read says that the next try may work
      if (parts > 0) return void (await again('after', new Date(env.now() + AGAIN_WAIT_MS)))
      if (!isLast && (waits || job.attempt < TRIES)) throw new RetryJobAt(new Date(env.now() + (waits ? STARTING_WAIT_MS : AGAIN_WAIT_MS)), 'The agent workspace does not answer yet')
      return waits ? pauseWith(env, orgId, past.id, 'agent_unavailable', 'runner_unavailable') : end(row, err.detail === 'time' ? 'time' : 'no_answer')
    }
    if (!row.worksOver) throw err
    // the list of pull requests: what was merged is known without it
    let error: string
    try {
      error = errorOrWait(env, repo, err, job, 'specs.past_work.requests_failed')
    } catch (wait) {
      if (wait instanceof RetryJobAt && parts > 0) return void (await again('limit', wait.retryAt))
      throw wait
    }
    env.logger.info('Past work: the pull requests of a repository are not read', { event: 'specs.past_work.without_requests', repository_id: repo.id, error })
    const was = row
    await inOrg('collect_without_requests', async (tx) => {
      const now = await mine(tx, was)
      if (!now) return
      const without = { ...now.row, withoutRequests: true, requestsCursor: null }
      await writeRepository(tx, without)
      await over(env, tx, without, null)
    })
  }
}

const PASSES: ReadonlySet<string> = new Set(['workspace_timeout', 'workspace_capacity', 'workspace_failed'])

type Ask = (request: MergedWorkRequest) => Promise<MergedWorkAnswer>
/** One question to the runner of the project's agent workspace; an older runner without the channel is no machine. */
export type HistoryRunner = (channel: 'codeHistory:merged' | 'codeHistory:lines', request: MergedWorkRequest | CodeHistoryRequest, timeoutMs: number) => Promise<unknown>

/** The project's agent workspace, started when it sleeps: asks its runner. `NoMachine` where nothing helps, a `RunnerCallError` where the next try may. */
export async function historyRunner(
  env: Pick<PastWorkEnv, 'jobs' | 'machine'>,
  who: { orgId: string; projectId: string; userId: string; scope: Parameters<typeof startAgent>[1]['scope'] },
  name: Parameters<typeof startAgent>[1]['name'],
): Promise<HistoryRunner> {
  const { orgId, userId } = who
  const calls = env.jobs().runnerCalls
  const options = { service: 'specs-agent', actingFor: { userId } }
  let target: { orgId: string; workspaceId: string }
  let runnerWs: { id: string }
  try {
    target = { orgId, workspaceId: (await startAgent(env.machine, { ...who, name })).workspaceId }
    runnerWs = await runnerWorkspaceId(calls, target, options)
  } catch (err) {
    if (err instanceof RunnerCallError && err.reason !== 'refused' && !isUnreachableForGood(err)) throw err
    if (!(err instanceof RunnerCallError || err instanceof ApiError)) throw err
    const said = err instanceof ApiError ? (err.details as { reason?: unknown } | null)?.reason : null
    const reason = typeof said === 'string' ? said.slice(0, 80) : unreachableCode(err)
    // no place for one more machine, or one that took too long, may be over in a minute
    if (err instanceof ApiError && (!isUnreachableForGood(err) || PASSES.has(reason))) throw new RunnerCallError('workspace_unavailable', 'The agent workspace cannot start now', reason, { cause: err })
    throw new NoMachine(reason)
  }
  return async (channel, request, timeoutMs) => {
    try {
      return await calls.callRunner(target, channel, [runnerWs.id, request], { ...options, timeoutMs })
    } catch (err) {
      if (err instanceof RunnerCallError && notAnswered(err).state === 'unavailable' && (notAnswered(err) as { reason?: string }).reason === 'old_version') throw new NoMachine('old_version')
      throw err
    }
  }
}

/** What was merged, a part at a time. */
export const askMerged = (runner: HistoryRunner): Ask => async (request) => {
  const answer = mergedAnswer(await runner('codeHistory:merged', request, CALL_MS))
  if (!answer) throw new RunnerCallError('runner_error', 'The runner answered something else', 'no_answer')
  return answer
}

export function registerCollect(registry: JobRegistry, envOf: () => PastWorkEnv): void {
  if (registry.has(PAST_WORK_COLLECT_JOB)) return
  registry.register(PAST_WORK_COLLECT_JOB, {
    samplePayload: { repositoryId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: COLLECT_ATTEMPTS,
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.repositoryId === 'string') await collectHistory(envOf(), ctx.orgId, payload.repositoryId, ctx)
    },
  })
}
