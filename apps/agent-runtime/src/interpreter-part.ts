/**
 * Connects the interpreter of workflows with the other parts of the program. It has to happen before the engine opens, because that lets
 * open runs go on at once.
 *
 * What another issue of the plan builds is in `NOT_YET`. A run that needs it fails, and says so.
 */
import { agentRequests } from '@nexgile/agent-runtime/agent-step'
import type { ActionGateway, Approvals, Clock, ContentChecks, ModelClient, Questions, Stops } from '@nexgile/agent-runtime/contracts'
import type { PostgresEngine } from '@nexgile/agent-runtime/engine'
import { cancelRun, CannotRun, registerInterpreter, type CancelRequest, type Functions, type InterpreterServices, type Releases } from '@nexgile/agent-runtime/interpreter'
import { dollarsFor, type ModelSettings } from '@nexgile/agent-runtime/models'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import { StoredEventWaits, StoredInnerRuns, StoredJournal } from '@nexgile/agent-runtime/runs'
import type { Store } from '@nexgile/agent-runtime/store'

export interface InterpreterBase {
  settings: { models: ModelSettings }
  store: Store
  record: StoredRunRecord
  engine: PostgresEngine
  approvals: Approvals
  questions: Questions
  content: ContentChecks
  models: ModelClient
  stops: Stops
  clock: Clock
}

const missing = (what: string): CannotRun => new CannotRun(`This version of the Runtime cannot ${what} yet.`)

const NOT_YET = {
  /** RTM-6 (#1372) */
  releases: { open: () => Promise.reject(missing('open an installed release')) } satisfies Releases,
  /** GTW-1 (#1378) */
  gateway: { act: () => Promise.resolve({ kind: 'refused', code: 'not_connected', message: 'This version of the Runtime has no way to a business system yet.' }) } satisfies ActionGateway,
  /** ADK-4 (#1418) */
  functions: { call: () => Promise.resolve({ kind: 'failed', code: 'not_connected', message: 'This version of the Runtime cannot call a function of the customer yet.', again: false }) } satisfies Functions,
}

/** What the rest of the program needs from the runs of workflows. */
export interface Workflows {
  /** Brings an event from outside to the steps that wait for it. */
  readonly events: StoredEventWaits
  /** Ends an open run with everything that belongs to it. False: it was over before. */
  cancel(request: CancelRequest): Promise<boolean>
}

export function connectInterpreter(base: InterpreterBase): Workflows {
  const { store, record, engine, approvals, clock } = base
  const journal = new StoredJournal({ store, record, clock })
  const events = new StoredEventWaits({ store, engine, clock })
  const runs = new StoredInnerRuns({ store, clock, journal, releases: NOT_YET.releases, engine, approvals })
  const services: InterpreterServices = { ...NOT_YET, ...base, agents: agentRequests({ dollarsFor: dollarsFor(base.settings.models) }), journal, events, runs }
  registerInterpreter(engine, services)
  return { events, cancel: (request) => cancelRun({ engine, journal, approvals, runs }, request) }
}
