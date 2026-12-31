/**
 * WLK-3: what an earlier run wrote already (docs/specs/recovery-runs.md, "A second run"). A reader sees the code and not the pages, and cuts
 * it a little otherwise each time: what is one paragraph of a page comes back under a name of its own, as if it were new. So the program
 * compares. A feature without a page is left out when all of its files are as the last run read them and pages tell of them; it says which
 * pages. A person sees it in the list of what is left out, and takes it back with one click.
 *
 * In doubt it stays in: a page too many is seen, a feature that is missing is not. It stays when one of its files changed, also one that it only
 * reads; when no page tells of a file, or the file belongs to a feature whose page was never written or is gone; when a document came after
 * that run, or asks for what is not built; and when one of its parts stays.
 */
import type { OrgTx } from '@nexgile/db'
import type { RecoveryRepository } from '@nexgile/platform-client'
import { treeOfCommit, type CoverageEnv } from '../design-docs/coverage.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import type { RepositoryTree } from '../design-docs/tree-cache.ts'
import { fullDepthOf } from '../full-depth.ts'
import { filesOfTheTree, type ReadingRow } from './reading-store.ts'
import type { RunRow } from './store.ts'
import type { PlacedFeature, PlacedPath } from './tree-places.ts'

/** Pages that the reason names. */
const PAGES_NAMED = 3

/** The last run before this one that wrote pages of features. */
export interface RunBefore {
  id: string
  createdAt: Date
  /** The commit that it read, by the connection of the repository. */
  commits: ReadonlyMap<string, string>
}

/** Whether a run compares at all: not when a person wants what is written already once more. */
export const comparesWithBefore = (run: Pick<RunRow, 'withCovered'>, orgId: string): boolean => fullDepthOf(orgId) && !run.withCovered

export async function runBefore(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>): Promise<RunBefore | null> {
  const [row] = await tx.named('specs.recovery.run_before')<{ id: string; createdAt: Date; repositories: RecoveryRepository[] }>`
    select id, created_at as "createdAt", repositories from recovery_runs r
    where org_id = ${tx.orgId} and project_id = ${run.projectId} and id <> ${run.id}
      and exists (select 1 from recovery_features f where f.org_id = r.org_id and f.run_id = r.id and f.page_name is not null)
    order by created_at desc, id desc limit 1`
  return row ? { id: row.id, createdAt: row.createdAt, commits: new Map(row.repositories.flatMap((r) => (r.commitSha ? [[r.id, r.commitSha] as const] : []))) } : null
}

/** The files that are not as they were at a commit; null: nobody can say. */
export async function changedSince(env: CoverageEnv, orgId: string, repo: ProjectRepository, commitSha: string | undefined, now: RepositoryTree): Promise<((path: string) => boolean) | null> {
  if (commitSha === undefined) return null
  if (commitSha === now.commitSha) return () => false
  try {
    const then = await treeOfCommit(env, orgId, repo, { type: 'commit', name: commitSha })
    return (path) => {
      const was = then.files.get(path)
      return was === undefined || was.sha !== now.files.get(path)?.sha
    }
  } catch (err) {
    // the run goes on without: then what the pages tell already may be in the tree once more
    env.logger.warn('The code of the last recovery run could not be compared', { event: 'specs.recovery.compare_code_failed', repository_id: repo.id, error: err instanceof Error ? err.name : 'error' })
    return null
  }
}

/** What the pages of the project tell of the code, by the file. */
export interface ToldCode {
  /** The pages that tell of a file, with how often each names it. */
  pages: ReadonlyMap<string, ReadonlyMap<string, number>>
  /** The titles of those pages. */
  titles: ReadonlyMap<string, string>
  /** Places of features that the last run was to write, and that have no page. */
  unwritten: readonly PlacedPath[]
  /** The files of Knowledge that the last run read, and that are as they were. */
  documents: ReadonlySet<string>
}

export const fileKey = (repositoryId: string, path: string): string => `${repositoryId}:${path}`

export async function toldCode(tx: OrgTx, projectId: string, before: RunBefore): Promise<ToldCode> {
  const rows = await tx.named('specs.recovery.told_code')<{ repositoryId: string; path: string; documentId: string; title: string; times: number }>`
    select c.repository_id as "repositoryId", c.path, d.id as "documentId", d.title, count(*)::int as times
    from requirement_source_code c
      join requirement_sources s on s.org_id = c.org_id and s.id = c.source_id and s.activated_at is not null and s.removed_at is null and s.anchor_gone_at is null
      join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.repository_id is not null and c.state not in ('wrong', 'gone')
    group by 1, 2, 3, 4`
  const pages = new Map<string, Map<string, number>>()
  for (const r of rows) {
    const key = fileKey(r.repositoryId, r.path)
    const of = pages.get(key) ?? new Map<string, number>()
    pages.set(key, of.set(r.documentId, r.times))
  }
  const [left] = await tx.named('specs.recovery.unwritten')<{ places: PlacedPath[] }>`
    select coalesce(jsonb_agg(p), '[]'::jsonb) as places
    from recovery_features f cross join lateral jsonb_array_elements(f.places) p
    where f.org_id = ${tx.orgId} and f.run_id = ${before.id} and f.state = 'in' and p ->> 'repositoryId' is not null and p -> 'alsoRead' is null
      and not exists (
        select 1 from spec_documents d
        where d.org_id = f.org_id and d.deleted_at is null and d.kind = 'feature'
          and (d.id = f.document_id or d.id in (select w.document_id from recovery_documents w where w.org_id = f.org_id and w.feature_id = f.id and w.kind = 'feature')))`
  const read = await filesOfTheTree(tx, before.id)
  const newer = read.size === 0 ? [] : await tx.named('specs.recovery.newer_documents')<{ id: string }>`
    select distinct file_id as id from knowledge_versions where org_id = ${tx.orgId} and file_id = any(${`{${[...read].join(',')}}`}::uuid[]) and uploaded_at > ${before.createdAt}`
  for (const { id } of newer) read.delete(id)
  return { pages, titles: new Map(rows.map((r) => [r.documentId, r.title])), unwritten: left!.places, documents: read }
}

/** The repositories that the plan compared with the last run, and the files that changed since. */
export function changedFiles(readings: ReadonlyArray<Pick<ReadingRow, 'kind' | 'repositoryId' | 'part'>>): Pick<CodeNow, 'compared' | 'changed'> {
  const compared = new Set<string>()
  const changed = new Set<string>()
  for (const r of readings) {
    if (r.kind !== 'code' || r.part.changed === undefined) continue
    compared.add(r.repositoryId!)
    for (const path of r.part.changed) changed.add(fileKey(r.repositoryId!, path))
  }
  return { compared, changed }
}

export interface CodeNow {
  /** The code of each repository that is in the tree. */
  repositories: ReadonlyArray<{ repositoryId: string; code: readonly string[] }>
  /** The repositories that are compared with the last run, and of these the files that changed since. */
  compared: ReadonlySet<string>
  changed: ReadonlySet<string>
}

/** The places that a file can belong to (`PlacedPath.path`): itself, its folder alone, and every folder above it. */
function* placesOfFile(path: string): Generator<string> {
  yield path
  let folder = path.slice(0, path.lastIndexOf('/') + 1)
  yield `${folder}*`
  for (; folder !== ''; folder = folder.slice(0, folder.lastIndexOf('/', folder.length - 2) + 1)) yield folder
  yield '/'
}

/** The files of the places, by whose they are. */
function filesOfPlaces(places: Iterable<readonly [whose: string, place: PlacedPath]>, repositories: CodeNow['repositories']): Map<string, string[]> {
  const whose = new Map<string, Set<string>>()
  for (const [who, p] of places) (whose.get(fileKey(p.repositoryId, p.path)) ?? whose.set(fileKey(p.repositoryId, p.path), new Set()).get(fileKey(p.repositoryId, p.path))!).add(who)
  const out = new Map<string, string[]>()
  for (const { repositoryId, code } of repositories)
    for (const path of code)
      for (const place of placesOfFile(path))
        for (const who of whose.get(fileKey(repositoryId, place)) ?? []) (out.get(who) ?? out.set(who, []).get(who)!).push(fileKey(repositoryId, path))
  return out
}

/** The features of a tree that pages tell of already, by their codes, each with the titles of these pages. Pure. */
export function writtenBefore(features: readonly PlacedFeature[], now: CodeNow, told: ToldCode): Map<string, string[]> {
  const ownFiles = filesOfPlaces(features.flatMap((f) => f.places.flatMap((p) => (p.alsoRead ? [] : [[f.code, p] as const]))), now.repositories)
  const readFiles = filesOfPlaces(features.flatMap((f) => f.places.flatMap((p) => (p.alsoRead ? [[f.code, p] as const] : []))), now.repositories)
  const unwritten = new Set(filesOfPlaces(told.unwritten.map((p) => ['', p] as const), now.repositories).get(''))
  const isTold = (file: string): boolean => !now.changed.has(file) && !unwritten.has(file) && told.pages.has(file)
  const below = Map.groupBy(features, (f) => f.under)
  const out = new Map<string, string[]>()
  /** The pages that tell of a feature and its parts; null: it stays. */
  const look = (f: PlacedFeature): Map<string, number> | null => {
    const parts = (below.get(f.code) ?? []).map(look)
    if (f.page !== null || parts.includes(null) || f.places.some((p) => !now.compared.has(p.repositoryId))) return null
    if (f.differs.some((d) => d.notBuilt) || f.sources.some((s) => s.kind === 'knowledge' && !told.documents.has(s.id))) return null
    const own = ownFiles.get(f.code) ?? []
    if ((own.length === 0 && parts.length === 0) || !own.every(isTold) || readFiles.get(f.code)?.some((file) => now.changed.has(file))) return null
    const times = new Map<string, number>()
    for (const of of [...own.map((file) => told.pages.get(file)!), ...parts.map((p) => p!)]) for (const [page, n] of of) times.set(page, (times.get(page) ?? 0) + n)
    const most = [...times].toSorted((a, b) => b[1] - a[1] || (told.titles.get(a[0])! < told.titles.get(b[0])! ? -1 : 1))
    // a page that names one of its lines beside the rest does not tell of the feature
    out.set(f.code, most.filter(([, n]) => n * 3 >= most[0]![1]).slice(0, PAGES_NAMED).map(([page]) => told.titles.get(page)!))
    return times
  }
  for (const f of below.get(null) ?? []) look(f)
  return out
}
