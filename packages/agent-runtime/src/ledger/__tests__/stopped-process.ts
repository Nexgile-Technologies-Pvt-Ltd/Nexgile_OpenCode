/**
 * A process that books one refund and is killed on the way, at the point that `STOP_AT` names. Not a test: the tests in
 * `crash.integration.ts` start it. Nothing is cleaned up, as when a machine loses its power.
 */
import type { Claim, Clock } from '../../contracts/index.ts'
import { FolderObjects, openStore, type AreaTx, type Store } from '../../store/index.ts'
import { PostgresLedger } from '../ledger.ts'
import { carryOut } from '../resolve.ts'
import type { LedgerAttempt } from '../types.ts'
import { ledgerlyTools } from './ledgerly.ts'

/** In the order in which a call passes them. `in_…` is before the transaction ends, `after_…` is behind it. */
export const STOPS = ['in_claim', 'after_claim', 'in_send', 'after_send', 'during_call', 'after_call', 'in_settle', 'after_settle'] as const
export type Stop = (typeof STOPS)[number]

export interface Order {
  databaseUrl: string
  folder: string
  ledgerlyUrl: string
  claim: Claim
  now: number
  /** How much faster than real its clock runs, so that nobody waits five minutes for a late answer. */
  speed: number
  stopAt: Stop | null
}

/** `in_send` is before the commit of `ledger.send`, and so on. */
const TRANSACTIONS: Record<string, string> = { 'ledger.claim': 'claim', 'ledger.send': 'send', 'ledger.saw': 'settle' }

if (import.meta.main) {
  const order = JSON.parse(await Bun.stdin.text()) as Order
  const stopHere = (point: Stop): void => {
    if (order.stopAt === point) process.kill(process.pid, 'SIGKILL')
  }
  const real = await openStore({ url: order.databaseUrl, objects: new FolderObjects(order.folder), allowOwner: true })
  const store: Store = Object.assign(Object.create(Object.getPrototypeOf(real) as object) as Store, real, {
    async inArea<T>(area: string, work: (tx: AreaTx) => Promise<T>, name?: string): Promise<T> {
      const which = TRANSACTIONS[name ?? '']
      const result = await real.inArea(area, async (tx) => {
        const value = await work(tx)
        if (which) stopHere(`in_${which}` as Stop)
        return value
      }, name)
      if (which) stopHere(`after_${which}` as Stop)
      return result
    },
  })
  const started = performance.now()
  const clock: Clock = { now: () => new Date(order.now + (performance.now() - started) * order.speed), waitUntil: (time) => Bun.sleep(Math.max(0, (time.getTime() - clock.now().getTime()) / order.speed)) }
  const ledger = new PostgresLedger({ store, now: clock.now })
  const tools = ledgerlyTools(order.ledgerlyUrl)
  const claimed = await ledger.claim(order.claim)
  if (!('attempt' in claimed)) throw new Error(claimed.kind)
  const attempt = await carryOut(
    ledger,
    claimed.attempt as LedgerAttempt,
    {
      ...tools,
      async call(a, signal) {
        const answer = tools.call(a, signal)
        if (order.stopAt === 'during_call') {
          // the system got it (the test slows its answer down), and nobody hears what it says
          await Bun.sleep(150)
          stopHere('during_call')
        }
        const seen = await answer
        stopHere('after_call')
        return seen
      },
    },
    { clock, signal: new AbortController().signal, answerWithinMs: 30_000 },
  )
  console.log(JSON.stringify({ kind: claimed.kind, state: attempt.state }))
  await real.close()
}
