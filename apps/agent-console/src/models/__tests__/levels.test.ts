import { describe, expect, test } from 'bun:test'
import { draftOf, isChanged, type ModelsOfArea, moved, type Role, valueOf, withValue } from '../draft.ts'
import { areOnlyLevelsChanged, knownModels, levelsAskForTests, mayHaveLevels, together, withLevel, withLevels } from '../levels.ts'

const prices = { input: '3.00', output: '15.00' }
const [large, small, tiny] = [{ connection: 'house', model: 'large', prices }, { connection: 'house', model: 'small', prices: { input: '0.10', output: '0.40' } }, { connection: 'cloud', model: 'tiny' }]
const value = { ...large, thinking: 'low', levels: { easy: small, sureFrom: 0.9 }, next: [{ connection: 'cloud', model: 'medium', prices, when: ['away'] }] }

describe('what a person makes of the levels of a role', () => {
  test('the value comes out as it went in, and what says the same is no change', () => {
    const draft = draftOf(value)
    expect(valueOf(draft)).toEqual(value)
    expect(isChanged(withLevels(draft, { on: true, mayFall: 1 }), value)).toBe(false)
    expect(isChanged(withLevels(withLevels(draft, { on: false }), { on: true }), value)).toBe(false)
    for (const part of [{ on: false }, { sureFrom: 0.8 }, { mayFall: 0 }, { notFor: ['clerk'] }]) expect(isChanged(withLevels(draft, part), value)).toBe(true)
  })
  test('the first model for easy requests makes the levels, and taking it away ends them', () => {
    const { levels: _, ...plain } = value
    const draft = withLevel(draftOf(plain), 'easy', small)
    expect(valueOf(draft)).toEqual({ ...plain, levels: { easy: small } })
    expect(valueOf(withLevel(withLevel(draft, 'hard', tiny), 'hard', null))).toEqual({ ...plain, levels: { easy: small } })
    expect(isChanged(withLevel(draft, 'easy', null), plain)).toBe(false)
    // without levels there is nothing to set
    expect(valueOf(withLevels(draftOf(plain), { sureFrom: 0.7 }))).toEqual(plain)
  })
  test('only the levels are changed, or something else of the role too', () => {
    const draft = draftOf(value)
    expect(areOnlyLevelsChanged(draft, value)).toBe(false)
    expect(areOnlyLevelsChanged(withLevels(draft, { on: false }), value)).toBe(true)
    expect(areOnlyLevelsChanged(withValue(draft, 'levels', undefined), value)).toBe(true)
    expect(areOnlyLevelsChanged(withLevels(moved(draft, 0, 1), { on: false }), value)).toBe(false)
    expect(areOnlyLevelsChanged(withValue(draft, 'temperature', 0.2), value)).toBe(false)
  })
  test('other models, or one that may be less sure, need the tests again: a surer one and a stricter area do not', () => {
    const draft = draftOf(value)
    expect(levelsAskForTests(draft, value)).toBe(false)
    for (const other of [withLevel(draft, 'easy', tiny), withLevel(draft, 'hard', tiny), withLevel(draft, 'decides', tiny), moved(draft, 0, 1), withLevels(draft, { sureFrom: 0.85 })]) expect(levelsAskForTests(other, value)).toBe(true)
    for (const other of [withLevels(draft, { sureFrom: 0.95 }), withLevels(draft, { mayFall: 0 }), withLevels(moved(draft, 0, 1), { on: false }), withValue(draft, 'levels', undefined)]) expect(levelsAskForTests(other, value)).toBe(false)
    expect(levelsAskForTests(withLevel(draftOf(large), 'easy', small), large)).toBe(true)
  })
})

const role = (name: string, more: Partial<Role> = {}): Role => ({ role: name, writes: true, agents: 1, levels: null, models: [], setting: null, ...more }) as unknown as Role
const saved = (written: unknown) => ({ setting: { value: written } }) as Partial<Role>

test('a role whose model answers no agent has no easy requests', () => {
  expect(['main', 'reasoning', 'reserve', 'judge'].map((name) => mayHaveLevels(role(name, { agents: 0 })))).toEqual([true, true, false, false])
  // an agent can work with it all the same
  expect(mayHaveLevels(role('judge'))).toBe(true)
  expect(mayHaveLevels(role('embedding', { writes: false }))).toBe(false)
})

test('to choose from: every model that the area names, once, with its price where one has it', () => {
  const { prices: _, ...bare } = small
  const data = { roles: [role('main', saved({ ...large, next: [{ ...bare, when: ['away'] }] })), role('quick', saved({ ...tiny, levels: { easy: small, decides: tiny } })), role('embedding', { writes: false, ...saved({ connection: 'here', model: 'vectors' }) })] } as ModelsOfArea
  expect(knownModels(data)).toEqual([tiny, large, small])
  expect(knownModels(undefined)).toEqual([])
})

const numbers = (tests: number, right: number, costUsd: number | null, ms = 1_000) => ({ tests, right, runs: tests * 3, costUsd, ms })
const release = (name: string, without: ReturnType<typeof numbers> | null, after = without) => ({ package: name, version: '1.0.0', why: null, message: null, compared: without && after && { without, with: after, steps: { easy: 10, normal: 5, hard: 1 } } })

test('the tests of several packages count together: each run as much as another, and no time that nobody measured', () => {
  expect(together([])).toBeNull()
  expect(together([release('a', null)])).toBeNull()
  expect(together([release('a', null), release('b', numbers(150, 148, 0.031, 1_300), numbers(150, 147, 0.013, 900))])).toMatchObject({ without: { right: 148, ms: 1_300 }, with: { right: 147, costUsd: 0.013, ms: 900 } })
  const both = together([release('a', numbers(10, 10, 0.04)), release('b', numbers(30, 28, 0.02))])!
  expect(both.with).toMatchObject({ tests: 40, right: 38, runs: 120, ms: null })
  expect(both.with.costUsd).toBeCloseTo(0.025)
  expect(both.steps).toEqual({ easy: 20, normal: 10, hard: 2 })
  expect(together([release('a', numbers(10, 10, null)), release('b', numbers(30, 28, 0.02))])!.with.costUsd).toBeNull()
})
