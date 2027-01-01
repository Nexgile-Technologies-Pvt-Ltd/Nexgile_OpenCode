/**
 * WHL-3: what the work on a run (work.ts) does differently when it has a tree (docs/specs/recovery-runs.md, "Branches"): up to six branches
 * write at the same time, also in one repository, each with its part of the money that is left; and a branch is over when its pages are there.
 * The rules are in course.ts, the rows of the pages in branch-pages.ts. Everything here runs under the run's row.
 */
import type { OrgTx } from '@nexgile/db'
import { readOwnAgentLimits } from '../../agent-limits/limits.ts'
import { branchState, broughtBy, dropPagesOf, dropUnfinished, namePages, saidOfProduct, treePages, writtenPages, type RunPage } from './branch-pages.ts'
import { afterAnswer, branchesAtOnce, isBranchSpent, KEPT_BACK, keptBack, leastForPages, leastOf, type BranchesAtOnce, type MoneyLeft } from './course.ts'
import { suggestedBy } from './page-docs.ts'
import { MODEL_AWAY } from './step-models.ts'
import { readAreas, writeArea, type AreaRow, type RunRow } from './store.ts'
import { NO_MACHINE, readJobs, type JobRow } from './work-store.ts'

export interface BranchEnv {
  /** How many workspaces the organisation's plan lets run at the same time; null: as many as it wants. */
  workspacesMost?: (tx: OrgTx) => Promise<number | null>
}

/** How many branches of the organisation's runs write at the same time now, and what holds the number down. */
export async function branchesNow(env: BranchEnv, tx: OrgTx): Promise<BranchesAtOnce> {
  return branchesAtOnce({ plan: (await env.workspacesMost?.(tx)) ?? null, own: (await readOwnAgentLimits(tx)).own.jobsAtOnce })
}

/** Settles the names of the pages before anybody writes, and ends the waiting branches that have nothing to do or no money of their own left. The branches that wait after it, and how many pages each has to write. */
export async function readyBranches(tx: OrgTx, run: RunRow, waiting: readonly AreaRow[], at: Date): Promise<{ waiting: AreaRow[]; written: RunPage[]; toWrite: ReadonlyMap<string, number> }> {
  await namePages(tx, run, at)
  const [tree, written, said] = [await treePages(tx, run), await writtenPages(tx, run.id), await saidOfProduct(tx, run, waiting)]
  const left: AreaRow[] = []
  const toWrite = new Map<string, number>()
  for (const area of waiting) {
    const pages = area.branch === null ? null : branchState(area, tree, written, said).left.length
    const isDone = pages === 0
    if (!isDone && !isBranchSpent(area)) {
      left.push(area)
      if (pages !== null) toWrite.set(area.id, pages)
      continue
    }
    if (!isDone) await dropUnfinished(tx, run.id, area.branch ?? {})
    await writeArea(tx, { ...area, state: isDone ? 'done' : 'failed', lastError: isDone ? null : 'branch_budget', finishedAt: at }, at)
  }
  return { waiting: left, written, toWrite }
}

/** Of these branches the ones that may begin now. The pages of the product are written before any feature, since all others take its people, its words and its limits from them. */
export function mayBegin(waiting: readonly AreaRow[], all: readonly AreaRow[]): AreaRow[] {
  const isFirst = (a: AreaRow): boolean => a.branch?.product !== undefined
  return all.some((a) => isFirst(a) && (a.state === 'waiting' || a.state === 'running')) ? waiting.filter(isFirst) : [...waiting]
}

/** The pages that may be written now: the overview once no other one waits or works. */
export function pagesNow(pages: readonly AreaRow[]): AreaRow[] {
  const open = pages.filter((p) => p.state === 'waiting' || p.state === 'running')
  const others = open.filter((p) => p.page!.kind !== 'overview')
  return (others.length > 0 ? others : open).filter((p) => p.state === 'waiting')
}

/** The answers of the try that an area is in: the last ones, each of which goes on in the next. */
export function tryOf(jobs: readonly JobRow[], area: AreaRow): JobRow[] {
  const own = jobs.filter((j) => j.areaId === area.id && j.state !== 'running')
  return own.slice(own.findLastIndex((j) => !j.goesOn) + 1)
}

/** What goes on comes first, then what was tried least. */
export const inTurn = (jobs: readonly JobRow[]): ((a: AreaRow, b: AreaRow) => number) => {
  /** 1: a try of it is not over. */
  const goesOn = (area: AreaRow): number => (tryOf(jobs, area).length > 0 ? 1 : 0)
  return (a, b) => goesOn(b) - goesOn(a) || a.tries - b.tries || a.position - b.position
}

/** What a page of the run cost until now; null: there is none yet. */
export function pageUsd(jobs: readonly JobRow[], written: readonly RunPage[]): number | null {
  const pages = written.filter((p) => p.isWhole).length
  return pages === 0 ? null : jobs.reduce((n, j) => n + (j.kind === 'area' ? (j.costUsd ?? 0) : 0), 0) / pages
}

/** What the answer needs at least that writes this page of the design (`pages`: all of them); of a branch, what a page of the run cost. */
export function neededBy(area: AreaRow | null, pages: readonly AreaRow[], jobs: readonly JobRow[], page: number | null): number | null {
  if (!area?.page) return page
  const isOfFeatures = area.page.kind === 'features'
  const like = new Set(pages.filter((p) => (p.page?.kind === 'features') === isOfFeatures).map((p) => p.id))
  const [done, cut] = [[] as number[], [] as number[]]
  for (const job of jobs) {
    if (job.areaId === null || !job.costUsd || !like.has(job.areaId)) continue
    if (job.state === 'done') done.push(job.costUsd)
    else if (job.error === 'cost_limit') cut.push(job.costUsd)
  }
  return leastForPages({ done, cut }, page)
}

/** The most that the next answer of a branch may cost: the limit of an answer, and what is left of the branch's own. */
export const mostOf = (area: Pick<AreaRow, 'maxCostUsd' | 'costUsd'> | null, answerUsd: number): number => (area === null || area.maxCostUsd === null ? answerUsd : Math.min(answerUsd, area.maxCostUsd - area.costUsd))

/**
 * WLK-2: the smallest budget with which a run of a tree that paused for money goes on: what it spent, what its next answer needs at least, and the
 * part that is given to none (`KEPT_BACK`). With less it would pause again at once. Null: no part waits. `answerUsd`: the limit of one answer.
 */
export async function leastBudget(tx: OrgTx, run: RunRow, answerUsd: number): Promise<number | null> {
  const [areas, jobs, written] = [await readAreas(tx, run.id), await readJobs(tx, run.id), await writtenPages(tx, run.id)]
  const pages = areas.filter((a) => a.page !== null)
  const waiting = areas.filter((a) => a.page === null && a.state === 'waiting')
  const page = pageUsd(jobs.filter((j) => !pages.some((p) => p.id === j.areaId)), written)
  const [next] = (waiting.length > 0 ? mayBegin(waiting, areas) : pagesNow(pages)).toSorted(inTurn(jobs))
  if (!next) return null
  return Math.ceil(((run.spentUsd + leastOf(neededBy(next, pages, jobs, page), mostOf(next, answerUsd))) / (1 - KEPT_BACK)) * 100) / 100
}

/** `limits`: what of the money is left (`dayLimitOf`), with what works now still in it. */
export const moneyOf = (run: RunRow, reservedUsd: number, day: { limitUsd: number; leftUsd: number; reservedUsd: number }, page: number | null): MoneyLeft => ({ budgetUsd: run.budgetUsd!, spentUsd: run.spentUsd, reservedUsd, dayLeftUsd: day.leftUsd - keptBack(day.limitUsd) - day.reservedUsd, pageUsd: page })

export interface BranchEnd {
  area: AreaRow
  error: string | null
  goesOn: boolean
  /** The failures of the run after it. */
  failures: number
}

/**
 * What becomes of a branch whose answer ended. `error`: why it failed, as work.ts reads it; `calledOff`: the run stopped or paused it;
 * `cannotSee`: the tools that keep documents could not be reached; `answered`: the model said or did something, or cost something.
 */
export async function settleBranch(tx: OrgTx, run: RunRow, area: AreaRow, job: JobRow, end: { error: string | null; calledOff: boolean; cannotSee: boolean; answered: boolean; questions: number; costUsd: number }, at: Date): Promise<BranchEnd> {
  const own = area.branch ?? {}
  // the workspace says which commit an answer read: without one it never had the code, so what it wrote is not of this product; a new one has none
  const withoutCode = !run.isNew && end.error === null && !end.calledOff && !end.cannotSee && job.commitSha === null
  if (withoutCode) await dropPagesOf(tx, run.id, job.messageId)
  const { written, left } = branchState(area, await treePages(tx, run), await writtenPages(tx, run.id, own), await saidOfProduct(tx, run, [area]))
  // a page of the product that the project has is no page of this answer: what it suggested there is what it brought
  const suggested = area.branch?.product ? await suggestedBy(tx, job.messageId) : 0
  const brought = (await broughtBy(tx, job.messageId, written)) + suggested
  const error = withoutCode ? 'code_unavailable' : (end.error ?? (end.cannotSee && !end.calledOff && brought === 0 ? 'tools_unreachable' : null))
  const changed: AreaRow = { ...area, suggested: area.suggested + suggested, costUsd: area.costUsd + end.costUsd, documents: written.length, questions: area.questions + end.questions, commitSha: job.commitSha ?? area.commitSha }
  const over = async (state: 'done' | 'failed', lastError: string | null): Promise<void> => {
    if (state === 'failed') changed.documents -= await dropUnfinished(tx, run.id, own)
    Object.assign(changed, { state, lastError, finishedAt: at } satisfies Partial<AreaRow>)
  }
  let goesOn = false
  let failures = brought > 0 ? 0 : run.failures

  if (area.state !== 'running') {
    // a person stopped it on the page of the run, and may have taken it back since: what they said of it stays
    if (area.state !== 'waiting') changed.documents -= await dropUnfinished(tx, run.id, own)
  } else if (error === 'canceled') {
    // they stopped its answer in its chat: this branch ends, and the others go on
    await over('failed', 'canceled')
  } else if (end.calledOff) {
    changed.state = 'waiting'
    // nobody goes on with a run that is over
    if (run.endedAt !== null) changed.documents -= await dropUnfinished(tx, run.id, own)
  } else if (error === NO_MACHINE || error === MODEL_AWAY) Object.assign(changed, { state: 'waiting', lastError: error } satisfies Partial<AreaRow>)
  else {
    const course = afterAnswer({ error, began: end.answered, brought, left: left.length, tries: area.tries })
    changed.tries = course.tries
    goesOn = course.goesOn
    if (course.state === 'waiting') Object.assign(changed, { state: 'waiting', lastError: course.lastError } satisfies Partial<AreaRow>)
    else await over(course.state, course.lastError)
    // branches that worked at the same time fail together, as when the model does not answer: that is one failure of the run (it began after the last one; what a person stopped is none)
    if (course.isFailure) {
      const lastFailed = Math.max(0, ...(await readJobs(tx, run.id, { state: 'failed' })).filter((j) => j.error !== 'canceled').map((j) => j.finishedAt!.getTime()))
      if (job.startedAt.getTime() > lastFailed) failures += 1
    }
  }
  return { area: changed, error: area.state === 'running' ? error : 'canceled', goesOn, failures }
}
