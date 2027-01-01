/**
 * Whoever decides about the cloud runs and threads of an organisation holds its lock (`lockOrgHandoff`) until the decision is written. Many at once wait
 * for it in here, before they have a connection, and not at the database: a build that starts hundreds of threads in a few seconds would else hold
 * every connection of this program, and everybody waits who only wants to read a page (LST-4).
 *
 * The lock still decides, also between programs. This only says how many of one organisation stand in front of it.
 */
import { ApiError } from '../http/errors.ts'

/** One that decides, and one that has looked at everything that needs no lock when it is its turn. */
const AT_ONCE = 2
/** Most programs give up on a call after half a minute. The call that is refused came too early and can be sent again as it is. */
export const TURN_WAIT_MS = 20_000
const COME_AGAIN_SECONDS = 5

interface Queue { now: number; waiting: Array<() => void> }

export class OrgTurns {
  private readonly queues = new Map<string, Queue>()
  constructor(private readonly atOnce = AT_ONCE, private readonly waitMs = TURN_WAIT_MS) {}

  /** Organisations that decide something now. */
  get size(): number {
    return this.queues.size
  }

  /** `onRefused`: it waited for too long, and is refused. */
  async take<T>(orgId: string, decide: () => Promise<T>, onRefused?: () => void): Promise<T> {
    let queue = this.queues.get(orgId)
    if (!queue) this.queues.set(orgId, (queue = { now: 0, waiting: [] }))
    if (queue.now < this.atOnce) queue.now++
    else await this.wait(queue, onRefused)
    try {
      return await decide()
    } finally {
      const next = queue.waiting.shift()
      // the place goes straight to the next one
      if (next) next()
      else if (--queue.now === 0) this.queues.delete(orgId)
    }
  }

  private wait({ waiting }: Queue, onRefused?: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const turn = () => {
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(turn), 1)
        onRefused?.()
        reject(
          new ApiError('rate_limited', 'Very many threads of the organisation start at this moment. Send this one again in a few seconds.', {
            headers: { 'Retry-After': String(COME_AGAIN_SECONDS) }, details: { limitKey: 'cowork_threads.turns', retryAfterSeconds: COME_AGAIN_SECONDS },
          }),
        )
      }, this.waitMs)
      waiting.push(turn)
    })
  }
}

export const orgTurns = new OrgTurns()
