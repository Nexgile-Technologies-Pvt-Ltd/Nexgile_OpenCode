import type { Time } from './json.ts'

/** What is about to begin. Whatever is not known at this place is left out. */
export interface StopQuestion {
  areaId: string
  runId?: string
  agentId?: string
  workflowId?: string
  /** The id of the read or of the action. */
  toolId?: string
  connection?: string
  /** The name of the model, not its role. */
  model?: string
}

/** A person said that something must not go on. */
export interface Stop {
  stopId: string
  covers: 'run' | 'agent' | 'workflow' | 'tool' | 'connection' | 'model' | 'area' | 'runtime'
  /** The id of what it covers; null for the whole Runtime. */
  id: string | null
  /** `pause`: nothing new begins, and waiting runs stay. `end`: the runs are canceled. */
  form: 'pause' | 'end'
  reason: string
  by: string
  at: Time
}

/** Says whether something may begin (RTM-10). The gateway asks before each action, and the agent step before each call of a model. */
export interface Stops {
  /**
   * The stop that covers this, or null. When several do, one with the form `end` comes first, then the oldest. The answer is at most two
   * seconds old.
   *
   * - Repeat: ask again before each beginning. An answer is not a permission for later.
   * - Restart: a stop that was answered holds.
   * - Cancel: does not concern it.
   *
   * Rejects when it cannot be asked. The caller then begins nothing.
   */
  covering(question: StopQuestion): Promise<Stop | null>
}
