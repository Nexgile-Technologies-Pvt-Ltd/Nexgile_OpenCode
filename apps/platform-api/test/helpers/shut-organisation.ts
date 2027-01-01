/**
 * What answers without a sign-in is shut while its organisation is: suspended by an operator (OPS-13), without its own key (CTL-9), or deleted
 * (OPS-07). Each one in turn, and open again after it.
 */
import type { SQL } from 'bun'

const STATES = [
  ['suspended', { suspended_at: new Date(0), suspended_reason: 'a test', suspended_by: 'test' }, { suspended_at: null, suspended_reason: null, suspended_by: null }],
  ['without its own key', { key_locked_at: new Date(0) }, { key_locked_at: null }],
  ['deleted', { deleted_at: new Date(0) }, { deleted_at: null }],
] as const

export async function whileShut(admin: SQL, orgId: string, then: (state: string) => Promise<void>): Promise<void> {
  for (const [state, shut, open] of STATES) {
    await admin`update organizations set ${admin(shut)} where id = ${orgId}`
    try {
      await then(state)
    } finally {
      await admin`update organizations set ${admin(open)} where id = ${orgId}`
    }
  }
}
