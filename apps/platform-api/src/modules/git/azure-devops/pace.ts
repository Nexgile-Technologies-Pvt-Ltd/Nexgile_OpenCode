/**
 * RPO-3.1 (#970): the waits that Azure DevOps asks of an identity, for whoever calls it: `AzureDevOpsApi` (api.ts) and the
 * sessions of a connection to its Boards (`knowledge/connections/session.ts`). It is a file of its own because those
 * sessions are also what the sign-in here is built on.
 */
import type { SafeResponse } from '../../../http/safe-fetch.ts'
import { HostPace, retryAfterSecondsOf } from '../host-pace.ts'

/** When less than this share of the limit is left, calls are spread out. */
const LOW_SHARE = 0.1
const SPREAD_MAX_MS = 5_000
/** The wait when an answer refuses a call without saying for how long. */
export const DEFAULT_WAIT_SECONDS = 30
const WAIT_MAX_SECONDS = 3_600

/** The waits that identities were asked for, in this process. */
export class AzurePace extends HostPace {
  /** Reads the limits of an answer, whatever its status. */
  note(key: string, res: Pick<SafeResponse, 'status' | 'headers'>, now: number): void {
    const asked = retryAfterSecondsOf(res.headers.get('retry-after'), now)
    const refused = res.status === 429 || res.status === 503
    if (asked !== null || refused) return this.hold(key, now + Math.min(asked ?? DEFAULT_WAIT_SECONDS, WAIT_MAX_SECONDS) * 1000, now)
    const number = (name: string) => {
      const value = res.headers.get(name)
      return value !== null && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : null
    }
    const remaining = number('x-ratelimit-remaining')
    const limit = number('x-ratelimit-limit')
    const reset = number('x-ratelimit-reset')
    if (remaining === null || reset === null) return
    const left = Math.min(reset * 1000 - now, WAIT_MAX_SECONDS * 1000)
    if (left <= 0) return
    if (remaining === 0) this.hold(key, now + left, now)
    else if (limit !== null && remaining < limit * LOW_SHARE) this.hold(key, now + Math.min(left / remaining, SPREAD_MAX_MS), now)
  }
}
