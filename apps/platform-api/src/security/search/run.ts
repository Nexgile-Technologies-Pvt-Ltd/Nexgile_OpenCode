/**
 * `code_search.run` (SCN-2): one search of a repository from its row to the list of findings. Payload: the search.
 *
 * As for an automatic review (review/run.ts), the job only takes the search and goes; the work goes on in this process for as long as the agents read, which
 * can be hours. What keeps it safe:
 * - `holder` and `held_until` say which copy of the service has it, renewed every few seconds, and every write asks whether it still has it. When a copy is gone,
 *   another one goes on (`watch`); one that stops hands its searches on at once.
 * - The work is cut into parts (plan.ts), and each part ends with one transaction that writes what the agent said, what it cost and that it is done. So whatever ends
 *   the work in between costs no part twice: a question that was at work is put again under the same number, and the runner that knows it goes on
 *   with its turn or gives the answer that nobody took (ask.ts).
 * - Every step reads the same commit, also when the search goes on tomorrow.
 *
 * The steps (each search has its own, profiles.ts). `survey`: a program on the runner lists what comes in and which places are dangerous, or, for code that nobody uses, the
 * code graph lists that code (then no agent reads the parts: `disprove` comes next); no model is asked. `targets`: an agent says what the program is
 * and which parts matter most. `follow`: agents read part by part, the most important first. `disprove`: others try to disprove what the first ones say,
 * and look again at what earlier searches found. `write`: what holds goes into the list of findings (`addFindings`).
 *
 * Money: a question begins only when what is expected of it fits into the limit, with room kept for the second look at what was found so far, and into what the
 * organisation's agents may cost in a day. Parts for which there is no room are named in the result, and the search can go on with a higher limit.
 */
import type { OrgTx } from '@nexgile/db'
import { isDbUnavailable, throughOutage } from '@nexgile/db'
import type { CodeSearchNotRead, CodeSearchReason } from '@nexgile/platform-client'
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import type { CodeWindow } from '@nexgile/shared/security-scan/fingerprint'
import { READ_CODE_LIMITS, type ReadCodeAnswer, type RepositorySurvey, type SurveyAnswer, type SurveyRequest } from '@nexgile/shared/security-scan/survey'
import { buildDisprovePrompt, buildFollowPrompt, buildTargetsPrompt, parseDisproveAnswer, parseFollowAnswer, parseTargetsAnswer, SEARCH_LIMITS as ASK_LIMITS, type Suspicion } from '@nexgile/spec-model/agent-jobs-search'
import { standingIn } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { defaultConnectionFacts, readAiPolicy } from '../../modules/ai-settings/service.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { codeSearchSubject } from '../../modules/runners/line/subjects.ts'
import { placeOrRest, type Place } from '../../modules/runners/line/work.ts'
import { budgetEnded } from '../../modules/usage/budget-gate.ts'
import { noSecretsIn, withoutSecrets } from '../findings/clean.ts'
import { windowOf } from '../findings/code.ts'
import { ask, NoAnswer, noAnswerOf, NotWanted, type Usage } from '../../review/ask.ts'
import { askDay, lockOrgAgentJobs } from '../../specs/agent-jobs/limits.ts'
import { decideReadiness } from '../../specs/agent-jobs/readiness.ts'
import { runnerWorkspaceId } from '../../specs/agent-jobs/runner-workspace.ts'
import { lookAnswer, type LookAnswer } from '../../specs/unused-code/ask.ts'
import type { RepositoryRow } from '../../wiki/store.ts'
import { filesNamed, linesAround, settleSteps, settleSuspicion } from './check.ts'
import type { SearchEnv } from './env.ts'
import { completeSearch, outcome, standStill } from './finish.ts'
import { isStillIn, isTouched, knownIn, maybeMoved, openFindings } from './known.ts'
import { costOfAnswer, searchModel, type SearchModel } from './model.ts'
import { bytesOf, type Claim, costOf, inQuestions, joinClaims, looksAt, mostFor, ORDER_FROM, partsOf, PLAN, titleOf } from './plan.ts'
import { profileOf, readsParts, type SearchProfile } from './profiles.ts'
import {
  addCost, enqueueRun, insertParts, moneyOf, partsOfStep, readPart, readSearch, repositoryRow, RUN_JOB, RUN_MAX_ATTEMPTS, type NewPart, type PartAnswer, type PartClaims, type PartRow, type PartStep, type SearchFacts, type SearchRow,
} from './store.ts'
import { saidInSpecs, signOf, unusedClaims, UNUSED_MAX } from './unused.ts'

/** How often a search is taken over from a copy of the service that is gone, with nothing done in between: something in it may be what ends them. */
const MOST_TAKEN_OVER = 5
const AWAY_MS = [10_000, 30_000, 90_000, 180_000, 300_000, 600_000]
/** How often the runner is asked whether its survey is done: it answers after 20 seconds at the latest. */
const SURVEY_ROUNDS = 180
/** The same for the code graph, which is made anew for the first question; the runner answers after ten seconds at the latest. */
const GRAPH_ROUNDS = 400
const OLD_GRAPH_ROUNDS = 40
/** Bytes of the list of parts that the first question holds; parts beyond keep the order that a program gave them. */
const PARTS_SHOWN_BYTES = 90_000
/** Files that are kept in memory while a search works. */
const KEPT_CHARS = 20_000_000
const NOTES_CHARS = 45_000
const CHANGED_LISTED = 2_000

export const SEARCH_AUTOMATION = 'code-search'

interface Pass {
  env: SearchEnv
  orgId: string
  searchId: string
  /** The number under which this process holds the search. */
  holder: string
  repository: RepositoryRow
  model: SearchModel
  profile: SearchProfile
  actingFor: PlatformCallActingFor
  abort: AbortController
  /** Why nobody waits here any more: the search is over, another copy has it, or this one stops. */
  why: 'over' | 'lost' | 'stops' | null
  /** A person stopped it: what is at work comes to its end, and nothing new begins. */
  isStopping: boolean
  place: Place | null
  target: { orgId: string; workspaceId: string } | null
  /** Parts that this process asks about now. */
  mine: Set<string>
  code: Map<string, readonly string[] | null>
  codeChars: number
  done: Promise<void>
}

/** The search stands still from here, or waits: `until` null: for a person. */
class Halt extends Error {
  override name = 'Halt'
  constructor(
    readonly reason: CodeSearchReason,
    readonly until: number | null = null,
  ) {
    super(`a search halts: ${reason}`)
  }
}

const passes = new Map<string, Pass>()
let stopping = false

const holdUntil = (env: SearchEnv): Date => new Date(env.now() + env.limits.holdMs)
const later = (env: SearchEnv, ms: number): Date => new Date(env.now() + ms)
const round4 = (usd: number): number => Math.round(usd * 10_000) / 10_000

/** Somebody looks at the search again once nobody can hold it any more. The times lie on a grid, so that two who ask are one. */
async function watchAfter(env: SearchEnv, tx: OrgTx, searchId: string, heldUntil: Date): Promise<void> {
  const grid = Math.max(1, Math.round(env.limits.holdMs / 3))
  const n = Math.floor(heldUntil.getTime() / grid) + 1
  await enqueueRun(tx, searchId, `watch:${n}`, new Date(n * grid))
}

const again = (tx: OrgTx, searchId: string, at: Date): Promise<void> => enqueueRun(tx, searchId, `at:${at.getTime()}`, at)

// ── taking a search ─────────────────────────────────────────────────────────

type Taken = { row: SearchRow; repository: RepositoryRow; model: SearchModel }

/** The search for this process, or null: it is over, somebody has it, or it has to wait (then a job for later stands in the queue). */
async function take(env: SearchEnv, orgId: string, searchId: string, holder: string): Promise<Taken | null> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      // first this lock, then the row: as everybody who asks what the day still has room for
      await lockOrgAgentJobs(tx)
      const row = await readSearch(tx, searchId, { lock: true })
      if (!row || (row.status !== 'queued' && row.status !== 'running' && row.status !== 'stopping')) return null
      const now = env.now()
      if (row.holder !== null && row.heldUntil!.getTime() > now) {
        await watchAfter(env, tx, searchId, row.heldUntil!)
        return null
      }
      if (row.status === 'stopping') return nobody(standStill(env, tx, row, 'person_stopped'))
      if (row.waitsUntil !== null && row.waitsUntil.getTime() > now) {
        await again(tx, searchId, row.waitsUntil)
        return null
      }
      const repository = await repositoryRow(tx, row.repositoryId)
      if (!env.enabled(orgId) || !repository || repository.isRemoved) return nobody(standStill(env, tx, row, 'switched_off'))
      const isLeft = row.holder !== null
      if (isLeft && row.takenOver >= MOST_TAKEN_OVER) return nobody(standStill(env, tx, row, 'interrupted'))
      if (row.status === 'queued') {
        const [busy] = await tx.named('code_search.at_work')<{ n: number }>`select count(*)::int as n from code_searches where org_id = ${tx.orgId} and status in ('running', 'stopping')`
        if ((busy?.n ?? 0) >= env.limits.atOnce) {
          // the end of another one calls the one that waits longest; this is for the case that none comes
          await tx.named('code_search.waits')`update code_searches set reason = 'turn', updated_at = ${new Date(now)} where org_id = ${tx.orgId} and id = ${searchId}`
          await again(tx, searchId, later(env, env.limits.againMs * 3))
          return null
        }
      }
      if (row.step !== 'write') {
        const halt = await mayWork(env, tx, row)
        if (halt) {
          if (halt.until === null) return nobody(standStill(env, tx, row, halt.reason))
          await rest(env, tx, row, 'queued', new Date(halt.until), halt.reason)
          return null
        }
      }
      const heldUntil = holdUntil(env)
      await tx.named('code_search.take')`
        update code_searches set status = 'running', reason = null, holder = ${holder}, held_until = ${heldUntil}, waits_until = null, taken_over = taken_over + ${isLeft ? 1 : 0}, started_at = coalesce(started_at, ${new Date(now)}),
          worked_ms = worked_ms + ${isLeft && row.begunAt ? Math.max(0, now - row.begunAt.getTime()) : 0}, begun_at = ${new Date(now)}, updated_at = ${new Date(now)}
        where org_id = ${tx.orgId} and id = ${searchId}`
      await watchAfter(env, tx, searchId, heldUntil)
      if (isLeft) env.logger.warn('A search goes on in another copy of the service', { event: 'code_search.taken_over', org_id: orgId, search_id: searchId, step: row.step })
      return { row: (await readSearch(tx, searchId))!, repository, model: await searchModel(tx) }
    },
    { name: 'code_search.take' },
  )
}

const nobody = async (end: Promise<unknown>): Promise<null> => {
  await end
  return null
}

/** Whether the next question may be asked at all: by the rights of who started it, the AI connection, the budgets, and what the day still has room for. */
async function mayWork(env: SearchEnv, tx: OrgTx, row: SearchRow): Promise<Halt | null> {
  if (row.trigger === 'person') {
    // nothing goes on in the name of somebody who left, or who may not do it any more
    const who = row.requestedBy ? await standingIn(tx, row.requestedBy) : null
    if (!who || !memberAllows(who, 'security.write')) return new Halt('person_left')
  }
  const { usesAi } = await readAiPolicy(tx)
  const connection = usesAi ? await defaultConnectionFacts(tx, row.workspaceId) : null
  if (!decideReadiness({ flagOn: true, connection }, false).ready) return new Halt('no_ai_connection')
  if (await budgetEnded(tx, { userId: row.requestedBy, work: 'scan' })) return new Halt('budget_ended')
  return null
}

/** Lets go of it: `queued` until it may go on, or `running` when it is tried again in a moment. `until`: nobody takes it before, and then somebody does. */
async function rest(env: SearchEnv, tx: OrgTx, row: SearchRow, status: 'queued' | 'running', until: Date | null, reason: CodeSearchReason | null): Promise<void> {
  const now = new Date(env.now())
  await tx.named('code_search.rest')`
    update code_searches set status = ${status}, holder = null, held_until = null, waits_until = ${until}, reason = ${reason}, worked_ms = worked_ms + ${row.begunAt ? Math.max(0, now.getTime() - row.begunAt.getTime()) : 0}, begun_at = null, updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${row.id}`
  if (until) await again(tx, row.id, until)
}

export async function runSearch(env: SearchEnv, orgId: string, searchId: string): Promise<void> {
  // this copy has it already. The look after it goes on: when this copy is gone, the next one is the only thing that knows the search
  if (passes.has(searchId)) return void (await env.db.withOrg(orgId, (tx) => watchAfter(env, tx, searchId, holdUntil(env)), { name: 'code_search.watch' }))
  if (stopping) return void (await env.db.withOrg(orgId, (tx) => again(tx, searchId, later(env, 1_000)), { name: 'code_search.not_here' }))
  const holder = Bun.randomUUIDv7()
  const taken = await take(env, orgId, searchId, holder)
  if (!taken) return
  const { row, repository, model } = taken
  const p: Pass = {
    env, orgId, searchId, holder, repository, model, profile: profileOf(row.search), actingFor: row.trigger === 'person' ? { userId: row.requestedBy! } : { automation: SEARCH_AUTOMATION },
    abort: new AbortController(), why: null, isStopping: false, place: null, target: null, mine: new Set(), code: new Map(), codeChars: 0, done: Promise.resolve(),
  }
  passes.set(searchId, p)
  p.done = work(p, row).finally(() => {
    p.place?.stop()
    if (passes.get(searchId) === p) passes.delete(searchId)
  })
  void keep(p)
  // the shutdown began while it was being taken
  if (stopping) await handOn(p)
}

// ── holding it ──────────────────────────────────────────────────────────────

function leave(p: Pass, why: NonNullable<Pass['why']>): void {
  if (p.why !== null) return
  p.why = why
  p.abort.abort()
}

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    if (signal.aborted) done()
    else signal.addEventListener('abort', done, { once: true })
  })

/** Says every few seconds that it is still held, and looks whether somebody stopped it. */
async function keep(p: Pass): Promise<void> {
  const { env, orgId, searchId, holder } = p
  let heldUntil = holdUntil(env)
  const isOver = () => p.why !== null || passes.get(searchId) !== p
  for (;;) {
    await pause(env.limits.tickMs, p.abort.signal)
    if (isOver()) return
    const until = holdUntil(env)
    try {
      const state = await env.db.withOrg(
        orgId,
        async (tx) => {
          const [mine] = await tx.named('code_search.hold')<{ status: string; repositoryId: string }>`
            update code_searches set held_until = ${until}, updated_at = ${new Date(env.now())} where org_id = ${tx.orgId} and id = ${searchId} and holder = ${holder} returning status, repository_id as "repositoryId"`
          if (!mine) return 'lost' as const
          if (mine.status === 'stopping') p.isStopping = true
          const repository = await repositoryRow(tx, mine.repositoryId)
          if (env.enabled(orgId) && repository && !repository.isRemoved) return null
          await standStill(env, tx, (await readSearch(tx, searchId, { lock: true }))!, 'switched_off')
          return 'over' as const
        },
        { name: 'code_search.hold' },
      )
      if (isOver()) return
      if (state) return leave(p, state)
      heldUntil = until
    } catch (err) {
      // a database that is away for a moment costs nothing, as long as nobody else can have taken the search
      if (env.now() < heldUntil.getTime()) continue
      env.logger.warn('A search was let go: the database did not answer', { event: 'code_search.let_go', org_id: orgId, search_id: searchId, error: err instanceof Error ? err.name : 'error' })
      return leave(p, 'lost')
    }
  }
}

/** A change by whoever holds the search. It may be done twice when the connection was lost, so each `change` looks first whether it was written. */
async function held<T>(p: Pass, name: string, change: (tx: OrgTx, row: SearchRow) => Promise<T>, opts: { asksDay?: boolean } = {}): Promise<T> {
  return throughOutage(() =>
    p.env.db.withOrg(
      p.orgId,
      async (tx) => {
        if (opts.asksDay) await lockOrgAgentJobs(tx)
        const row = await readSearch(tx, p.searchId, { lock: true })
        if (!row || row.holder !== p.holder) throw new NotWanted()
        if (row.status === 'stopping') p.isStopping = true
        return change(tx, row)
      },
      { name },
    ),
  )
}

async function handOn(p: Pass): Promise<void> {
  leave(p, 'stops')
  if (p.why !== 'stops') return
  await p.env.db
    .withOrg(
      p.orgId,
      async (tx) => {
        const row = await readSearch(tx, p.searchId, { lock: true })
        if (!row || row.holder !== p.holder) return
        if (row.status === 'stopping') return void (await standStill(p.env, tx, row, 'person_stopped'))
        await rest(p.env, tx, row, 'running', null, null)
        await enqueueRun(tx, p.searchId, `on:${p.holder}`)
      },
      { name: 'code_search.hand_on' },
    )
    .catch((err: unknown) => p.env.logger.warn('A search was not handed on: another copy takes it when its time is over', { event: 'code_search.not_handed_on', org_id: p.orgId, search_id: p.searchId, error: err instanceof Error ? err.name : 'error' }))
}

/** Before the process stops: another copy of the service goes on with each search, at the same questions. */
export async function handOnSearches(): Promise<void> {
  stopping = true
  await Promise.all([...passes.values()].map(handOn))
}

/** Tests: the searches that this process works on have ended or stand still. */
export async function searchesIdle(): Promise<void> {
  while (passes.size > 0) await Promise.all([...passes.values()].map((p) => p.done))
}
export const searchesHere = (): number => passes.size
/** Tests: a process that takes searches again after `handOnSearches`; `forget`: one that was killed, so nothing of it is written any more. */
export function resetSearchesForTests(forget = false): void {
  stopping = false
  if (!forget) return
  for (const p of passes.values()) {
    p.holder = Bun.randomUUIDv7()
    leave(p, 'lost')
  }
  passes.clear()
}

// ── the steps ───────────────────────────────────────────────────────────────

async function work(p: Pass, first: SearchRow): Promise<void> {
  let row = first
  try {
    for (;;) {
      if (p.isStopping) return await held(p, 'code_search.stopped', (tx, now) => standStill(p.env, tx, now, 'person_stopped'))
      if (row.step === 'survey') await (readsParts(p.profile) ? survey(p, row) : listUnused(p, row))
      else if (row.step === 'write') {
        const stands = await stillStanding(p, row)
        return await held(p, 'code_search.write', (tx, now) => completeSearch(p.env, tx, now, stands))
      }
      else await askParts(p, row.step, row)
      if (p.isStopping) continue
      row = await held(p, 'code_search.where', async (_tx, now) => now)
    }
  } catch (err) {
    await afterTrouble(p, err)
  }
}

const repositoryPathOf = (p: Pass): string => `${REPOSITORY_MOUNT_ROOT}/${p.repository.fullName}`
const refOf = (row: Pick<SearchRow, 'branch'>): string => `refs/heads/${row.branch}`

/** What the repository holds, and the parts in which it is read. */
async function survey(p: Pass, row: SearchRow): Promise<void> {
  const { env } = p
  const found = await surveyed(p, row)
  const { parts, left } = partsOf(found, p.profile.harm)
  const folders = found.folders.slice(0, ASK_LIMITS.folders)
  const changed = found.since ? [...found.since.changed, ...found.since.gone] : null
  const facts: SearchFacts = {
    files: found.code.files, lines: found.code.lines, bytes: bytesOf(found.files), ways: found.files.reduce((n, f) => n + f.ways.length, 0), places: parts.reduce((n, part) => n + part.places, 0), parts: parts.length,
    languages: found.languages.slice(0, 30), folders, leftOut: found.leftOut, notesFile: found.notes?.path ?? null, hasPageNotes: row.notes !== null,
    changed: changed?.slice(0, CHANGED_LISTED) ?? null, changedMore: found.since !== null && (!found.since.isAll || (changed?.length ?? 0) > CHANGED_LISTED), targets: null, marks: parts.reduce((n, part) => n + part.places - part.files.reduce((ways, f) => ways + f.ways.length, 0), 0), unknown: found.unknown ?? [], tests: found.tests ?? null,
  }
  const notRead = [
    ...(left.length > 0 ? [{ title: titleOf(left), files: left.length, why: 'too_much' as const }] : []),
    // files that the survey could not name one by one
    ...(found.more > 0 ? [{ title: '', files: found.more, why: 'too_many_files' as const }] : []),
  ]
  await held(p, 'code_search.surveyed', async (tx, now) => {
    if (now.step !== 'survey') return
    const ratio = now.estimateUsd ? await usualRatio(tx, now) : 1
    const inAll = facts.bytes!
    const rows = parts.map((part, i): NewPart => ({ step: 'follow', n: i + 1, rank: i + 1, title: part.title, places: part.places, sizeBytes: part.bytes, files: part.files, claims: null, expectedUsd: round4(costOf.follow(p.model.price, part, inAll) * ratio) }))
    // two parts are read soon whatever comes first; and what an earlier search of the whole found out about the program still holds
    const picture = now.scope === 'changed' || parts.length <= ORDER_FROM ? await earlierPicture(tx, now) : null
    const asksFirst = parts.length > ORDER_FROM && picture === null
    if (asksFirst) rows.unshift({ step: 'targets', n: 1, rank: 1, title: p.repository.fullName, places: parts.length, sizeBytes: 0, files: [], claims: null, expectedUsd: round4(costOf.targets(p.model.price, inAll) * ratio) })
    await insertParts(tx, now.id, rows)
    const notes = [found.notes?.text ?? null, now.notes].filter((text) => text?.trim()).join('\n\n') || null
    await tx.named('code_search.surveyed')`
      update code_searches set step = ${asksFirst ? 'targets' : 'follow'}, tries = 0, commit_sha = ${found.commit}, scope = ${found.since ? 'changed' : 'all'}, since_sha = ${found.since?.commit ?? null}, facts = ${facts}::jsonb, picture = ${picture}::jsonb,
        notes = ${notes?.slice(0, NOTES_CHARS) ?? null}, not_read = (${{ v: notRead }}::jsonb) -> 'v', updated_at = ${new Date(env.now())}
      where org_id = ${tx.orgId} and id = ${now.id}`
    await sayExpected(p, tx, { id: now.id, facts })
  })
  env.logger.info('A repository was surveyed for a search', { event: 'code_search.surveyed', org_id: p.orgId, search_id: row.id, files: facts.files, lines: facts.lines, ways: facts.ways, places: facts.places, parts: facts.parts, scope: found.since ? 'changed' : 'all' })
}

async function surveyed(p: Pass, row: SearchRow): Promise<RepositorySurvey> {
  const request: SurveyRequest = {
    jobId: `${row.id}-survey`, repositoryPath: repositoryPathOf(p), ref: refOf(row), ...(row.search === 'weaknesses' ? {} : { search: row.search }), ...(row.commitSha ? { commit: row.commitSha } : {}), ...(row.scope === 'changed' && row.sinceSha ? { since: row.sinceSha } : {}),
  }
  for (let round = 0; round < SURVEY_ROUNDS; round++) {
    const answer = await callCode<SurveyAnswer>(p, row, 'security:surveyRepository', request)
    if (answer.state === 'done') return answer.survey
    if (answer.state === 'failed') {
      if (answer.error === 'too_many') throw new Halt('too_many_files')
      if (answer.error === 'ref_not_found') throw new Halt(row.commitSha ? 'commit_gone' : 'branch_gone')
      throw new NoAnswer(answer.error === 'fetch_failed' ? 'host' : 'runner', 'survey_failed', answer.error)
    }
    if (p.isStopping) throw new Halt('person_stopped')
    // a runner that answers `working` at once is not asked without a break
    await pause(Math.min(1_000, p.env.limits.againMs), p.abort.signal)
  }
  throw new NoAnswer('runner', 'survey_failed', 'no_end')
}

/** One of the calls that read code without an agent. Rejects with {@link NoAnswer}. */
async function callCode<T>(p: Pass, row: SearchRow, channel: string, request: object, service: 'specs-agent' | 'code-index' = 'specs-agent'): Promise<T> {
  const target = await workspaceFor(p, row)
  const by = { service, actingFor: p.actingFor }
  try {
    const { id } = await runnerWorkspaceId(p.env.runnerCalls, target, { ...by, startingMs: p.env.limits.startingMs, signal: p.abort.signal })
    await p.place?.began()
    return await p.env.runnerCalls.callRunner<T>(target, channel, [id, request], { ...by, timeoutMs: 90_000, startingMs: p.env.limits.startingMs, signal: p.abort.signal })
  } catch (err) {
    if (p.abort.signal.aborted) throw new NotWanted()
    // a workspace that began before the image that knows how to do this
    if (err instanceof RunnerCallError && err.reason === 'refused' && err.detail === 'CHANNEL_NOT_FOUND') throw new Halt('runner_too_old')
    // or of before the image that can look for something else than weaknesses
    if (err instanceof RunnerCallError && row.search !== 'weaknesses' && /unknown field: search/.test(err.message)) throw new Halt('runner_too_old')
    throw noAnswerOf(err)
  }
}

/** The lines of these files at the commit; what is there already is not read again. */
async function loadCode(p: Pass, row: SearchRow, paths: readonly string[]): Promise<void> {
  let missing = [...new Set(paths)].filter((path) => path.length <= 4_096 && !p.code.has(path))
  while (missing.length > 0) {
    const some = missing.slice(0, READ_CODE_LIMITS.paths)
    const answer = await callCode<ReadCodeAnswer>(p, row, 'security:readCode', { repositoryPath: repositoryPathOf(p), ref: refOf(row), commit: row.commitSha, paths: some })
    if (answer.state === 'failed') throw answer.error === 'ref_not_found' ? new Halt('commit_gone') : new NoAnswer(answer.error === 'fetch_failed' ? 'host' : 'runner', 'read_failed', answer.error)
    const full: string[] = []
    for (const file of answer.files) {
      if ('text' in file) {
        p.code.set(file.path, file.text.split(/\r\n|\n|\r/))
        p.codeChars += file.text.length
      } else if (file.why === 'no_room') full.push(file.path)
      else p.code.set(file.path, null)
    }
    missing = [...full, ...missing.slice(some.length)]
  }
}
/** Between two questions nobody needs what was read for one of them. */
function forgetCode(p: Pass): void {
  if (p.codeChars < KEPT_CHARS || p.mine.size > 0) return
  p.code.clear()
  p.codeChars = 0
}
const codeIn = (p: Pass) => (path: string) => p.code.get(path) ?? null
/** The lines around a place, by which the list knows it again. */
function codeAt(p: Pass, at: { file: string; line: number } | undefined | null): CodeWindow | null {
  const window = at && windowOf(codeIn(p)(at.file) ?? [], at.line, at.line)
  return window ? { ...window, lines: withoutSecrets(window.lines.map((line) => line.slice(0, 2_000).toWellFormed()).join('\n')).split('\n') } : null
}

/** What one question of the second look is expected to cost. */
const costOfLook = (p: Pick<Pass, 'model' | 'profile'>, facts: SearchFacts | null): number => costOf.disprove(p.model.price, facts?.bytes ?? 0) * p.profile.disproveTimes

/** What is expected of the whole search now. */
async function sayExpected(p: Pass, tx: OrgTx, { id: searchId, facts }: Pick<SearchRow, 'id' | 'facts'>): Promise<void> {
  const money = await moneyOf(tx, searchId)
  // what the second look costs is not known before the parts were read
  const open = await tx.named('code_search.parts_open')<{ bytes: number; places: number }>`
    select size_bytes::float8 as bytes, places from code_search_parts where org_id = ${tx.orgId} and search_id = ${searchId} and step = 'follow' and status in ('waits', 'works')`
  const disprove = open.length === 0 ? 0 : Math.max(1, looksAt(open, p.profile.claimsEach)) * costOfLook(p, facts)
  await tx.named('code_search.expected')`
    update code_searches set expected_usd = round((cost_usd + ${money.targets.expected + money.follow.expected + money.disprove.expected + disprove})::numeric, 4) where org_id = ${tx.orgId} and id = ${searchId}`
}

/** What earlier searches cost beside what the sizes of the files said, so that an estimate gets better with each one. */
export async function usualRatio(tx: OrgTx, about: Pick<SearchRow, 'repositoryId' | 'search'>): Promise<number> {
  const [row] = await tx.named('code_search.ratio')<{ ratio: number | null }>`
    select (sum(actual) / nullif(sum(expected), 0))::float8 as ratio from (
      select sum(p.cost_usd) as actual, sum(p.expected_usd) as expected from code_search_parts p join code_searches s on s.org_id = p.org_id and s.id = p.search_id
      where p.org_id = ${tx.orgId} and p.status = 'done' and p.expected_usd > 0 and p.step = ${readsParts(profileOf(about.search)) ? 'follow' : 'disprove'} and s.repository_id = ${about.repositoryId} and s.search = ${about.search} group by s.id having count(*) >= 3) r`
  return Math.min(3, Math.max(0.3, row?.ratio ?? 1))
}

async function earlierPicture(tx: OrgTx, now: SearchRow): Promise<SearchRow['picture']> {
  const [row] = await tx.named('code_search.earlier_picture')<{ picture: SearchRow['picture'] }>`
    select picture from code_searches where org_id = ${tx.orgId} and repository_id = ${now.repositoryId} and search = ${now.search} and id <> ${now.id} and picture is not null order by created_at desc limit 1`
  return row?.picture ?? null
}

// ── parts ───────────────────────────────────────────────────────────────────

const keyOf = (part: Pick<PartRow, 'step' | 'n'>): string => `${part.step}-${part.n}`

/** Asks about every part of this step, a few at a time, and then goes on to the next step. */
async function askParts(p: Pass, step: PartStep, row: SearchRow): Promise<void> {
  let trouble: { err: unknown } | null = null
  const one = async (): Promise<void> => {
    while (!trouble && !p.isStopping) {
      const part = await claim(p, step)
      if (!part) return
      try {
        await askAbout(p, row, part)
      } finally {
        p.mine.delete(keyOf(part))
      }
      forgetCode(p)
    }
  }
  await Promise.all(Array.from({ length: p.env.limits.questionsAtOnce }, () => one().catch((err: unknown) => void (trouble ??= { err }))))
  if (trouble) throw (trouble as { err: unknown }).err
  if (p.isStopping) return
  if (step === 'follow') return planDisprove(p, row)
  await held(p, 'code_search.step', async (tx, now) => {
    if (now.step !== step) return
    await tx.named('code_search.step')`update code_searches set step = ${step === 'targets' ? 'follow' : 'write'}, tries = 0, updated_at = ${new Date(p.env.now())} where org_id = ${tx.orgId} and id = ${now.id}`
  })
}

/**
 * The next part for this process, or null: nothing of this step waits any more, there is no room for it, or what is at work must end first. What another
 * copy of the service had begun comes first: it is asked under the same number.
 */
async function claim(p: Pass, step: PartStep): Promise<PartRow | null> {
  const { env } = p
  return held(
    p,
    'code_search.claim',
    async (tx, now) => {
      if (now.step !== step || p.isStopping) return null
      const halt = await mayWork(env, tx, now)
      if (halt) throw halt
      const rows = await tx.named('code_search.next_parts')<Pick<PartRow, 'step' | 'n' | 'status' | 'expectedUsd'>>`
        select step, n, status, expected_usd::float8 as "expectedUsd" from code_search_parts where org_id = ${tx.orgId} and search_id = ${now.id} and step = ${step} and status in ('waits', 'works') order by status desc, tries, rank, n`
      const begun = rows.find((part) => part.status === 'works' && !p.mine.has(keyOf(part)))
      if (begun) {
        p.mine.add(keyOf(begun))
        return readPart(tx, now.id, step, begun.n)
      }
      const waits = rows.filter((part) => part.status === 'waits')
      if (waits.length === 0) return null
      const money = await moneyOf(tx, now.id)
      const kept = step === 'follow' ? (Math.ceil((await foundSoFar(tx, now.id)) / p.profile.claims) + 1) * costOfLook(p, now.facts) : 0
      const wallet = { limit: now.limitUsd, spent: now.costUsd + money.targets.reserved + money.follow.reserved + money.disprove.reserved, kept }
      let cap: number | null = null
      const next = waits.find((part) => (cap = mostFor(part.expectedUsd, wallet)) !== null)
      if (!next || cap === null) {
        // what is at work may cost less than it may, so there can be room when it has ended
        if (p.mine.size === 0) await leaveUnread(tx, now.id, step, new Date(env.now()))
        return null
      }
      const { spend, roomUsd } = await askDay(tx, env.orgDailyCostUsd, cap, env.now())
      if (!spend.allowed) {
        if (roomUsd >= next.expectedUsd && roomUsd > 0) cap = Math.floor(roomUsd * 10_000) / 10_000
        else if (p.mine.size > 0) return null
        else throw new Halt('day_cost_limit', spend.held ? env.now() + env.limits.againMs * 3 : spend.resetsAt.getTime())
      }
      await tx.named('code_search.part_begins')`
        update code_search_parts set status = 'works', started_at = ${new Date(env.now())}, max_cost_usd = ${cap} where org_id = ${tx.orgId} and search_id = ${now.id} and step = ${step} and n = ${next.n}`
      p.mine.add(keyOf(next))
      return readPart(tx, now.id, step, next.n)
    },
    { asksDay: true },
  )
}

const foundSoFar = async (tx: OrgTx, searchId: string): Promise<number> =>
  (await tx.named('code_search.found')<{ n: number }>`select coalesce(sum(found), 0)::int as n from code_search_parts where org_id = ${tx.orgId} and search_id = ${searchId} and step = 'follow'`)[0]?.n ?? 0

/** The limit has no room for any part that waits. */
async function leaveUnread(tx: OrgTx, searchId: string, step: PartStep, at: Date): Promise<void> {
  await tx.named('code_search.no_room')`update code_search_parts set status = 'not_read', reason = 'limit', ended_at = ${at} where org_id = ${tx.orgId} and search_id = ${searchId} and step = ${step} and status = 'waits'`
}

/** One question about one part. What is wrong with the answer is noted at the part; what is wrong with the way to the agent is thrown. */
async function askAbout(p: Pass, row: SearchRow, part: PartRow): Promise<void> {
  const { env, orgId } = p
  const target = await workspaceFor(p, row)
  try {
    const { reply, commit, usage } = await ask(env, {
      target,
      // the same for whoever goes on with this search: a runner that knows it does not begin a second time
      jobId: `${row.id}-${keyOf(part)}-${part.asked}`,
      prompt: await promptOf(p, row, part),
      maxCostUsd: part.maxCostUsd,
      timeoutMs: env.limits.timeoutMs,
      startingMs: env.limits.startingMs,
      repositoryPath: repositoryPathOf(p),
      ref: refOf(row),
      commit: row.commitSha!,
      actingFor: p.actingFor,
      signal: p.abort.signal,
      stops: () => p.why === 'over',
      began: async () => p.place?.began(),
    })
    if (commit !== null && commit !== row.commitSha) throw new NoAnswer('model', 'checkout_failed', 'other_commit', usage)
    const answer = await answerOf(p, row, part, reply)
    if (!answer) throw new NoAnswer('model', 'unreadable_answer', null, usage)
    await partDone(p, part, answer, usage)
  } catch (err) {
    if (err instanceof NotWanted) {
      // the search was switched off: what the agent had cost by then is kept
      if (err.usage) await throughOutage(() => env.db.withOrg(orgId, (tx) => addCost(tx, row.id, part, costOfAnswer(err.usage, p.model), new Date(env.now())), { name: 'code_search.cost' }))
      throw err
    }
    if (!(err instanceof NoAnswer) || p.why !== null) throw err
    const isOfPart = err.kind === 'model' || (err.kind === 'end' && err.reason === 'cost_limit')
    if (!isOfPart) throw err
    await partFailed(p, row, part, err)
  }
}

async function promptOf(p: Pass, row: SearchRow, part: PartRow): Promise<string> {
  const { env, orgId } = p
  const common = { repository: p.repository.fullName, notes: row.notes }
  const { texts, kinds, hintsFor } = p.profile
  if (part.step === 'targets') {
    const parts = await env.db.withOrg(orgId, (tx) => partsOfStep(tx, row.id, 'follow'), { name: 'code_search.targets' })
    let bytes = 0
    const shown = parts.filter((one) => (bytes += JSON.stringify(one.files).length) <= PARTS_SHOWN_BYTES)
    return buildTargetsPrompt({ ...common, languages: row.facts!.languages, folders: row.facts!.folders, parts: shown.map((one) => ({ id: `P${one.n}`, files: one.files })), onlyChanged: row.scope === 'changed' }, { ...texts, targets: texts.targets! })
  }
  if (part.step === 'follow') {
    const paths = part.files.map((file) => file.path)
    const known = await env.db.withOrg(orgId, (tx) => knownIn(tx, row.repositoryId, paths, p.profile.area), { name: 'code_search.known_in' })
    return buildFollowPrompt({ ...common, part: { id: `P${part.n}`, files: part.files }, look: part.look, picture: row.picture, kinds, hints: hintsFor(paths), known }, { ...texts, follow: texts.follow! })
  }
  const { claims, known } = part.claims!
  return buildDisprovePrompt({ ...common, picture: row.picture, claims, known }, texts)
}

/** What the agent said, with each line looked up in the code; null when nobody can read it. */
async function answerOf(p: Pass, row: SearchRow, part: PartRow, reply: string): Promise<{ answer: PartAnswer; found: number } | null> {
  if (part.step === 'targets') {
    const read = parseTargetsAnswer(reply)
    if (!read) return null
    const said = noSecretsIn(read)
    await held(p, 'code_search.ranked', async (tx, now) => {
      const matters = JSON.stringify(said.parts.map((one) => ({ n: Number(one.id.slice(1)), matters: one.matters, look: one.look || null })).filter((one) => Number.isInteger(one.n)))
      await tx.named('code_search.ranked')`
        update code_search_parts f set rank = r.rank, look = r.look from (
          select f.n, row_number() over (order by coalesce(m.matters, 2) desc, f.n) as rank, m.look from code_search_parts f left join jsonb_to_recordset(${matters}::text::jsonb) as m(n integer, matters integer, look text) on m.n = f.n
          where f.org_id = ${tx.orgId} and f.search_id = ${now.id} and f.step = 'follow') r
        where f.org_id = ${tx.orgId} and f.search_id = ${now.id} and f.step = 'follow' and f.n = r.n`
      await tx.named('code_search.picture')`update code_searches set picture = ${said.picture}::jsonb where org_id = ${tx.orgId} and id = ${now.id}`
    })
    row.picture = said.picture
    const targets = said.parts.filter((one) => one.matters === 3).length
    return { answer: { targets }, found: targets }
  }
  if (part.step === 'follow') {
    const said = parseFollowAnswer(reply)
    if (!said) return null
    await loadCode(p, row, filesNamed(said.suspicions))
    const suspicions = said.suspicions.flatMap((one) => {
      const settled = settleSuspicion(one, codeIn(p))
      if (!settled) return []
      const file = part.files.find(({ path }) => path === settled.steps.at(-1)!.file)
      const amount = file && p.profile.amountOf?.(file)
      return [amount ? { ...settled, amount } : settled]
    })
    const notInCode = said.suspicions.length - suspicions.length
    if (notInCode > 0) p.env.metrics?.claims.inc({ end: 'not_in_code' }, notInCode)
    return { answer: { suspicions, left: said.left, notInCode, notRead: said.notRead }, found: suspicions.length }
  }
  const said = parseDisproveAnswer(reply)
  if (!said) return null
  const { claims, known } = part.claims!
  // an answer that says nothing of what was asked is none
  const asked = new Set([...claims, ...known].map((one) => one.id))
  const [answered, looked] = [said.claims.filter((one) => asked.has(one.id)), said.known.filter((one) => asked.has(one.id))]
  if (answered.length + looked.length === 0) return null
  await loadCode(p, row, [...claims.map((one) => one.steps.at(-1)!.file), ...filesNamed(answered), ...looked.flatMap((one) => (one.at ? filesNamed([{ steps: [{ ...one.at, what: '' }] }]) : []))])
  const checked = answered.map((one) => {
    const { unused, ...said } = one
    const claim = claims.find(({ id }) => id === one.id)
    const steps = (one.holds && settleSteps(one.steps, codeIn(p))) || []
    // a file that is needed for one piece may hold others that nobody uses
    const pieces = one.holds ? [] : (claim?.pieces ?? []).filter(({ name }) => unused?.includes(name)).map(({ name, line }) => ({ name, code: codeAt(p, { file: claim!.steps.at(-1)!.file, line }) }))
    return { ...said, steps, code: one.holds ? codeAt(p, steps.at(-1) ?? claim?.steps.at(-1)) : null, ...(pieces.length > 0 ? { pieces } : {}) }
  })
  const seen = looked.map((one) => {
    const at = one.at && (settleSteps([{ ...one.at, what: '' }], codeIn(p))?.[0] ?? null)
    return { ...one, at, code: codeAt(p, at) }
  })
  const holds = checked.filter((one) => one.holds || one.pieces).length
  p.env.metrics?.claims.inc({ end: 'holds' }, holds)
  p.env.metrics?.claims.inc({ end: 'disproved' }, answered.length - holds)
  return { answer: { claims: checked, known: seen }, found: holds }
}

async function partDone(p: Pass, part: PartRow, { answer, found }: { answer: PartAnswer; found: number }, usage: Usage | null): Promise<void> {
  const at = new Date(p.env.now())
  await held(p, 'code_search.part_done', async (tx, now) => {
    const isWritten = await tx.named('code_search.part_done')`
      update code_search_parts set status = 'done', reason = null, answer = ${noSecretsIn(answer)}::jsonb, found = ${found}, max_cost_usd = 0, ended_at = ${at}
      where org_id = ${tx.orgId} and search_id = ${now.id} and step = ${part.step} and n = ${part.n} and status = 'works' and asked = ${part.asked} returning n`
    if (isWritten.length === 0) return
    await addCost(tx, now.id, part, costOfAnswer(usage, p.model), at)
    // it goes on well: troubles of before count no more
    await tx.named('code_search.goes_on')`update code_searches set tries = 0, taken_over = 0 where org_id = ${tx.orgId} and id = ${now.id}`
    if (part.step === 'targets') await tx.named('code_search.targets')`update code_searches set facts = jsonb_set(facts, '{targets}', to_jsonb(${found}::int)) where org_id = ${tx.orgId} and id = ${now.id}`
    await sayExpected(p, tx, now)
  })
}

/** A question that got no answer of use. The part is asked again at the end of the line; one that still brings nothing is named as not read. */
async function partFailed(p: Pass, row: SearchRow, part: PartRow, err: NoAnswer): Promise<void> {
  const { env } = p
  const at = new Date(env.now())
  env.logger.warn('A part of a search got no answer', { event: 'code_search.part_failed', org_id: p.orgId, search_id: row.id, part: keyOf(part), reason: err.reason, detail: err.detail, tries: part.tries, cost_usd: err.usage?.costUsd ?? null })
  // a model that is away fails every question; one that cannot do this part fails only here
  const isAway = err.reason === 'turn_failed'
  const troubles = await held(p, 'code_search.part_failed', async (tx, now) => {
    const [mine] = await tx.named('code_search.part_still')<{ n: number }>`
      select n from code_search_parts where org_id = ${tx.orgId} and search_id = ${now.id} and step = ${part.step} and n = ${part.n} and status = 'works' and asked = ${part.asked} for update`
    if (!mine) return 0
    await addCost(tx, now.id, part, costOfAnswer(err.usage, p.model), at)
    const [others] = await tx.named('code_search.any_done')<{ n: number }>`select count(*)::int as n from code_search_parts where org_id = ${tx.orgId} and search_id = ${now.id} and status = 'done'`
    const isDead = err.kind === 'end' || (part.tries >= env.limits.tries && (!isAway || (others!.n > 0 && now.tries < env.limits.troubles - 1)))
    const why: CodeSearchNotRead = err.kind === 'end' ? 'part_limit' : err.reason === 'timeout' ? 'timeout' : 'no_answer'
    await tx.named('code_search.part_again')`
      update code_search_parts set status = ${isDead ? 'not_read' : 'waits'}, reason = ${isDead ? why : null}, ended_at = ${isDead ? at : null}, max_cost_usd = 0, tries = tries + 1, asked = asked + 1
      where org_id = ${tx.orgId} and search_id = ${now.id} and step = ${part.step} and n = ${part.n}`
    await tx.named('code_search.trouble')`update code_searches set tries = ${isAway ? now.tries + 1 : 0} where org_id = ${tx.orgId} and id = ${now.id}`
    await sayExpected(p, tx, now)
    return isAway ? now.tries + 1 : 0
  })
  if (troubles >= env.limits.troubles) throw new Halt('model_unavailable')
  // not one after the other to a model that is away
  if (troubles > 0) await pause(Math.round((AWAY_MS[Math.min(troubles - 1, AWAY_MS.length - 1)]! * env.limits.againMs) / 20_000), p.abort.signal)
}

// ── code that nobody uses ───────────────────────────────────────────────────

/** What the code graph of this workspace lists. The first graph of a repository takes minutes, and a look at a large one a minute. */
async function askGraph(p: Pass, row: SearchRow): Promise<LookAnswer & { commit: string }> {
  for (let round = 0; round < GRAPH_ROUNDS; round++) {
    if (!p.env.hasCodeGraph(p.orgId)) throw new Halt('code_graph_off')
    const raw = await callCode<unknown>(p, row, 'codeGraph:unused', { repository: p.repository.fullName, forReview: true }, 'code-index')
    const answer = lookAnswer(raw)
    if (!answer) throw new NoAnswer('runner', 'graph_failed', 'unreadable')
    if (answer.state === 'no_graph') {
      if (answer.reason === 'fetch_failed') throw new NoAnswer('host', 'graph_failed', answer.reason)
      p.env.logger.warn('A search got no code graph', { event: 'code_search.no_graph', org_id: p.orgId, search_id: row.id, reason: answer.reason })
      throw new Halt(answer.reason === 'off' ? 'code_graph_off' : 'code_graph_failed')
    }
    if (answer.state === 'unavailable') throw new NoAnswer('runner', 'graph_failed', answer.reason)
    if (answer.state === 'answered') {
      // one of an older commit, while the new one is made: what was pushed just now is waited for, but not for ever
      const isOld = (raw as { graph?: { newer?: unknown } }).graph?.newer === true && round < OLD_GRAPH_ROUNDS
      if (!isOld && answer.commit) return { ...answer, commit: answer.commit }
      if (!isOld) throw new Halt('code_graph_failed')
    }
    if (p.isStopping) throw new Halt('person_stopped')
    await pause(Math.min(answer.state === 'answered' ? 5_000 : 1_000, p.env.limits.againMs), p.abort.signal)
  }
  throw new NoAnswer('runner', 'graph_failed', 'no_end')
}

/**
 * The code graph lists what nothing uses, and a program puts it into claims; no agent reads the code for it. Known findings need none either: they are on the list still, or
 * somebody uses that code now, or it is gone. For all others agents look for users next.
 */
async function listUnused(p: Pass, row: SearchRow): Promise<void> {
  const { env, orgId } = p
  const graph = await askGraph(p, row)
  const at = { ...row, commitSha: graph.commit }
  const counted = await surveyed(p, { ...at, scope: 'all' })
  const { used, open, settled } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const used = await saidInSpecs(tx, row.repositoryId)
      const files = [...new Set(graph.found.map((one) => one.file))]
      return { used, open: await openFindings(tx, row.repositoryId, row.branch, p.profile.area), settled: (await knownIn(tx, row.repositoryId, files, p.profile.area)).filter((one) => one.isNone) }
    },
    { name: 'code_search.unused_known' },
  )
  const isKnown = new Set([...open.map(signOf), ...settled.map((one) => signOf({ path: one.file, title: one.title }))])
  const all = unusedClaims(graph, used, isKnown)
  const listed = new Map(all.map((one) => [signOf({ path: one.steps[0]!.file, title: one.title }), one]))
  const others = all.filter((one) => !isKnown.has(signOf({ path: one.steps[0]!.file, title: one.title })))
  const fresh = others.slice(0, UNUSED_MAX)
  await loadCode(p, at, [...fresh, ...open.flatMap((f) => listed.get(signOf(f)) ?? [])].map((one) => one.steps[0]!.file))
  /** The line where the piece begins, as it stands in the code. */
  const lineAt = ({ steps: [step] }: Suspicion) => (codeIn(p)(step!.file)?.[step!.line - 1] ?? '').trim()
  const claims = fresh
    .filter((one) => lineAt(one) !== '')
    .map((one, i): Claim => {
      const [step] = one.steps
      return { ...one, steps: [{ ...step!, code: withoutSecrets(lineAt(one).slice(0, 300)) }], id: `C${i + 1}`, part: 0, extract: linesAround(codeIn(p)(step!.file), step!.line, 12) }
    })
  const questions = inQuestions(claims, p.profile.claims)
  const known: PartClaims['known'] = []
  const seen: Extract<PartAnswer, { known: unknown }>['known'] = []
  for (const f of open) {
    const one = listed.get(signOf(f))
    // where the look did not reach all of the code, nobody can say that a piece is used now
    if (!one && graph.cut) continue
    const id = `K${known.length + 1}`
    known.push({ id, findingId: f.id, file: f.path ?? '', line: f.line, title: f.title, why: '', code: '' })
    const [step] = one?.steps ?? []
    seen.push({ id, state: one ? 'open' : 'gone', why: '', at: step ? { file: step.file, line: step.line, code: lineAt(one!) } : null, code: step ? codeAt(p, step) : null })
  }
  const facts: SearchFacts = {
    files: counted.code.files, lines: counted.code.lines, bytes: counted.code.bytes, ways: 0, places: all.length, parts: questions.length, languages: counted.languages.slice(0, 30), folders: counted.folders.slice(0, ASK_LIMITS.folders), leftOut: counted.leftOut,
    notesFile: null, hasPageNotes: row.notes !== null, changed: null, changedMore: false, targets: null, unknown: counted.unknown ?? [], tests: null,
  }
  const notRead = others.length > fresh.length ? [{ title: '', files: new Set(others.slice(UNUSED_MAX).map((one) => one.steps[0]!.file)).size, why: 'too_much' as const }] : []
  await held(p, 'code_search.listed', async (tx, now) => {
    if (now.step !== 'survey') return
    const ratio = now.estimateUsd ? await usualRatio(tx, now) : 1
    const rows = questions.map((some, i): NewPart => ({
      step: 'disprove', n: i + 2, rank: i + 2, title: titleOfQuestion({ claims: some, known: [] }), places: some.length, sizeBytes: 0, files: [], claims: { claims: some, known: [] }, expectedUsd: round4(costOfLook(p, facts) * ratio),
    }))
    if (known.length > 0) rows.unshift({ step: 'disprove', n: 1, rank: 1, title: p.repository.fullName, places: 0, sizeBytes: 0, files: [], claims: { claims: [], known }, expectedUsd: 0 })
    await insertParts(tx, now.id, rows)
    const answer: PartAnswer = { claims: [], known: seen }
    if (known.length > 0) await tx.named('code_search.known_by_graph')`update code_search_parts set status = 'done', answer = ${noSecretsIn(answer)}::jsonb, ended_at = ${new Date(env.now())} where org_id = ${tx.orgId} and search_id = ${now.id} and step = 'disprove' and n = 1`
    await tx.named('code_search.listed')`
      update code_searches set step = ${questions.length > 0 ? 'disprove' : 'write'}, tries = 0, commit_sha = ${graph.commit}, scope = 'all', since_sha = null, facts = ${facts}::jsonb, not_read = (${{ v: notRead }}::jsonb) -> 'v', updated_at = ${new Date(env.now())}
      where org_id = ${tx.orgId} and id = ${now.id}`
    await sayExpected(p, tx, { id: now.id, facts })
  })
  env.logger.info('The code graph was asked for code that nobody uses', { event: 'code_search.surveyed', org_id: orgId, search_id: row.id, files: facts.files, lines: facts.lines, places: facts.places, parts: facts.parts, scope: 'all', cut: graph.cut })
}

// ── the second look ─────────────────────────────────────────────────────────

const titleOfQuestion = ({ claims, known }: PartClaims): string => titleOf([...new Set([...claims.map((c) => c.steps.at(-1)!.file), ...known.map((k) => k.file || '?')])].map((path) => ({ path })))

/** What the agents suspect, each place once, and what earlier searches found and may be repaired, as questions for the next step. */
async function planDisprove(p: Pass, row: SearchRow): Promise<void> {
  const { env, orgId } = p
  const { follow, before, open } = await env.db.withOrg(
    orgId,
    async (tx) => ({ follow: await partsOfStep(tx, row.id, 'follow'), before: await partsOfStep(tx, row.id, 'disprove'), open: await openFindings(tx, row.repositoryId, row.branch, p.profile.area) }),
    { name: 'code_search.suspicions' },
  )
  const asked = before.flatMap((part) => part.claims?.claims ?? [])
  const askedAgain = new Set(before.flatMap((part) => part.claims?.known.map((one) => one.findingId) ?? []))
  const suspected = follow.flatMap((part) => (part.answer && 'suspicions' in part.answer ? part.answer.suspicions.map((one) => ({ ...one, part: part.n })) : []))
  const placeOf = (one: { kind: string; steps: ReadonlyArray<{ file: string; line: number }> }) => `${one.kind}\0${one.steps.at(-1)!.file}\0${one.steps.at(-1)!.line}`
  const isAsked = new Set(asked.map(placeOf))
  // one that is in the list already is looked at again as what it is
  const isKnown = (one: (typeof suspected)[number]) => open.some((f) => f.kind === one.kind && f.path === one.steps.at(-1)!.file && f.line !== null && Math.abs(f.line - one.steps.at(-1)!.line) <= 2)
  const fresh = joinClaims(suspected).filter((one) => !isAsked.has(placeOf(one)) && !isKnown(one))
  const changed = row.facts?.changed && !row.facts.changedMore ? new Set(row.facts.changed) : null
  const again = open.filter((f) => !askedAgain.has(f.id) && (changed === null || isTouched(f, changed)))
  await loadCode(p, row, fresh.map((one) => one.steps.at(-1)!.file))
  const claims = fresh.map((one, i): Claim => {
    const at = one.steps.at(-1)!
    return { ...one, id: `C${asked.length + i + 1}`, extract: linesAround(codeIn(p)(at.file), at.line) }
  })
  const known = again.map((f, i): PartClaims['known'][number] => ({
    id: `K${askedAgain.size + i + 1}`, findingId: f.id, file: f.path ?? '', line: f.line, title: f.title, why: [f.description, ...f.steps].filter(Boolean).join('\n'), code: f.code?.lines.join('\n') ?? '',
  }))
  const questions: PartClaims[] = inQuestions(claims, p.profile.claims).map((some) => ({ claims: some, known: [] }))
  for (let i = 0; i < known.length; i += PLAN.known) questions.push({ claims: [], known: known.slice(i, i + PLAN.known) })
  await held(p, 'code_search.planned', async (tx, now) => {
    if (now.step !== 'follow') return
    const from = before.reduce((most, part) => Math.max(most, part.n), 0)
    await insertParts(tx, now.id, questions.map((one, i): NewPart => ({
      step: 'disprove', n: from + i + 1, rank: from + i + 1, title: titleOfQuestion(one), places: one.claims.length + one.known.length, sizeBytes: 0, files: [],
      claims: one, expectedUsd: round4(costOfLook(p, now.facts)),
    })))
    const [waits] = await tx.named('code_search.waits_for_check')<{ n: number }>`select count(*)::int as n from code_search_parts where org_id = ${tx.orgId} and search_id = ${now.id} and step = 'disprove' and status in ('waits', 'works')`
    await tx.named('code_search.planned')`update code_searches set step = ${waits!.n > 0 ? 'disprove' : 'write'}, tries = 0, updated_at = ${new Date(env.now())} where org_id = ${tx.orgId} and id = ${now.id}`
    await sayExpected(p, tx, now)
  })
}

/** The known findings whose code is still in its file, so that a copy of it in another file is a new one. */
async function stillStanding(p: Pass, row: SearchRow): Promise<string[]> {
  const known = await p.env.db.withOrg(
    p.orgId,
    async (tx) => {
      const { findings, lookedFor } = outcome(row.id, await partsOfStep(tx, row.id, 'disprove'), p.profile)
      return maybeMoved(tx, row.repositoryId, findings, lookedFor, p.profile.area)
    },
    { name: 'code_search.maybe_moved' },
  )
  try {
    await loadCode(p, row, known.map((one) => one.path))
  } catch (err) {
    // the commit was taken out of the repository meanwhile: what was found is worth more than the difference
    if (!(err instanceof Halt)) throw err
    return known.map((one) => one.id)
  }
  return known.filter((one) => isStillIn(codeIn(p)(one.path), one.lines)).map((one) => one.id)
}

// ── the workspace ───────────────────────────────────────────────────────────

/** The workspace of the repository's searches, started, with a place in the line. Rejects with `NotWanted` when the search waits for one from now on. */
async function workspaceFor(p: Pass, row: SearchRow): Promise<{ orgId: string; workspaceId: string }> {
  if (p.target) return p.target
  const { env, orgId } = p
  let workspaceId: string
  try {
    workspaceId = (await env.runners.createSearchWorkspace(orgId, row.repositoryId)).id
    if (workspaceId !== row.workspaceId) await held(p, 'code_search.workspace', (tx) => tx.named('code_search.workspace')`update code_searches set workspace_id = ${workspaceId} where org_id = ${tx.orgId} and id = ${row.id}`)
    p.place ??= await placeOrRest(
      { db: env.db, now: env.now, logger: env.logger, line: env.runners.line },
      orgId,
      workspaceId,
      {
        subject: codeSearchSubject(row.id), kind: 'search', rank: 3, userId: null, resume: { kind: RUN_JOB, payload: { searchId: row.id }, maxAttempts: RUN_MAX_ATTEMPTS },
        reason: 'platform_call', actor: { type: 'system', id: 'platform:code-search' },
      },
      async (tx) => {
        const now = await readSearch(tx, row.id, { lock: true })
        if (!now || now.holder !== p.holder || now.status === 'stopping') return false
        await rest(env, tx, now, 'queued', null, 'runner_busy')
        return true
      },
    )
  } catch (err) {
    if (err instanceof NotWanted || isDbUnavailable(err)) throw err
    throw noAnswerOf(err)
  }
  if (!p.place) throw new NotWanted()
  const target = { orgId, workspaceId }
  await runnerWorkspaceId(env.runnerCalls, target, { service: 'specs-agent', actingFor: p.actingFor, startingMs: env.limits.startingMs, signal: p.abort.signal }).catch((err: unknown) => {
    throw p.abort.signal.aborted ? new NotWanted() : noAnswerOf(err)
  })
  p.target = target
  return target
}

// ── when something goes wrong ───────────────────────────────────────────────

const REASON_OF: Readonly<Record<string, CodeSearchReason>> = { budget_ended: 'budget_ended', running_limit: 'runner_busy', runner_time_limit: 'plan_limit', plan_limit: 'plan_limit' }

/** What a trouble means for the search: whether it goes on by itself, when, and what is said when it does not. Parts that were at work are asked again under the same number. */
async function afterTrouble(p: Pass, err: unknown): Promise<void> {
  const { env, orgId, searchId } = p
  try {
    if (p.why !== null) return
    if (err instanceof NotWanted) {
      // a stop that came while the workspace waited for its place: nobody else writes it
      return await held(p, 'code_search.not_wanted', async (tx, now) => {
        if (now.status === 'stopping') await standStill(env, tx, now, 'person_stopped')
        else await rest(env, tx, now, 'queued', later(env, env.limits.againMs), null)
      })
    }
    if (isDbUnavailable(err)) throw err
    if (err instanceof Halt) {
      return await held(p, 'code_search.halt', async (tx, now) => {
        if (now.status === 'stopping') return void (await standStill(env, tx, now, 'person_stopped'))
        if (err.until === null) return void (await standStill(env, tx, now, err.reason))
        await rest(env, tx, now, 'queued', new Date(err.until), err.reason)
        await leaveLine(tx, codeSearchSubject(searchId), new Date(env.now()))
      })
    }
    const answer = err instanceof NoAnswer ? err : null
    const reason: CodeSearchReason = answer ? (REASON_OF[answer.reason] ?? (answer.kind === 'host' ? 'host_unavailable' : answer.kind === 'model' ? 'model_unavailable' : 'runner_unavailable')) : 'internal'
    env.logger[answer ? 'warn' : 'error']('A search met trouble', { event: 'code_search.trouble', org_id: orgId, search_id: searchId, kind: answer?.kind ?? 'internal', reason: answer?.reason ?? 'internal', detail: answer?.detail ?? (err instanceof Error ? err.name : 'error') })
    // nobody opens such a workspace to repair it: the next try gets a new one
    if (/\bfailed$/.test(answer?.detail ?? '')) await env.runners.retireSearchWorkspaces(orgId, p.repository.id, null).catch(() => 0)
    await held(p, 'code_search.after_trouble', async (tx, now) => {
      if (now.status === 'stopping') return void (await standStill(env, tx, now, 'person_stopped'))
      const isWait = answer?.kind === 'wait'
      if (!isWait && (answer?.kind === 'end' || now.tries >= (answer ? env.limits.troubles : 2))) return void (await standStill(env, tx, now, reason))
      if (!isWait) await tx.named('code_search.try_again')`update code_searches set tries = tries + 1 where org_id = ${tx.orgId} and id = ${searchId}`
      const ms = isWait ? env.limits.againMs * 3 : Math.round((AWAY_MS[Math.min(now.tries, AWAY_MS.length - 1)]! * env.limits.againMs) / 20_000)
      // one that waits for longer leaves its turn to the others
      const isLong = isWait || ms > env.limits.holdMs
      await rest(env, tx, now, isLong ? 'queued' : 'running', later(env, ms), reason)
      if (isLong) await leaveLine(tx, codeSearchSubject(searchId), new Date(env.now()))
    })
  } catch (failed) {
    if (failed instanceof NotWanted) return
    // the hold runs out, and another copy goes on
    env.logger.error('A search was left where it was', { event: 'code_search.left', org_id: orgId, search_id: searchId, error: failed instanceof Error ? failed.name : 'error' })
    leave(p, 'lost')
  }
}

export function registerRunJob(registry: JobRegistry, envOf: () => SearchEnv | null): void {
  registry.register(RUN_JOB, {
    maxAttempts: RUN_MAX_ATTEMPTS,
    samplePayload: { searchId: '01a2273d-97a2-7000-9e62-0000000000d3' },
    async handler(payload, ctx) {
      const env = envOf()
      if (env && ctx.orgId && typeof payload.searchId === 'string') await runSearch(env, ctx.orgId, payload.searchId)
    },
  })
}
