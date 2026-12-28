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

/** A read or an action of the package, by the id of its file. */
export interface ToolRef {
  kind: 'read' | 'action'
  id: string
}

/** What an observation is of: a read, or a program that an agent has written (SBX-3). */
export type SeenThrough = ToolRef | { kind: 'code'; id: string }

/** What an agent has used, as a person reads it. The others run inside of the agent, and nothing of them leaves the Runtime. */
export type UsedTool = ToolRef | { kind: 'rule' | 'helper' | 'skill' | 'memory' | 'code' | 'file' | 'write'; id: string }

/** Something that went wrong, for a program (`code`) and for a person (`message`, without a secret and without personal data). */
export interface Problem {
  code: string
  message: string
  /** What a program can use to say it better, such as the limit and what is left of it. */
  details?: Json
}
