import type { Time } from './json.ts'
import type { RunScope } from './scope.ts'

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
  covers: 'run' | 'agent' | 'workflow' | 'release' | 'tool' | 'connection' | 'model' | 'area' | 'runtime'
  /** The id of what it covers: of a release the one that it has in this area. Null for the area and the whole Runtime. */
  id: string | null
  /** `pause`: nothing new begins, and waiting runs stay. `end`: the runs are canceled. A tool, a connection and a model have only `pause`. */
  form: 'pause' | 'end'
  /** Of a model or a connection: the reserve model may answer in its place. */
  allowsReserve: boolean
  reason: string
  by: string
  at: Time
  /** When it ends by itself. Left out or null: a person takes it away. Only a `pause` has one. */
  until?: Time | null
  /** The id of the plan that it comes from: a system is down as somebody knew before. Left out or null: a person has set it at that moment. */
  plan?: string | null
}

/** The signal by which a run hears that a stop is over. Each place has its own: two branches of a run cannot wait for the same name. */
export const continueSignal = (stopId: string, step: string): string => `continue:${stopId}:${step}`

/** Where a run waits while a stop holds. */
export interface StopPlace {
  scope: RunScope
  /** The key of the step, or of the part of it, that wants to begin. */
  step: string
  /** It asked here before, and there was a stop. */
  again: boolean
}

/** Says whether something may begin (RTM-10). The gateway asks before each action, and the agent step before each call of a model. */
export interface Stops {
  /**
   * The stop that covers this, or null. When several do, one with the form `end` comes first, then the oldest. The answer is at most two
   * seconds old. A stop of a run, a workflow or a release covers the runs that their steps have started too.
   *
   * With `place`, the run waits there while the stop holds: that is written down, its record says who stopped it and who let it go on, and it
   * hears by `continueSignal` when the stop is over. Then ask again, because another stop may hold.
   *
   * - Repeat: ask again before each beginning. An answer is not a permission for later.
   * - Restart: a stop that was answered holds.
   * - Cancel: does not concern it.
   *
   * Rejects when it cannot be asked. The caller then begins nothing.
   */
  covering(question: StopQuestion, place?: StopPlace): Promise<Stop | null>
}
