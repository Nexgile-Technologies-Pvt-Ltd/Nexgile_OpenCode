/** What the routes and the parts of the program share. */
import type { Clock, ContentChecks } from '@nexgile/agent-runtime/contracts'
import type { PostgresEngine } from '@nexgile/agent-runtime/engine'
import type { PostgresApprovals, PostgresQuestions } from '@nexgile/agent-runtime/people'
import type { CheckOptions, StoredRunRecord } from '@nexgile/agent-runtime/record'
import type { Store } from '@nexgile/agent-runtime/store'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'
import type { SessionChecks } from './sign-in/checks.ts'
import type { SignInService } from './sign-in/service.ts'

export interface Runtime {
  readonly settings: Settings
  readonly store: Store
  readonly record: StoredRunRecord
  /** What checking the record needs: the public keys, and the copies of the signed lists in the other place. */
  readonly recordCheck: CheckOptions
  /** Open once its part has started. */
  readonly engine: PostgresEngine
  /** What a run asks people for, and what they decide and answer. */
  readonly approvals: PostgresApprovals
  readonly questions: PostgresQuestions
  /** Looks at every text before it goes on, with the rules of its area. */
  readonly content: ContentChecks
  /** The company's sign-in service, and the part that asks it again about people who are signed in. */
  readonly signIn: { readonly service: SignInService; readonly checks: SessionChecks }
  readonly clock: Clock
  readonly log: Log
  readonly version: string
  /** The parts that work by themselves, in the order in which they start. */
  readonly parts: readonly Part[]
  /** True from the moment the program was told to stop. */
  stopping: boolean
}
