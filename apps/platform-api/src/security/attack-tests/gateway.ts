/**
 * The gateway of one run (SCN-6, point 3): it lets only the agreed addresses through, counts the pace, and closes within a second when **Stop now** is pressed.
 * It is the one place a run's requests pass, so every request is written down here with its time and purpose (store.addRequest). The addresses it allows are a copy
 * taken when the run began, so a change to the agreement never widens a run.
 *
 * For a run that works inside a container the same addresses are fed to the network gateway in front of its machine (apps/cloud-runner/src/egress-gateway.ts, through
 * the dynamic allow-list); this object holds the same line in the platform and is what the deterministic checks and tests drive.
 */
import { classifyResolved } from './proof.ts'
import type { TargetReach } from './env.ts'

export type RefusedReason = 'stopped' | 'not_in_agreement' | 'cloud_metadata' | 'internal_address' | 'rate_limited' | 'resolve_failed' | 'harmful_action'

export interface Admission {
  allowed: boolean
  refused: RefusedReason | null
}

const LEAST_GAP_MS = 500
const MOST_GAP_MS = 30_000

export class AttackGateway {
  private readonly allowed: ReadonlySet<string>
  private readonly ratePerSecond: number
  private readonly recent: number[] = []
  private closed = false
  /** How long the next request waits after the one before it, beyond the agreed pace: the target was slow. */
  private gapMs = 0
  private notBefore = 0

  constructor(allowedAddresses: readonly string[], ratePerSecond: number) {
    this.allowed = new Set(allowedAddresses.map((a) => a.trim().toLowerCase()))
    this.ratePerSecond = Math.max(1, ratePerSecond)
  }

  /** **Stop now**: nothing more passes from the next request on. */
  close(): void {
    this.closed = true
  }

  get isClosed(): boolean {
    return this.closed
  }

  /** Whether the pace has room right now (a sliding one-second window), without recording a request. */
  hasPaceRoom(now: number): boolean {
    this.trim(now)
    return this.recent.length < this.ratePerSecond
  }

  /** The target is under strain: twice the distance to the next request, or what it asks for itself (`Retry-After`), up to `MOST_GAP_MS`. */
  slower(askedMs = 0): void {
    this.gapMs = Math.min(MOST_GAP_MS, Math.max(LEAST_GAP_MS, this.gapMs * 2, askedMs))
  }

  /** It answered in good time: half the distance, until the agreed pace holds again. */
  faster(): void {
    this.gapMs = this.gapMs / 2 < LEAST_GAP_MS ? 0 : this.gapMs / 2
  }

  /** How long until a request may go out: never faster than agreed, and slower while the target is. */
  waitMs(now: number): number {
    const last = this.recent.at(-1) ?? this.notBefore
    const gap = this.gapMs === 0 ? 0 : last + this.gapMs - now
    return Math.max(0, gap, this.hasPaceRoom(now) ? 0 : this.recent[0]! + 1_000 - now)
  }

  private trim(now: number): void {
    while (this.recent.length > 0 && this.recent[0]! <= now - 1000) this.notBefore = this.recent.shift()!
  }

  /**
   * Whether a request to `host` may go out now. The host must be one the agreement named and must not resolve to a cloud's metadata service or an inner address;
   * the pace must have room. A request that is allowed counts against the pace.
   */
  async admit(host: string, reach: Pick<TargetReach, 'resolve'>, now: number): Promise<Admission> {
    if (this.closed) return { allowed: false, refused: 'stopped' }
    const name = host.trim().toLowerCase()
    if (!this.allowed.has(name)) return { allowed: false, refused: 'not_in_agreement' }
    let resolved: readonly string[]
    try {
      resolved = await reach.resolve(name)
    } catch {
      return { allowed: false, refused: 'resolve_failed' }
    }
    if (resolved.length === 0) return { allowed: false, refused: 'resolve_failed' }
    const bad = classifyResolved(resolved)
    if (bad) return { allowed: false, refused: bad }
    this.trim(now)
    if (this.recent.length >= this.ratePerSecond) return { allowed: false, refused: 'rate_limited' }
    this.recent.push(now)
    return { allowed: true, refused: null }
  }
}
