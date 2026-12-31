/** What a check of a database asks for: reads that go the same way as those of an agent, and what the account is. */
import type { JsonObject, ToolOutcome } from '../../contracts/index.ts'
import type { AccountReport } from '../../connectors/sql/index.ts'
import type { SystemName } from '../../connectors/sql/settings.ts'

export interface DatabaseDoor {
  system: SystemName
  title: string
  /** The zone of the connection for times without one. */
  zone: string
  /** So long a caller waits more for a warehouse that sleeps. */
  wakesFor?: number
  account(signal: AbortSignal): Promise<{ ok: true; report: AccountReport } | { ok: false; code: string; message: string }>
  read(asked: DatabaseRead, signal: AbortSignal): Promise<ToolOutcome>
}

export interface DatabaseRead {
  /** As a package has it, or the tree of a question. */
  operation: JsonObject
  input?: JsonObject
  /** The address of the person in whose name it is read. */
  forPerson?: string
  timeoutMs?: number
}

/** The database does not take a statement of the check. */
export class NotMade extends Error {
  override readonly name = 'NotMade'
  constructor(readonly code: string, /** Which one, counted from 1. */ readonly at: number, readonly statement: string, message: string) {
    super(message)
  }
}
