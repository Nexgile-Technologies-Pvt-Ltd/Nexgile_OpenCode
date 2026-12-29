/** OLD-1: what all steps that are left will cost together, before the first one starts. Pure. */
import type { OldSystemNext } from '@nexgile/platform-client'

export type PricedStep = OldSystemNext['step']
export interface Price {
  lowUsd: number
  highUsd: number
  measured: boolean
}

/**
 * Reading the rules beside their code, as a part of what writing them costs: before there are rules nothing else is known of it. A real
 * program took US$0.19 after US$0.22 (bench/old-systems/README.md); rules that are written again are read once more.
 */
export const CHECK_OF_WRITING = { low: 0.4, high: 1.2 } as const

const cents = (usd: number) => Math.round(usd * 100) / 100

/** `known`: the steps with an estimate of their own, null for nothing left. `checksWritten`: the rules of the run are read beside their code as they come. Null when no more than one step has a price: that one says it itself. */
export function wholeOf(known: Readonly<Record<PricedStep, Price | null>>, { checksWritten }: { checksWritten: boolean }): NonNullable<OldSystemNext['whole']> | null {
  const { sort, write, compare } = known
  const toCome = checksWritten && write ? { lowUsd: write.lowUsd * CHECK_OF_WRITING.low, highUsd: write.highUsd * CHECK_OF_WRITING.high, measured: false } : null
  const check = [known.check, toCome].filter((p) => p !== null)
  const parts: Array<[PricedStep, Price[]]> = [['sort', sort ? [sort] : []], ['write', write ? [write] : []], ['check', check], ['compare', compare ? [compare] : []]]
  const priced = parts.filter(([, prices]) => prices.some((p) => p.highUsd > 0))
  if (priced.length < 2) return null
  const all = priced.flatMap(([, prices]) => prices)
  const sum = (of: (p: Price) => number) => cents(all.reduce((n, p) => n + of(p), 0))
  return { lowUsd: sum((p) => p.lowUsd), highUsd: sum((p) => p.highUsd), steps: priced.map(([step]) => step) }
}
