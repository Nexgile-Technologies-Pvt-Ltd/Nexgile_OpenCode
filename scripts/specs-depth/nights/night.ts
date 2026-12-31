/**
 * One run of all parts as numbers (MSR-4): what the page of numbers, `compare` and the gate of a release read. A run writes
 * the invoice product twice, before and after its meeting, so what is counted of it is how it stood at the end; what was
 * asked, spent and stopped is counted of every part.
 */
import { countByRules, depthNumber, type Counted, type DepthNumber, type Evidence } from '../count.ts'
import { countRuns, type CountOptions } from '../count-runs.ts'
import type { ProductId } from '../material/places.ts'
import { isJudged } from '../say.ts'
import { PRODUCT_OF, spentOf, TITLES, type PartState, type RunState } from '../run/state.ts'
import { RUN_PARTS, type AnswerSheet, type RunExport, type RunPart } from '../shape.ts'
import { NUMBER_IDS, type NumberId } from '../targets.ts'
import { pack } from './pack.ts'
import { spreadsOf } from './spread.ts'
import { COUNTED, type CountedProduct, type Night, type NightNumber, type NightPart } from './shape.ts'

/** The part whose export stands for each product, the first one that is there. */
export const STANDS_FOR: Readonly<Record<CountedProduct, readonly RunPart[]>> = { invoice: ['change', 'new'], shop: ['existing'], page: ['page'] }

const MEETING = /^meeting-/

/**
 * The mistakes that a part could notice. Those of the meeting are not known to who has not read it, and a deep page is
 * about one feature.
 */
export function sheetFor(part: RunPart, sheet: AnswerSheet | null): AnswerSheet | null {
  if (!sheet || part === 'page') return null
  return part === 'new' ? { ...sheet, mistakes: sheet.mistakes.filter((m) => !m.sources.some((s) => MEETING.test(s.file))) } : sheet
}

const partOf = (part: RunPart, state: PartState | undefined): NightPart => {
  const isBegun = state !== undefined && state.state !== 'waiting'
  const made = !isBegun ? '' : part === 'change' ? `${state.places} places` : part === 'page' ? `${state.criteria} criteria` : `${state.pages} pages`
  return {
    part,
    title: TITLES[part],
    // a run that was killed leaves its part "running"
    state: !isBegun ? 'not begun' : state.state === 'running' ? 'stopped' : (state.state as NightPart['state']),
    at: isBegun ? state.next : null,
    why: state?.why ?? null,
    code: state?.state === 'failed' ? (state.errors.at(-1)?.code ?? null) : null,
    made,
    usd: state?.usd ?? 0,
    minutes: (state?.seconds ?? 0) / 60,
  }
}

const without = ({ id: _id, title: _title, meaning: _meaning, by: _by, evidence: _evidence, ...rest }: DepthNumber): NightNumber => rest

/** With how far each part may move by itself. Criteria for each requirement are criteria among requirements. */
export function withSpread(id: NumberId, number: NightNumber, evidence: (id: NumberId) => readonly Evidence[]): NightNumber {
  if (number.unit !== 'share' && number.unit !== 'average') return number
  const runs = number.parts.map((p) => p.run)
  const judged = (of: NumberId) => evidence(of).filter(isJudged)
  const spreads = id === 'criteriaPerRequirement' ? spreadsOf(runs, judged('criteria'), judged(id)) : spreadsOf(runs, judged(id))
  const rounded = (x: number) => Math.round(x * 100) / 100
  return { ...number, parts: number.parts.map((p, i) => (spreads[i] === null ? p : { ...p, spread: rounded(spreads[i]!) })) }
}

export interface NightOptions extends Pick<CountOptions, 'judge' | 'budgetUsd' | 'sampleSize'> {
  sheet: (product: ProductId) => AnswerSheet | null
  by?: Night['by']
}

/** Counts a whole run. `exports` holds those parts that left one. */
export async function makeNight(run: RunState, exports: Partial<Record<RunPart, RunExport>>, options: NightOptions): Promise<Night> {
  const chosen = COUNTED.flatMap((key) => {
    const part = STANDS_FOR[key].find((p) => exports[p])
    return part ? [{ key, part, value: exports[part]! }] : []
  })
  const sheets = new Map(chosen.map((c) => [c.value.part, sheetFor(c.part, options.sheet(PRODUCT_OF[c.part]))]))
  const counted = await countRuns(chosen.map((c) => c.value), { ...options, sheet: (of) => sheets.get(of.part) ?? null })
  const keyOf = new Map(counted.runs.map((r, i) => [r.key, chosen[i]!.key as string]))
  const named = (n: DepthNumber): DepthNumber => ({
    ...n,
    parts: n.parts.map((p) => ({ ...p, run: keyOf.get(p.run) ?? p.run })),
    evidence: n.evidence.map((e) => ({ ...e, run: keyOf.get(e.run) ?? e.run })),
  })

  // what every part asked and spent
  const parts = RUN_PARTS.flatMap((p) => (exports[p] ? [exports[p]] : []))
  const all = countByRules(parts)
  const titleOf = new Map(all.runs.map((r, i) => [r.key, TITLES[parts[i]!.part]]))
  const ofParts = (n: DepthNumber): DepthNumber => ({ ...n, parts: n.parts.map((p) => ({ ...p, run: titleOf.get(p.run)! })), evidence: n.evidence.map((e) => ({ ...e, run: titleOf.get(e.run)! })) })
  // the promise about money and time is one about the shop, which is the size of a real product
  const ofShop = (id: 'cost' | 'time'): DepthNumber => {
    const { parts: each, evidence } = ofParts(all.numbers[id])
    const shop = each.filter((p) => p.run === TITLES.existing)
    const why = shop.length === 0 ? `"${TITLES.existing}" left nothing` : undefined
    const one = depthNumber(id, shop, evidence.filter((e) => e.run === TITLES.existing), why === undefined ? {} : { why })
    return { ...one, parts: each }
  }

  const numbers: Counted['numbers'] = {
    ...(Object.fromEntries(NUMBER_IDS.map((id) => [id, named(counted.numbers[id])])) as Counted['numbers']),
    requestsWithoutResult: ofParts(all.numbers.requestsWithoutResult),
    cost: ofShop('cost'),
    time: ofShop('time'),
  }
  return {
    format: 1,
    id: run.id,
    at: run.startedAt,
    by: options.by ?? 'hand',
    commit: run.commit,
    model: run.model,
    judge: counted.judge?.model ?? null,
    switches: run.switches,
    usd: spentOf(run),
    judgeUsd: counted.judge?.usd ?? 0,
    parts: RUN_PARTS.map((p) => partOf(p, run.parts[p])),
    products: counted.runs.map((r, i) => ({ ...r, key: chosen[i]!.key })),
    numbers: Object.fromEntries(NUMBER_IDS.map((id) => [id, withSpread(id, without(numbers[id]), (of) => numbers[of].evidence)])) as Night['numbers'],
    since: null,
    evidence: pack(Object.fromEntries(NUMBER_IDS.map((id) => [id, numbers[id].evidence])) as Record<NumberId, Evidence[]>),
  }
}
