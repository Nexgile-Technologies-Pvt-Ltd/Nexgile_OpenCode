/** The units of an organisation in words (ORG-3), without a browser. In the browser: apps/web/e2e/studio/units.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, STUDIO_UNIT_RIGHTS, type PlatformErrorCode } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { inUnit } from '../UnitFilter'
import { amountOf, areApart, dollars, inARow, mayGive, mayPutInto, placeOfNew, runsAbove, treeOf, UNIT_MEANS, UNIT_RIGHT, unitProblem, wayTo, wayWords } from '../unit-words'
import { ASIA, EUROPE, FINANCE, listOf, SALES, SPAIN, unit, UNITS } from './made-up'

setupI18n()
const t = i18n.t.bind(i18n)
const words = en as Record<string, string>

describe('the tree', () => {
  test('each unit once, below the one that is above it', () => {
    expect(inARow(treeOf(UNITS)).map((one) => [one.unit.name, one.level])).toEqual([['Asia', 1], ['Europe', 1], ['Finance', 2], ['Spain', 3], ['Sales', 2]])
    expect(treeOf([])).toEqual([])
  })
  test('the way down to a unit, and none to the whole organisation or to one that is not there', () => {
    expect(wayTo(UNITS, SPAIN).map(({ id }) => id)).toEqual([EUROPE, FINANCE, SPAIN])
    expect(wayWords(UNITS, SPAIN)).toBe('Europe / Finance / Spain')
    expect([null, 'gone'].map((id) => wayWords(UNITS, id))).toEqual(['', ''])
  })
  test('two units are apart when neither is above the other; what the person does not see is not said to be so', () => {
    const apart = (pairs: ReadonlyArray<readonly [string | null, string | null]>) => pairs.map(([one, other]) => areApart(UNITS, one, other))
    expect(apart([[SPAIN, EUROPE], [EUROPE, SPAIN], [FINANCE, FINANCE], [null, ASIA], [ASIA, null], ['a unit that nobody sees', ASIA]])).toEqual([false, false, false, false, false, false])
    expect(apart([[SPAIN, ASIA], [SALES, FINANCE], [SPAIN, SALES]])).toEqual([true, true, true])
  })
  test('500 units on four levels in a row are quick', () => {
    const idAt = (n: number) => `0198a000-0000-7000-8000-${String(n).padStart(12, '0')}`
    const many = Array.from({ length: 500 }, (_, n) => unit(idAt(n), `Unit ${n}`, n < 10 ? null : idAt(Math.floor(n / 10))))
    const start = performance.now()
    expect(inARow(treeOf(many))).toHaveLength(500)
    expect(performance.now() - start).toBeLessThan(100)
  })
})

describe('what somebody may do', () => {
  test('a unit is moved by whoever manages it and what is above it, at the top by Owners and Admins', () => {
    const [, europe, finance] = UNITS as [never, (typeof UNITS)[number], (typeof UNITS)[number]]
    expect([runsAbove(listOf(), europe), runsAbove(listOf(UNITS, false), europe), runsAbove(listOf(UNITS, false), finance)]).toEqual([true, false, true])
    const looks = UNITS.map((one) => (one.id === EUROPE ? { ...one, runs: 'people' as const } : one))
    expect(runsAbove(listOf(looks, false), finance)).toBe(false)
  })
  test('who only looks after people gives all but “Manage everything”', () => {
    const gives = (runs: 'nothing' | 'people' | 'all') => STUDIO_UNIT_RIGHTS.filter((right) => mayGive({ runs }, right))
    expect([gives('nothing'), gives('people'), gives('all')]).toEqual([[], ['look', 'change', 'release', 'people'], [...STUDIO_UNIT_RIGHTS]])
  })
  test('each right has its name and its sentence', () => {
    for (const table of [UNIT_RIGHT, UNIT_MEANS]) expect(new Set(STUDIO_UNIT_RIGHTS.map((right) => words[table[right]])).size).toBe(STUDIO_UNIT_RIGHTS.length)
  })
})

describe('where something new belongs', () => {
  const may = (ids: readonly string[]) => listOf(UNITS.map((one) => (ids.includes(one.id) ? { ...one, may: 'change' as const, runs: 'nothing' as const } : { ...one, may: 'look' as const, runs: 'nothing' as const })), false)
  test('the only unit in which somebody works, with those below it', () => {
    expect(placeOfNew(may([FINANCE, SPAIN]))).toBe(FINANCE)
    expect(mayPutInto(may([FINANCE, SPAIN]).units).map(({ id }) => id)).toEqual([FINANCE, SPAIN])
  })
  test('in several they have to say it, in none it is for the whole organisation, and for Owners too', () => {
    expect([placeOfNew(may([ASIA, SPAIN])), placeOfNew(may([])), placeOfNew(listOf())]).toEqual([undefined, null, null])
  })
  test('a copy stands beside its first one, and never comes to everybody without a word', () => {
    expect([placeOfNew(listOf(), SALES), placeOfNew(may([ASIA, SPAIN]), SPAIN)]).toEqual([SALES, SPAIN])
    expect([placeOfNew(may([ASIA]), SPAIN), placeOfNew(may([]), SPAIN), placeOfNew(may([ASIA, SALES]), SPAIN)]).toEqual([ASIA, undefined, undefined])
  })
})

test('the projects of a unit are those of it and of what is below it', () => {
  const projects = [{ id: 'a', unit: { id: SPAIN, name: 'Spain' } }, { id: 'b', unit: { id: ASIA, name: 'Asia' } }, { id: 'c' }, { id: 'd', unit: { id: EUROPE, name: 'Europe' } }, { id: 'e', unit: { id: '0198a000-0000-7000-8000-000000000099', name: null } }]
  const of = (id: string) => inUnit(UNITS, id, projects).map((one) => one.id)
  expect([of(EUROPE), of(FINANCE), of(SALES), of(ASIA)]).toEqual([['a', 'd'], ['a'], [], ['b']])
})

describe('amounts', () => {
  test('as people write them', () => {
    expect(['0', '4000', '4000.5', '3034.018', '9999999', '0.004'].map((amount) => dollars(amount))).toEqual(['0', '4,000', '4,000.50', '3,034.02', '9,999,999', '0'])
    expect(['3034.55', '99.5', '100.4'].map((amount) => dollars(amount, { whole: true }))).toEqual(['3,035', '99.50', '100'])
  })
  test('what somebody types, and what is none', () => {
    expect(['4000', ' 4,000 ', '4000.50', '4,000.5', '0', '007', '１２'].map(amountOf)).toEqual(['4000', '4000', '4000.50', '4000.5', '0', '7', '12'])
    // the cents of whoever writes them with a comma, which were thousands before: 250
    expect(['2,50', '0,5', '12,5', '4,0'].map(amountOf)).toEqual(['2.50', '0.5', '12.5', '4.0'])
    for (const none of ['4.000', '4,00,5', '4,00.5', '', '-5', '1e3', '4000.505', '12345678', 'a lot', '4.000.000', '.5', '5.', '٤٠٠x', 'Infinity']) expect(amountOf(none), none).toBeNull()
  })
})

describe('why it was refused', () => {
  const said = (code: PlatformErrorCode, status: number, details: Record<string, unknown> = {}) => {
    const problem = unitProblem(t, new PlatformApiError({ status, code, message: 'The words of the service', details }))
    return { ...problem, text: t(problem.key, problem.values) as string }
  }
  test('each reason has a sentence of its own, never that of the service', () => {
    const reasons = ['changed_meanwhile', 'name_taken', 'unit_right', 'needs_manage', 'own_right', 'under_itself', 'budget_only', 'other_unit', 'which_unit', 'already_there']
    const all = [...reasons.map((reason) => said('conflict', 409, { reason })), ...['org_units', 'org_unit_levels', 'org_unit_people'].map((limit) => said('limit_reached', 409, { limit, max: 500 }))]
    for (const one of all) {
      expect(one.isRefusal, one.key).toBe(true)
      expect(one.text).not.toMatch(/The words of the service|studio\.|\{\{/)
    }
    expect(new Set(all.map((one) => one.text)).size).toBe(all.length)
  })
  test('what is no refusal of a unit is said as everywhere else', () => {
    expect([said('unavailable', 503).key, said('not_found', 404).key, said('feature_disabled', 403).switchedOff]).toEqual(['cloud.errors.unavailable', 'studio.errors.gone', true])
  })
})
