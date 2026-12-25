/**
 * The gateway in the program: the only way to a business system, with its ledger, and the part that looks after calls whose
 * process stopped. It goes on with them at the start of the program and every minute.
 */
import type { Clock, ContentChecks, Stops } from '@nexgile/agent-runtime/contracts'
import { attemptEvents, Gateway, StoredFacts, WRITE_WITHIN_MS, type GatewayParts } from '@nexgile/agent-runtime/gateway'
import { PostgresLedger, sweepArea } from '@nexgile/agent-runtime/ledger'
import type { PostgresApprovals } from '@nexgile/agent-runtime/people'
import { createPolicyDecider } from '@nexgile/agent-runtime/policy'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import { listAreas, type Store } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

const SWEEP_EVERY_MS = 60_000

/** What the gateway asks that other parts of the program bring. */
export type OtherParts = Pick<GatewayParts, 'observations'>

const missing = (what: string) => (): Promise<never> => Promise.reject(new Error(`the Runtime has no ${what} yet`))
/** Replaced by the real one when it is built: the observations (KDL-4). Until then no read is allowed, because no answer is a no. */
export const NOT_BUILT: OtherParts = {
  observations: { keep: missing('observations'), compare: missing('observations') },
}

export interface GatewayInProgram {
  gateway: Gateway
  ledger: PostgresLedger
  part: Part
}

interface Base {
  settings: Pick<Settings, 'areas'>
  store: Store
  releases: GatewayParts['packages']
  record: StoredRunRecord
  approvals: PostgresApprovals
  content: ContentChecks
  stops: Stops
  connectors: GatewayParts['connectors']
  personAccess: GatewayParts['personAccess']
  log: Log
  clock: Clock
}

export function createGateway({ settings, store, releases, record, approvals, content, stops, connectors, personAccess, log, clock }: Base, others: OtherParts = NOT_BUILT): GatewayInProgram {
  const closing = new AbortController()
  const facts = new StoredFacts(store, { isForTests: (areaId) => settings.areas.some(({ id, forTests }) => id === areaId && forTests) })
  const ledger = new PostgresLedger({ store, now: () => clock.now(), onChange: attemptEvents(record, store) })
  const gateway = new Gateway({ ...others, packages: releases, policy: createPolicyDecider({ packages: releases }), facts, stops, connectors, personAccess, content, approvals, ledger, record, clock, log }, { closing: closing.signal })
  return { gateway, ledger, part: gatewayPart({ gateway, ledger, store, log, clock }, closing) }
}

function gatewayPart({ gateway, ledger, store, log, clock }: { gateway: Gateway; ledger: PostgresLedger; store: Store; log: Log; clock: Clock }, closing: AbortController): Part {
  const stopped = new AbortController()
  let loop = Promise.resolve()

  const sweep = async (): Promise<void> => {
    // also the closed areas: a call that left is looked after in each of them
    for (const { id } of await store.asAdministrator((tx) => listAreas(tx), 'ledger.areas')) {
      if (stopped.signal.aborted) return
      // what goes wrong in one area does not stop the others
      try {
        const done = await sweepArea(ledger, id, (attempt) => gateway.toolsOf(attempt), {
          clock,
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
      await Promise.race([Promise.all([loop, gateway.idle()]), clock.waitUntil(deadline, over.signal).catch(() => {})])
      over.abort()
      closing.abort(new Error('the program ends'))
    },
  }
}
