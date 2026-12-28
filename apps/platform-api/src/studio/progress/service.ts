/**
 * How far the projects of an organisation are on the way from a procedure to a release that works (docs/agents/projects.md, "The five steps").
 * Everything is worked out from what is there. The page of a release says the same at length, and decides: this only shows the way there.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_PROGRESS_LIMITS as L, STUDIO_STEPS, type StudioProgress, type StudioProgressList, type StudioStep } from '@nexgile/platform-client'
import { activePlaces, placeOf } from '../agents/service.ts'
import { person } from '../projects/store.ts'
import { digestOf, reportDays } from '../releases/store.ts'
import * as db from './store.ts'

const DAY_MS = 86_400_000

/** What a report says never changes, and a report can have 10 MB: this process remembers the few words that count here. */
const REMEMBERED = 2_000
const known = new Map<string, db.ReportResult>()
async function resultOf(tx: OrgTx, id: string): Promise<db.ReportResult> {
  const before = known.get(id)
  if (before) return before
  const result = await db.resultOf(tx, id)
  known.set(id, result)
  if (known.size > REMEMBERED) known.delete(known.keys().next().value!)
  return result
}

/** What the newest tests of these files say now. `days`: so long a report counts in this organisation. */
export function testsOf(report: db.ReportResult | null, days: number | null, now: number): StudioProgress['tests'] {
  if (report === null) return 'none'
  if (report.result !== 'passed' && report.result !== 'passed_with_exception') return 'failed'
  const age = report.testedAt === null ? 0 : now - Date.parse(report.testedAt)
  // as a release counts them: `checkReport` for the report's own number, and `reasonsWith` in releases/service.ts for that of the organisation
  return (report.days !== null && age > report.days * DAY_MS) || (days !== null && age >= days * DAY_MS) ? 'too_old' : 'passed'
}

type Facts = Pick<StudioProgress, 'rules' | 'tries' | 'tests' | 'release'> & { parts: number }

export function doneOf({ parts, rules, tries, tests, release }: Facts): StudioStep[] {
  const isDone: Record<StudioStep, boolean> = {
    procedure: parts > 0,
    // a package without an entry has nothing to approve, as long as there is a package
    rules: parts > 0 && rules.checked === rules.total,
    // passed tests are more than a try by hand: nobody has to go back for one
    try: tries > 0 || tests === 'passed',
    tests: tests === 'passed',
    release: release !== null && release.state === 'published' && release.isNewest,
  }
  return STUDIO_STEPS.filter((step) => isDone[step])
}

export async function progressOf(tx: OrgTx, { project, limit }: { project?: string | undefined; limit: number }, now: number): Promise<StudioProgressList> {
  const rows = await db.progressRows(tx, { project: project ?? null, limit })
  const total = await db.countProjects(tx)
  if (rows.length === 0) return { projects: [], total }
  const ids = rows.map(({ id }) => id)
  const releases = Map.groupBy(await db.releasesOf(tx, ids), ({ projectId }) => projectId)
  const digests = Map.groupBy(await db.digestsOf(tx, ids), ({ projectId }) => projectId)
  const active = await activePlaces(tx)
  const days = await reportDays(tx)
  const projects: StudioProgress[] = []
  for (const row of rows) {
    const digest = await digestOf(tx, row)
    const reportId = await db.newestReportId(tx, row.id, digest)
    const own = releases.get(row.id) ?? []
    // a request that is about older files counts for nothing any more
    const release = own.find((one) => one.digest === digest) ?? own.find(({ state }) => state === 'published') ?? null
    const facts = {
      parts: row.parts,
      rules: { checked: Math.min(row.approved, row.entries), total: row.entries, waiting: row.waiting },
      tries: row.tries,
      tests: testsOf(reportId === null ? null : await resultOf(tx, reportId), days, now),
      release: release && { id: release.id, version: release.version, state: release.state, isNewest: release.digest === digest },
    }
    const { parts: _parts, ...shown } = facts
    const places = [...new Map((digests.get(row.id) ?? []).flatMap((one) => active.get(one.digest) ?? []).map((place) => [`${place.runtime.id} ${place.area}`, place])).values()]
    projects.push({
      project: { id: row.id, title: row.title, version: row.version, updatedAt: row.updatedAt.toISOString() },
      createdBy: person(row.createdBy, row.createdByName), updatedBy: person(row.updatedBy, row.updatedByName),
      done: doneOf(facts), ...shown, places: places.toSorted((a, b) => Number(a.isTest) - Number(b.isTest)).slice(0, L.places).map(placeOf),
    })
  }
  return { projects, total }
}
