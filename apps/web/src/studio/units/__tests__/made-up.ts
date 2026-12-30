/** Units of an organisation for the tests of their pages. */
import { StudioUnit, StudioUnitRules, type StudioUnitList } from '@nexgile/platform-client'

const idOf = (last: number) => `0198a000-0000-7000-8000-0000000000${String(last).padStart(2, '0')}`
export const [EUROPE, ASIA, FINANCE, SALES, SPAIN] = [idOf(1), idOf(2), idOf(3), idOf(4), idOf(5)]

export const unit = (id: string, name: string, parentId: string | null, more: Partial<StudioUnit> = {}): StudioUnit => StudioUnit.parse({ id, name, parentId, may: 'manage', runs: 'all', ...more })

/** Europe with Finance (with Spain) and Sales below it, and Asia. As a list of an Owner. */
export const UNITS: readonly StudioUnit[] = [unit(ASIA, 'Asia', null), unit(EUROPE, 'Europe', null), unit(FINANCE, 'Finance', EUROPE), unit(SALES, 'Sales', EUROPE), unit(SPAIN, 'Spain', FINANCE)]
export const listOf = (units: readonly StudioUnit[] = UNITS, runsAll = true): StudioUnitList => ({ units: [...units], runsAll, limit: 500 })

const NOTHING_HOLDS = { models: null, connections: { only: null, not: [] }, budget: null, approverOf: null, content: [], limits: [] }
export const rulesOf = (more: object = {}): StudioUnitRules =>
  StudioUnitRules.parse({ unit: { id: EUROPE, name: 'Europe' }, above: NOTHING_HOLDS, here: NOTHING_HOLDS, sets: [], writes: { layer: 'given', budgetOnly: false }, costUsd: '0', modelsKnown: [], approvers: { now: 2, ofUnit: 1 }, runtimes: { all: 0, take: 0, divides: 0 }, limitsNow: [], ...more })
export { NOTHING_HOLDS }
