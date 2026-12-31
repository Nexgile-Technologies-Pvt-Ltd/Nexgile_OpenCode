/** What the command needs of a check of a database, an index, a model or a service that looks at texts, whichever it is (RDY-4). */
import type { Proof, ProofOptions, TriedWith } from '../../../packages/agent-runtime/src/proof/index.ts'
import type { Fetch } from '../../../packages/agent-runtime/src/http/index.ts'
import type { Terminal } from '../terminal.ts'

export interface Asked {
  /** Such as `postgresql`. */
  system: string
  terminal: Terminal
  fetch: Fetch
  options: Options
}
/** What stands behind the name of the system. */
export interface Options {
  settings?: string
  setup?: string
  schema?: string
  reader?: string
  numbers?: string
  found: string[]
  passes: string[]
  'reads-only': boolean
  'clean-up': boolean
}

export interface Prepared {
  system: string
  title: string
  with: TriedWith
  /** Where it is, for the question whether that is right, and for whoever takes away later what is left. It holds no secret. */
  place: { id: string; name: string }
  /** What the check does there that somebody has to know before, one line each. */
  says: string[]
  /** It makes something there, so somebody types the name of the place. */
  makes: boolean
  begin(options: ProofOptions): Proof
  /** Takes away what an earlier check has left here, and gives the names that stay. Absent: such a check leaves nothing. */
  clear?(names: readonly string[], signal: AbortSignal): Promise<string[]>
  close(): Promise<void>
}
