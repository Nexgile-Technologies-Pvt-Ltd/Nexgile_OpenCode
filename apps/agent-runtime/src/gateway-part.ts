/**
 * The gateway in the program: the only way to a business system, with its ledger, and the part that looks after calls whose
 * process stopped. It goes on with them at the start of the program and every minute.
 *
 * Several Runtimes decide about the same calls and limits, so they take the time from their database (#1459).
 */
import { SharedClock } from '@nexgile/agent-runtime/clock'
import type { Clock, ContentChecks, Observations, Stops } from '@nexgile/agent-runtime/contracts'
import { attemptEvents, Gateway, StoredFacts, WRITE_WITHIN_MS, type GatewayParts } from '@nexgile/agent-runtime/gateway'
import { PostgresLedger, sweepArea } from '@nexgile/agent-runtime/ledger'
import type { PostgresApprovals } from '@nexgile/agent-runtime/people'
import { createPolicyDecider } from '@nexgile/agent-runtime/policy'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import { getRecovery, listAreas, type Store } from '@nexgile/agent-runtime/store'
import { StoredRights } from '@nexgile/agent-runtime/teams'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

const SWEEP_EVERY_MS = 60_000

export interface GatewayInProgram {
  gateway: Gateway
  ledger: PostgresLedger
  part: Part
}

interface Base {
  settings: Pick<Settings, 'areas' | 'encryptionKeys'>
  store: Store
  releases: GatewayParts['packages']
  record: StoredRunRecord
  approvals: PostgresApprovals
  content: ContentChecks
  stops: Stops
  observations: Observations
  connectors: GatewayParts['connectors']
  aroundCalls?: GatewayParts['aroundCalls']
  personAccess: GatewayParts['personAccess']
  operators: GatewayParts['operators']
  log: Log
  clock: Clock
  /** The time that all Runtimes of this database share. Null: `clock` is it already. */
  sharedTime: (() => Promise<Date>) | null
}

export async function createGateway({ settings, store, releases, record, approvals, content, stops, observations, connectors, aroundCalls, personAccess, operators, log, clock: ownClock, sharedTime }: Base): Promise<GatewayInProgram> {
  const closing = new AbortController()
  const shared = sharedTime && new SharedClock({ clock: ownClock, timeOf: sharedTime, onChange: (aheadMs) => log.warn(aheadMs === 0 ? 'clock_is_right_again' : 'clock_differs_from_database', { seconds: Math.round(aheadMs / 1000) }) })
  const clock = shared ?? ownClock
  const measure = async () => await shared?.measure().catch((err: unknown) => log.warn('clock_not_compared', errorWords(err)))
  await measure()
  const facts = new StoredFacts(store, { isForTests: (areaId) => settings.areas.some(({ id, forTests }) => id === areaId && forTests) })
  const ledger = new PostgresLedger({ store, now: () => clock.now(), onChange: attemptEvents(record, store), keys: settings.encryptionKeys })
  const gateway = new Gateway({ packages: releases, policy: createPolicyDecider({ packages: releases }), facts, stops, observations, connectors, aroundCalls, personAccess, operators, content, approvals, ledger, record, rights: new StoredRights({ store, clock }), clock, log }, { closing: closing.signal })
  return { gateway, ledger, part: gatewayPart({ gateway, ledger, store, log, clock, ownClock, measure }, closing) }
}

interface Sweeping {
  gateway: Gateway
  ledger: PostgresLedger
  store: Store
  log: Log
  clock: Clock
  /** That of the machine: the deadline of a stop is a time of it. */
  ownClock: Clock
  measure: () => Promise<void>
}

function gatewayPart({ gateway, ledger, store, log, clock, ownClock, measure }: Sweeping, closing: AbortController): Part {
  const stopped = new AbortController()
  let loop = Promise.resolve()

  const sweep = async (): Promise<void> => {
    // also the closed areas: a call that left is looked after in each of them
    for (const { id } of await store.asAdministrator((tx) => listAreas(tx), 'ledger.areas')) {
      if (stopped.signal.aborted) return
      // what goes wrong in one area does not stop the others
      try {
        const isRestored = (await store.inArea(id, (tx) => getRecovery(tx), 'ledger.recovery')) !== null
        const done = await sweepArea(ledger, id, (attempt) => gateway.toolsOf(attempt), {
          clock,
          isRestored,
          signal: stopped.signal,
          answerWithinMs: WRITE_WITHIN_MS,
          onFailure: (attempt, err) => log.warn('action_not_looked_after', { area: id, attempt, ...errorWords(err) }),
        })
        if (Object.values(done).some((count) => count > 0)) log.info('actions_looked_after', { area: id, ...done })
        if (done.contradicted > 0) log.warn('an_action_ended_otherwise', { area: id, actions: done.contradicted })
      } catch (err) {
        log.warn('actions_not_looked_after', { area: id, ...errorWords(err) })
      }
    }
  }

  const run = async (): Promise<void> => {
    while (!stopped.signal.aborted) {
      await sweep().catch((err: unknown) => log.warn('actions_not_looked_after', errorWords(err)))
      await clock.waitUntil(new Date(clock.now().getTime() + SWEEP_EVERY_MS), stopped.signal).catch(() => {})
      if (!stopped.signal.aborted) await measure()
    }
  }

  return {
    name: 'gateway',
    async start() {
      loop = run()
    },
    async stop(deadline) {
      stopped.abort()
      // steps that are at work may still need it, and a call that is out gets its answer
      const over = new AbortController()
      await Promise.race([Promise.all([loop, gateway.idle()]), ownClock.waitUntil(deadline, over.signal).catch(() => {})])
      over.abort()
      closing.abort(new Error('the program ends'))
    },
  }
}
