/**
 * A helper that belongs to another package (FLW-5, docs/agents/other-packages.md). It works in a run of its own, on the release that was chosen when
 * the run above all others began, with the rights, the limits and the rules of its package. For the agent that asks it is a tool like every other
 * helper, and only its answer comes back.
 */
import { nameOfHelper, type Expects, type ObjectData } from '@nexgile/agent-spec/schema'
import type { AskedAsHelper, Json, JsonObject } from '../contracts/index.ts'
import type { SharedBudget } from './budget.ts'
import type { ReadThing } from './read-here.ts'

export interface OtherHelper {
  package: string
  /** The releases that are taken: `^3.2`. */
  release: string
  agent: string
  expects: Expects & { output: ObjectData }
}

/** `asked`: the agents that ask, the nearest first. A stop of one of them holds the other run too. */
export interface OtherAsked {
  helper: OtherHelper
  /** The key of the helper's step in the run that asks. */
  key: string
  input: JsonObject
  /** What the agent that asks has seen so far. */
  observationIds: readonly string[]
  asked: AskedAsHelper & { calledBy: string }
  /** What the other run takes from too, beside its own limits. */
  budgets: readonly SharedBudget[]
  waitsForModel: boolean
}

/** `runId`: the run of the other agent. Null: it has not begun. */
export type OtherAnswer = { runId: string | null; observationIds: string[] } & (
  | { kind: 'done'; output: Json }
  /** `code: 'action_unknown'`: an action was started there, and nobody knows its result. */
  | { kind: 'failed'; code: string; message: string }
  /** The time of the run that asks is over. */
  | { kind: 'overdue' }
)

/**
 * Asks the agent of another package, and waits for its answer.
 *
 * - Repeat: the same key asks once, and gives the same answer.
 * - Restart: the other run goes on by itself, and this waits for it again.
 * - Cancel: whoever cancels the run that asks cancels the other one too.
 */
export type AsksOther = (asked: OtherAsked) => Promise<OtherAnswer>

export const nameOfOther = ({ package: name, agent }: Pick<OtherHelper, 'package' | 'agent'>): string => nameOfHelper({ package: name, agent })

/** What it has read stays in its own record. A sentence can rest on what it said, as on the answer of every other system. */
export const ofOther = (helper: OtherHelper, output: Json): ReadThing => ({ kind: 'read', title: nameOfOther(helper), tool: null, receipt: null, isData: true, parts: [{ place: '', text: JSON.stringify(output) }] })
