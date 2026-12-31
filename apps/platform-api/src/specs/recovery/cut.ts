/**
 * WHL-1: the branches of an approved tree as the areas of its run (docs/specs/recovery-runs.md, "Branches"). `approveTree`
 * (WHL-2) calls it in the transaction of the approval and holds the run's row; it wants areas, or it refuses the approval.
 *
 * A person may approve a part first and the rest later: the branches of a later approval come after the ones that are there.
 *
 * An area is in one repository, so a branch is in the one that has most of its files; its places in the others stand beside
 * it. A branch without any code (its features are only planned, or run elsewhere) is in the repository that has most of the product.
 *
 * WHL-7: a product that nobody built has no repository, and its branches are in none. They are shorter, so that more of them write at the same time: no
 * page is held back by code that has to be read. One more goes before them, which writes the pages of the product itself (product-pages.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { RECOVERY_LIMITS, type RecoveryPath } from '@nexgile/platform-client'
import type { ProductFeature } from '@nexgile/spec-model/product-tree'
import { branchesOf, CUT_LIMITS, type FeatureToCut } from './branches.ts'
import { PRODUCT_BRANCH, productPagesToWrite } from './product-pages.ts'
import { areaWords, wordsTogether } from './source-words.ts'
import { insertAreas, readAreas, readRepositories, type AreaBranch, type NewArea, type RunRow } from './store.ts'
import { readFeatures } from './tree-store.ts'
import { projectWritingStandard } from '../templates.ts'

/** Cuts the work of the run along these features of its tree, which a person has just approved. */
export type CutTree = (tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId' | 'filesPerArea' | 'withSources' | 'isNew'>, approved: readonly Pick<ProductFeature, 'id'>[], at: Date) => Promise<void>

/** The features that are in the tree, each below the nearest one above it that is in it too. */
export function keptFeatures(rows: readonly ProductFeature[]): ProductFeature[] {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const above = (row: ProductFeature): string | null => {
    const parent = row.parentId === null ? undefined : byId.get(row.parentId)
    return !parent ? null : parent.state === 'in' ? parent.id : above(parent)
  }
  return rows.filter((r) => r.state === 'in').map((r) => ({ ...r, parentId: above(r) }))
}

/** Places of several features as places of one area: each once, the largest first where there are too many. Those of a repository that is gone are nowhere. */
export function placesOfBranch(features: ReadonlyArray<Pick<ProductFeature, 'places'>>): Map<string, RecoveryPath[]> {
  const files = new Map<string, Map<string, number>>()
  for (const p of features.flatMap((f) => f.places)) {
    if (p.alsoRead || p.repositoryId === null) continue
    const own = files.get(p.repositoryId) ?? new Map<string, number>()
    own.set(p.path, (own.get(p.path) ?? 0) + p.files)
    files.set(p.repositoryId, own)
  }
  return new Map([...files].map(([id, own]) => {
    const all = [...own].map(([path, n]): RecoveryPath => ({ path, files: n }))
    return [id, (all.length <= RECOVERY_LIMITS.filesPerAreaMax ? all : all.toSorted((a, b) => b.files - a.files).slice(0, RECOVERY_LIMITS.filesPerAreaMax)).sort((a, b) => (a.path < b.path ? -1 : 1))]
  }))
}
/** Pages of one branch of a product without code. */
export const NEW_PRODUCT_PAGES = 3

const sum = (paths: readonly RecoveryPath[]): number => paths.reduce((n, p) => n + p.files, 0)

/** A small word ("and", "von") says nothing; one in capitals does ("VAT"). */
const says = (word: string): boolean => word.length >= 4 || /^\p{Lu}{2,}$/u.test(word)

/** SOU-1: what a branch is about, for the search in what people wrote: the names of its features, which are their words, and those of its places. */
export function wordsOfBranch(features: ReadonlyArray<Pick<ProductFeature, 'name' | 'places'>>): string[] {
  const names = features.flatMap((f) => f.name.split(/[^\p{L}]+/u).filter(says)).map((path) => ({ path }))
  return wordsTogether(areaWords({ name: '', paths: names }), areaWords({ name: '', paths: features.flatMap((f) => f.places) }))
}

export const cutTree: CutTree = async (tx, run, approved, at) => {
  const rows = keptFeatures(await readFeatures(tx, run.id))
  const byId = new Map(rows.map((r) => [r.id, r]))
  const now = new Set(approved.map((f) => f.id))
  const repositories = new Map((await readRepositories(tx, run.id)).map((r) => [r.id, r]))
  const inAll = placesOfBranch(rows)
  // (a new product may have a repository already, with nothing in it that is code)
  const largest = run.isNew ? undefined : [...repositories.values()].filter((r) => r.commitSha !== null).map(({ id }) => ({ id, files: sum(inAll.get(id) ?? []) })).sort((a, b) => b.files - a.files)[0]
  if (!largest && !run.isNew) return
  const before = await readAreas(tx, run.id)
  const last = Math.max(0, ...before.map((a) => a.position))
  const first = run.isNew && !before.some((a) => a.branch?.product) ? await productBranch(tx, run, rows) : null
  // a page that the project has is written by nobody; nor is what was approved before, or is not approved yet
  const cut = branchesOf(
    rows.map((r): FeatureToCut => ({ id: r.id, parentId: r.parentId, code: r.code, name: r.name, files: r.files, isWritten: !now.has(r.id) || r.documentId !== null })),
    { ...CUT_LIMITS, files: run.filesPerArea, ...(run.isNew ? { pages: NEW_PRODUCT_PAGES } : {}) },
  ).slice(0, Math.max(0, RECOVERY_LIMITS.areas - before.length - (first ? 1 : 0)))
  const areas = cut.map((b, i): NewArea => {
    const words = (): string[] => wordsOfBranch(b.features.map((id) => byId.get(id)!))
    if (!largest) return { ...NOWHERE, id: Bun.randomUUIDv7(), position: last + i + (first ? 2 : 1), name: b.name, words: words(), branch: { features: b.features, neighbours: b.neighbours, others: [] } }
    const places = [...placesOfBranch(b.features.map((id) => byId.get(id)!))].filter(([id]) => repositories.has(id)).sort((x, y) => sum(y[1]) - sum(x[1]))
    const [repositoryId, paths] = places[0] ?? [largest.id, []]
    const repository = repositories.get(repositoryId)!
    const others = places.slice(1).map(([id, p]) => ({ repositoryId: id, repositoryName: repositories.get(id)!.fullName, commitSha: repositories.get(id)!.commitSha, paths: p }))
    const branch: AreaBranch = { features: b.features, neighbours: b.neighbours, others }
    return { id: Bun.randomUUIDv7(), position: last + i + 1, repositoryId, repositoryName: repository.fullName, name: b.name, paths, files: b.files, state: 'waiting', reason: null, commitSha: repository.commitSha, words: run.withSources ? words() : [], branch }
  })
  if (areas.length === 0) return
  await insertAreas(tx, run, first ? [{ ...first, position: last + 1 }, ...areas] : areas, at)
}

/** What an area is that has no code. */
const NOWHERE = { repositoryId: null, repositoryName: '', paths: [], files: 0, state: 'waiting', reason: null, commitSha: null } as const satisfies Partial<NewArea>

/** The branch that writes the pages of the product itself; null when somebody wrote them already. */
async function productBranch(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>, features: readonly ProductFeature[]): Promise<Omit<NewArea, 'position'> | null> {
  const product = await productPagesToWrite(tx, run)
  if (product.length === 0) return null
  const { language } = await projectWritingStandard(tx, run.projectId)
  return { ...NOWHERE, id: Bun.randomUUIDv7(), name: PRODUCT_BRANCH[language], words: wordsOfBranch(features.filter((f) => f.parentId === null)), branch: { features: [], neighbours: [], others: [], product } }
}
