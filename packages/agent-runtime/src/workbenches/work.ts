import { durationMs, PACKAGE_LIMITS, type Workbench } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'
import type { AnswerLengths } from '../work-time/index.ts'

export interface BenchPlace { areaId: string; runId: string; step: string }

/** A Git repository that lies in the folder when the work begins, as the run names it. */
export interface RepositoryOfWork {
  connection: string
  repository: string
  /** The branch from which the work begins. Null: the main one. */
  from: string | null
  /** How the branch of the agent is called. Null: the agent finds a name. */
  branch: string | null
}

/** What the package says of a workbench. It stands in its row, because a person who takes over needs it too. */
export interface WorkOnBench {
  stepId: string
  workflowId: string
  agentId: string
  bench: Workbench
  /** The numbers of the files that lie in `/work/given` from the start on. */
  given: string[]
  /** Null: nobody can be asked for a package. */
  ask: ({ to: string; stand_in?: string } & AnswerLengths) | null
  /** Not there: the package names none. */
  repositories?: RepositoryOfWork[]
  /** What the agent is called. Its commits have this name. */
  agent?: string
}

/** What the run has for each place in which the package names repositories: a list of names gives several. */
export function repositoriesOfWork(named: NonNullable<Workbench['repositories']>, valueOf: (index: number, field: 'repository' | 'from' | 'branch') => Json): RepositoryOfWork[] | { problem: string } {
  const all: RepositoryOfWork[] = []
  for (const [index, { connection, from, branch }] of named.entries()) {
    const value = valueOf(index, 'repository')
    const may = (field: 'from' | 'branch', isThere: boolean): string | null => {
      const one = isThere ? valueOf(index, field) : null
      return one === null || one === '' ? null : String(one)
    }
    const about = { from: may('from', from !== undefined), branch: may('branch', branch !== undefined) }
    for (const one of Array.isArray(value) ? value : [value]) {
      const repository = one === null ? '' : String(one).trim()
      if (repository === '') return { problem: `The run has no name for a repository of the connection "${connection}".` }
      if (!all.some((other) => other.connection === connection && other.repository === repository)) all.push({ connection, repository, ...about })
    }
  }
  return all.length <= PACKAGE_LIMITS.repositoriesAtOnce ? all : { problem: `A workbench holds at most ${PACKAGE_LIMITS.repositoriesAtOnce} repositories, and here are ${all.length}. Take them in several steps.` }
}

/** Without a time at which it gives up, the agent goes on after twice the time in which somebody should answer. */
export function workOnBench(of: Omit<WorkOnBench, 'ask'>): WorkOnBench {
  const { ask } = of.bench
  if (!ask) return { ...of, ask: null }
  // the schema lets only times through
  const deadlineMs = durationMs(ask.deadline)!
  return { ...of, ask: { to: ask.to, ...(ask.stand_in !== undefined && { stand_in: ask.stand_in }), deadlineMs, endMs: ask.give_up === undefined ? 2 * deadlineMs : durationMs(ask.give_up)!, ...(ask.clock !== undefined && { clock: ask.clock }) } }
}
