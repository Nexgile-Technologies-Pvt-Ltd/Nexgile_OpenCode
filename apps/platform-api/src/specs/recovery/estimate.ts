/**
 * RPO-7.1: what a long recovery run will cost, as a range. Until three areas have ended there is nothing to measure, and
 * the range is the usual cost of a file with a least for each area. After that it is what a file cost in the areas that
 * ended (the tries that failed are part of it), and the range is as wide as those areas differ from each other: narrower
 * the more of them there are.
 */
import type { RecoveryEstimate } from '@nexgile/platform-client'

/** US dollars for each file, and at least for an area, before anything is measured. The skill says 0.02 for a file. */
export const ASSUMED = { low: { file: 0.01, area: 0.1 }, high: { file: 0.05, area: 0.5 } } as const
/** Areas that have to end before their cost says something. */
export const MEASURED_FROM = 3
/** The range is at least this much below and above the middle: the next areas are never quite like the last ones. */
const LEAST_WIDTH = 0.2

const cents = (usd: number) => Math.round(usd * 100) / 100

export function estimateOf(o: { spentUsd: number; ended: ReadonlyArray<{ files: number; costUsd: number }>; left: { areas: number; files: number } }): RecoveryEstimate {
  const { spentUsd, ended, left } = o
  const costs = ended.filter((a) => a.costUsd > 0)
  if (left.areas === 0) return { lowUsd: cents(spentUsd), highUsd: cents(spentUsd), basis: costs.length >= MEASURED_FROM ? 'measured' : 'assumed', areas: costs.length }
  if (costs.length < MEASURED_FROM) {
    const of = ({ file, area }: { file: number; area: number }) => cents(spentUsd + Math.max(left.files * file, left.areas * area))
    return { lowUsd: of(ASSUMED.low), highUsd: of(ASSUMED.high), basis: 'assumed', areas: costs.length }
  }
  const files = costs.reduce((n, a) => n + a.files, 0)
  const rate = costs.reduce((n, a) => n + a.costUsd, 0) / files
  // how far the areas are from the middle, each counted by its files; few areas show less than there is
  const variance = costs.reduce((n, a) => n + a.files * (a.costUsd / a.files - rate) ** 2, 0) / files
  const spread = Math.sqrt((variance * costs.length) / (costs.length - 2)) / rate
  // wide enough for the error of the mean of the areas measured, and of the mean of those that are left
  const width = Math.max(LEAST_WIDTH, 2.5 * spread * Math.sqrt(1 / costs.length + 1 / left.areas))
  const middle = left.files * rate
  return { lowUsd: cents(spentUsd + middle * Math.max(0, 1 - width)), highUsd: cents(spentUsd + middle * (1 + width)), basis: 'measured', areas: costs.length }
}
