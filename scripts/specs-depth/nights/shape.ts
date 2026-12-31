/**
 * What is kept of one night (MSR-4), without anything that needs a file or a server: the page of numbers reads it in the
 * browser.
 */
import type { CountedRun, DepthNumber } from '../count.ts'
import type { RunPart } from '../shape.ts'
import type { NumberId } from '../targets.ts'
import type { Packed } from './pack.ts'

/** What is counted: the invoice product at the end of the run, the shop, and the one deep page. */
export const COUNTED = ['invoice', 'shop', 'page'] as const
export type CountedProduct = (typeof COUNTED)[number]

export const PRODUCT_TITLES: Readonly<Record<CountedProduct, string>> = { invoice: 'Invoice product', shop: 'Shop', page: 'One deep page' }

export interface NightPart {
  part: RunPart
  title: string
  state: 'finished' | 'stopped' | 'failed' | 'not begun'
  /** The step that it ended at, and why, in the words that the run told */
  at: string | null
  why: string | null
  /** The code of the error that ended it: it holds no words of a page */
  code: string | null
  /** `23 pages`, `17 places`, `65 criteria` */
  made: string
  usd: number
  minutes: number
}

/** A {@link DepthNumber} without its sentences, which stand in `Night.evidence`. */
export interface NightNumber extends Omit<DepthNumber, 'evidence' | 'title' | 'meaning' | 'id' | 'by' | 'parts'> {
  /** `spread`: how much `n` varies between two runs of one program (`spreadsOf`). A night from before this was counted has none. */
  parts: Array<DepthNumber['parts'][number] & { spread?: number }>
}

export interface Commit {
  sha: string
  title: string
  /** It changed what the agent is told, may do, or is read by */
  agent: boolean
}

export interface Night {
  format: 1
  /** Of the run: `20261230-191630-496d` */
  id: string
  /** When it was started */
  at: string
  /** `night`: by the clock; `hand`: by a person */
  by: 'night' | 'hand'
  commit: string
  model: string
  judge: string | null
  switches: string[]
  usd: number
  /** What the judge cost on top */
  judgeUsd: number
  parts: NightPart[]
  products: Array<CountedRun & { key: CountedProduct }>
  numbers: Partial<Record<NumberId, NightNumber>>
  /** What went into the program since the run before; null when there was none, or when git does not know it */
  since: { run: string; commit: string; count: number; commits: Commit[] } | null
  /** Where numbers have no sentences: they were written down by hand from an older measurement */
  note?: string
  evidence?: Packed
}

/** The parts of a run that did not come to their end, each in one sentence. */
export const brokenParts = (night: Pick<Night, 'parts'>): string[] =>
  night.parts.filter((p) => p.state !== 'finished').map((p) => `"${p.title}" ${p.state === 'not begun' ? 'was not begun' : p.state === 'failed' ? `failed at the step "${p.at}"` : `was stopped at the step "${p.at}"`}${p.code ? ` (${p.code})` : ''}`)
