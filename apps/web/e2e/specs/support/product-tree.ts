/**
 * WHL-2: a long run whose tree waits for a person, as rows of the database: an agent that reads a whole product would take minutes and
 * money. The tree is the made-up shop of the page's own tests, or one as large as somebody likes.
 */
import { randomUUID } from 'node:crypto'
import type { RecoveryTree } from '@nexgile/platform-client'
import { bigTree, tree } from '../../../src/specs/recovery/__tests__/tree-fixtures.ts'
import { literal, systemSql } from './chat-turns.ts'
import type { SpecsTeam } from './specs-fixtures.ts'

export interface TreeRun {
  runId: string
  tree: RecoveryTree
}

/** One statement stays shorter than what a command line may hold. */
const AT_ONCE = 60

export async function putTreeRun(team: SpecsTeam, project: { id: string }, repository: { id: string; fullName: string }, o: { features?: number; budgetUsd?: number | null; areas?: number } = {}): Promise<TreeRun> {
  const runId = randomUUID()
  const [org, projectId, run, owner] = [literal(team.orgId), literal(project.id), literal(runId), literal(team.owner.userId)]
  const made = o.features ? bigTree(o.features) : tree()
  const ids = new Map(made.features.map((f) => [f.id, randomUUID()]))
  const here = <P extends object>(places: readonly P[]) => places.map((p) => ({ ...p, repositoryId: repository.id, repository: repository.fullName }))
  const features = made.features.map((f) => ({ ...f, id: ids.get(f.id)!, parentId: f.parentId && ids.get(f.parentId)!, places: here(f.places) }))
  const beside = {
    read: made.read.map((r) => ({ ...r, id: null, ...(r.kind === 'repository' ? { name: repository.fullName } : {}) })),
    leftOut: made.leftOut.map((l) => ({ ...l, places: here(l.places) })),
    shared: made.shared.map((s) => ({ ...s, places: here(s.places) })),
  }
  const budget = o.budgetUsd === null ? 'null' : String(o.budgetUsd ?? 25)
  await systemSql([
    `insert into recovery_runs (id, org_id, project_id, state, files_per_area, budget_usd, created_by, created_at, updated_at, planned_at, tree, tree_version)
     values (${run}, ${org}, ${projectId}, 'planned', 100, ${budget}, ${owner}, now(), now(), now(), ${literal(JSON.stringify(beside))}::jsonb, 1)`,
  ])
  for (let i = 0; i < features.length; i += AT_ONCE) {
    const rows = features.slice(i, i + AT_ONCE).map((f) => `(${[f.id, f.parentId].map((id) => (id === null ? 'null' : literal(id))).join(', ')}, ${org}, ${projectId}, ${run}, ${f.position}, ${literal(f.code)}, ${literal(f.name)}, ${literal(f.sentence)}, ${literal(JSON.stringify(f.places))}::jsonb, ${literal(JSON.stringify(f.sources))}::jsonb, ${literal(JSON.stringify(f.differences))}::jsonb, ${f.files}, ${f.requirements ?? 'null'})`)
    await systemSql([`insert into recovery_features (id, parent_id, org_id, project_id, run_id, position, code, name, sentence, places, sources, differences, files, requirements) values ${rows.join(', ')}`])
  }
  // what the approval cuts the tree into: without an area there is nothing to work on
  if (o.areas !== 0) {
    await systemSql([
      `insert into recovery_areas (id, org_id, project_id, run_id, position, repository_id, repository_name, name, paths, files, state, commit_sha, created_at, updated_at)
       select gen_random_uuid(), ${org}, ${projectId}, ${run}, n, ${literal(repository.id)}, ${literal(repository.fullName)}, 'Branch ' || n, jsonb_build_array(jsonb_build_object('path', 'src/b' || n || '/', 'files', 2)), 2, 'waiting', repeat('a', 40), now(), now() from generate_series(1, ${o.areas ?? 2}) n`,
    ])
  }
  return { runId, tree: { ...made, features } }
}
