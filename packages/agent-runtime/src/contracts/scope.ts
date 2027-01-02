import type { Json } from './json.ts'

/** Which run something belongs to. Nothing is read or written without the area. */
export interface RunScope {
  /** The part of the Runtime with its own people, connections and limits. */
  areaId: string
  runId: string
  /** The key of the piece of business work, for example of one refund request. Several runs can belong to one case. */
  caseId: string
  /** SHA-256 of the signed package version that the run started with. It stays on it to the end. */
  releaseDigest: string
}

/** Who did something, for the record. */
export type Actor =
  | { kind: 'person'; id: string }
  /**
   * `calledBy`: the agent of its team that asked it, for an agent that works as a helper (`packages/agent-runtime/src/teams`).
   * `key`: the access key of the call, for an agent of another kit (`packages/agent-runtime/src/open-door`). Its id, never the key itself.
   */
  | { kind: 'agent'; id: string; calledBy?: string; key?: string }
  | { kind: 'workflow'; id: string }
  | { kind: 'schedule'; id: string }
  | { kind: 'system' }

/** Who has asked an agent that works as a helper. Without `calledBy`, a step of the workflow did. */
export interface AskedAsHelper {
  /** The agent that asked it. */
  calledBy?: string
  /** The agents above that one, when it is a helper too: from the nearest to the first. Left out: there is none. */
  askedBy?: readonly string[]
}
/** Every agent above a helper, from the nearest to the first. What it may do, each of them may do too, and what holds one of them holds it. */
export const callersOf = ({ calledBy, askedBy = [] }: AskedAsHelper): string[] => (calledBy === undefined ? [] : [calledBy, ...askedBy])
/** The same fields again, without those that say nothing. */
export const asHelper = ({ calledBy, askedBy = [] }: AskedAsHelper): AskedAsHelper => ({ ...(calledBy !== undefined && { calledBy }), ...(askedBy.length > 0 && { askedBy }) })
/** What the helpers of an agent bring with them. */
export const asHelperOf = (agentId: string, above: AskedAsHelper): AskedAsHelper & { calledBy: string } => ({ ...asHelper({ askedBy: callersOf(above) }), calledBy: agentId })

/** A read or an action of the package, by the id of its file. */
export interface ToolRef {
  kind: 'read' | 'action'
  id: string
}

/** What an observation is of: a read, or a program that an agent has written (SBX-3). */
export type SeenThrough = ToolRef | { kind: 'code'; id: string }

/** What an agent has used, as a person reads it. The others run inside of the agent, and nothing of them leaves the Runtime. */
export type UsedTool = ToolRef | { kind: 'rule' | 'helper' | 'skill' | 'memory' | 'code' | 'file' | 'write' | 'sheet'; id: string }

/** Something that went wrong, for a program (`code`) and for a person (`message`, without a secret and without personal data). */
export interface Problem {
  code: string
  message: string
  /** What a program can use to say it better, such as the limit and what is left of it. */
  details?: Json
}

/** How a run ended that is over only for a new one to go on with its work, such as with the release of today after a stop. Whoever waits for the work waits on (docs/agents/programs.md#when-the-work-goes-on-as-a-new-run). */
export const GOES_ON_AS_NEW = 'goes_on_as_new'
