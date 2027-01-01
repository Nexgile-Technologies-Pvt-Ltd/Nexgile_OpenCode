/**
 * WLK-3: the pages of the system's design that say already what the code says. A second run knows which files say something else since the last one
 * (written-before.ts). A part whose code is as the last run read it has its page: written once more it is the same in other words, and a person would
 * get suggestions about code that nobody touched. So the run leaves the page out by itself and says why; a person takes it back in with one click.
 *
 * In doubt a page is written: when the last run did not finish it, or the project has no whole document of it; when a file of the part is new,
 * says something else or is gone; when one of its repositories cannot be compared. The overview says something of all of them: it is left out only
 * when nothing of the product changed.
 */
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../../modules/oauth/clients.ts'
import { uuidArray } from '../work-items/rules.ts'
import { isUnwritten } from './page-docs.ts'
import type { RunPage } from './pages.ts'
import { readReadings, type ReadingRow } from './reading-store.ts'
import type { RunRow } from './store.ts'
import { changedFiles, comparesWithBefore, fileKey, runBefore } from './written-before.ts'

/** What stands as `last_error` of the row of such a page, and says why it is left out. */
export const UNCHANGED = 'unchanged'

type CodeOf = ReadonlyMap<string, ReadonlySet<string>>
/** The files of the code of a run, by their repositories. */
function codeOf(readings: ReadonlyArray<Pick<ReadingRow, 'kind' | 'repositoryId' | 'part'>>): CodeOf {
  const out = new Map<string, Set<string>>()
  for (const r of readings) {
    if (r.kind !== 'code' || r.repositoryId === null) continue
    const files = out.get(r.repositoryId) ?? out.set(r.repositoryId, new Set()).get(r.repositoryId)!
    for (const path of [...(r.part.files ?? []), ...(r.part.rest ?? [])]) files.add(path)
  }
  return out
}

const isIn = (path: string, place: string): boolean => place === '/' || path === place || (place.endsWith('/') && path.startsWith(place))

export interface CodeSince {
  /** The repositories that are compared, and the files that are new, say something else or are gone, by `fileKey`. */
  compared: ReadonlySet<string>
  other: readonly string[]
  /** The connections by the names of the repositories, in small letters. */
  repositories: ReadonlyMap<string, string>
}

/** Whether no file of the places of a page is another one. A place of another repository is written `owner/name//path`. Pure. */
export function isAsBefore(page: Pick<RunPage, 'kind' | 'repository' | 'paths'>, since: CodeSince): boolean {
  if (page.kind === 'overview') return since.other.length === 0 && [...since.repositories.values()].every((id) => since.compared.has(id))
  return page.paths.every(({ path }) => {
    const at = path.indexOf('//')
    const id = since.repositories.get((at < 0 ? page.repository : path.slice(0, at)).toLowerCase())
    const place = at < 0 ? path : path.slice(at + 2) || '/'
    return id !== undefined && since.compared.has(id) && !since.other.some((key) => key.startsWith(fileKey(id, '')) && isIn(key.slice(fileKey(id, '').length), place))
  })
}

/** The names of the documents of these pages that say already what the code says, by the keys of the pages. */
export async function pagesAsBefore(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId' | 'withCovered'>, pages: readonly RunPage[], repositories: ReadonlyArray<{ id: string; fullName: string }>): Promise<Map<string, string>> {
  if (pages.length === 0 || !comparesWithBefore(run, tx.orgId)) return new Map()
  const readings = await readReadings(tx, run.id)
  const { compared, changed } = changedFiles(readings)
  const before = compared.size > 0 ? await runBefore(tx, run) : null
  if (!before) return new Map()
  const now = codeOf(readings)
  const other = new Set(changed)
  for (const runId of new Set(before.readBy.values()))
    for (const [id, files] of codeOf(await readReadings(tx, runId))) if (before.readBy.get(id) === runId && compared.has(id)) for (const path of files) if (!now.get(id)?.has(path)) other.add(fileKey(id, path))
  const read = repositories.filter((r) => now.has(r.id))
  const since: CodeSince = { compared, other: [...other], repositories: new Map(read.map((r) => [r.fullName.toLowerCase(), r.id])) }
  const same = pages.filter((p) => isAsBefore(p, since))
  if (same.length === 0) return new Map()
  // a page that waits in a proposal, or that the last run left as it was found it, is judged by its document
  const rows = await tx.named('specs.recovery.pages_before')<{ key: string; runId: string; name: string; markdown: string }>`
    select a.page_key as key, a.run_id as "runId", d.name, d.markdown from recovery_areas a
      join spec_documents d on d.org_id = a.org_id and d.project_id = a.project_id and d.name = a.page_name and d.spec_id is null and d.kind = 'system_design' and d.deleted_at is null and d.retired_at is null
    where a.org_id = ${tx.orgId} and a.run_id = any(${uuidArray([...new Set(before.readBy.values())])}::uuid[]) and a.page_key = any(${textArray(same.map((p) => p.key))}::text[])
      and (a.state = 'done' or (a.state = 'left_out' and a.last_error = ${UNCHANGED}))`
  const runOf = (p: RunPage): string | undefined => before.readBy.get(since.repositories.get(p.repository.toLowerCase()) ?? '')
  return new Map(same.flatMap((p) => {
    const row = rows.find((r) => r.key === p.key && r.runId === (p.kind === 'overview' ? before.id : runOf(p)))
    return row && !isUnwritten(row.markdown) ? [[p.key, row.name] as const] : []
  }))
}
