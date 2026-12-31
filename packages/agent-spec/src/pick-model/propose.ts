/**
 * Which model fits an agent (BLD-2): the proposal, a cheaper one and a stronger one, with a reserve. What must be so was sorted out before (`hard.ts`), and nothing here lets one of the
 * others in again. As long as no test has said anything, the price stands for the strength. As soon as tests were run with them, the tests decide.
 */
import { endsSoon, type Funnel, isOverBudget, type OfferedModel, type RulesOfModels, whatIsLeft } from './hard.ts'
import type { TaskLevel } from './level.ts'
import type { ModelNeeds } from './needs.ts'

/** What the tests of the project have said about one model. All results that are given together come from the same tests. */
export interface ModelResult {
  /** The exact name. */
  model: string
  tests: number
  right: number
  runs: number
  /** Of a run on average. */
  costUsd: number | null
  /** A usual run, in the middle. */
  ms: number | null
}

/** `other`: nobody knows whether it is cheaper or stronger, because a price is missing. */
export const PICKED_AS = ['proposal', 'cheaper', 'stronger', 'other'] as const
export type PickedAs = (typeof PICKED_AS)[number]
export interface PickedModel {
  as: PickedAs
  role: string
  model: string
  /** US dollars for 1,000 usual runs. `tests`: from what the tests have cost. `prices`: from the price and a usual run. */
  costOf1000: { usd: number; from: 'tests' | 'prices' } | null
  firstWordMs: number | null
  result: ModelResult | null
  /** So many tests fewer than the best one, where that is more than chance. */
  fewer: number
  /** The first word comes later than a talk wants it. */
  isSlow: boolean
  /** A usual run can need more than one step of the agent may cost. Not where the tests have shown that it does not. */
  isOver: boolean
  ends: string | null
  endsSoon: boolean
}

export interface Proposal {
  funnel: Funnel
  /** Why this one: the tests said it, the level of the task did, or there was nothing to go by but the order of the area. */
  by: 'tests' | 'level' | 'order' | null
  /** The proposal first, then the others, the cheaper one before the stronger one. Empty: no model fulfils what must be so. */
  picked: PickedModel[]
  /** Steps in when the proposed one cannot be reached. Null: there is no second model. */
  reserve: { role: string; model: string; /** It works through another connection, so both are not away together. */ isApart: boolean } | null
}

/** Where in the row from the cheapest to the dearest one the choice begins. The dearest of many is seldom needed. */
const PLACE: Record<TaskLevel, (count: number) => number> = {
  easy: () => 0,
  middle: (count) => Math.floor((count - 1) / 2),
  hard: (count) => Math.round((count - 1) * 0.8),
}
/** Of 200 tests, two more or fewer say nothing. */
const CHANCE = 0.01
const MOST_OTHERS = 2

export const costOfRuns = ({ price }: Pick<OfferedModel, 'price'>, { reads, writes }: ModelNeeds['usual'], runs: number): number | null =>
  price && (runs * (price.input * reads + price.output * writes)) / 1_000_000

/** Two roles can have the same model. The one that the agent has now stays, else the first of the area. */
function eachOnce(models: readonly OfferedModel[], roleNow: string | null): OfferedModel[] {
  const known = new Map<string, OfferedModel>()
  for (const model of models) if (!known.has(model.model) || model.role === roleNow) known.set(model.model, model)
  return [...known.values()]
}

export interface ToPropose {
  models: readonly OfferedModel[]
  needs: ModelNeeds
  rules: RulesOfModels
  level: TaskLevel
  /** The role that the agent has now. */
  roleNow: string | null
  results?: readonly ModelResult[]
}

export function propose({ models, needs, rules, level, roleNow, results = [] }: ToPropose): Proposal {
  const funnel = whatIsLeft(models, needs, rules)
  const possible = eachOnce(funnel.left, roleNow)
  if (possible.length === 0) return { funnel, by: null, picked: [], reserve: null }

  const resultOf = new Map(results.filter(({ tests }) => tests > 0).map((one) => [one.model, one]))
  const costFor = (model: OfferedModel): PickedModel['costOf1000'] => {
    const [tested, usd] = [resultOf.get(model.model), costOfRuns(model, needs.usual, 1_000)]
    // nothing at all: no run got as far as a call, because of the budget, or the model is free, which its price says too
    if (tested?.costUsd) return { usd: tested.costUsd * 1_000, from: 'tests' }
    return usd === null ? null : { usd, from: 'prices' }
  }
  // one row by the prices alone: what a test costs says how much one run was, and does not put a tried model behind one that nobody has tried
  const priced = possible.filter(({ price }) => price !== null).sort((a, b) => costOfRuns(a, needs.usual, 1_000)! - costOfRuns(b, needs.usual, 1_000)! || a.role.localeCompare(b.role))
  const unpriced = possible.filter(({ price }) => price === null)
  const place = new Map(priced.map((model, index) => [model, index]))

  const isSlow = ({ firstWordMs }: OfferedModel): boolean => needs.beginsWithinMs !== null && firstWordMs !== null && firstWordMs > needs.beginsWithinMs
  /** The tests know it better than a price. */
  const isOver = (model: OfferedModel): boolean => isOverBudget(model, needs, rules) && (resultOf.get(model.model)?.right ?? 0) < (resultOf.get(model.model)?.tests ?? 1)
  /** Without the ones that end soon, and without those that are slow or too dear for the budget. When none is left, they count all the same. */
  const lasting = (some: readonly OfferedModel[]): OfferedModel[] => {
    const long = some.filter((model) => !endsSoon(model, rules.today))
    return long.length > 0 ? long : [...some]
  }
  const good = (some: readonly OfferedModel[]): OfferedModel[] => {
    const long = lasting(some)
    const within = long.filter((model) => !isOver(model))
    const quick = (within.length > 0 ? within : long).filter((model) => !isSlow(model))
    return quick.length > 0 ? quick : within.length > 0 ? within : long
  }

  const tried = good(possible.filter(({ model }) => resultOf.has(model)))
  const share = ({ model }: OfferedModel): number => resultOf.get(model)!.right / resultOf.get(model)!.tests
  const best = Math.max(...possible.filter(({ model }) => resultOf.has(model)).map(share))
  const bestOfGood = Math.max(...tried.map(share))
  /** One without a cost comes after those that have one. */
  const cheapestFirst = (a: OfferedModel, b: OfferedModel): number => (costFor(a)?.usd ?? Number.MAX_VALUE) - (costFor(b)?.usd ?? Number.MAX_VALUE) || share(b) - share(a)

  let by: Exclude<Proposal['by'], null>
  let chosen: OfferedModel
  if (tried.length > 0 && bestOfGood > 0) {
    by = 'tests'
    chosen = tried.filter((model) => share(model) >= bestOfGood - CHANCE).sort(cheapestFirst)[0]!
  } else if (priced.length > 0) {
    by = 'level'
    // a slow one counts for the row, because it says how strong the others are. Then the nearest one that is quick enough is proposed, and of two the cheaper one
    const row = lasting(priced)
    const wanted = PLACE[level](row.length)
    const quick = new Set(good(priced))
    chosen = row.map((model, index) => ({ model, far: Math.abs(index - wanted) })).filter(({ model }) => quick.has(model)).sort((a, b) => a.far - b.far)[0]!.model
  } else {
    by = 'order'
    const row = good(unpriced)
    chosen = row.find(({ role }) => role === roleNow) ?? row.find(({ role }) => role === 'main') ?? row[0]!
  }

  const asOf = (model: OfferedModel): PickedAs => {
    if (model === chosen) return 'proposal'
    const [mine, theirs] = [place.get(chosen), place.get(model)]
    return mine === undefined || theirs === undefined ? 'other' : theirs < mine ? 'cheaper' : 'stronger'
  }
  const others = [...priced, ...unpriced].filter((model) => model !== chosen)
  const farOff = (model: OfferedModel): number => Math.abs((place.get(model) ?? 0) - (place.get(chosen) ?? 0))
  const wasTried = others.filter(({ model }) => resultOf.has(model)).sort((a, b) => farOff(a) - farOff(b)).slice(0, MOST_OTHERS)
  const beside = wasTried.length > 0
    ? wasTried
    : (['cheaper', 'stronger'] as const).flatMap((as) => good(others.filter((model) => asOf(model) === as).sort((a, b) => farOff(a) - farOff(b))).slice(0, 1))
  // one side is still free after a try of fewer than three
  for (const as of ['cheaper', 'stronger'] as const) {
    if (beside.length >= MOST_OTHERS || beside.some((model) => asOf(model) === as)) continue
    const [first] = good(others.filter((model) => asOf(model) === as && !beside.includes(model)).sort((a, b) => farOff(a) - farOff(b)))
    if (first) beside.push(first)
  }

  // a model without a price can be a choice too, when nothing better stands beside the proposal
  beside.push(...others.filter((model) => asOf(model) === 'other' && !beside.includes(model)).slice(0, MOST_OTHERS - beside.length))

  const shown = (model: OfferedModel): PickedModel => {
    const result = resultOf.get(model.model) ?? null
    const missing = result ? Math.round(best * result.tests) - result.right : 0
    return {
      as: asOf(model), role: model.role, model: model.model, costOf1000: costFor(model), firstWordMs: model.firstWordMs, result,
      fewer: result && missing > result.tests * CHANCE ? missing : 0, isSlow: isSlow(model), isOver: isOver(model), ends: model.ends, endsSoon: endsSoon(model, rules.today),
    }
  }
  const inOrder = beside.sort((a, b) => PICKED_AS.indexOf(asOf(a)) - PICKED_AS.indexOf(asOf(b)) || farOff(a) - farOff(b))
  return { funnel, by, picked: [chosen, ...inOrder].map(shown), reserve: reserveFor(chosen, possible, place, rules) }
}

/** Another model that may do the work too: of another connection if there is one, else the nearest one, the stronger one first. */
function reserveFor(chosen: OfferedModel, possible: readonly OfferedModel[], place: ReadonlyMap<OfferedModel, number>, { today }: RulesOfModels): Proposal['reserve'] {
  const isApart = ({ line }: OfferedModel): boolean => line === null || chosen.line === null || line !== chosen.line
  const rank = (model: OfferedModel): number[] => {
    const [mine, theirs] = [place.get(chosen), place.get(model)]
    const far = mine === undefined || theirs === undefined ? possible.length : theirs - mine
    return [endsSoon(model, today) ? 1 : 0, isApart(model) ? 0 : 1, Math.abs(far) * 2 - (far > 0 ? 1 : 0)]
  }
  const [first] = possible.filter((model) => model !== chosen).map((model) => ({ model, rank: rank(model) })).sort((a, b) => a.rank.map((n, index) => n - b.rank[index]!).find((n) => n !== 0) ?? 0)
  return first ? { role: first.model.role, model: first.model.model, isApart: first.model.line !== null && chosen.line !== null && first.model.line !== chosen.line } : null
}
