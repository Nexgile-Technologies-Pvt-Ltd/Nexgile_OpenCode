/**
 * The rules that say whether a change is riskier. Each one compares how much the two sides give, so that swapping the sides turns
 * `riskier` into `safer` by itself.
 */
import { compareDecimals } from '../schema/data.ts'
import { durationMs, type Json, type Money } from '../schema/values.ts'
import { compareConditions } from './conditions.ts'
import type { Risk } from './types.ts'

/** What a step does to the world: `does` can change something in a system, `guards` decides whether that happens. */
export type Weight = 'does' | 'guards' | 'both' | 'none'

/** What a rule has to know about the place of a value. */
export interface Around {
  /** Of the step, with everything inside it. */
  weight: Weight
  /** What a step gives reaches an action, or what decides about one. Of a whole workflow: another one gets its output. */
  feeds: boolean
  /** The step acts or decides, or it feeds one that does. Of a whole file: such a step uses it. */
  matters: boolean
  /** Inside the input of an action: what is possible there reaches a business system. */
  wide: boolean
}

/** Undefined: the value is not there. */
export type RiskRule = (before: Json | undefined, after: Json | undefined, around: Around) => Risk

export const flip = (risk: Risk): Risk => (risk === 'riskier' ? 'safer' : risk === 'safer' ? 'riskier' : risk)

export const neutral: RiskRule = () => 'neutral'
export const unclear: RiskRule = () => 'unclear'

/** Above zero when `b` is more than `a`, and null when nobody can say. */
export type Compare = (a: Json | undefined, b: Json | undefined) => number | null

/** More of it is riskier. `otherwise`: two different values that give the same. */
export const more = (by: Compare, otherwise: Risk = 'neutral'): RiskRule => (before, after) => {
  const order = by(before, after)
  return order === null ? 'unclear' : order > 0 ? 'riskier' : order < 0 ? 'safer' : otherwise
}
/** Less of it is riskier. */
export const less = (by: Compare, otherwise: Risk = 'neutral'): RiskRule => {
  const rule = more(by, otherwise)
  return (before, after, around) => flip(rule(before, after, around))
}

const difference = (a: number, b: number) => (a === b ? 0 : b > a ? 1 : -1)

/** By a number for each value. */
export const level = (of: (value: Json | undefined) => number): Compare => (a, b) => difference(of(a), of(b))
/** By the place in this list, the least first. */
export const rank = (...values: (Json | undefined)[]): Compare => level((value) => values.indexOf(value))
/** A whole number. When it is left out there is no limit. */
export const count: Compare = level((value) => (value === undefined ? Infinity : (value as number)))
/** The number is a limit from below: left out, nothing is too small. */
export const smallest: Compare = level((value) => (value === undefined ? -Infinity : (value as number)))
/** `48h`. When it is left out there is no limit. */
export const duration: Compare = level((value) => (value === undefined ? Infinity : durationMs(value as string)!))
/** True is more than false. */
export const yes: Compare = level((value) => (value === true ? 1 : 0))

export const money: Compare = (a, b) => {
  const [before, after] = [a as unknown as Money, b as unknown as Money]
  return before.currency === after.currency ? compareDecimals(after.amount, before.amount) : null
}

/** There is no upper end when it is left out (`largest`), and no lower one (`least`). */
const amount = (absent: number): Compare => (a, b) => {
  if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? -absent : absent
  return typeof a === 'number' ? difference(a, b as number) : compareDecimals(b as string, a as string)
}
export const largest = amount(1)
export const least = amount(-1)

/** Something new gives more, and something that is gone gives less. */
export const gives = (changed: Risk = 'unclear'): RiskRule => more(level((value) => (value === undefined ? 0 : 1)), changed)
/** Something new guards more. */
export const guards = (changed: Risk = 'unclear'): RiskRule => less(level((value) => (value === undefined ? 0 : 1)), changed)

/** The condition holds more often, so more is let through. */
export const letsThrough: RiskRule = (before, after) => {
  const change = compareConditions(before as string | undefined, after as string | undefined)
  return change === 'wider' ? 'riskier' : change === 'narrower' ? 'safer' : change === 'same' ? 'neutral' : 'unclear'
}
/** The condition brings in a person or a check: more often is safer. */
export const bringsIn: RiskRule = (before, after, around) => flip(letsThrough(before, after, around))

/** Whether a step is done, by what it does. */
export const whenDone: RiskRule = (before, after, around) => {
  if (around.weight === 'none') return around.matters ? 'unclear' : 'neutral'
  if (around.weight === 'both') return 'unclear'
  return (around.weight === 'does' ? letsThrough : bringsIn)(before, after, around)
}
/** What a step does it with, or decides from. For a step that has nothing to do with an action, that is neutral. */
export const forAction: RiskRule = (_before, _after, around) => (around.matters ? 'unclear' : 'neutral')
/** What a step gives to others. */
export const forOthers: RiskRule = (_before, _after, around) => (around.feeds ? 'unclear' : 'neutral')
/** A rule that only counts for a step that has to do with an action. */
export const ifMatters = (rule: RiskRule): RiskRule => (before, after, around) => (around.matters ? rule(before, after, around) : 'neutral')

/** Which values are possible on the way to an action: in the input of a rule, in what a read gives. In the input of the action itself, `rule` says it. */
export const onTheWay = (rule: RiskRule): RiskRule => (before, after, around) => (around.wide ? rule(before, after, around) : around.matters ? 'unclear' : 'neutral')
