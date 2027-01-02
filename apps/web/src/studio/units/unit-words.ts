/** The units of an organisation (ORG-3, docs/agents/units.md) for the page and in words. Without React. `null` stands for the whole organisation. */
import type { TFunction } from 'i18next'
import { studioRightHolds, studioUnitRuns, type StudioUnit, type StudioUnitList, type StudioUnitRight } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { codeOf, detailNumber, detailString, reasonOf } from '../../shell/errors'
import { accessProblem, type AccessProblem } from '../access/access-words'

export type UnitId = string | null

export interface Branch {
  unit: StudioUnit
  /** 1 at the top. */
  level: number
  below: readonly Branch[]
}

/** The units as a tree, each level in the order of the list. */
export function treeOf(units: readonly StudioUnit[]): Branch[] {
  const below = Map.groupBy(units, ({ parentId }) => parentId)
  const branchesOf = (id: UnitId, level: number): Branch[] => (below.get(id) ?? []).map((unit) => ({ unit, level, below: branchesOf(unit.id, level + 1) }))
  return branchesOf(null, 1)
}

/** One after the other, as they stand below each other in the tree. */
export const inARow = (branches: readonly Branch[]): Branch[] => branches.flatMap((branch) => [branch, ...inARow(branch.below)])

/** The way down to a unit, itself at the end. Empty for the whole organisation, and for one that the person does not see. */
export function wayTo(units: readonly StudioUnit[], id: UnitId): StudioUnit[] {
  const unit = units.find((one) => one.id === id)
  return unit ? [...wayTo(units, unit.parentId), unit] : []
}

/** "Europe / Finance" */
export const wayWords = (units: readonly StudioUnit[], id: UnitId): string => wayTo(units, id).map(({ name }) => written(name)).join(' / ')

/** Whether the person moves and closes this unit: who manages it and what is above it. */
export function runsAbove({ units, runsAll }: Pick<StudioUnitList, 'units' | 'runsAll'>, { parentId }: Pick<StudioUnit, 'parentId'>): boolean {
  return parentId === null ? runsAll : units.find(({ id }) => id === parentId)?.runs === 'all'
}

/**
 * Whether two things belong to units that have nothing to do with each other: neither is the unit of the other, or above or below it. What the
 * person cannot see is not said to be so.
 */
export function areApart(units: readonly StudioUnit[], one: UnitId, other: UnitId): boolean {
  if (one === null || other === null) return false
  const [there, here] = [wayTo(units, one), wayTo(units, other)]
  return there.length > 0 && here.length > 0 && !there.some(({ id }) => id === other) && !here.some(({ id }) => id === one)
}

/** The units into which the person may put things. */
export const mayPutInto = (units: readonly StudioUnit[]): StudioUnit[] => units.filter(({ may }) => studioRightHolds(may, 'change'))

/**
 * Where something new belongs that its maker says nothing about, as the service decides it: beside that from which it is made (`from`), else the
 * only unit in which somebody works, or the whole organisation. `undefined`: they have to say it.
 */
export function placeOfNew({ units, runsAll }: Pick<StudioUnitList, 'units' | 'runsAll'>, from: UnitId = null): UnitId | undefined {
  const theirs = new Set(mayPutInto(units).map(({ id }) => id))
  if (from !== null && theirs.has(from)) return from
  if (runsAll) return from === null ? null : undefined
  const works = units.filter(({ id, parentId }) => theirs.has(id) && (parentId === null || !theirs.has(parentId)))
  return works.length === 1 ? works[0]!.id : works.length === 0 && from === null ? null : undefined
}

export const UNIT_RIGHT: Readonly<Record<StudioUnitRight, string>> = {
  look: 'studio.unit.right.look', change: 'studio.unit.right.change', release: 'studio.unit.right.release', people: 'studio.unit.right.people', manage: 'studio.unit.right.manage',
}
/** What it is, in a sentence. */
export const UNIT_MEANS: Readonly<Record<StudioUnitRight, string>> = {
  look: 'studio.unit.means.look', change: 'studio.unit.means.change', release: 'studio.unit.means.release', people: 'studio.unit.means.people', manage: 'studio.unit.means.manage',
}
/** Beside an administrator: "Everything in Europe and below". */
export const RUNS: Readonly<Partial<Record<StudioUnitRight, string>>> = { people: 'studio.unit.runs.people', manage: 'studio.unit.runs.all' }

/** Whether the person may give this right in the unit, or take it away: who only looks after its people gives nobody all of it. */
export const mayGive = ({ runs }: Pick<StudioUnit, 'runs'>, right: StudioUnitRight): boolean => studioUnitRuns(runs, right === 'manage' ? 'all' : 'people')

/** `3034.5` as "3,034.50", and an amount without cents without them. */
export function dollars(amount: string, { whole = false }: { /** What was used: nobody reads its cents beside thousands. */ whole?: boolean } = {}): string {
  const value = Number(amount)
  if (whole && value >= 100) return formatNumber(Math.round(value))
  const cents = Math.round(value * 100) / 100
  return Number.isInteger(cents) ? formatNumber(cents) : `${formatNumber(Math.trunc(cents))}${decimalSign()}${String(Math.round((cents % 1) * 100)).padStart(2, '0')}`
}
/** How the person writes the sign before the cents. */
const decimalSign = (): string => formatNumber(1.5).replace(/[\p{Nd}]/gu, '') || '.'

/** What somebody typed as an amount, as the service takes it: "4,000.5" is 4000.5, and "2,50" is 2.50 in every language. Null: it is none. */
export function amountOf(typed: string): string | null {
  const sign = decimalSign()
  const thousands = sign === ',' ? '.' : ','
  const bare = typed.normalize('NFKC').replace(/[\s'’]/g, '')
  // the sign of thousands stands for them only between groups of three, as the page writes them
  const isGrouped = bare.split(sign)[0]!.split(thousands).every((group, at) => (at === 0 ? /^\d{1,3}$/ : /^\d{3}$/).test(group))
  const plain = (isGrouped ? bare.replaceAll(thousands, '') : bare).replace(/[.,]/, '.')
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(plain)) return null
  return plain.replace(/^0+(?=\d)/, '')
}

/** Why the service refused, by its reason. */
const REASONS: Readonly<Record<string, string>> = {
  changed_meanwhile: 'studio.unit.refused.meanwhile', entry_gone: 'studio.unit.refused.meanwhile', name_taken: 'studio.unit.refused.nameTaken', unit_right: 'studio.unit.refused.right', needs_manage: 'studio.unit.refused.needsManage',
  own_right: 'studio.unit.refused.ownRight', under_itself: 'studio.unit.refused.underItself', budget_only: 'studio.unit.refused.budgetOnly', other_unit: 'studio.unit.refused.otherUnit', which_unit: 'studio.unit.refused.which', already_there: 'studio.access.refused.alreadyThere',
}
const LIMITS: Readonly<Record<string, string>> = { org_units: 'studio.unit.refused.units', org_unit_levels: 'studio.unit.refused.levels', org_unit_people: 'studio.unit.refused.people' }

export function unitProblem(t: TFunction, error: unknown): AccessProblem {
  const reason = reasonOf(error) ?? ''
  const refused = (key: string, values?: AccessProblem['values']): AccessProblem => ({ key, ...(values && { values }), isRefusal: true })
  const limit = codeOf(error) === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  if (limit) return refused(limit, { max: formatNumber(detailNumber(error, 'max') ?? 0) })
  const key = REASONS[reason]
  return key ? refused(key) : accessProblem(t, error)
}
