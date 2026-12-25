/** What the routes and the parts of the program share. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { PostgresEngine } from '@nexgile/agent-runtime/engine'
import type { Store } from '@nexgile/agent-runtime/store'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

export interface Runtime {
  readonly settings: Settings
  readonly store: Store
  /** Open once its part has started. */
  readonly engine: PostgresEngine
  readonly clock: Clock
  readonly log: Log
  readonly version: string
  /** The parts that work by themselves, in the order in which they start. */
  readonly parts: readonly Part[]
  /** True from the moment the program was told to stop. */
  stopping: boolean
}
