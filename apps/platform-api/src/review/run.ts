/**
 * `review.run` (PRQ-1): one review from its row to the pull request. Payload: the review.
 *
 * The job only takes the review and goes: the work goes on in this process, for as long as two agents need to read. What keeps it safe:
 * - `holder` and `held_until` say which copy of the service has it, renewed every few seconds. Every write asks whether it still has it. When a copy is
 *   gone, the next `review.run` (one always waits for the end of the hold) goes on with the step that was open; a copy that stops hands it on at once.
 * - Each step ends with one transaction that writes what it found, what it cost and the next step. `look`: an agent reads the change. `check`: another one
 *   tries to disprove what the first one says. `write`: the code host gets what is left. A step that is done twice finds what is there (ask.ts, host.ts).
 * - A review whose workspace cannot run now, or whose turn it is not, waits as `queued` and holds nothing of the day's cost.
 * - What it may cost is said when it begins (room.ts): what the limits of its pull request, and of its repository for the day and the month, have left.
 * - It ends when the pull request has a newer commit, is closed, or the review is switched off: the agent is stopped, and what it cost is kept.
 */
import type { OrgTx } from '@nexgile/db'
import { isDbUnavailable, throughOutage } from '@nexgile/db'
import { buildReviewCheckPrompt, buildReviewPrompt, parseReviewAnswer, parseReviewCheckAnswer, REVIEW_MAX_EARLIER, type ReviewEarlierFinding } from '@nexgile/spec-model/agent-jobs-review'
import type { JobRegistry } from '../jobs/registry.ts'
import { defaultConnectionFacts, readAiPolicy } from '../modules/ai-settings/service.ts'
import { REPOSITORY_MOUNT_ROOT } from '../modules/runners/control.ts'
import { reviewSubject } from '../modules/runners/line/subjects.ts'
import { placeOrRest, type Place } from '../modules/runners/line/work.ts'
import { budgetEnded } from '../modules/usage/budget-gate.ts'
import { BUDGET_ENDED } from '../modules/usage/runner-spending.ts'
import { askDay, lockOrgAgentJobs } from '../specs/agent-jobs/limits.ts'
import { decideReadiness } from '../specs/agent-jobs/readiness.ts'
import { runnerWorkspaceId } from '../specs/agent-jobs/runner-workspace.ts'
import { ask, NoAnswer, noAnswerOf, NotWanted, REVIEW_AUTOMATION, type Usage } from './ask.ts'
import { callersOf } from './callers.ts'
import type { ReviewEnv } from './env.ts'
import { extractAround, isWanted, newFindings, settleFinding, type SettledFinding } from './findings.ts'
import { finishReview } from './finish.ts'
import { linesGone, takeAnswers } from './answers.ts'
import { HostTrouble, type FindingToWrite, type HostCheckout, type OwnComment, type PullRequestData, type ReviewHost } from './host.ts'
import { hostOf, pullRequestUrl } from './hosts.ts'
import { learnedFor } from './learning.ts'
import { matcherOf } from './patterns.ts'
import { enqueuePullRequestJob } from './pull-request-job.ts'
import { isNew, NOTHING_TO_READ, readingOf, readingText, type Marks, type Reading } from './reading.ts'
import { LIMIT_REASON } from './reasons.ts'
import { lastAnswerUsd, mayCost, spentOf } from './room.ts'
import { readRules } from './rules-source.ts'
import { rulesFor } from './rules.ts'
import { maskWith, secretsIn } from './secrets.ts'
import {
  addUsage, enqueueRun, enqueueShow, findingsOf, insertFindings, marksBefore, noteSolvedShown, noteWorkspace, noteWritten, readReview, reviewRepository, RUN_JOB, RUN_MAX_ATTEMPTS, setFindingStatus, summaryIdOf,
  type FindingCounts, type FindingRow, type ReviewRepositoryRow, type ReviewRow, type ReviewWork, type RulesSaid,
} from './store.ts'
import { summaryOf, wordsOf } from './summary.ts'
import { checkState, fileComment, findingComment, reviewWords, solvedComment } from './texts.ts'

/** Of what a review may cost, the first look gets so much; the rest is for the second. */
const LOOK_SHARE = 0.7
/** Below this a question has no chance. */
const LEAST_USD = 0.01
/** How often a review is taken over from a copy of the service that is gone, before it is given up: something in it may be what ends them. */
const MOST_TAKEN_OVER = 5
/** So often something that is away is asked again, later each time: a runner for two minutes, the code host for an hour, because by then the work is done. */
const TRIES_AWAY = { runner: 3, host: 9 }
const AWAY_MS = [10_000, 30_000, 90_000, 180_000, 300_000, 600_000]
const NOTES_OF_FILES = 100
/** Closed findings that an agent is told of; all others are taken out of its answer all the same. */
const CLOSED_SHOWN = 60

interface Pass {
  env: ReviewEnv
  orgId: string
  reviewId: string
  /** The number under which this process holds the review. */
  holder: string
  repository: ReviewRepositoryRow
  abort: AbortController
  /** Why nobody waits here any more: the review is over, another copy has it, or this one stops. */
  why: 'over' | 'lost' | 'stops' | null
  place: Place | null
  done: Promise<void>
}

const passes = new Map<string, Pass>()
let stopping = false

const holdUntil = (env: ReviewEnv): Date => new Date(env.now() + env.limits.holdMs)
const later = (env: ReviewEnv, ms: number): Date => new Date(env.now() + ms)

/** Somebody looks at the review again once nobody can hold it any more. The times lie on a grid, so that two who ask are one. */
async function watchAfter(env: ReviewEnv, tx: OrgTx, reviewId: string, heldUntil: Date): Promise<void> {
  const grid = Math.max(1, Math.round(env.limits.holdMs / 3))
  // never the time of the job that asks now, also when the clocks of two copies differ by some seconds: that one is done in a moment, and nobody would look
  const n = Math.floor(Math.max(heldUntil.getTime(), env.now() + grid / 2) / grid) + 1
  await enqueueRun(tx, reviewId, `watch:${n}`, new Date(n * grid))
}

const again = (tx: OrgTx, reviewId: string, at: Date): Promise<void> => enqueueRun(tx, reviewId, `at:${at.getTime()}`, at)

// ── taking a review ─────────────────────────────────────────────────────────

/** The review for this process, or null: it is over, somebody has it, or it has to wait (then a job for later stands in the queue). */
async function take(env: ReviewEnv, orgId: string, reviewId: string, holder: string): Promise<{ row: ReviewRow; repository: ReviewRepositoryRow } | null> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      // first this lock, then the row: as everybody who asks what the day still has room for
      await lockOrgAgentJobs(tx)
      const row = await readReview(tx, reviewId, { lock: true })
      if (!row || row.finishedAt !== null) return null
      const now = env.now()
      if (row.waitsUntil !== null && row.waitsUntil.getTime() > now) {
        await again(tx, reviewId, row.waitsUntil)
        return null
      }
      if (row.holder !== null && row.heldUntil!.getTime() > now) {
        await watchAfter(env, tx, reviewId, row.heldUntil!)
        return null
      }
      const repository = await reviewRepository(tx, row.repositoryId)
      if (!env.enabled(orgId) || !repository?.isOn || repository.isRemoved) return over(finishReview(env, tx, reviewId, { status: 'canceled', reason: 'switched_off' }))
      const isLeft = row.holder !== null
      if (isLeft && row.takenOver >= MOST_TAKEN_OVER) return over(finishReview(env, tx, reviewId, { status: 'failed', reason: 'interrupted' }))
      if (row.status === 'queued' && !(await mayBegin(env, tx, row, repository))) return null
      const heldUntil = holdUntil(env)
      await tx.named('review.take')`
        update pull_request_reviews set status = 'running', holder = ${holder}, held_until = ${heldUntil}, waits_until = null, taken_over = taken_over + ${isLeft ? 1 : 0}, started_at = coalesce(started_at, ${new Date(now)}), updated_at = ${new Date(now)}
        where org_id = ${tx.orgId} and id = ${reviewId}`
      await watchAfter(env, tx, reviewId, heldUntil)
      if (row.startedAt === null) await enqueueShow(tx, reviewId, `began:${row.asked}`)
      if (isLeft) env.logger.warn('A review goes on in another copy of the service', { event: 'review.taken_over', org_id: orgId, review_id: reviewId, step: row.step })
      return { row: (await readReview(tx, reviewId))!, repository }
    },
    { name: 'review.take' },
  )
}

const over = async (end: Promise<unknown>): Promise<null> => {
  await end
  return null
}

/** Whether it is the turn of a review that waits, and whether the organisation's agents may work now. */
async function mayBegin(env: ReviewEnv, tx: OrgTx, row: ReviewRow, repository: ReviewRepositoryRow): Promise<boolean> {
  const now = env.now()
  if (now - row.createdAt.getTime() > env.limits.waitsMs) {
    await finishReview(env, tx, row.id, { status: 'failed', reason: 'running_limit' })
    return false
  }
  const [busy] = await tx.named('review.at_work')<{ n: number }>`select count(*)::int as n from pull_request_reviews where org_id = ${tx.orgId} and status = 'running'`
  if ((busy?.n ?? 0) >= env.limits.atOnce) {
    // the end of another review calls the one that waits longest; this is for the case that none comes
    await again(tx, row.id, later(env, env.limits.againMs * 3))
    return false
  }
  if (row.step === 'write') return true
  const { usesAi } = await readAiPolicy(tx)
  const connection = usesAi ? await defaultConnectionFacts(tx, row.workspaceId) : null
  if (!decideReadiness({ flagOn: true, connection }, false).ready) {
    await finishReview(env, tx, row.id, { status: 'skipped', reason: 'no_ai_connection' })
    return false
  }
  // CTL-1: nobody asked for a review that begins by itself, so it counts for the organisation alone
  if (await budgetEnded(tx, { userId: null, work: 'review' })) {
    await finishReview(env, tx, row.id, { status: 'skipped', reason: BUDGET_ENDED })
    return false
  }
  const wait = async (): Promise<false> => {
    await again(tx, row.id, later(env, env.limits.againMs * 3))
    return false
  }
  const may = mayCost(repository, env.limits.maxCostUsd, await spentOf(tx, { repositoryId: repository.id, prNumber: row.prNumber, reviewId: row.id }, now))
  if (!may) return wait()
  if (may.isFull) {
    await finishReview(env, tx, row.id, { status: 'skipped', reason: LIMIT_REASON[may.room.by] })
    return false
  }
  // an admin may give a pull request more than the organisation has left today, and other agents work today too: beyond what a review usually may take, it
  // gets half of the rest at most
  const { spend, roomUsd } = await askDay(tx, env.orgDailyCostUsd, Math.min(may.room.usd, env.limits.maxCostUsd), now)
  if (!spend.allowed) {
    // the rest of the day may only be held by work that runs now
    if (spend.held) return wait()
    await finishReview(env, tx, row.id, { status: 'skipped', reason: 'day_cost_limit' })
    return false
  }
  await tx.named('review.may_cost')`
    update pull_request_reviews set max_cost_usd = cost_usd + ${Math.min(may.room.usd, Math.max(env.limits.maxCostUsd, Math.floor(roomUsd * 5_000) / 10_000))}, limited_by = ${may.room.by} where org_id = ${tx.orgId} and id = ${row.id}`
  return true
}

export async function runReview(env: ReviewEnv, orgId: string, reviewId: string): Promise<void> {
  // the look at a review that this process holds itself: it goes on, and somebody has to look again, for the case that this process ends
  if (passes.has(reviewId)) return void (await env.db.withOrg(orgId, (tx) => watchAfter(env, tx, reviewId, holdUntil(env)), { name: 'review.watch' }))
  if (stopping) return void (await env.db.withOrg(orgId, (tx) => again(tx, reviewId, later(env, 1_000)), { name: 'review.not_here' }))
  const holder = Bun.randomUUIDv7()
  const taken = await take(env, orgId, reviewId, holder)
  if (!taken) return
  const p: Pass = { env, orgId, reviewId, holder, repository: taken.repository, abort: new AbortController(), why: null, place: null, done: Promise.resolve() }
  passes.set(reviewId, p)
  p.done = work(p, taken.row).finally(() => {
    p.place?.stop()
    if (passes.get(reviewId) === p) passes.delete(reviewId)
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

/** Says every few seconds that it is still held, and stops the work when nobody wants it any more. */
async function keep(p: Pass): Promise<void> {
  const { env, orgId, reviewId, holder } = p
  let heldUntil = holdUntil(env)
  const over = () => p.why !== null || passes.get(reviewId) !== p
  for (;;) {
    await pause(env.limits.tickMs, p.abort.signal)
    if (over()) return
    const until = holdUntil(env)
    try {
      const state = await env.db.withOrg(
        orgId,
        async (tx) => {
          const [mine] = await tx.named('review.hold')<{ repositoryId: string }>`
            update pull_request_reviews set held_until = ${until}, updated_at = ${new Date(env.now())} where org_id = ${tx.orgId} and id = ${reviewId} and holder = ${holder} and finished_at is null returning repository_id as "repositoryId"`
          if (!mine) return (await readReview(tx, reviewId))?.finishedAt === null ? ('lost' as const) : ('over' as const)
          const repository = await reviewRepository(tx, mine.repositoryId)
          if (env.enabled(orgId) && repository?.isOn && !repository.isRemoved) return null
          await finishReview(env, tx, reviewId, { status: 'canceled', reason: 'switched_off' })
          return 'over' as const
        },
        { name: 'review.hold' },
      )
      if (over()) return
      if (state) return leave(p, state)
      heldUntil = until
    } catch (err) {
      // a database that is away for a moment costs nothing, as long as nobody else can have taken the review
      if (env.now() < heldUntil.getTime()) continue
      env.logger.warn('A review was let go: the database did not answer', { event: 'review.let_go', org_id: orgId, review_id: reviewId, error: err instanceof Error ? err.name : 'error' })
      return leave(p, 'lost')
    }
  }
}

/**
 * A change of the review by whoever holds it. Done again when the connection was lost, which does not say whether it was written: `from` is the step (and
 * the question) that it ends, so the second time finds the next one there and changes nothing.
 */
async function held(p: Pass, name: string, from: Pick<ReviewRow, 'step' | 'asked'> | null, change: (tx: OrgTx, row: ReviewRow) => Promise<unknown>): Promise<ReviewRow> {
  return throughOutage(() =>
    p.env.db.withOrg(
      p.orgId,
      async (tx) => {
        const row = await readReview(tx, p.reviewId, { lock: true })
        if (!row || row.finishedAt !== null || row.holder !== p.holder) throw new NotWanted()
        if (from && (row.step !== from.step || row.asked !== from.asked)) return row
        await change(tx, row)
        return (await readReview(tx, p.reviewId))!
      },
      { name },
    ),
  )
}

/** Ends the review from here; whoever waits for more finds that it is over. */
async function end(p: Pass, how: Parameters<typeof finishReview>[3], usage: Usage | null = null): Promise<never> {
  await held(p, 'review.end', null, async (tx) => {
    await addUsage(tx, p.reviewId, usage)
    await finishReview(p.env, tx, p.reviewId, how)
  })
  throw new NotWanted()
}

/** Lets go of it: `queued` until it may run, or `running` when it is tried again in a moment. `until`: nobody takes it before, and then somebody does. */
async function letGo(tx: OrgTx, p: Pass, status: 'queued' | 'running', until: Date | null = null): Promise<boolean> {
  const rows = await tx.named('review.let_go')<{ id: string }>`
    update pull_request_reviews set status = ${status}, holder = null, held_until = null, waits_until = ${until}, updated_at = ${new Date(p.env.now())} where org_id = ${tx.orgId} and id = ${p.reviewId} and holder = ${p.holder} and finished_at is null returning id`
  if (rows.length > 0 && until) await again(tx, p.reviewId, until)
  return rows.length > 0
}

async function handOn(p: Pass): Promise<void> {
  leave(p, 'stops')
  if (p.why !== 'stops') return
  await p.env.db
    .withOrg(p.orgId, async (tx) => (await letGo(tx, p, 'running')) && (await enqueueRun(tx, p.reviewId, `on:${p.holder}`)), { name: 'review.hand_on' })
    .catch((err: unknown) => p.env.logger.warn('A review was not handed on: another copy takes it when its time is over', { event: 'review.not_handed_on', org_id: p.orgId, review_id: p.reviewId, error: err instanceof Error ? err.name : 'error' }))
}

/** Before the process stops: another copy of the service goes on with each review, at the same question. */
export async function handOnReviews(): Promise<void> {
  stopping = true
  await Promise.all([...passes.values()].map(handOn))
}

/** Tests: the reviews that this process works on have ended. */
export async function reviewsIdle(): Promise<void> {
  while (passes.size > 0) await Promise.all([...passes.values()].map((p) => p.done))
}
export const reviewsHere = (): number => passes.size
/** Tests: a process that takes reviews again after `handOnReviews`; `forget`: one that was killed, so nothing of it is written any more. */
export function resetReviewsForTests(forget = false): void {
  stopping = false
  if (!forget) return
  for (const p of passes.values()) {
    p.holder = Bun.randomUUIDv7()
    leave(p, 'lost')
  }
  passes.clear()
}

// ── the steps ───────────────────────────────────────────────────────────────

async function work(p: Pass, first: ReviewRow): Promise<void> {
  let row = first
  try {
    for (;;) {
      const host = hostOf(p.env, p.orgId, p.repository)
      if (!host) throw new HostTrouble('lost', 'review.host')
      if (row.step === 'look') row = await look(p, row, host)
      else if (row.step === 'check') row = await check(p, row)
      else return await write(p, row, host)
    }
  } catch (err) {
    await afterTrouble(p, row, err)
  }
}

/** Ends the review when its commit is not the newest one any more. */
async function stillWanted(p: Pass, row: ReviewRow, host: ReviewHost, usage: Usage | null = null): Promise<PullRequestData> {
  const pr = await host.readPullRequest(row.prNumber)
  if (!pr || pr.state !== 'open') return end(p, { status: 'canceled', reason: 'closed' }, usage)
  if (pr.draft && row.trigger === 'host' && !p.repository.drafts) return end(p, { status: 'canceled', reason: 'draft' }, usage)
  if (pr.headSha === row.headSha) return pr
  // the event of the newer commit may be lost: this one asks for its review too
  await enqueuePullRequestJob(p.env, p.orgId, { repositoryId: row.repositoryId, prNumber: row.prNumber, headSha: pr.headSha, deliveryId: `after:${row.id}`, trigger: 'host', requestedBy: null })
  return end(p, { status: 'canceled', reason: 'newer_commit' }, usage)
}

/** What people did on the host since (answers.ts), and the findings of the pull request as they are then. */
async function takeOverFrom(p: Pass, comments: ReadonlyMap<string, OwnComment>, isGone: (f: FindingRow) => boolean = () => false): Promise<FindingRow[]> {
  const { env, orgId } = p
  return throughOutage(() =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const row = await readReview(tx, p.reviewId)
        if (!row) throw new NotWanted()
        return takeAnswers(tx, row, comments, isGone, new Date(env.now()))
      },
      { name: 'review.take_over' },
    ),
  )
}

/** The English name of a language of the settings. */
const languageOf = (tag: string | null): string | null => {
  if (tag === null) return null
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

const earlierOf = (findings: readonly FindingRow[]): Array<ReviewEarlierFinding & { finding: FindingRow }> =>
  findings.slice(0, REVIEW_MAX_EARLIER).map((f, i) => ({ id: `E${i + 1}`, file: f.path, line: f.line ?? f.saidLine, code: f.code, title: f.title, reason: f.reason, finding: f }))

/** Whether both have the same lines, in whatever files: a file with another name solves nothing. */
const sameMarks = (a: Marks | null, b: Marks): boolean => a !== null && Object.values(a).flat().sort().join() === Object.values(b).flat().sort().join()

const NOT_SHOWN: Partial<Record<Reading['notRead'][number]['why'], string>> = { room: 'no room for it', no_patch: 'too large to show', none_new: 'nothing new in it' }

/** The first look. */
async function look(p: Pass, row: ReviewRow, host: ReviewHost): Promise<ReviewRow> {
  const { env, orgId, repository } = p
  const pr = await stillWanted(p, row, host)
  const checkout = host.checkoutOf(pr)
  // pull-request-job.ts leaves such a one out already
  if (!checkout) return end(p, { status: 'skipped', reason: 'fork_unreadable' })
  const changed = await host.changedFiles(row.prNumber)
  const known = await env.db.withOrg(
    orgId,
    async (tx) => ({ findings: await findingsOf(tx, row.repositoryId, row.prNumber), marks: await marksBefore(tx, row.repositoryId, row.prNumber, row.id) }),
    { name: 'review.known' },
  )
  const all = known.findings.some((f) => f.written !== null && f.written !== 'summary') ? await takeOverFrom(p, await host.ownComments(row.prNumber), linesGone(changed.files, !changed.more)) : known.findings
  // what was found and never shown is found again: its lines count as not read
  const shown = all.filter((f) => f.written !== null || f.status !== 'open')
  const open = shown.filter((f) => f.status === 'open')
  const closed = shown.filter((f) => f.status === 'closed')
  const reading = readingOf(changed.files, row.trigger === 'host' ? known.marks : null, {}, matcherOf(repository.pathsNot))
  const counts: FindingCounts = { must: 0, should: 0, note: 0, solved: 0, dropped: 0, files: changed.files.length, filesRead: reading.files.length, lines: reading.lines, partly: reading.files.filter((f) => f.hunksLeft > 0).length, ...(changed.more ? { moreFiles: true } : {}) }
  const mask = maskWith(secretsIn(changed.files.map((f) => ({ path: f.path, text: f.patch ?? '' }))))

  /** Ends the step. */
  const next = (work: ReviewWork, says: string | null, usage: Usage | null, rules: RulesSaid | null) =>
    held(p, 'review.looked', row, async (tx) => {
      await addUsage(tx, row.id, usage)
      await tx.named('review.forget_not_shown')`
        delete from pull_request_review_findings where org_id = ${tx.orgId} and repository_id = ${row.repositoryId} and pr_number = ${row.prNumber} and written is null and status = 'open'`
      await tx.named('review.looked')`
        update pull_request_reviews set step = ${work.found.length + work.solved.length > 0 ? 'check' : 'write'}, tries = 0, work = ${work}::jsonb, summary = coalesce(${says}, summary), counts = ${{ ...counts, dropped: work.dropped }}::jsonb,
          rules = ${rules}::jsonb, marks = ${reading.marks}::jsonb, not_read = (${{ v: reading.notRead }}::jsonb) -> 'v', updated_at = ${new Date(env.now())}
        where org_id = ${tx.orgId} and id = ${row.id}`
    })

  if (reading.files.length === 0) {
    // nothing to read; but a commit that took lines away may have solved something
    return next({ found: [], solved: sameMarks(known.marks, reading.marks) ? [] : open.map((f) => f.id), dropped: 0, checkout }, null, null, null)
  }
  // before anything costs something: a token that may not write, and a review without the rules of the team, which is not the one that it asked for
  await host.mayWriteStill?.({ number: row.prNumber, headSha: row.headSha }, checkState({ status: 'running', reason: null, counts: null }, null, host.words), pullRequestUrl(repository, row.prNumber) ?? env.publicUrl)
  const branch = await readRules(env, orgId, repository, pr.baseRef, reading.files.map((f) => f.path))
  const rules = rulesFor(branch?.files ?? [], reading.files.map((f) => f.path))
  const learned = await env.db.withOrg(orgId, (tx) => learnedFor(tx, row.repositoryId, row.prNumber, reading.files.flatMap((f) => (f.previousPath ? [f.path, f.previousPath] : [f.path]))), { name: 'review.learned' })
  const earlier = earlierOf(open)
  const target = await workspaceFor(p, row)
  const callers = await callersOf(env, target, repository.fullName, reading.files)
  const answer = await question(p, row, checkout, target, LOOK_SHARE, buildReviewPrompt({
    pr: { number: row.prNumber, title: pr.title, body: pr.body },
    difference: readingText(reading),
    onlyNew: reading.files.some((f) => f.fresh !== null),
    notShown: reading.notRead.filter((f) => !NOTHING_TO_READ.has(f.why) || f.why === 'none_new').slice(0, NOTES_OF_FILES).map((f) => `${f.path} (${NOT_SHOWN[f.why] ?? f.why})`),
    callers,
    earlier,
    closed: [...closed, ...learned.closed].slice(0, CLOSED_SHOWN).map((f) => ({ file: f.path, title: f.title })),
    rules: rules.files,
    branch: pr.baseRef,
    strictness: repository.strictness,
    language: languageOf(repository.language),
    knownKinds: learned.known,
    unwantedKinds: learned.unwanted.map((u) => u.kind),
  }))
  if (answer.commit !== null && answer.commit !== row.headSha) {
    await stillWanted(p, row, host, answer.usage)
    // the code host still showed the commit of before to the workspace
    throw new NoAnswer('model', 'checkout_failed', 'other_commit', answer.usage)
  }
  const said = parseReviewAnswer(answer.reply)
  if (!said) throw new NoAnswer('model', 'unreadable_answer', null, answer.usage)
  const byPath = new Map(reading.files.map((f) => [f.path, f]))
  const settled = said.findings.map((f) => settleFinding(f, reading.files, mask, (path, line) => isNew(byPath.get(path)!, line), rules.files))
  const { kept, dropped } = newFindings(settled.filter((f): f is SettledFinding => typeof f !== 'string'), open, [...closed, ...learned.closed], { unwanted: learned.unwanted, strictness: repository.strictness })
  const found = kept.map((f) => ({ ...f, extract: f.place ? mask(extractAround(byPath.get(f.path)!.hunks, f.place)) : f.code }))
  const solved = earlier.filter((e) => said.earlier.some((s) => s.id === e.id && s.state === 'solved')).map((e) => e.finding.id)
  env.logger.info('An agent read a change', { event: 'review.looked', org_id: orgId, review_id: row.id, files: reading.files.length, lines: reading.lines, found: found.length, left_out: [...settled.filter((f) => typeof f === 'string'), ...dropped].join(',') || null, solved: solved.length, cost_usd: answer.usage?.costUsd ?? null })
  return next(
    { found, solved, dropped: settled.length - kept.length - dropped.length + said.findingsLeft, rules: rules.files, branch: pr.baseRef, checkout },
    said.summary ? mask(said.summary).slice(0, 1_000) : null,
    answer.usage,
    branch && rules.said.length > 0 ? { branch: pr.baseRef, commit: branch.commit, files: rules.said } : null,
  )
}

/** The second look: only what it confirms is ever shown to anybody. */
async function check(p: Pass, row: ReviewRow): Promise<ReviewRow> {
  const { env, orgId } = p
  // a review that the release before began has no checkout, and is one of GitHub
  const { found, solved, dropped, rules, branch, checkout = { ref: `refs/pull/${row.prNumber}/head` } } = row.work ?? { found: [], solved: [], dropped: 0 }
  const pr = { number: row.prNumber, title: '' }
  const open = await env.db.withOrg(orgId, (tx) => findingsOf(tx, row.repositoryId, row.prNumber), { name: 'review.open' })
  const earlier = earlierOf(open.filter((f) => f.status === 'open' && solved.includes(f.id)))
  const target = await workspaceFor(p, row)
  const answer = await question(p, row, checkout, target, 1, buildReviewCheckPrompt({
    pr,
    findings: found.map((f, i) => ({
      id: `F${i + 1}`, file: f.path, line: f.place ? (f.place.startLine ?? f.place.line) : f.saidLine, endLine: f.place?.startLine != null ? f.place.line : null, code: f.code, severity: f.severity, category: f.category, certainty: f.certainty,
      title: f.title, reason: f.reason, failure: f.failure, suggestion: f.suggestion, extract: f.extract, kind: f.kind ?? null, rule: f.rule ?? null,
    })),
    earlier,
    rules: rules ?? [],
    branch: branch ?? '',
  }))
  const said = parseReviewCheckAnswer(answer.reply)
  if (!said) throw new NoAnswer('model', 'unreadable_answer', null, answer.usage)
  const holds = found.flatMap((f, i) => {
    const v = said.findings.find((x) => x.id === `F${i + 1}`)
    return v?.holds ? [{ ...f, severity: v.severity ?? f.severity, certainty: v.certainty ?? f.certainty, id: Bun.randomUUIDv7() }] : []
  })
  // the second look may call one smaller than the team wants to read
  const wanted = holds.filter((f) => isWanted(f.severity, p.repository.strictness))
  const isSolved = earlier.filter((e) => said.earlier.some((s) => s.id === e.id && s.state === 'solved')).map((e) => e.finding.id)
  env.logger.info('Another agent checked what was found', { event: 'review.checked', org_id: orgId, review_id: row.id, found: found.length, holds: holds.length, solved: isSolved.length, cost_usd: answer.usage?.costUsd ?? null })
  return held(p, 'review.checked', row, async (tx, now) => {
    const at = new Date(env.now())
    await addUsage(tx, row.id, answer.usage)
    await insertFindings(tx, row, wanted, at)
    for (const id of isSolved) await setFindingStatus(tx, id, { status: 'solved', sha: row.headSha }, at)
    await tx.named('review.checked')`
      update pull_request_reviews set step = 'write', tries = 0, work = null, counts = ${{ ...now.counts, dropped: dropped + found.length - holds.length }}::jsonb, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.id}`
  })
}

/** The code host gets what is left. Everything here may be done twice. */
async function write(p: Pass, row: ReviewRow, host: ReviewHost): Promise<void> {
  const { env, orgId, repository } = p
  await stillWanted(p, row, host)
  const comments = await host.ownComments(row.prNumber)
  const findings = await takeOverFrom(p, comments)
  const { words } = host
  const todo = findings.filter((f) => f.status === 'open' && f.written === null)
  if (todo.length > 0) {
    const written = await host.writeFindings(row.prNumber, row.headSha, reviewWords(row.headSha, todo.filter((f) => f.line !== null).length, words), todo.map((f): FindingToWrite => {
      const said = wordsOf(f)
      return { id: f.id, path: f.path, place: f.side === null || f.line === null ? null : { side: f.side, line: f.line, startLine: f.startLine }, body: findingComment(said, words), fileBody: fileComment(said, words), isTask: f.severity === 'must' && repository.holdsMerge }
    }))
    await held(p, 'review.written', null, async (tx) => {
      for (const [id, how] of written) await noteWritten(tx, id, how)
    })
  }
  for (const f of findings) {
    if (f.status !== 'solved' || f.solvedShown) continue
    const comment = comments.get(f.id)
    if (comment) await host.markSolved(row.prNumber, comment, solvedComment(wordsOf(f), f.solvedSha!, words))
    await held(p, 'review.solved_shown', null, (tx) => noteSolvedShown(tx, f.id))
  }
  const { summary, summaryId } = await env.db.withOrg(orgId, async (tx) => ({ summary: await summaryOf(tx, (await readReview(tx, row.id))!, repository), summaryId: await summaryIdOf(tx, row.repositoryId, row.prNumber) }), { name: 'review.summary' })
  // a pull request in which there is nothing to read gets a check, and no words
  const isSilent = summaryId === null && summary.counts.filesRead === 0 && !(row.notRead ?? []).some((f) => !NOTHING_TO_READ.has(f.why)) && summary.findings.length === 0
  const commentId = isSilent ? null : await host.writeSummary(row.prNumber, summaryId, summary.text)
  await held(p, 'review.completed', null, async (tx) => {
    if (commentId !== null) await tx.named('review.summary_written')`update pull_request_reviews set comment_id = ${commentId} where org_id = ${tx.orgId} and id = ${row.id}`
    await finishReview(env, tx, row.id, { status: 'completed', counts: summary.counts })
  })
  for (const f of todo) env.metrics?.findings.inc({ severity: f.severity })
  if (summary.counts.dropped > 0) env.metrics?.findings.inc({ severity: 'dropped' }, summary.counts.dropped)
}

// ── the agent ───────────────────────────────────────────────────────────────

/** The workspace of the repository's reviews, started, with a place in the line. Rejects with `NotWanted` when the review waits for one from now on. */
async function workspaceFor(p: Pass, row: ReviewRow): Promise<{ orgId: string; workspaceId: string }> {
  const { env, orgId } = p
  let workspaceId: string
  try {
    workspaceId = (await env.runners.createReviewWorkspace(orgId, row.repositoryId)).id
    if (workspaceId !== row.workspaceId) {
      await held(p, 'review.workspace', null, (tx) => noteWorkspace(tx, row, workspaceId))
    }
    p.place ??= await placeOrRest(
      { db: env.db, now: env.now, logger: env.logger, line: env.runners.line },
      orgId,
      workspaceId,
      {
        subject: reviewSubject(row.id), kind: 'pull_request', rank: 3, userId: null, resume: { kind: RUN_JOB, payload: { reviewId: row.id }, maxAttempts: RUN_MAX_ATTEMPTS },
        reason: 'platform_call', actor: { type: 'system', id: 'platform:auto-review' },
      },
      (tx) => letGo(tx, p, 'queued'),
    )
  } catch (err) {
    if (err instanceof NotWanted || isDbUnavailable(err)) throw err
    throw noAnswerOf(err)
  }
  if (!p.place) throw new NotWanted()
  const target = { orgId, workspaceId }
  // wakes it, so that the code graph answers too
  await runnerWorkspaceId(env.runnerCalls, target, { service: 'specs-agent', actingFor: REVIEW_AUTOMATION, startingMs: env.limits.startingMs, signal: p.abort.signal }).catch((err: unknown) => {
    throw p.abort.signal.aborted ? new NotWanted() : noAnswerOf(err)
  })
  return target
}

async function question(p: Pass, row: ReviewRow, checkout: HostCheckout, target: { orgId: string; workspaceId: string }, share: number, prompt: string) {
  const { env, repository } = p
  const left = row.maxCostUsd - row.costUsd
  const maxCostUsd = Math.round((share < 1 ? left * share : left - lastAnswerUsd(left)) * 10_000) / 10_000
  if (maxCostUsd < LEAST_USD) throw new NoAnswer('end', 'cost_limit', 'nothing_left')
  return ask(env, {
    target,
    // the same for whoever goes on with this review: a runner that knows it does not begin a second time
    jobId: `${row.id}-${row.step}-${row.asked}`,
    prompt,
    maxCostUsd,
    timeoutMs: env.limits.timeoutMs,
    startingMs: env.limits.startingMs,
    repositoryPath: `${REPOSITORY_MOUNT_ROOT}/${repository.fullName}`,
    ref: checkout.ref,
    commit: checkout.commit,
    signal: p.abort.signal,
    stops: () => p.why === 'over',
    began: async () => p.place?.began(),
  })
}

// ── when something goes wrong ───────────────────────────────────────────────

/** What a trouble means for the review: whether it is tried again, when, and what is said when it is not. */
async function afterTrouble(p: Pass, row: ReviewRow, err: unknown): Promise<void> {
  const { env, orgId, reviewId } = p
  try {
    if (err instanceof NotWanted) {
      if (err.usage) await throughOutage(() => env.db.withOrg(orgId, (tx) => addUsage(tx, reviewId, err.usage), { name: 'review.usage' }))
      return
    }
    if (p.why !== null) return
    if (isDbUnavailable(err)) throw err
    const trouble = troubleOf(err)
    env.logger[trouble.reason === 'internal' ? 'error' : 'warn']('A review met trouble', { event: 'review.trouble', org_id: orgId, review_id: reviewId, step: row.step, kind: trouble.kind, reason: trouble.reason, detail: trouble.detail, tries: row.tries })
    // nobody opens such a workspace to repair it: the next try gets a new one
    if (err instanceof NoAnswer && /\bfailed$/.test(err.detail ?? '')) await env.runners.retireReviewWorkspaces(orgId, row.repositoryId, null).catch(() => 0)
    await held(p, 'review.trouble', null, async (tx, now) => {
      await addUsage(tx, reviewId, trouble.usage)
      if (trouble.kind === 'wait') return letGo(tx, p, 'queued', new Date(Math.max(trouble.until ?? 0, env.now() + env.limits.againMs)))
      const most = trouble.kind === 'model' ? env.limits.tries : trouble.kind === 'end' ? 0 : TRIES_AWAY[trouble.kind]
      // which limit it was: that of the pull request, or what the repository had left for the day or the month
      const reason = trouble.reason === 'cost_limit' && now.limitedBy !== null ? LIMIT_REASON[now.limitedBy] : trouble.reason
      if (now.tries >= most) return finishReview(env, tx, reviewId, { status: 'failed', reason, ...(trouble.hostError ? { hostError: trouble.hostError } : {}) })
      // a question that got no use is put anew; one that did not reach the runner is still the same
      await tx.named('review.try_again')`update pull_request_reviews set tries = tries + 1, asked = asked + ${trouble.kind === 'model' ? 1 : 0} where org_id = ${tx.orgId} and id = ${reviewId}`
      const ms = Math.round((AWAY_MS[Math.min(now.tries, AWAY_MS.length - 1)]! * env.limits.againMs) / 20_000)
      // one that waits for longer leaves its turn to the others
      return letGo(tx, p, ms > env.limits.holdMs ? 'queued' : 'running', later(env, ms))
    })
  } catch (failed) {
    if (failed instanceof NotWanted) return
    // the hold runs out, and another copy goes on
    env.logger.error('A review was left where it was', { event: 'review.left', org_id: orgId, review_id: reviewId, step: row.step, error: failed instanceof Error ? failed.name : 'error' })
    leave(p, 'lost')
  }
}

interface Trouble {
  /** `runner`, `host`: it did not answer. */
  kind: 'model' | 'runner' | 'host' | 'wait' | 'end'
  reason: string
  detail: string | null
  usage: Usage | null
  until?: number | null
  hostError?: 'access_lost' | 'unavailable'
}

function troubleOf(err: unknown): Trouble {
  if (err instanceof NoAnswer) return { kind: err.kind, reason: err.reason, detail: err.detail, usage: err.usage }
  if (err instanceof HostTrouble) {
    const detail = `${err.op}:${err.status}`
    if (err.kind === 'lost') return { kind: 'end', reason: 'host_unavailable', detail, usage: null, hostError: 'access_lost' }
    return { kind: err.kind === 'wait' ? 'wait' : 'host', reason: 'host_unavailable', detail, usage: null, until: err.until, hostError: 'unavailable' }
  }
  return { kind: 'model', reason: 'internal', detail: err instanceof Error ? err.name : 'error', usage: null }
}

export function registerRunJob(registry: JobRegistry, envOf: () => ReviewEnv | null): void {
  registry.register(RUN_JOB, {
    maxAttempts: RUN_MAX_ATTEMPTS,
    samplePayload: { reviewId: '01a2273d-97a2-7000-9e62-0000000000d2' },
    async handler(payload, ctx) {
      const env = envOf()
      if (env && ctx.orgId && typeof payload.reviewId === 'string') await runReview(env, ctx.orgId, payload.reviewId)
    },
  })
}
