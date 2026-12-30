/** The Git repositories on the workbenches of a run (TOL-5, docs/agents/repositories.md), and what an agent wants to push of them. */
import { all, one, sqlOf, type AreaTx } from './internal.ts'

/** `waiting`: its copy is not there yet. `changed`: there are commits or changes that have not left. */
export const REPOSITORY_STATES = ['waiting', 'unchanged', 'changed', 'pushed', 'open', 'failed'] as const
export type RepositoryState = (typeof REPOSITORY_STATES)[number]
/** What the server says of the last push. `not_answered`: nobody has said it within the time of the package. */
export const CHECKS_NOW = ['not_asked', 'none', 'running', 'green', 'red', 'not_answered'] as const
export type ChecksNow = (typeof CHECKS_NOW)[number]

export interface BenchRepositoryRow {
  runId: string
  step: string
  /** Its place among those of the workbench. */
  number: number
  state: RepositoryState
  checks: ChecksNow
  /** Everything else, encrypted with the key of the case. */
  holds: Uint8Array
}
type At = Pick<BenchRepositoryRow, 'runId' | 'step'>

/** Those of one workbench, or of all of a run. */
export async function listRepositories(tx: AreaTx, { runId, step = null }: { runId: string; step?: string | null }): Promise<BenchRepositoryRow[]> {
  return all(await sqlOf(tx)<BenchRepositoryRow>`
    select run_id as "runId", step, number, state, checks, holds from workbench_repositories
    where area_id = ${tx.area} and run_id = ${runId} and (${step}::text is null or step = ${step}) order by step, number`)
}

export async function saveRepository(tx: AreaTx, { runId, step, number, state, checks, holds }: BenchRepositoryRow): Promise<void> {
  await sqlOf(tx)`
    insert into workbench_repositories (area_id, run_id, step, number, state, checks, holds) values (${tx.area}, ${runId}, ${step}, ${number}, ${state}, ${checks}, ${holds})
    on conflict (area_id, run_id, step, number) do update set state = excluded.state, checks = excluded.checks, holds = excluded.holds`
}
/** A step that begins again can name others. */
export async function forgetRepositories(tx: AreaTx, { runId, step }: At, after: number): Promise<void> {
  await sqlOf(tx)`delete from workbench_repositories where area_id = ${tx.area} and run_id = ${runId} and step = ${step} and number > ${after}`
}

/** What the Runtime has read of the commits that an agent wants to push. The bytes lie in the object store. */
export interface BenchChangeRow {
  step: string
  number: number
  commit: string
  /** The name of its object. */
  holds: string
  madeAt: Date
}
/** The same commit is the same change: its name is counted from everything in it. */
export async function addBenchChange(tx: AreaTx, runId: string, { step, number, commit, holds, madeAt }: BenchChangeRow): Promise<void> {
  await sqlOf(tx)`
    insert into workbench_changes (area_id, run_id, step, number, commit, holds, made_at) values (${tx.area}, ${runId}, ${step}, ${number}, ${commit}, ${holds}, ${madeAt})
    on conflict (area_id, run_id, step, number, commit) do update set holds = excluded.holds, made_at = excluded.made_at`
}
export async function getBenchChange(tx: AreaTx, runId: string, { step, number, commit }: Pick<BenchChangeRow, 'step' | 'number' | 'commit'>): Promise<BenchChangeRow | null> {
  return one(await sqlOf(tx)<BenchChangeRow>`
    select step, number, commit, holds, made_at as "madeAt" from workbench_changes where area_id = ${tx.area} and run_id = ${runId} and step = ${step} and number = ${number} and commit = ${commit}`)
}
