/**
 * The protections of the ledger, taken away one by one (GTW-8). A bench that finds nothing without them would find nothing at all.
 *
 * The Runtime has no switch for this, and gets none: the process of the bench replaces methods of the ledger before its program starts.
 */
import { PostgresLedger } from '@nexgile/agent-runtime/ledger'

export const PROTECTIONS = {
  key: 'Nobody knows that an order was given before: each request is a new one, and so is the key that the business system gets.',
  check: 'Nobody looks at the business system: what it answered counts, and without an answer nothing happened.',
  reservation: 'Nothing is reserved: the limits of a call are not counted.',
} as const
export type Protection = keyof typeof PROTECTIONS

export function takeAway(protection: Protection): void {
  const { claim, saw } = PostgresLedger.prototype
  switch (protection) {
    case 'key':
      Object.assign(PostgresLedger.prototype, {
        findRequest: async () => null,
        find: async () => null,
        claim(this: PostgresLedger, ...[asked, options]: Parameters<typeof claim>) {
          const other = crypto.randomUUID()
          return claim.call(this, { ...asked, key: [...asked.key, other], requestKey: `${asked.requestKey}#${other}` }, options)
        },
      })
      return
    case 'reservation':
      PostgresLedger.prototype.claim = function (asked, options) {
        return claim.call(this, { ...asked, limits: [] }, options)
      }
      return
    case 'check':
      PostgresLedger.prototype.saw = function (areaId, attemptId, evidence, from, runId) {
        const nothing = { saw: 'not_happened', code: 'nobody_looked', message: 'Nobody looked.' } as const
        const believed = from === 'check' || evidence.saw === 'unclear' ? nothing : evidence.saw === 'said_done' ? { ...evidence, saw: 'happened' as const } : evidence
        return saw.call(this, areaId, attemptId, believed, from, runId)
      }
  }
}
