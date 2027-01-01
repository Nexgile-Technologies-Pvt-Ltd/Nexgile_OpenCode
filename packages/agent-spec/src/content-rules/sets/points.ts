/** Every point of a standard, and in which of four lists it is (GRD-1): none is left out, also where this product has nothing to say. */
import type { LawRule, LawSet, LawSetId } from './law-set.ts'

/**
 * - `product`: the program holds it, or the set does by itself once it is on
 * - `to_set`: a setting of an area, its people or its keys have to be as the rule says
 * - `yours`: you do it outside of the product. For some of these there is a rule that asks you
 * - `not_touched`: it has nothing to do with agents
 */
export const POINT_LISTS = ['product', 'to_set', 'yours', 'not_touched'] as const
export type PointList = (typeof POINT_LISTS)[number]

export interface PointOfSet {
  /** As the standard counts it, such as "CC6.1". */
  id: string
  list: PointList
  /** The ids of the rules that meet it. */
  rules: string[]
}

/** "A.8.15" is "a-8-15" in the names of texts, and "1798.105(c)" is "1798-105-c". */
export const pointKey = (point: string): string => point.toLowerCase().replace(/[.()]+/g, '-').replace(/-$/, '')
/** Under this name stands what somebody wrote about a point that has no rule. No rule begins like it. */
export const answerOfPoint = (point: string): string => `p-${pointKey(point)}`

function listOf(rules: readonly LawRule[], isTouched: boolean): PointList {
  if (rules.length === 0) return isTouched ? 'yours' : 'not_touched'
  const by = new Set(rules.map(({ held }) => held.by))
  return by.has('days') || by.has('fact') ? 'to_set' : by.has('program') || by.has('texts') ? 'product' : 'yours'
}

const known = new WeakMap<LawSet, readonly PointOfSet[]>()
/** Every point in the order of the standard. A law has none: its rules stand for themselves. */
export function pointsOfSet(set: LawSet): readonly PointOfSet[] {
  if (!set.points) return []
  const before = known.get(set)
  if (before) return before
  const { all, notTouched } = set.points
  const byPoint = Map.groupBy(set.rules.flatMap((rule) => (rule.points ?? []).map((point) => ({ point, rule }))), ({ point }) => point)
  const points = all.map((id): PointOfSet => {
    const rules = (byPoint.get(id) ?? []).map(({ rule }) => rule)
    return { id, list: listOf(rules, !notTouched.has(id)), rules: rules.map((rule) => rule.id) }
  })
  known.set(set, points)
  return points
}

/** Where the words of a rule stand in the text files of Studio: `title`, `here`, and `ask` where a person answers. */
export const wordsOfRule = (set: LawSetId, { id, isShared }: Pick<LawRule, 'id' | 'isShared'>, what: 'title' | 'here' | 'ask' | 'own'): string =>
  `studio.contentRules.sets.${isShared ? `can.${id}` : `of.${set}.${id}`}.${what}`
/** The sentences about what is asked for: one of the law, or one for each point of a standard that the rule meets. */
export const wordsAsked = (set: LawSetId, { id, points }: Pick<LawRule, 'id' | 'points'>): string[] =>
  points ? points.map((point) => wordsOfPoint(set, point)) : [`studio.contentRules.sets.of.${set}.${id}.law`]
export const wordsOfPoint = (set: LawSetId, point: string): string => `studio.contentRules.sets.points.${set}.${pointKey(point)}`
