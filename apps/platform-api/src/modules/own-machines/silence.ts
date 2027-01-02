/**
 * LST-7 (#2305): which machines say nothing to what they are asked although their line stands, because their Docker hangs or their program was changed. Nobody can tell
 * it from the line, and whoever asks such a machine waits up to some minutes. Each copy of platform-api learns it by itself, from every answer and from every one
 * that did not come, and forgets it when the machine connects again.
 */
const MACHINES_MOST = 10_000

export class Silence {
  private readonly heard = new Map<string, number>()
  private readonly silent = new Set<string>()
  private readonly kept = new Map<string, number>()

  constructor(private readonly now: () => number = () => performance.now()) {}

  answered(machineId: string): void {
    this.keep(this.heard, machineId)
    this.silent.delete(machineId)
  }

  /** What it was asked ended without a word. */
  saidNothing(machineId: string): void {
    if (this.silent.size >= MACHINES_MOST) this.silent.clear()
    this.silent.add(machineId)
    this.keep(this.kept, machineId)
  }

  /** It has a new connection: what was before says nothing about it, except that it kept somebody waiting. */
  begins(machineId: string): void {
    this.heard.delete(machineId)
    this.silent.delete(machineId)
  }

  isSilent(machineId: string): boolean {
    return this.silent.has(machineId)
  }

  /** Whether it answered something in the last `ms`, and nothing went without an answer since. */
  isHeard(machineId: string, ms: number): boolean {
    return !this.silent.has(machineId) && this.now() - (this.heard.get(machineId) ?? Number.NEGATIVE_INFINITY) <= ms
  }

  /** Whether somebody waited for nothing in the last `ms`. */
  keptWaiting(machineId: string, ms: number): boolean {
    return this.now() - (this.kept.get(machineId) ?? Number.NEGATIVE_INFINITY) <= ms
  }

  private keep(map: Map<string, number>, machineId: string): void {
    if (map.size >= MACHINES_MOST && !map.has(machineId)) map.clear()
    map.set(machineId, this.now())
  }
}
