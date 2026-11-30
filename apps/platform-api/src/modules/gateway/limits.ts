/**
 * The gateway's message limits (PLT-08 step 6), as token buckets:
 * - per connection: GATEWAY_MESSAGES_PER_SECOND messages (burst four times as many: 50/s, burst 200 by default) and
 *   GATEWAY_BYTES_PER_SECOND bytes (burst the larger of one second's worth and one largest message, so a message of
 *   GATEWAY_MAX_MESSAGE_BYTES can always pass once);
 * - per person across their connections on this instance: 200 messages per second (burst 800).
 * Over a limit the connection gets a final `error` envelope (`RATE_LIMITED`, `data.retryAfterSeconds`) and close 4105.
 * Only what the browser sends is limited; the runner's messages are bounded by the outbound queue instead.
 */

export const BURST_FACTOR = 4
export const USER_MESSAGES_PER_SECOND = 200

export class TokenBucket {
  private tokens: number
  private at: number

  constructor(
    readonly capacity: number,
    readonly perSecond: number,
    now: number,
  ) {
    this.tokens = capacity
    this.at = now
  }

  /** Take `n` tokens; when there are not enough, nothing is taken and `retryAfterSeconds` says when there will be. */
  take(n: number, now: number): { ok: true } | { ok: false; retryAfterSeconds: number } {
    if (now > this.at) {
      this.tokens = Math.min(this.capacity, this.tokens + ((now - this.at) / 1000) * this.perSecond)
      this.at = now
    }
    if (n <= this.tokens) {
      this.tokens -= n
      return { ok: true }
    }
    const missing = Math.min(n, this.capacity) - this.tokens
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(missing / this.perSecond)) }
  }
}

export interface MessageLimitsConfig {
  messagesPerSecond: number
  bytesPerSecond: number
  maxMessageBytes: number
  userMessagesPerSecond?: number
}

/** The per-person buckets of one gateway instance; a bucket goes with the person's last connection. */
export class UserBuckets {
  private readonly buckets = new Map<string, { bucket: TokenBucket; connections: number }>()

  constructor(
    private readonly perSecond: number = USER_MESSAGES_PER_SECOND,
    private readonly now: () => number = Date.now,
  ) {}

  acquire(userId: string): TokenBucket {
    let entry = this.buckets.get(userId)
    if (!entry) {
      entry = { bucket: new TokenBucket(this.perSecond * BURST_FACTOR, this.perSecond, this.now()), connections: 0 }
      this.buckets.set(userId, entry)
    }
    entry.connections++
    return entry.bucket
  }

  release(userId: string): void {
    const entry = this.buckets.get(userId)
    if (!entry) return
    if (--entry.connections <= 0) this.buckets.delete(userId)
  }

  get size(): number {
    return this.buckets.size
  }
}

export type LimitVerdict = { ok: true } | { ok: false; limit: 'messages' | 'bytes' | 'user_messages'; retryAfterSeconds: number }

/** The limits of one connection: its own message and byte buckets, and its person's bucket. */
export class ConnectionLimits {
  private readonly messages: TokenBucket
  private readonly bytes: TokenBucket

  constructor(
    config: MessageLimitsConfig,
    private readonly user: TokenBucket,
    private readonly now: () => number = Date.now,
  ) {
    const at = now()
    this.messages = new TokenBucket(config.messagesPerSecond * BURST_FACTOR, config.messagesPerSecond, at)
    this.bytes = new TokenBucket(Math.max(config.bytesPerSecond, config.maxMessageBytes), config.bytesPerSecond, at)
  }

  /** One message of `size` bytes from the browser. */
  admit(size: number): LimitVerdict {
    const at = this.now()
    const m = this.messages.take(1, at)
    if (!m.ok) return { ok: false, limit: 'messages', retryAfterSeconds: m.retryAfterSeconds }
    const b = this.bytes.take(size, at)
    if (!b.ok) return { ok: false, limit: 'bytes', retryAfterSeconds: b.retryAfterSeconds }
    const u = this.user.take(1, at)
    if (!u.ok) return { ok: false, limit: 'user_messages', retryAfterSeconds: u.retryAfterSeconds }
    return { ok: true }
  }
}

/** The final envelope before close 4105. */
export function rateLimitedEnvelope(retryAfterSeconds: number): string {
  return JSON.stringify({
    id: crypto.randomUUID(),
    type: 'error',
    error: { code: 'RATE_LIMITED', message: `Too many messages; reconnect after ${retryAfterSeconds} s.`, data: { retryAfterSeconds } },
  })
}
