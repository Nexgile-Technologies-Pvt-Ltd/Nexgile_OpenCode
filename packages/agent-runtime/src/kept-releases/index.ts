/**
 * The packages of releases that the program has in its memory. It runs for weeks, and a package whose table of prices comes anew every night is a new release every night.
 * Whoever only counts them keeps a hundred of them in the end, and each may have 20 MB.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Clock } from '../contracts/index.ts'
import { systemClock } from '../clock/index.ts'

const MOST = 100
/** So much may stay of what nobody has asked for lately. What runs use now stays in any case: to read a large one again takes seconds. */
const MOST_BYTES = 64 * 1024 * 1024
const LATELY_MS = 10 * 60_000

const weights = new WeakMap<AgentPackage, number>()

/** `bytes`: of its files. A package holds their texts as they are. */
export function weighs(pkg: AgentPackage, bytes: number): AgentPackage {
  weights.set(pkg, bytes)
  return pkg
}
export const weightOf = (pkg: AgentPackage): number => weights.get(pkg) ?? 0

interface Kept<T> {
  made: Promise<T>
  /** 0 while it is being made. */
  bytes: number
  askedAt: number
}

export interface KeptReleasesOptions<Value> {
  weigh: (value: Value) => number
  clock?: Pick<Clock, 'now'>
  /** So many at most, however small they are. */
  most?: number
  /** For a value that holds something which nobody takes back by itself. */
  gone?: (value: Value) => void
}

/** By name, the one that was used last longest. */
export class KeptReleases<Value, Name = string> {
  private readonly all = new Map<Name, Kept<Value>>()
  private readonly clock: Pick<Clock, 'now'>

  constructor(private readonly options: KeptReleasesOptions<Value>) {
    this.clock = options.clock ?? systemClock
  }

  get(name: Name): Promise<Value> | undefined {
    const one = this.all.get(name)
    if (!one) return undefined
    one.askedAt = this.clock.now().getTime()
    this.all.delete(name)
    this.all.set(name, one)
    return one.made
  }

  set(name: Name, made: Promise<Value>): Promise<Value> {
    const one: Kept<Value> = { made, bytes: 0, askedAt: this.clock.now().getTime() }
    this.delete(name)
    this.all.set(name, one)
    this.makeRoom()
    made.then((value) => {
      one.bytes = this.options.weigh(value)
      this.makeRoom()
    }, () => undefined)
    return made
  }

  delete(name: Name): void {
    const one = this.all.get(name)
    if (!one) return
    this.all.delete(name)
    const { gone } = this.options
    if (gone) one.made.then(gone, () => undefined)
  }

  private makeRoom(): void {
    const { most = MOST } = this.options
    const since = this.clock.now().getTime() - LATELY_MS
    let bytes = 0
    for (const one of this.all.values()) bytes += one.bytes
    for (const [name, one] of this.all) {
      if (this.all.size <= most && (bytes <= MOST_BYTES || one.askedAt > since)) return
      this.delete(name)
      bytes -= one.bytes
    }
  }
}
