/**
 * A long recovery run whose tree is there and waits for a person (docs/specs/recovery-runs.md), as rows: nobody read any code for it. For
 * branch-world.ts, and for the runs of the walk through a very large product (infra/load/specs).
 */
import type { SQL } from 'bun'
import type { OrgTx } from '@nexgile/db'
import { treeOfDraft, type DraftFeature } from '@nexgile/spec-model/product-tree'
import { createProjectDoc } from '../../src/specs/project-docs.ts'
import { insertRun, readRun, writePlanned, writeRun } from '../../src/specs/recovery/store.ts'
import { TREE_LIMITS } from '../../src/specs/recovery/tree-service.ts'
import { writeTree, type TreeBeside } from '../../src/specs/recovery/tree-store.ts'
import { connectRepository, type SpecsContext } from '../../src/specs/store.ts'

/** A feature of a made-up tree. */
export type MadeFeature = Omit<Partial<DraftFeature>, 'places' | 'parts'> & { code: string; files?: number; /** The project has its page already. */ hasPage?: true; parts?: MadeFeature[] }

/** `count` features at the top with `parts` below each, as large as a branch wants them. */
export const families = (count: number, parts = 0): MadeFeature[] =>
  Array.from({ length: count }, (_, i) => ({ code: `F${i + 1}`, files: 60, parts: Array.from({ length: parts }, (_, k) => ({ code: `F${i + 1}-P${k + 1}`, files: 10 })) }))
export const titleOf = (code: string): string => `Doing ${code}`
export const allTitles = (features: readonly MadeFeature[]): string[] => features.flatMap((f) => [titleOf(f.code), ...allTitles(f.parts ?? [])])

/** WHL-7: a product that nobody built yet. */
export interface MadeProduct {
  isNew?: true
  /** A repository is connected, without code in it. */
  hasRepository?: true
  description?: string
  questions?: TreeBeside['questions']
  needs?: string[]
}

/** A git installation of the organisation, and one repository of it, that nobody can read. */
export async function madeUpRepository(sql: SQL, input: { orgId: string; by: string; name: string; at?: Date }): Promise<{ id: string; fullName: string }> {
  const [installation, id] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const { orgId, by, name: fullName, at = new Date() } = input
  await sql`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${orgId}, 'github', ${String(Math.floor(Math.random() * 1e15))}, 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${by}, ${at}, ${at})`
  await sql`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${id}, ${orgId}, ${installation}, 'github', ${`${id}-product`}, ${fullName}, 'main', true, ${`https://github.test/${fullName}`}, ${`https://github.test/${fullName}.git`}, ${at}, ${at})`
  return { id, fullName }
}

export interface TreeRunInput {
  by: { userId: string; source: 'person' }
  projectId: string
  /** Whose run it is: its answers are theirs. */
  startedBy: string
  gitRepositoryId: string
  repository: string
  features: readonly MadeFeature[]
  budgetUsd: number | null
  product?: Omit<MadeProduct, 'description'>
}

/** Connects the repository to the project, where the product has one, and makes the run. */
export async function runWithTree(tx: OrgTx, ctx: SpecsContext, { by, projectId, startedBy, gitRepositoryId, repository, features, budgetUsd, product = {} }: TreeRunInput): Promise<{ runId: string; connectionId: string }> {
  const at = new Date(ctx.now())
  const isNew = product.isNew === true
  const connection = isNew && !product.hasRepository ? null : await connectRepository(tx, ctx, by, projectId, { gitRepositoryId })
  const run = { id: Bun.randomUUIDv7(), projectId }
  await insertRun(tx, { ...run, filesPerArea: 100, withCovered: false, withTests: false, withUnused: false, repositoryIds: null, budgetUsd: null, createdAt: at, createdBy: startedBy })
  await writePlanned(tx, run.id, connection ? [{ id: connection.id, fullName: repository, commitSha: 'a'.repeat(40), files: 1, planned: 1, leftOut: [], truncated: false, error: null }] : [], at, isNew)
  const draft = async ({ code, files = 20, hasPage, parts = [], ...f }: MadeFeature): Promise<DraftFeature> => ({
    name: titleOf(code),
    sentence: `People do ${code}.`,
    code,
    files: isNew ? 0 : files,
    places: isNew ? [] : [{ repositoryId: connection!.id, repository, path: `src/${code.toLowerCase()}/`, files }],
    ...(hasPage ? { documentId: (await createProjectDoc(tx, ctx, by, projectId, { kind: 'feature', name: `doing-${code.toLowerCase()}`, title: titleOf(code) })).id } : {}),
    parts: await all(parts),
    ...f,
  })
  const all = async (list: readonly MadeFeature[]): Promise<DraftFeature[]> => {
    const out: DraftFeature[] = []
    for (const f of list) out.push(await draft(f))
    return out
  }
  await writeTree(tx, run, { features: treeOfDraft(await all(features), { newId: () => Bun.randomUUIDv7(), limits: TREE_LIMITS }), read: [], leftOut: [], shared: [], ...(isNew ? { questions: product.questions ?? [], needs: product.needs ?? [] } : {}) }, at)
  const row = (await readRun(tx, run.id))!
  await writeRun(tx, { ...row, state: 'planned' }, at)
  await tx.named('test.tree_run')`update recovery_runs set way = 'tree', read_at = ${at}, budget_usd = ${budgetUsd} where id = ${run.id}`
  return { runId: run.id, connectionId: connection?.id ?? '' }
}
