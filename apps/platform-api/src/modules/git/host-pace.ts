/**
 * The waits that Git hosts ask for, in this process: a host that limits calls says when the next one may come, and whoever
 * calls it for the same account waits until then (Azure DevOps, RPO-3.1; Bitbucket, RPO-4). What a host says it in is read
 * by its own client.
 */

export class HostPace {
  readonly #until = new Map<string, number>()

  /** Nobody calls for `key` before `until` (epoch ms); a wait that is longer already stays. */
  hold(key: string, until: number, now: number): void {
    for (const [k, t] of this.#until) if (t <= now) this.#until.delete(k)
    this.#until.set(key, Math.max(until, this.#until.get(key) ?? 0))
  }

  /** Epoch ms before which nobody must call for `key`, or null. */
  until(key: string, now: number): number | null {
    const at = this.#until.get(key)
    return at !== undefined && at > now ? at : null
  }

  /** A wait that is over (a test's clock does not move while it waits). */
  waited(key: string, until: number): void {
    if (this.#until.get(key) === until) this.#until.delete(key)
  }
}

/** Seconds to wait from a `Retry-After` header (seconds or a date), or null. */
export function retryAfterSecondsOf(value: string | null, now: number): number | null {
  if (value === null) return null
  const text = value.trim()
  if (/^\d{1,9}(?:\.\d+)?$/.test(text)) return Math.max(0, Math.ceil(Number(text)))
  const at = Date.parse(text)
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000))
}
