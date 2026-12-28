/**
 * MAP-5: what a drift check says of code that is not to be touched (docs/specs/oddities.md#who-is-warned): each oddity of the
 * project that somebody accepted, and that is not to be fixed, in a file that the pull request changes.
 *
 * - `lines`: the pull request changes the very lines, removes the file, or changes a file that is marked as a whole.
 * - `file`: it changes other lines of the file. `unknown`: the host shows no difference for the file.
 *
 * It is told, never blocked: nothing here is part of the check's conclusion. Left out is a rule that looks wrong, that nobody decided
 * to keep, and that a spec of the pull request changes: the change is the point of that work.
 *
 * It is read once, when the agent's verdict arrives (`drift-check-kind.ts`), without a model, from the host's list of changed
 * files; when that cannot be read the check goes on without it (`drift.marks_unread`). The report keeps ids and places alone.
 * Title and decision are read when the comment is written (`marksShown`), so one that was dismissed since is not named.
 *
 * Only a repository's private page names them: with the key, the link, what the product does in the team's words, and where. Never why
 * it stays or who relies on it. A public repository's says how many.
 */
import type { OrgTx } from '@nexgile/db'
import { DRIFT_MARKS_MAX, openPointKey, type DriftReport } from '@nexgile/platform-client'
import { codeSigns } from '@nexgile/spec-model/code-evidence'
import { rulesChangedBy } from '../specs/holds/store.ts'
import { placesAround, warnedOf, type Warned, type WarnedPlace } from '../specs/open-points/warned.ts'
import type { DriftEnv } from './env.ts'
import { readChangedFiles, type ChangedFile } from './uncovered.ts'

export type DriftMarks = NonNullable<NonNullable<DriftReport['verdict']>['doNotTouch']>
type Item = DriftMarks['items'][number]

const HUNK = /^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@/
/** Fewer signs than this stand in many places: such a line says nothing about where it was. */
const TELLING_SIGNS = 12

/** Whether a difference takes lines `from` to `to` of the file before away, or puts others between them. */
export function touchesLines(patch: string, from: number, to: number): boolean {
  let line = 0
  let isIn = false
  for (const l of patch.split('\n')) {
    const head = HUNK.exec(l)
    if (head) {
      line = Number(head[1])
      isIn = true
    } else if (!isIn || l.startsWith('\\')) continue
    else if (l.startsWith('-')) {
      if (line >= from && line <= to) return true
      line++
    } else if (l.startsWith('+')) {
      // put before `line`: between two of the lines, and not above the first or below the last
      if (line > from && line <= to) return true
    } else line++
  }
  return false
}

/** Whether a difference takes one of these lines away, wherever it stood in the branch that the pull request started from. */
function removes(patch: string, words: string): boolean {
  const said = new Set(words.split('\n').map(codeSigns).filter((l) => l.length >= TELLING_SIGNS))
  return said.size > 0 && patch.split('\n').some((l) => l.startsWith('-') && !l.startsWith('--- ') && said.has(codeSigns(l.slice(1))))
}

/** How a changed file touches a place in it. */
export function touchOf(file: ChangedFile, place: Pick<WarnedPlace, 'lineFrom' | 'lineTo'> & { text: string | null }): Item['touch'] {
  if (file.removed || place.lineFrom === null) return 'lines'
  if (!file.patch) return file.from ? 'file' : 'unknown'
  return touchesLines(file.patch, place.lineFrom, place.lineTo ?? place.lineFrom) || (place.text !== null && removes(file.patch, place.text)) ? 'lines' : 'file'
}

const ORDER: Record<Item['touch'], number> = { lines: 0, unknown: 1, file: 2 }

/** The places that a change touches, each point's nearest one, what it changes first (pure). */
export function marksTouched(changed: readonly ChangedFile[], places: ReadonlyArray<Omit<WarnedPlace, 'gitRepositoryId' | 'isGone' | 'repository'> & { text: string | null }>): DriftMarks {
  const byPath = new Map(changed.flatMap((f) => (f.from ? [[f.path, f] as const, [f.from, f] as const] : [[f.path, f] as const])))
  const found = new Map<string, Item>()
  for (const p of places) {
    const file = byPath.get(p.path)
    if (!file) continue
    const item: Item = { pointId: p.pointId, path: p.path.slice(0, 1024), lineFrom: p.lineFrom, lineTo: p.lineTo, touch: touchOf(file, p) }
    const known = found.get(p.pointId)
    if (!known || ORDER[item.touch] < ORDER[known.touch]) found.set(p.pointId, item)
  }
  const items = [...found.values()].sort((a, b) => ORDER[a.touch] - ORDER[b.touch])
  return { items: items.slice(0, DRIFT_MARKS_MAX), total: items.length }
}

const isMark = (p: Warned, changes: ReadonlySet<string>) => p.verdict !== 'fix' && !(p.verdict !== 'keep' && p.ruleId !== null && changes.has(p.ruleId))

/** The marks of the check's project in its repository, with the words of their lines. */
async function marksIn(tx: OrgTx, check: { projectId: string; repositoryId: string }, itemIds: readonly string[]) {
  const places = (await placesAround(tx, check.projectId)).filter((p) => p.gitRepositoryId === check.repositoryId && !p.isGone)
  if (places.length === 0) return []
  const { ruleIds } = await rulesChangedBy(tx, itemIds)
  const marks = new Set((await warnedOf(tx, { ids: [...new Set(places.map((p) => p.pointId))], ruleIds: [] })).filter((p) => p.projectId === check.projectId && isMark(p, ruleIds)).map((p) => p.id))
  const words = await tx.named('drift.marks_words')<{ pointId: string; path: string; lineFrom: number | null; text: string | null }>`
    select point_id as "pointId", path, line_from as "lineFrom", lines as text from open_point_code
    where org_id = ${tx.orgId} and project_id = ${check.projectId} and lines is not null and gone_at is null`
  const said = new Map(words.map((w) => [JSON.stringify([w.pointId, w.path, w.lineFrom]), w.text]))
  return places.filter((p) => marks.has(p.pointId)).map((p) => ({ ...p, text: said.get(JSON.stringify([p.pointId, p.path, p.lineFrom])) ?? null }))
}

/** What a check says of code that is not to be touched (see the file comment); null when there is none, or it could not be read. */
export async function readMarksTouched(env: DriftEnv, orgId: string, check: { projectId: string; repositoryId: string; prNumber: number }, itemIds: readonly string[]): Promise<DriftMarks | null> {
  if (!env.oddities?.(orgId)) return null
  try {
    const places = await env.db.withOrg(orgId, (tx) => marksIn(tx, check, itemIds), { name: 'drift.marks' })
    if (places.length === 0) return null
    const { files } = await readChangedFiles(env, orgId, check, { diffs: true })
    const touched = marksTouched(files, places)
    return touched.total > 0 ? touched : null
  } catch (err) {
    env.logger.warn('The code that a pull request should not touch could not be read', { event: 'drift.marks_unread', org_id: orgId, repository_id: check.repositoryId, pr_number: check.prNumber, error: err instanceof Error ? err.name : 'unknown' })
    return null
  }
}

export interface ShownMark extends Omit<Item, 'pointId'> {
  key: string
  url: string
  title: string
  isKept: boolean
}

/** The marks of a report as they stand now: without those that were dismissed or are to be fixed since. */
export async function marksShown(tx: OrgTx, publicUrl: string, projectId: string, marks: DriftMarks): Promise<ShownMark[]> {
  const points = new Map((await warnedOf(tx, { ids: marks.items.map((m) => m.pointId), ruleIds: [] })).filter((p) => p.projectId === projectId && p.verdict !== 'fix').map((p) => [p.id, p]))
  if (points.size === 0) return []
  const [project] = await tx.named('drift.marks_project')<{ slug: string; key: string }>`
    select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  if (!project) return []
  const base = `${publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(project.slug)}/specs/${encodeURIComponent(project.key)}/open-points`
  return marks.items.flatMap(({ pointId, ...m }) => {
    const p = points.get(pointId)
    if (!p) return []
    const key = openPointKey(p.number)
    return [{ ...m, key, url: `${base}/${key}`, title: p.title, isKept: p.verdict === 'keep' }]
  })
}
