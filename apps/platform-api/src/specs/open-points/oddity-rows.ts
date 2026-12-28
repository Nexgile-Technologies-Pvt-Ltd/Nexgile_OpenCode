/**
 * IMP-7: what is stored of an oddity beside its point, read together (docs/specs/oddities.md): the files and lines it is in
 * (`open_point_code`, migration 0288), and the work item that holds it with a test. Apart from the changes (oddities.ts),
 * so that the list of points reads them without a cycle.
 *
 * The lines are those of the day somebody named them, or of the last push that changed them (oddity-follow.ts). Who is warned is found by the file.
 */
import type { OrgTx } from '@nexgile/db'
import { workItemKey, type OpenPoint, type OpenPointBug, type OpenPointCode, type OpenPointCodeBody, type RuleFixStage, type WorkItemStatus } from '@nexgile/platform-client'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { holdsOf } from '../holds/store.ts'
import { filePage } from '../repo-sync/host-pages.ts'

const URL_MAX = 2048

/** A file of an oddity, checked: what the server read of it. */
export interface OddityPlace {
  /** The project's connection; null once it was taken away. */
  repositoryId: string | null
  repository: string
  path: string
  /** Null for the whole file. */
  lineFrom: number | null
  lineTo: number | null
  /** Null while the host has not answered. */
  commit: string | null
  text: string | null
}

export interface OddityPlaceRow extends OddityPlace {
  pointId: string
  gitRepositoryId: string | null
  provider: string | null
  htmlUrl: string | null
}

/** The files of these points, in the order they were named. */
export async function placesOfPoints(tx: OrgTx, pointIds: readonly string[]): Promise<Map<string, OddityPlaceRow[]>> {
  if (pointIds.length === 0) return new Map()
  const rows = await tx.named('specs.oddities.places')<OddityPlaceRow>`
    select x.point_id as "pointId", x.repository_id as "repositoryId", c.git_repository_id as "gitRepositoryId", x.repository, x.path, x.line_from as "lineFrom", x.line_to as "lineTo",
           x.commit_sha as commit, x.lines as text, r.provider, ${repositoryUrlSql(tx)} as "htmlUrl"
    from open_point_code x
      left join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id
      left join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where x.org_id = ${tx.orgId} and x.point_id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: [...new Set(pointIds)] }}::jsonb) -> 'v') as v))
    order by x.point_id, x.position`
  return Map.groupBy(rows, (r) => r.pointId)
}

export const placeJson = (p: OddityPlaceRow): OpenPointCode => ({
  repository: p.repository,
  isConnected: p.repositoryId !== null,
  path: p.path,
  lineFrom: p.lineFrom,
  lineTo: p.lineTo,
  commit: p.commit,
  text: p.text,
  // without a commit the file opens as it is now
  url: filePage(p, { path: p.path, commit: p.commit, from: p.lineFrom, to: p.lineTo }, URL_MAX),
})

export async function insertPlaces(tx: OrgTx, point: { id: string; projectId: string }, places: readonly OddityPlace[], now: Date): Promise<void> {
  await tx.named('specs.oddities.places_clear')`delete from open_point_code where org_id = ${tx.orgId} and point_id = ${point.id}`
  if (places.length === 0) return
  // a repository that was taken off the project since the file was read keeps its name only
  await tx.named('specs.oddities.places_write')`
    insert into open_point_code (org_id, project_id, point_id, position, repository_id, repository, path, line_from, line_to, commit_sha, lines, created_at)
    select ${tx.orgId}, ${point.projectId}, ${point.id}, v.position, c.id, v.repository, v.path, v."lineFrom", v."lineTo", v.commit, v.text, ${now}
    from jsonb_to_recordset((${{ rows: places.map((p, i) => ({ ...p, position: i + 1 })) }}::jsonb) -> 'rows')
      as v(position int, "repositoryId" uuid, repository text, path text, "lineFrom" int, "lineTo" int, commit text, text text)
      left join spec_project_repositories c on c.org_id = ${tx.orgId} and c.project_id = ${point.projectId} and c.id = v."repositoryId"`
}

/** `src/export.ts, lines 12 to 14`, as a sentence of the server says where something is. */
export function placeWords(p: Pick<OddityPlace, 'path' | 'lineFrom' | 'lineTo'>): string {
  if (p.lineFrom === null) return p.path
  return p.lineTo === null || p.lineTo === p.lineFrom ? `${p.path}, line ${p.lineFrom}` : `${p.path}, lines ${p.lineFrom} to ${p.lineTo}`
}

/** Two lists that name the same places, whatever was read of them. */
export const samePlaces = (a: readonly OddityPlace[], b: readonly OddityPlace[]): boolean => {
  const names = (list: readonly OddityPlace[]) => list.map((p) => JSON.stringify([p.repository.toLowerCase(), p.path, p.lineFrom, p.lineTo, p.text])).join('\n')
  return names(a) === names(b)
}

// ── the test ────────────────────────────────────────────────────────────────

/** The work item that holds each point with a test, by the point's id: its own, or the newest that holds its rule (IMP-2). A canceled one holds nothing. */
export async function testsOfPoints(tx: OrgTx, points: ReadonlyArray<{ id: string; ruleId: string | null; testItemId: string | null }>): Promise<Map<string, NonNullable<OpenPoint['test']>>> {
  const out = new Map<string, NonNullable<OpenPoint['test']>>()
  const itemIds = points.flatMap((p) => (p.testItemId ? [p.testItemId] : []))
  if (itemIds.length > 0) {
    const rows = await tx.named('specs.oddities.test_items')<{ id: string; key: string; number: number; status: WorkItemStatus }>`
      select w.id, p.key, w.number, w.status from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
      where w.org_id = ${tx.orgId} and w.status <> 'canceled' and w.id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: itemIds }}::jsonb) -> 'v') as v))`
    const items = new Map(rows.map((r) => [r.id, { item: workItemKey(r.key, r.number), status: r.status }]))
    for (const p of points) if (p.testItemId && items.has(p.testItemId)) out.set(p.id, items.get(p.testItemId)!)
  }
  const ruleIds = points.flatMap((p) => (p.ruleId && !out.has(p.id) ? [p.ruleId] : []))
  if (ruleIds.length === 0) return out
  const holds = await holdsOf(tx, { ruleIds })
  for (const p of points) {
    const hold = !out.has(p.id) && p.ruleId && holds.find((h) => h.ruleId === p.ruleId)
    if (hold) out.set(p.id, { item: workItemKey(hold.projectKey, hold.itemNumber), status: hold.status })
  }
  return out
}

/** What the fix of an oddity waits for: no rule says what it is, so its bug alone tells when it is done. */
export const oddityStage = (bug: Pick<OpenPointBug, 'status'> | null): RuleFixStage => (bug === null ? 'no_bug' : bug.status === 'declined' ? 'declined' : bug.status === 'resolved' ? 'done' : 'bug')

/** The lines a body names, with one line where only its start is said; null for the whole file. */
export const linesNamed = (c: Pick<OpenPointCodeBody, 'lineFrom' | 'lineTo'>): { from: number; to: number } | null => (c.lineFrom === undefined ? null : { from: c.lineFrom, to: c.lineTo ?? c.lineFrom })
