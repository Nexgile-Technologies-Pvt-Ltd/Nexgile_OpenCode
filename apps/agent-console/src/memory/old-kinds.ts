/** Entries of the memory from before the area had kinds, and the work that gives them one. */
import { isUnclear } from '@nexgile/agent-spec/answers'
import type { Answer } from '../api/client.ts'

export type Old = Answer<'memory.old_kinds'>
export type Work = NonNullable<Old['job']>

/** Nobody types more by mistake. The Runtime takes no more either. */
export const MOST_USD = 1_000

/** Null: it is no amount, or one that can be read in two ways, such as `1.500`. A comma does as well as a point. */
export const money = (text: string): number | null => (!isUnclear(text.trim()) && /^\d{1,5}([.,]\d{1,4})?$/.test(text.trim()) ? Number(text.trim().replace(',', '.')) : null)

export const isUnderWay = ({ state }: Pick<Work, 'state'>): boolean => state === 'open' || state === 'paused'
/** So many have been looked at, by a word or by a model. */
export const looked = ({ byWords, byModel, without }: Pick<Work, 'byWords' | 'byModel' | 'without'>): number => byWords + byModel + without
/** With so much in all, what is left is looked at too: what it has cost, and the most that the others can cost. */
export const goesOnFor = ({ mostUsd }: Pick<Old, 'mostUsd'>, job: Pick<Work, 'usd' | 'mostUsd'>): string => Math.min(MOST_USD, Math.max(Math.ceil((Number(job.usd) + Number(mostUsd ?? 0)) * 100 - 1e-6) / 100, Number(job.mostUsd) + 0.01)).toFixed(2)
