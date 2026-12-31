/** PAS-1: where a phase could end, and phases without an agent. */
import { describe, expect, test } from 'bun:test'
import { phasesFrom, plainPhases, releaseWeight, sectionsOf, toldSections, type PhaseItem } from '../phases.ts'

const DAY = 86_400_000
const START = Date.UTC(2022, 0, 10)
/** `[days between, feature]` for each run of items. */
function line(...runs: Array<{ n: number; every: number; feature: string | null; after?: number }>): PhaseItem[] {
  let at = START
  return runs.flatMap(({ n, every, feature, after = 0 }, r) => {
    at += after * DAY
    return Array.from({ length: n }, (_, i) => ({ id: `r${r}-${i}`, at: (at += every * DAY), title: `${feature ?? 'Something'} ${i}`, feature }))
  })
}
const whole = (items: PhaseItem[], sections: Array<{ items: PhaseItem[] }>) => expect(sections.flatMap((s) => s.items.map((i) => i.id)).sort()).toEqual(items.map((i) => i.id).sort())

describe('sections of the time line', () => {
  test('none, one and two items', () => {
    expect(sectionsOf([], [])).toEqual([])
    const one = line({ n: 1, every: 1, feature: 'Basket' })
    expect(sectionsOf(one, [])).toHaveLength(1)
    expect(plainPhases(sectionsOf(one, []), 10, [])).toEqual([{ name: 'Basket', items: ['r0-0'], from: one[0]!.at, to: one[0]!.at }])
    whole(line({ n: 2, every: 900, feature: null }), sectionsOf(line({ n: 2, every: 900, feature: null }), []))
  })

  test('a long pause, a release and other work each end a section, and say so', () => {
    const items = line({ n: 12, every: 3, feature: 'Basket' }, { n: 12, every: 3, feature: 'Basket', after: 120 }, { n: 12, every: 3, feature: 'Search' }, { n: 12, every: 3, feature: 'Search' })
    const sections = sectionsOf(items, [{ name: 'v2.0.0', at: items[36]!.at - DAY }, { name: 'v0.1', at: START - 400 * DAY }])
    whole(items, sections)
    const begins = Object.fromEntries(sections.map((s) => [items.indexOf(s.items[0]!), s.begins]))
    expect(begins[12]).toEqual(['after a pause of 123 days'])
    expect(begins[24]).toEqual(['other work than before'])
    expect(begins[36]).toEqual(['after release v2.0.0'])
    expect(plainPhases(sections, 10, []).map((p) => p.items.length)).toEqual([12, 12, 12, 12])
  })

  test('a team that commits once in a month has no pause of a month', () => {
    const items = line({ n: 24, every: 30, feature: null })
    expect(sectionsOf(items, []).flatMap((s) => s.begins)).toEqual([])
  })

  test('at most as many as asked, however long the history is, and quickly', () => {
    const items = Array.from({ length: 20_000 }, (_, i) => ({ id: String(i), at: START + i * 0.1 * DAY, title: `T${i}`, feature: `F${Math.floor(i / 700) % 13}` }))
    const releases = Array.from({ length: 1_000 }, (_, i) => ({ name: `v${Math.floor(i / 20)}.${i % 20}.0`, at: START + i * 2 * DAY }))
    const from = performance.now()
    const sections = sectionsOf(items, releases)
    expect(performance.now() - from).toBeLessThan(2_000)
    expect(sections.length).toBeWithin(20, 41)
    whole(items, sections)
    const phases = plainPhases(sections, 10, [])
    expect(phases.length).toBeWithin(2, 11)
    expect(new Set(phases.map((p) => p.name)).size).toBe(phases.length)
    expect(phases.reduce((n, p) => n + p.items.length, 0)).toBe(20_000)
  })

  test('an agent can begin a phase nearly anywhere in a short history, and in no part of a long one is there a gap', () => {
    const short = line({ n: 40, every: 9, feature: 'Basket' })
    expect(sectionsOf(short, []).map((s) => s.items.length)).toEqual(short.map(() => 1))
    const long = line({ n: 4_000, every: 1, feature: 'Basket' })
    const sections = sectionsOf(long, [])
    whole(long, sections)
    expect(sections).toHaveLength(40)
    expect(Math.max(...sections.map((s) => s.items.length))).toBeLessThan(400)
    // nothing new began there: without an agent it is one phase
    expect(plainPhases(sections, 10, [])).toHaveLength(1)
  })

  test('all on one day: one section', () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ id: String(i), at: START, title: `T${i}`, feature: null }))
    expect(sectionsOf(items, [{ name: 'v1.0', at: START }]).map((s) => s.items.length)).toEqual([30])
    expect(plainPhases(sectionsOf(items, []), 10, [])).toHaveLength(1)
  })
})

test('how large a release is', () => {
  for (const [name, weight] of [['v2.0.0', 3], ['2.0', 3], ['3', 3], ['v2.1.0', 2], ['shop-1.4', 2], ['v2.1.3', 0.3], ['v2.0.0-rc.1', 0.3], ['v3.0.0-beta', 0.3], ['summer', 0.7], ['release/2024.1', 2], ['', 0.7]] as const) expect([name, releaseWeight(name)]).toEqual([name, weight])
})

test('what an agent reads of a section: its days, its features and titles from all of it', () => {
  const [told] = toldSections(sectionsOf(line({ n: 400, every: 1, feature: 'Basket' }), []).slice(0, 1))
  expect(told).toMatchObject({ key: 'S1', from: '2022-01-11', features: [{ name: 'Basket' }] })
  expect(told!.titles).toHaveLength(8)
  expect(told!.titles[0]).toBe('Basket 0')
})

test('phases of an agent hold the items of their sections; names without an agent are not used twice', () => {
  const items = line({ n: 6, every: 2, feature: 'Basket' }, { n: 6, every: 2, feature: 'Search', after: 200 }, { n: 6, every: 2, feature: 'Basket', after: 200 })
  const sections = sectionsOf(items, [])
  const phases = phasesFrom(sections, [{ first: 0, last: sections.length - 1, name: 'All' }])
  expect(phases).toEqual([{ name: 'All', items: items.map((i) => i.id), from: items[0]!.at, to: items.at(-1)!.at }])
  expect(plainPhases(sections, 10, ['Search']).map((p) => p.name)).toEqual(['Basket', 'Search (2022)', 'Basket (2023)'])
  expect(plainPhases(sections, 1, [])).toHaveLength(1)
})
