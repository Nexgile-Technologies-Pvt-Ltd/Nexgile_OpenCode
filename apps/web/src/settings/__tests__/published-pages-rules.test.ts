/** SHW-3: whom the rules offer, and which rules ask before they are saved. The page with a server behind it is in apps/web/e2e/published-pages.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { daysFor, isSameRules, isStricter, reachesFor, rulesWithTheirs } from '../pages/published-pages-model'

const usual = { reach: 'org', days: 90, asksModel: false } as const

describe('the rules of published pages', () => {
  test('ask before pages that are online open for fewer', () => {
    expect(isStricter(usual, usual)).toBe(false)
    expect(isStricter(usual, { reach: 'link', days: 365, asksModel: true })).toBe(false)
    for (const next of [{ reach: 'people' }, { reach: 'nobody' }, { days: 89 }] as const) expect(isStricter(usual, { ...usual, ...next })).toBe(true)
    expect(isStricter({ ...usual, asksModel: true }, { ...usual, reach: 'link' })).toBe(true)
  })
  test('that somebody else saved meanwhile stay, but for what was chosen here', () => {
    const theirs = { reach: 'link', days: 30, asksModel: true } as const
    expect(rulesWithTheirs(usual, { ...usual, days: 7 }, theirs)).toEqual({ reach: 'link', days: 7, asksModel: true })
    expect(rulesWithTheirs(usual, { ...usual, reach: 'people' }, theirs)).toEqual({ ...theirs, reach: 'people' })
    expect(isSameRules(rulesWithTheirs(usual, { ...usual, days: 30 }, theirs), theirs)).toBe(true)
  })
  test('of a personal space name nobody else, and show what was chosen', () => {
    expect(reachesFor(false, 'org')).toEqual(['nobody', 'people', 'org', 'link'])
    expect(reachesFor(true, 'org')).toEqual(['nobody', 'org', 'link'])
    expect(reachesFor(true, 'people')).toEqual(['nobody', 'people', 'org', 'link'])
  })
  test('offer the days that were chosen elsewhere', () => {
    expect(daysFor(90)).toEqual([1, 7, 14, 30, 60, 90, 180, 365])
    expect(daysFor(45)).toEqual([1, 7, 14, 30, 45, 60, 90, 180, 365])
  })
})
