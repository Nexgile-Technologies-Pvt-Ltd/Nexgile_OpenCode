/**
 * Following a thread without asking again and again (DOR-2): a call with `waitFor=change` is answered at the next change.
 *
 * Every change of a thread sends a notification of the database when it is committed (`FOLLOW_CHANNEL`, the thread's id). Each program listens
 * on one connection, from the first call that waits, whatever the number of calls: one that waits holds no connection and no transaction. A
 * notification is a hint: the thread is read again, with the rights that the caller has then. When the listening connection was
 * replaced all of them look again, and at the end of its time each looks once more, so a lost one costs time and nothing else.
 * `channel`: the same for something else than threads, such as the shared chats (SHW-4).
 */
import type { Db } from '@nexgile/db'
import type { Logger } from '../../../observability/logger.ts'
import { ApiError } from '../../../http/errors.ts'
import { onThreadChange } from '../service.ts'

export const FOLLOW_CHANNEL = 'cowork_threads'
/** Calls that wait at the same time, of one caller and of one program. */
export const WAITING_PER_CALLER = 200
export const WAITING_PER_PROGRAM = 5_000
/** How soon calls that wait notice that the program ends. */
const DRAIN_LOOK_MS = 1_000

/** Tells the followers of each change, in its transaction. */
export const tellFollowers = (): (() => void) =>
  onThreadChange('cowork.follow', async (tx, { after }) => {
    await tx.named('cowork.threads.tell_followers')`select pg_notify(${FOLLOW_CHANNEL}, ${after.id})`
  })

interface Waiting {
  /** Something happened since it looked last. */
  isRung: boolean
  ring(): void
}

export interface Follower {
  /** Ends at the next change, at once when there was one since the last look. False: the time is over, the caller hung up, or the program ends. */
  next(ms: number, signal: AbortSignal): Promise<boolean>
  leave(): void
}

export class ThreadFollowers {
  private readonly waiting = new Map<string, Set<Waiting>>()
  private readonly perCaller = new Map<string, number>()
  private total = 0
  private listening: Promise<{ unlisten(): Promise<void> }> | null = null
  private look: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: { db: Pick<Db, 'listen'>; logger: Pick<Logger, 'warn'>; isDraining(): boolean; channel?: string }) {}

  get count(): number {
    return this.total
  }

  private ringAll(): void {
    for (const those of this.waiting.values()) for (const one of those) one.ring()
  }

  private async listen(): Promise<void> {
    this.listening ??= this.deps.db.listen(this.deps.channel ?? FOLLOW_CHANNEL, (id) => this.waiting.get(id)?.forEach((one) => one.ring()), { onListen: () => this.ringAll() })
    try {
      await this.listening
    } catch (err) {
      // without it a call waits until its time is over and reads the thread then; the next one tries again
      this.listening = null
      this.deps.logger.warn('Changes of threads are not heard', { event: 'cowork_threads.follow_not_heard', channel: this.deps.channel ?? FOLLOW_CHANNEL, err })
    }
  }

  /** `caller`: whose calls are counted together. Join before the thread is read, so that no change falls between the two. */
  async join(caller: string, threadId: string): Promise<Follower> {
    const mine = this.perCaller.get(caller) ?? 0
    if (mine >= WAITING_PER_CALLER || this.total >= WAITING_PER_PROGRAM) {
      throw new ApiError('rate_limited', `At most ${WAITING_PER_CALLER} calls of one caller wait for a change at the same time.`, { headers: { 'Retry-After': '5' }, details: { limitKey: 'cowork_threads.waiting_calls', limit: WAITING_PER_CALLER, retryAfterSeconds: 5 } })
    }
    const { waiting, perCaller } = this
    let wake: (() => void) | null = null
    const one: Waiting = {
      isRung: false,
      ring() {
        one.isRung = true
        wake?.()
      },
    }
    const those = waiting.get(threadId) ?? new Set<Waiting>()
    waiting.set(threadId, those.add(one))
    perCaller.set(caller, mine + 1)
    this.total += 1
    this.look ??= setInterval(() => this.deps.isDraining() && this.ringAll(), DRAIN_LOOK_MS)
    this.look.unref()
    let isHere = true
    const leave = () => {
      if (!isHere) return
      isHere = false
      those.delete(one)
      if (those.size === 0 && waiting.get(threadId) === those) waiting.delete(threadId)
      const left = (perCaller.get(caller) ?? 1) - 1
      if (left > 0) perCaller.set(caller, left)
      else perCaller.delete(caller)
      this.total -= 1
      if (this.total === 0 && this.look) {
        clearInterval(this.look)
        this.look = null
      }
    }
    try {
      await this.listen()
    } catch (err) {
      leave()
      throw err
    }
    return {
      leave,
      next: async (ms, signal) => {
        if (!one.isRung && ms > 0 && !signal.aborted && !this.deps.isDraining()) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, ms)
            wake = () => {
              clearTimeout(timer)
              resolve()
            }
            signal.addEventListener('abort', wake, { once: true })
          })
          if (wake) signal.removeEventListener('abort', wake)
          wake = null
        }
        const isRung = one.isRung && !signal.aborted && !this.deps.isDraining()
        one.isRung = false
        return isRung
      },
    }
  }

  async close(): Promise<void> {
    this.ringAll()
    const { listening } = this
    this.listening = null
    await (await listening?.catch(() => null))?.unlisten()
  }
}
