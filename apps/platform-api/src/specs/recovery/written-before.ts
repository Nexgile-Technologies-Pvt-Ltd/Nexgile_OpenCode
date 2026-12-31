/**
 * WLK-3: what an earlier run wrote already (docs/specs/recovery-runs.md, "A second run"). A reader sees the code and not the pages, and cuts
 * it a little otherwise each time: what is one paragraph of a page comes back under a name of its own, as if it were new. So the program
 * compares. A feature without a page is left out when all of its files are as the last run read them and pages tell of them; it says which
 * pages. A person sees it in the list of what is left out, and takes it back with one click.
 *
 * In doubt it stays in: a page too many is seen, a feature that is missing is not. It stays when one of its files says something else, or it
 * reads one that is new (what changed in one that it only reads is told where that file is); when no page tells of a file, or the file belongs
 * to a feature whose page was never written or is gone; when a document came after that run, or one that changed since asks for what is not
 * built; and when one of its parts stays.
 *
 * Before that the agent of the tree is told which pages speak of the code of each finding (`toldFindings`): it is the one who can say of a file
 * that changed whether what is new in it is a thing of its own.
 */
import type { OrgTx } from '@nexgile/db'
import type { RecoveryRepository, RecoveryTreeLeftOut, RecoveryTreeShared } from '@nexgile/platform-client'
import { PRODUCT_TREE_LIMITS, treeCodes, type AgentLeftOut, type TreeAnswer, type TreeFeature, type TreeFinding } from '@nexgile/spec-model/product-reading'
import { treeOfCommit, type CoverageEnv } from '../design-docs/coverage.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import type { RepositoryTree } from '../design-docs/tree-cache.ts'
import { differencesOf } from '../feature-rechecks/differences.ts'
import { readPairs } from '../feature-rechecks/look.ts'
import { fullDepthOf } from '../full-depth.ts'
import { uuidArray } from '../work-items/rules.ts'
import { filesReadSince, type ReadingRow } from './reading-store.ts'
import { pagesOfTree, type ReadProduct } from './reading-tree.ts'
import type { RunRow } from './store.ts'
import type { NamedSource } from './tree-findings.ts'
import type { FoundThing, PlacedFeature, PlacedPath } from './tree-places.ts'

/** Pages that the reason names. */
const PAGES_NAMED = 3
/** Files that are other than at the last run: with more of them each counts as changed, and none is read. */
export const COMPARED_FILES = 200
/** Runs before this one that are looked through for what the last one did not read. */
const RUNS_BEFORE = 10

/**
 * The last run before this one that got through, or wrote a page of a feature before it was stopped. One that was stopped before says nothing:
 * neither its tree nor the code that it read is on any page.
 *
 * What a person left out of that run, a document or a repository, it cannot know. That comes from the newest run before it that read it, when
 * each feature of that run has its page: otherwise what it did not get to would count as known.
 */
export interface RunBefore {
  id: string
  /** The commit that was read last, by the connection of the repository. */
  commits: ReadonlyMap<string, string>
  /** The run that read it there. */
  readBy: ReadonlyMap<string, string>
  /** What the tree had as shared parts, and what it left out; of an earlier run only what is in the repositories that are taken from it. */
  shared: readonly RecoveryTreeShared[]
  leftOut: readonly RecoveryTreeLeftOut[]
  /** What a person left out of the tree, with the reason in their words. */
  dropped: readonly DroppedFeature[]
  /** What it left out itself, since an earlier run had it and made no page of it. */
  passed: ReadonlyArray<Pick<DroppedFeature, 'places'>>
  /** The runs whose documents are known: this one, and the earlier ones that have all their pages. */
  read: readonly string[]
}

/** The code of a feature that a person left out, and why; null: they gave no reason. */
export interface DroppedFeature {
  reason: string | null
  places: RecoveryTreeShared['places']
}

/** A feature `f` of the tree of a run that has no page: none was written, or it is gone. */
const isUnwritten = (tx: OrgTx) => tx.fragment`f.state = 'in' and not exists (
  select 1 from spec_documents d
  where d.org_id = f.org_id and d.deleted_at is null and d.kind = 'feature'
    and (d.id = f.document_id or d.id in (select w.document_id from recovery_documents w where w.org_id = f.org_id and w.feature_id = f.id and w.kind = 'feature')))`

/** Whether a run compares at all: not when a person wants what is written already once more. */
export const comparesWithBefore = (run: Pick<RunRow, 'withCovered'>, orgId: string): boolean => fullDepthOf(orgId) && !run.withCovered

export async function runBefore(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>): Promise<RunBefore | null> {
  const rows = await tx.named('specs.recovery.run_before')<{ id: string; repositories: RecoveryRepository[]; isWhole: boolean }>`
    select id, repositories, not exists (select 1 from recovery_features f where f.org_id = r.org_id and f.run_id = r.id and ${isUnwritten(tx)}) as "isWhole"
    from recovery_runs r
    where org_id = ${tx.orgId} and project_id = ${run.projectId} and id <> ${run.id}
      and way = 'tree' and kind = 'write' and ended_at is not null
      and (state = 'done' or exists (select 1 from recovery_documents d where d.org_id = r.org_id and d.run_id = r.id and d.kind = 'feature' and d.document_id is not null))
    order by created_at desc, id desc limit ${RUNS_BEFORE}`
  const runs = rows.filter((r, i) => i === 0 || r.isWhole)
  if (runs.length === 0) return null
  const readBy = new Map<string, { runId: string; commitSha: string }>()
  for (const { id, repositories } of runs) for (const r of repositories) if (r.commitSha && !readBy.has(r.id)) readBy.set(r.id, { runId: id, commitSha: r.commitSha })
  const trees = await tx.named('specs.recovery.trees_before')<{ id: string; tree: { shared?: RecoveryTreeShared[]; leftOut?: RecoveryTreeLeftOut[] } | null }>`
    select id, tree from recovery_runs where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set([...readBy.values()].map((r) => r.runId))])}::uuid[]) order by created_at desc, id desc`
  // what was left out with the feature above it has that one's reason; what no person left out and has no reason was known to a run before that one
  const left = await tx.named('specs.recovery.dropped_before')<DroppedFeature & { runId: string; byPerson: boolean }>`
    select f.run_id as "runId", 'left_out' = any(f.changed) as "byPerson", case when f.left_with is null then f.reason else a.reason end as reason, f.places
    from recovery_features f left join recovery_features a on a.org_id = f.org_id and a.run_id = f.run_id and a.id = f.left_with
    where f.org_id = ${tx.orgId} and f.run_id = any(${uuidArray(trees.map((t) => t.id))}::uuid[]) and f.state = 'left_out' and f.document_id is null
      and ('left_out' = any(f.changed) or (f.reason is null and f.left_with is null))`
  const of = <T extends { places: RecoveryTreeShared['places'] }>(runId: string, list: readonly T[] | undefined): T[] =>
    (list ?? []).flatMap((x) => {
      const places = x.places.filter((p) => p.repositoryId !== null && readBy.get(p.repositoryId)?.runId === runId)
      return places.length > 0 ? [{ ...x, places }] : []
    })
  return {
    id: runs[0]!.id, read: runs.map((r) => r.id), commits: new Map([...readBy].map(([id, r]) => [id, r.commitSha])), readBy: new Map([...readBy].map(([id, r]) => [id, r.runId])),
    shared: trees.flatMap((t) => of(t.id, t.tree?.shared)), leftOut: trees.flatMap((t) => of(t.id, t.tree?.leftOut)),
    dropped: trees.flatMap((t) => of(t.id, left.filter((d) => d.runId === t.id && d.byPerson))),
    passed: trees.flatMap((t) => of(t.id, left.filter((d) => d.runId === t.id && !d.byPerson))),
  }
}

/**
 * Which of these files do not say what they said at a commit; null: nobody can say. A comment, an import or a line that is broken elsewhere is no
 * change (feature-rechecks/differences.ts): of up to `COMPARED_FILES` files that are other than before the text of both commits is read.
 */
export async function changedSince(env: CoverageEnv, orgId: string, repo: ProjectRepository, commitSha: string | undefined, now: RepositoryTree, files: readonly string[]): Promise<((path: string) => boolean) | null> {
  if (commitSha === undefined) return null
  if (commitSha === now.commitSha) return () => false
  try {
    const then = await treeOfCommit(env, orgId, repo, { type: 'commit', name: commitSha })
    const other = files.filter((path) => then.files.get(path)?.sha !== now.files.get(path)?.sha)
    const changed = new Set(other)
    const both = other.filter((path) => then.files.has(path))
    if (both.length > 0 && both.length <= COMPARED_FILES) {
      const ref = { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
      const pairs = await readPairs(env.host(orgId, repo), ref, repo, { from: commitSha, to: now.commitSha }, both.map((path) => ({ path, previousPath: path })))
      for (const pair of pairs) if (differencesOf([pair]).changed.length === 0) changed.delete(pair.path!)
    }
    return (path) => changed.has(path)
  } catch (err) {
    // the run goes on without: then what the pages tell already may be in the tree once more
    env.logger.warn('The code of the last recovery run could not be compared', { event: 'specs.recovery.compare_code_failed', repository_id: repo.id, error: err instanceof Error ? err.name : 'error' })
    return null
  }
}

/** Of a run whose reading was compared with the last one: the code of now, and what the pages tell of it; null: there is nothing to compare with. */
export async function comparedWithBefore(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId' | 'withCovered'>, readings: readonly ReadingRow[], repositories: CodeNow['repositories']): Promise<{ now: CodeNow; told: ToldCode } | null> {
  const now = { ...changedFiles(readings), repositories }
  const before = now.compared.size > 0 && comparesWithBefore(run, tx.orgId) ? await runBefore(tx, run) : null
  return before && { now, told: await toldCode(tx, run.projectId, before) }
}

/** What was read of a product, with the pages that speak of the code of each finding already: what the agent of the tree is shown, and asked about. */
export async function toldProduct(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId' | 'withCovered'>, readings: readonly ReadingRow[], product: ReadProduct): Promise<ReadProduct> {
  const compared = await comparedWithBefore(tx, run, readings, product.repositories)
  return compared ? { ...product, findings: toldFindings(product.findings, product.found, compared.now, compared.told, pagesOfTree(readings)) } : product
}

/** A tree as it is written when the run was compared with the last one: with everything that is new, and without what nobody found or left out before. */
export function treeAfterBefore(tree: TreeAnswer, findings: readonly TreeFinding[], told: Pick<ToldCode, 'leftOut'>): TreeAnswer {
  const again = leftOutAgain(tree, findings, told.leftOut)
  return { ...again, features: withNewFeatures(foundFeatures(again.features), findings) }
}

/** What the pages of the project tell of the code, by the file. */
export interface ToldCode {
  /** The pages that tell of a file, with how often each names it. */
  pages: ReadonlyMap<string, ReadonlyMap<string, number>>
  /** The titles of those pages. */
  titles: ReadonlyMap<string, string>
  /** Places of features that the last run was to write, and that have no page. */
  unwritten: readonly PlacedPath[]
  /** The files of Knowledge that a run of `RunBefore.read` read, and that are as they were, each with the pages that rest on it and how often. */
  documents: ReadonlyMap<string, ReadonlyMap<string, number>>
  /** What the last run had as shared parts, and what it left out in the words of its agent. */
  shared: ReadonlyArray<{ name: string; places: readonly PlacedPath[] }>
  leftOut: ReadonlyArray<{ name: string; why: AgentLeftOut; places: readonly PlacedPath[] }>
  /** The code of the features that a person left out of it, with their reason. */
  dropped: ReadonlyArray<{ reason: string | null; places: readonly PlacedPath[] }>
  /** The code of the features that it left out itself, since an earlier run had them and made no page of them. */
  passed: readonly PlacedPath[]
  /** Every feature of the last run has its page. */
  isWhole: boolean
}

export const fileKey = (repositoryId: string, path: string): string => `${repositoryId}:${path}`

/** The places of a stored row in repositories that are still connected. */
const placesOf = ({ places }: Pick<RecoveryTreeShared, 'places'>): PlacedPath[] => places.flatMap(({ repositoryId, ...p }) => (repositoryId === null ? [] : [{ repositoryId, ...p }]))
/** The same without the files that the feature only reads. */
const ownPlaces = (row: Pick<RecoveryTreeShared, 'places'>): PlacedPath[] => placesOf(row).filter((p) => !p.alsoRead)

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
    pages.set(key, (pages.get(key) ?? new Map<string, number>()).set(r.documentId, r.times))
  }
  const passages = await tx.named('specs.recovery.told_documents')<{ fileId: string; documentId: string; title: string; times: number }>`
    select s.file_id as "fileId", d.id as "documentId", d.title, count(*)::int as times
    from requirement_sources s join spec_documents d on d.org_id = s.org_id and d.id = s.document_id and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.kind = 'knowledge' and s.file_id is not null
      and s.activated_at is not null and s.removed_at is null and s.anchor_gone_at is null
    group by 1, 2, 3`
  const [left] = await tx.named('specs.recovery.unwritten')<{ places: PlacedPath[]; features: number }>`
    select coalesce(jsonb_agg(p) filter (where p ->> 'repositoryId' is not null and p -> 'alsoRead' is null), '[]'::jsonb) as places, count(distinct f.id)::int as features
    from recovery_features f left join lateral jsonb_array_elements(f.places) p on true
    where f.org_id = ${tx.orgId} and f.run_id = ${before.id} and ${isUnwritten(tx)}`
  const documents = new Map([...await filesReadSince(tx, before.read)].map((id) => [id, new Map<string, number>()] as const))
  for (const p of passages) documents.get(p.fileId)?.set(p.documentId, p.times)
  // what stood in no finding was left out by nobody
  const leftOut = before.leftOut.flatMap((l) => (l.why === 'not_sorted' ? [] : [{ name: l.text, why: l.why, places: placesOf(l) }]))
  return { pages, titles: new Map([...rows, ...passages].map((r) => [r.documentId, r.title])), unwritten: left!.places, documents, shared: before.shared.map((p) => ({ name: p.name, places: placesOf(p) })), leftOut, dropped: before.dropped.map((d) => ({ reason: d.reason, places: ownPlaces(d) })), passed: before.passed.flatMap(ownPlaces), isWhole: left!.features === 0 }
}

/** The repositories that the plan compared with the last run, and the files that changed since, their documents too. */
export function changedFiles(readings: ReadonlyArray<Pick<ReadingRow, 'repositoryId' | 'part'>>): Pick<CodeNow, 'compared' | 'changed'> {
  const compared = new Set<string>()
  const changed = new Set<string>()
  for (const r of readings) {
    if (r.part.changed === undefined) continue
    if (r.repositoryId === null) {
      for (const key of r.part.changed) changed.add(key)
      continue
    }
    compared.add(r.repositoryId)
    for (const path of r.part.changed) changed.add(fileKey(r.repositoryId, path))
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

/** The pages that say most of something, the first one most. One that names a line of it beside the rest does not tell of it. */
function tellMost(times: ReadonlyMap<string, number>, told: Pick<ToldCode, 'titles'>): string[] {
  const most = [...times].toSorted((a, b) => b[1] - a[1] || (told.titles.get(a[0])! < told.titles.get(b[0])! ? -1 : 1))
  return most.filter(([, n]) => n * 3 >= most[0]![1]).slice(0, PAGES_NAMED).map(([page]) => page)
}

/** Whether the last run read a document as it is now. */
const isRead = (s: NamedSource, now: CodeNow, told: ToldCode): boolean =>
  s.kind === 'knowledge' ? told.documents.has(s.id) : s.kind === 'repository' && now.compared.has(s.id) && !now.changed.has(fileKey(s.id, s.title))

const addTimes = (times: Map<string, number>, of: ReadonlyMap<string, number>): void => { for (const [page, n] of of) times.set(page, (times.get(page) ?? 0) + n) }

/**
 * The findings, each with the pages that speak of its code or its documents by the keys of the prompt, with the files of it that changed since, and
 * with what its code was in the last tree when it was no feature. None of these: it was there when the pages were written, and the last run made no page of it. A finding
 * that the last run cannot have known, or did not get to, comes back as it is. Pure.
 */
export function toldFindings(findings: readonly TreeFinding[], found: readonly FoundThing[], now: CodeNow, told: ToldCode, pages: ReadonlyArray<{ id: string; key: string }>): TreeFinding[] {
  const keys = new Map(pages.map((p) => [p.id, p.key]))
  const things = new Map(found.map((f) => [f.id, f]))
  const unwritten = new Set(filesOfPlaces(told.unwritten.map((p) => ['', p] as const), now.repositories).get(''))
  const namesOf = (parts: ReadonlyArray<{ name: string; places: readonly PlacedPath[] }>) => new Map([...filesOfPlaces(parts.flatMap((s) => s.places.map((p) => [s.name, p] as const)), now.repositories)].flatMap(([name, files]) => files.map((file) => [file, name] as const)))
  const [sharedAs, leftOutAs] = [namesOf(told.shared), namesOf(told.leftOut)]
  const on = (times: ReadonlyMap<string, number>): string[] => tellMost(times, told).flatMap((page) => keys.get(page) ?? [])
  return findings.map((finding) => {
    const { code, sources } = things.get(finding.id)!
    const times = new Map<string, number>()
    if (!code) {
      if (!told.isWhole || sources.length === 0 || !sources.every((s) => isRead(s, now, told))) return finding
      for (const s of sources) addTimes(times, told.documents.get(s.id) ?? new Map())
      return { ...finding, told: { on: on(times), changed: [] } }
    }
    // a reader who saw two things in one file gives it to the first one, and the other one reads it too
    const files = (code.files.length > 0 ? code.files : code.alsoReads).map((path) => ({ path, key: fileKey(code.repositoryId, path) }))
    // what the last run was to write and did not is on no page, also when one names a line of it
    if (!now.compared.has(code.repositoryId) || files.some(({ key }) => unwritten.has(key))) return finding
    for (const { key } of files) addTimes(times, told.pages.get(key) ?? new Map())
    /** What all of its files were. */
    const as = (names: ReadonlyMap<string, string>): string | undefined => {
      const all = new Set(files.map(({ key }) => names.get(key)))
      return all.size === 1 ? [...all][0] || undefined : undefined
    }
    const [shared, leftOut] = [as(sharedAs), as(leftOutAs)]
    return { ...finding, told: { on: on(times), changed: files.flatMap(({ path, key }) => (now.changed.has(key) ? [path] : [])), ...(shared ? { shared } : {}), ...(leftOut ? { leftOut } : {}) } }
  })
}

/** The page that speaks most of a finding, by the finding, where all of its code is as it was. Pure. */
export const toldPages = (findings: readonly TreeFinding[]): Map<string, string> => new Map(findings.flatMap((f) => (f.told?.changed.length === 0 && f.told.on.length > 0 ? [[f.id, f.told.on[0]!] as const] : [])))

/**
 * What a reader took for a feature, and whose code is new and on no page, is a feature of its own, also when the agent put it into a page: that
 * page is not written again, so nobody would see what came. It stands below the page, where a person leaves it out with one click. Pure.
 */
export function withNewFeatures(features: readonly TreeFeature[], findings: readonly TreeFinding[]): TreeFeature[] {
  const byId = new Map(findings.map((f) => [f.id, f]))
  const isNew = (id: string): boolean => {
    const f = byId.get(id)
    return f?.kind === 'feature' && !!f.told && f.told.on.length === 0 && f.told.changed.length > 0 && !f.told.shared && !f.told.leftOut
  }
  const codes = features.map((f) => f.code)
  const depthOf = (f: TreeFeature | undefined): number => (f === undefined ? 0 : 1 + depthOf(features.find((g) => g.code === f.under)))
  return features.flatMap((f) => {
    const own = f.page === null ? [] : f.from.filter(isNew)
    if (own.length === 0) return [f]
    const above = depthOf(f) < PRODUCT_TREE_LIMITS.depth ? f.code : f.under
    const added = own.map((id): TreeFeature => {
      const { name, does } = byId.get(id)!
      const code = treeCodes([...(above === null ? [] : [{ code: above, name: '', parent: null, isFixed: true }]), { code: '', name, parent: above === null ? null : 0 }], codes).at(-1)!
      codes.push(code)
      return { code, name, does, under: above, from: [id], alsoReads: [], page: null, differs: [] }
    })
    return [{ ...f, from: f.from.filter((id) => !own.includes(id)) }, ...added]
  })
}

/**
 * Without the features of which nobody found anything: no page, no finding, and nothing below them. The agent takes them from what it knows of the
 * pages, or collects in them what stands in other features. Pure.
 */
export function foundFeatures(features: readonly TreeFeature[]): TreeFeature[] {
  const below = Map.groupBy(features, (f) => f.under)
  const isFound = (f: TreeFeature): boolean => f.page !== null || f.from.length > 0 || (below.get(f.code) ?? []).some(isFound)
  return features.filter(isFound)
}

/** What the last run left out, and is as it was, is left out again for the same reason, also when the agent made a feature of it this time. Pure. */
export function leftOutAgain(tree: TreeAnswer, findings: readonly TreeFinding[], before: ToldCode['leftOut']): TreeAnswer {
  const as = new Map(findings.flatMap((f) => (f.told?.leftOut && f.told.changed.length === 0 ? [[f.id, f.told.leftOut] as const] : [])))
  const parents = new Set(tree.features.flatMap((f) => f.under ?? []))
  const again = tree.features.filter((f) => f.page === null && !parents.has(f.code) && f.from.length > 0 && f.from.every((id) => as.has(id)))
  if (again.length === 0) return tree
  const leftOut = again.map((f) => ({ why: before.find((l) => l.name === as.get(f.from[0]!))!.why, text: as.get(f.from[0]!)!, from: f.from }))
  return { ...tree, features: tree.features.filter((f) => !again.includes(f)), leftOut: [...tree.leftOut, ...leftOut] }
}

/**
 * The features of a tree that a person left out of the last one, by their codes, each with their reason: they said no once, and are not asked in
 * every run. All of its files are as they were and were left out by them; it stays in when one is new or says something else, when a document came
 * that speaks of it, and when one of its parts stays. Pure.
 */
export function droppedBefore(features: readonly PlacedFeature[], now: CodeNow, told: ToldCode): Map<string, string | null> {
  const out = new Map<string, string | null>()
  if (told.dropped.length === 0) return out
  const byFile = new Map([...filesOfPlaces(told.dropped.flatMap((d, i) => d.places.map((p) => [String(i), p] as const)), now.repositories)].flatMap(([i, files]) => files.map((file) => [file, told.dropped[Number(i)]!.reason] as const)))
  const ownFiles = filesOfPlaces(features.flatMap((f) => f.places.flatMap((p) => (p.alsoRead ? [] : [[f.code, p] as const]))), now.repositories)
  const below = Map.groupBy(features, (f) => f.under)
  const isDropped = (f: PlacedFeature): boolean => {
    const parts = (below.get(f.code) ?? []).map(isDropped)
    const own = ownFiles.get(f.code) ?? []
    const is = f.page === null && own.length > 0 && !parts.includes(false) && f.places.every((p) => now.compared.has(p.repositoryId))
      && own.every((file) => byFile.has(file) && !now.changed.has(file)) && !f.sources.some((s) => s.kind === 'knowledge' && !told.documents.has(s.id))
    if (is) out.set(f.code, own.map((file) => byFile.get(file)!).find((reason) => reason !== null) ?? null)
    return is
  }
  for (const f of below.get(null) ?? []) isDropped(f)
  return out
}

/**
 * The features of a tree that pages tell of already, by their codes, each with the titles of these pages; none: the last run knew it, and made no page of it.
 * `dropped`: those that a person left out (`droppedBefore`), which keep nothing above them in the tree. Pure.
 */
export function writtenBefore(features: readonly PlacedFeature[], now: CodeNow, told: ToldCode, dropped: ReadonlyMap<string, unknown> = new Map()): Map<string, string[]> {
  const ownFiles = filesOfPlaces(features.flatMap((f) => f.places.flatMap((p) => (p.alsoRead ? [] : [[f.code, p] as const]))), now.repositories)
  const readFiles = filesOfPlaces(features.flatMap((f) => f.places.flatMap((p) => (p.alsoRead ? [[f.code, p] as const] : []))), now.repositories)
  const unwritten = new Set(filesOfPlaces(told.unwritten.map((p) => ['', p] as const), now.repositories).get(''))
  // what no page tells of, and an earlier run had: as a shared part, or as a feature that it knew already
  const passed = new Set(filesOfPlaces([...told.shared.flatMap((s) => s.places), ...told.passed].map((p) => ['', p] as const), now.repositories).get(''))
  const isKnown = (file: string): boolean => !now.changed.has(file) && !unwritten.has(file)
  const isTold = (file: string): boolean => isKnown(file) && told.pages.has(file)
  const below = Map.groupBy(features, (f) => f.under)
  const out = new Map<string, string[]>()
  const leaveOut = (f: PlacedFeature, times: Map<string, number>): Map<string, number> => {
    out.set(f.code, tellMost(times, told).map((page) => told.titles.get(page)!))
    return times
  }
  /** The pages that tell of a feature and its parts; null: it stays. */
  const look = (f: PlacedFeature): Map<string, number> | null => {
    const parts = (below.get(f.code) ?? []).map(look)
    if (dropped.has(f.code)) return new Map()
    if (f.page !== null || parts.includes(null) || f.places.some((p) => !now.compared.has(p.repositoryId))) return null
    if (f.sources.some((s) => s.kind === 'knowledge' && !told.documents.has(s.id))) return null
    // what only documents describe was there when the last run read them, and it got through all that it found
    if (f.places.length === 0 && parts.length === 0) {
      if (!told.isWhole || f.sources.length === 0 || !f.sources.every((s) => isRead(s, now, told))) return null
      const times = new Map<string, number>()
      for (const s of f.sources) addTimes(times, told.documents.get(s.id) ?? new Map())
      return leaveOut(f, times)
    }
    if (f.differs.some((d) => d.notBuilt) && f.sources.some((s) => s.kind === 'repository' && now.changed.has(fileKey(s.id, s.title)))) return null
    const own = ownFiles.get(f.code) ?? []
    const read = readFiles.get(f.code) ?? []
    // what it does stands in files that other features write down: it is told when these are as they were
    const isAllOfOthers = own.length === 0 && parts.length === 0
    if (!own.every((file) => isTold(file) || (isKnown(file) && passed.has(file))) || (isAllOfOthers ? !read.some(isTold) || !read.every(isKnown) : read.some((file) => now.changed.has(file) && !told.pages.has(file)))) return null
    const times = new Map<string, number>()
    for (const of of [...(isAllOfOthers ? read : own).map((file) => told.pages.get(file) ?? new Map<string, number>()), ...parts.map((p) => p!)]) addTimes(times, of)
    return leaveOut(f, times)
  }
  for (const f of below.get(null) ?? []) look(f)
  return out
}

/**
 * What differs of features that have their page, and was there when that page was written: by the codes of the features, the places in their lists.
 * Both sides are as the last run read them. Where only one side is named, "nothing in the code speaks of it" for one, all of the feature and all that its
 * page names has to be as it was; a test that it names has only to be there, because nobody compares tests, and they say nothing of what is built. An
 * agent words a difference anew in each run, so nobody could tell by its words that a person decided it already. In doubt it is new. `pageOf`: the
 * documents by the keys that the tree has for them; `leftOut`: what of the files nobody reads. Pure.
 */
export function knownDifferences(features: readonly PlacedFeature[], now: CodeNow, told: ToldCode, pageOf: ReadonlyMap<string, string>, leftOut: ReadonlyArray<{ places: readonly PlacedPath[] }>): Map<string, ReadonlySet<number>> {
  const out = new Map<string, ReadonlySet<number>>()
  const paged = features.filter((f) => f.page !== null && f.differs.length > 0)
  if (paged.length === 0) return out
  const there = new Set(now.repositories.flatMap(({ repositoryId, code }) => code.map((path) => fileKey(repositoryId, path))))
  const isAsBefore = (key: string): boolean => there.has(key) && !now.changed.has(key)
  const unread = new Set(leftOut.flatMap((l) => l.places.map((p) => fileKey(p.repositoryId, p.path))))
  const isUnread = (key: string): boolean => {
    const [, repositoryId, path] = /^([^:]*):(.*)$/s.exec(key)!
    return !there.has(key) && [...placesOfFile(path!)].some((place) => unread.has(fileKey(repositoryId!, place)))
  }
  const files = filesOfPlaces(paged.flatMap((f) => f.places.map((p) => [f.code, p] as const)), now.repositories)
  // the pages that name a file which is another one now, or is gone
  const others = new Set([...told.pages].flatMap(([key, by]) => (isAsBefore(key) || isUnread(key) ? [] : [...by.keys()])))
  const isWholeAsBefore = (f: PlacedFeature): boolean =>
    f.places.every((p) => now.compared.has(p.repositoryId)) && (files.get(f.code) ?? []).every(isAsBefore) && f.sources.every((s) => isRead(s, now, told)) && !others.has(pageOf.get(f.page!)!)
  for (const f of paged) {
    const known = f.differs.flatMap(({ a, b, rests }, i) => {
      const areAsBefore = rests !== null && rests.sources.every((s) => isRead(s, now, told)) && rests.files.every(({ repositoryId, path }) => now.compared.has(repositoryId) && isAsBefore(fileKey(repositoryId, path)))
      return areAsBefore && ((a !== null && b !== null) || isWholeAsBefore(f)) ? [i] : []
    })
    if (known.length > 0) out.set(f.code, new Set(known))
  }
  return out
}
