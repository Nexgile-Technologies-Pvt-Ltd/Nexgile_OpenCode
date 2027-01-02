/** What the pages about runs know of a run. The Runtime's API gives it (`apps/agent-runtime/src/routes/runs.ts`). */
import type { Actor, NewerEvent, RunEvent } from '@nexgile/agent-runtime/contracts'

/**
 * Whether the values of a case are in an event. `hidden`: this person has no right to them. `deleted`: the personal data of the case was
 * deleted, for everybody and for ever. `other_person`: they rest on what was read with the access of somebody else. `conversation`: they were
 * said in the conversation of somebody else with an agent. `left`: they left the record after the run, because the terms of the system that gave them
 * do not allow to keep them. `too_large`: they are too large for a page, and the event has to be opened alone. `lost`: their bytes are gone from
 * the object store, or were changed there. The fields are empty in each of these cases.
 */
export type ValueState = 'shown' | 'hidden' | 'other_person' | 'conversation' | 'deleted' | 'left' | 'too_large' | 'lost'

export interface RunEventView {
  number: number
  at: string
  actor: Actor
  event: RunEvent | Omit<NewerEvent, 'personal'>
  values: ValueState
  /** How large they are, when they are `too_large`. */
  bytes?: number
}

export interface StepName {
  title: string
  kind: string
  /** The step that holds this one, such as an `each` or a `parallel`. */
  parent: string | null
  /** The title of the branch of a `choose` or a `parallel` in which it stands. */
  branch?: string
  /** The titles of the classes between which a step `classify` decides, by their ids. */
  classes?: Record<string, string>
  /** What a step that plans its own work has to bring, and what it may use up at most. */
  plan?: PlanOfStep
}

export interface PlanOfStep {
  goal: string
  /** Workers, of all rounds together. */
  max: number
  atOnce: number
  rounds: number
  money: { amount: string; currency: string }
  tokens?: number
  timeoutMs?: number
}

/**
 * The names that people gave to things, by their ids. They come from the release of the run and from the list of people. What is not here is
 * called by its id: the release was deleted, or the person.
 */
export interface RunNames {
  /** The package with its version, `refund 1.4.0`. */
  release: string | null
  workflows: Record<string, string>
  steps: Record<string, StepName>
  /** `read:get-invoice`, `action:book-refund`. */
  tools: Record<string, string>
  /** The actions that can be taken back, by their ids. */
  undo: string[]
  /** `notes`: what the package says about a row, for people. `variants`: those of its table, and the field that chooses one of them. */
  rules: Record<string, { title: string; notes: Record<string, string>; variants?: VariantNames | undefined }>
  agents: Record<string, string>
  /** The systems of the package, where it gives them a name. */
  connections?: Record<string, string>
  /** Of the other packages that the run uses, and of the one that has started it, by their names. */
  others?: Record<string, { title: string; workflows: Record<string, string>; agents: Record<string, string> }> | undefined
  /** The pages of the runs that this one has started in other packages, by the key of the step or of the call. */
  started?: Record<string, string>
  people: Record<string, string>
  /** The access keys of programs. */
  keys: Record<string, string>
  /** The searches of this run in knowledge bases that this person can ask once more, by the ids of the reads: the page of such a search without its receipt. */
  searches?: Record<string, (receipt: string) => string>
  /** The titles of the knowledge bases in which they search, by their ids. */
  bases?: Record<string, string>
}

export interface VariantNames {
  by: { field: string; title: string }
  /** `notes`: what a variant says about a row in place of the basis. */
  of: Record<string, { title: string; note?: string | undefined; notes: Record<string, string> }>
}

export const NO_NAMES: RunNames = { release: null, workflows: {}, steps: {}, tools: {}, undo: [], rules: {}, agents: {}, people: {}, keys: {} }

const own = <T>(record: Record<string, T>, id: string): T | undefined => (Object.hasOwn(record, id) ? record[id] : undefined)
/** `record[id]`, but never something that every object has, such as `constructor`. */
export const nameIn = own
