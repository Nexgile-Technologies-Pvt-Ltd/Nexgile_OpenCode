/**
 * PAS-1: starting, stopping and deleting the reading of a project's history, and what a person sees of it
 * (docs/specs/work-items.md#the-work-that-is-already-done).
 *
 * - A project has one reading. `startReading` makes it, goes on with one that paused or was stopped, or reads what is new since the last time:
 *   nothing that was read is read twice, and what people do with the items stays. A repository that was connected since, or could not
 *   be read, is tried again each time.
 * - What it may cost is said once, for all that agents do; going on needs more than what was spent.
 * - Whoever changes a reading holds its row. The reading is a proposal: it makes no work item. People correct it (correct.ts) and take it over
 *   (taking-over.ts); while something of it is a work item it is not deleted, because it is the way back.
 */
import type { OrgTx } from '@nexgile/db'
import { PAST_WORK_LIMITS, type PastWork, type StartPastWorkBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { tokenPrice } from '../agent-jobs/token-price.ts'
import type { PersonScope } from '../agent-jobs/person-scope.ts'
import { peopleOf } from '../parity/reads.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { isEarlier, queueCollect } from './collect.ts'
import { isWorking, refused } from './correct.ts'
import { CAREFUL_JOBS, estimateOf } from './estimate.ts'
import { said } from './events.ts'
import { isCollected } from './joining.ts'
import { numbersOf } from './reads.ts'
import {
  addRepositories,
  deletePastWork,
  dropBefore,
  dropEmptyItems,
  forgetTries,
  insertPastWork,
  jobCosts,
  pastWorkOf,
  readJobs,
  repositoriesOf,
  repositoriesToRead,
  runningJobs,
  writePastWork,
  writeRepository,
  type PastWorkRow,
  type RepositoryRow,
  type Visible,
} from './store.ts'
import { changedSince } from './taking-over.ts'
import { queueWork, stateNow } from './work.ts'

const L = PAST_WORK_LIMITS
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

export interface PastWorkViewer {
  enabled: boolean
  mayRun: boolean
  /** They may make work items: correct the proposal, take it over, and take that back. */
  mayTakeOver: boolean
  /** They may delete work items, also ones that somebody changed. */
  mayDelete: boolean
  /** Names of people who may take it over, for one who may not. */
  approvers: string[]
  /** BRN-4: null when they may read every repository. */
  scope: PersonScope | null
}

/** Up to the next cent. */
const cents = (usd: number) => Math.ceil(usd * 100 - 1e-6) / 100

/** A repository from its head again. Its merges are known by their commits: none is taken twice. */
const fromHead = (r: RepositoryRow): RepositoryRow => ({ ...r, state: 'waiting', error: null, headSha: null, cursorSha: null, cursorSkip: 0, worksOver: false, requestsCursor: null, withoutRequests: false })

/** Which repositories are read now. `isNew`: what came since the last time is wanted. Pure. */
export function toRead(r: RepositoryRow, since: { was: string | null; is: string | null }, isNew: boolean): RepositoryRow {
  if (isNew || r.state === 'failed' || since.was !== since.is) {
    // what is known back to that day already needs no second look
    if (r.state === 'read' && !isNew && !isEarlier(since.is, r.since)) return { ...r, since: since.is }
    return fromHead(r)
  }
  return r
}

/** Reads the history, goes on with it, or reads what is new. `ready` refuses while the project's agent has no AI connection. */
export async function startReading(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, ready: () => Promise<unknown>, projectId: string, body: StartPastWorkBody): Promise<void> {
  const at = new Date(ctx.now())
  if (body.since && body.since > at.toISOString().slice(0, 10)) throw invalid('body.since', 'must not be in the future')
  const isFirst = await insertPastWork(tx, { id: Bun.randomUUIDv7(), projectId, since: body.since ?? null, budgetUsd: body.budgetUsd ?? L.budgetUsd, startedBy: actor.userId, at })
  const past = (await pastWorkOf(tx, projectId, { lock: true }))!
  if (!isFirst && isWorking(past)) throw refused('reading_state', 'The history of the code is being read already.', { state: past.state })
  const isNew = past.state === 'done'
  const budgetUsd = body.budgetUsd ?? (isNew ? Math.max(past.budgetUsd, cents(past.spentUsd + L.budgetUsd)) : past.budgetUsd)
  if (!isFirst && budgetUsd <= past.spentUsd) throw invalid('body.budgetUsd', `must be more than the ${past.spentUsd.toFixed(2)} US dollars that were spent`)
  const since = { was: past.since, is: body.since === undefined ? past.since : body.since }

  await addRepositories(tx, past, at)
  const repositories = (await repositoriesOf(tx, past.id)).map((r) => (isFirst ? r : toRead(r, since, isNew)))
  if (repositories.length === 0) throw refused('no_repository', 'Connect a repository first.')
  await ready()
  if (!isFirst) {
    if (!isNew && since.is !== null && isEarlier(since.was, since.is)) await dropBefore(tx, past.id, since.is)
    await dropEmptyItems(tx, past.id)
    await forgetTries(tx, past.id)
    for (const r of repositories) await writeRepository(tx, r)
  }
  const state = isCollected(repositories) ? await stateNow(tx, past.id) : 'collecting'
  await writePastWork(tx, { ...past, state, pause: null, error: null, since: since.is, round: past.round + Number(isNew), budgetUsd, failures: 0, startedBy: actor.userId, startedAt: isFirst || isNew ? at : past.startedAt, endedAt: null }, at)
  const why = `start:${Bun.randomUUIDv7()}`
  for (const r of repositories) if (r.state === 'waiting' || r.state === 'reading') await queueCollect(tx, r.id, why)
  await queueWork(tx, past.id)
  await said(tx, ctx, actor, past, isFirst || isNew ? 'started' : 'continued', { repositories: repositories.length })
}

const readingOf = async (tx: OrgTx, projectId: string): Promise<PastWorkRow> => {
  const past = await pastWorkOf(tx, projectId, { lock: true })
  if (!past) throw new ApiError('not_found')
  return past
}

/** Starts no more agents; those at work end, and what they say counts. */
export async function stopReading(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string): Promise<void> {
  const past = await readingOf(tx, projectId)
  if (!isWorking(past) && past.state !== 'paused') throw refused('reading_state', 'No history is being read.', { state: past.state })
  await writePastWork(tx, { ...past, state: 'stopped', pause: null, error: null }, new Date(ctx.now()))
  await said(tx, ctx, actor, past, 'stopped')
}

/** Takes the proposal away with everything that was read for it. */
export async function deleteReading(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string): Promise<void> {
  const past = await readingOf(tx, projectId)
  if (isWorking(past) || (await runningJobs(tx, past.id)).length > 0) throw refused('reading_state', 'Stop the reading first, and let the agents at work end.', { state: past.state })
  const [taken] = await tx.named('specs.past_work.any_taken')<{ any: boolean }>`
    select exists (select 1 from past_work_items i where i.org_id = ${tx.orgId} and i.past_work_id = ${past.id} and i.work_item_id is not null) as any`
  if (taken!.any) throw refused('taken_over', 'Take the work items back first.')
  await deletePastWork(tx, past.id)
  await said(tx, ctx, actor, past, 'deleted')
}

const openTo = <R extends { gitRepositoryId: string }>(repositories: readonly R[], scope: PersonScope | null): R[] =>
  repositories.filter((r) => scope === null || scope.readable.has(r.gitRepositoryId.toLowerCase()))

/** The repositories that a person sees of a reading; null: all of them. */
export function visibleOf(repositories: readonly RepositoryRow[], scope: PersonScope | null): Visible {
  const mine = openTo(repositories, scope)
  return mine.length === repositories.length ? null : mine.map((r) => r.id)
}

/** The reading of a project with what this person sees of it; null when its history was never read. */
export async function readingFor(tx: OrgTx, projectId: string, scope: PersonScope | null): Promise<{ past: PastWorkRow; repositories: RepositoryRow[]; visible: Visible } | null> {
  const past = await pastWorkOf(tx, projectId)
  if (!past) return null
  const repositories = await repositoriesOf(tx, past.id)
  return { past, repositories, visible: visibleOf(repositories, scope) }
}

const NOTHING: Pick<PastWork, 'works' | 'leftOut' | 'items' | 'phases' | 'changedSince'> = {
  works: { all: 0, told: 0, leftOut: 0, waiting: 0, takenOut: 0 },
  leftOut: [],
  items: { all: 0, pull_request: 0, commits: 0, ticket: 0, withoutFeature: 0, withoutPhase: 0, takenOver: 0, takenOut: 0 },
  phases: [],
  changedSince: 0,
}

/** Before the first reading: what it would read, so that whoever may start it is offered it. */
async function neverRead(tx: OrgTx, projectId: string, scope: PersonScope | null): Promise<Pick<PastWork, 'reading' | 'repositories' | 'hiddenRepositories' | keyof typeof NOTHING>> {
  const all = await repositoriesToRead(tx, projectId)
  const mine = openTo(all, scope)
  return {
    reading: null,
    repositories: mine.map((r) => ({ id: r.repositoryId, fullName: r.fullName, state: 'waiting', error: null, works: 0, from: null, to: null, commitSha: null, withoutRequests: false, readAt: null })),
    hiddenRepositories: all.length - mine.length,
    ...NOTHING,
  }
}

export async function pastWorkJson(tx: OrgTx, projectId: string, viewer: PastWorkViewer): Promise<PastWork> {
  const found = await readingFor(tx, projectId, viewer.scope)
  const { enabled, mayRun, mayTakeOver, approvers } = viewer
  if (!found) return { ...(await neverRead(tx, projectId, viewer.scope)), approvers, enabled, allowed: enabled && mayRun ? ['start'] : [] }
  const { past, repositories, visible } = found
  const numbers = await numbersOf(tx, past.id, visible)
  const person = (await peopleOf(tx, [past.startedBy]))(past.startedBy)
  const mine = visible === null ? repositories : repositories.filter((r) => visible.includes(r.id))
  const iso = (d: Date | null | undefined) => d?.toISOString() ?? null
  const isRunning = mayRun && (isWorking(past) || (await runningJobs(tx, past.id)).length > 0)
  return {
    reading: {
      state: past.state,
      pause: past.pause,
      error: past.pause === null ? null : past.error,
      since: past.since,
      budgetUsd: past.budgetUsd,
      spentUsd: past.spentUsd,
      // while repositories are read nobody knows yet how much there is
      estimate: numbers.waitingWorks === 0 || past.state === 'collecting' ? null : estimateOf(numbers.waitingWorks, await jobCosts(tx, past), CAREFUL_JOBS - (await readJobs(tx, past)), await tokenPrice(tx)),
      startedAt: past.startedAt.toISOString(),
      startedBy: person ? { id: person.id, name: person.name?.slice(0, 200) ?? null } : null,
      endedAt: iso(past.endedAt),
      truncated: past.truncated,
    },
    repositories: mine.map((r) => {
      const n = numbers.byRepository.get(r.id)
      return { id: r.repositoryId, fullName: r.fullName, state: r.state, error: r.error, works: n?.works ?? 0, from: iso(n?.from), to: iso(n?.to), commitSha: r.commitSha, withoutRequests: r.withoutRequests, readAt: iso(r.readAt) }
    }),
    hiddenRepositories: repositories.length - mine.length,
    works: numbers.works,
    leftOut: numbers.leftOut,
    items: numbers.items,
    phases: numbers.phases,
    changedSince: numbers.items.takenOver === 0 ? 0 : await changedSince(tx, past.id, visible),
    approvers,
    enabled,
    allowed: [
      ...(mayRun && enabled && !isWorking(past) ? (['start'] as const) : []),
      // what is on its way can be ended while the switch is off, and what was taken over can go back
      ...(mayRun && (isWorking(past) || past.state === 'paused') ? (['stop'] as const) : []),
      ...(mayRun && !isRunning && numbers.items.takenOver === 0 ? (['delete'] as const) : []),
      ...(mayTakeOver && enabled && !isWorking(past) && numbers.items.all + numbers.items.takenOut > 0 ? (['correct'] as const) : []),
      ...(mayTakeOver && enabled && !isWorking(past) && numbers.items.all > numbers.items.takenOver ? (['takeOver'] as const) : []),
      ...(mayTakeOver && numbers.items.takenOver > 0 ? (['takeBack'] as const) : []),
      ...(mayTakeOver && viewer.mayDelete && numbers.items.takenOver > 0 ? (['takeBackChanged'] as const) : []),
    ],
  }
}
