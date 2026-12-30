import { durationMs, type Workbench } from '@nexgile/agent-spec/schema'

/** What the package says of a workbench. It stands in its row, because a person who takes over needs it too. */
export interface WorkOnBench {
  stepId: string
  workflowId: string
  agentId: string
  bench: Workbench
  /** The numbers of the files that lie in `/work/given` from the start on. */
  given: string[]
  /** Null: nobody can be asked for a package. */
  ask: { to: string; stand_in?: string; deadlineMs: number; endMs: number } | null
}

/** Without a time at which it gives up, the agent goes on after twice the time in which somebody should answer. */
export function workOnBench(of: Omit<WorkOnBench, 'ask'>): WorkOnBench {
  const { ask } = of.bench
  if (!ask) return { ...of, ask: null }
  // the schema lets only times through
  const deadlineMs = durationMs(ask.deadline)!
  return { ...of, ask: { to: ask.to, ...(ask.stand_in !== undefined && { stand_in: ask.stand_in }), deadlineMs, endMs: ask.give_up === undefined ? 2 * deadlineMs : durationMs(ask.give_up)! } }
}
