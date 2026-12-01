/**
 * Latency samples and counters of one run (OPS-08's driver). Percentiles are nearest rank, as PLT-08's gateway probe
 * and benchmark compute them.
 */
import { percentile } from '../../../apps/platform-api/scripts/gateway-probe.ts'

export { percentile }

export class Samples {
  readonly values: number[] = []

  add(ms: number): void {
    if (Number.isFinite(ms)) this.values.push(ms)
  }

  get count(): number {
    return this.values.length
  }

  /** p50, p95, p99 and max (NaN without samples), rounded to 0.01 ms. */
  summary(): { count: number; p50: number; p95: number; p99: number; max: number } {
    const sorted = [...this.values].sort((a, b) => a - b)
    const r = (n: number) => (Number.isNaN(n) ? Number.NaN : Math.round(n * 100) / 100)
    return { count: sorted.length, p50: r(percentile(sorted, 50)), p95: r(percentile(sorted, 95)), p99: r(percentile(sorted, 99)), max: r(sorted.at(-1) ?? Number.NaN) }
  }
}

/** Counts by name, plus the first few messages of each name for the result's notes. */
export class Tally {
  readonly counts = new Map<string, number>()
  readonly examples = new Map<string, string[]>()

  add(name: string, example?: string): void {
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1)
    if (example) {
      const list = this.examples.get(name) ?? []
      if (list.length < 3) list.push(example.slice(0, 200))
      this.examples.set(name, list)
    }
  }

  get(name: string): number {
    return this.counts.get(name) ?? 0
  }

  notes(): string[] {
    return [...this.counts].map(([name, n]) => `${name}: ${n}${this.examples.get(name)?.length ? ` (e.g. ${this.examples.get(name)!.join('; ')})` : ''}`)
  }
}

/** A metric value for the result file: a finite number, or null (not measured). */
export const metric = (n: number): number | null => (Number.isFinite(n) ? n : null)
