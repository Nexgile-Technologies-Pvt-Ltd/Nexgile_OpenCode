/** RPL-7: the matrix with its filters, the cells a person chose and where the keys go, names to add, one feature for a place, and the sentences for what the API refuses. */
import { describe, expect, test } from 'bun:test'
import { PLACE_LIMITS, PLACE_STATES, PlatformApiError } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { cellAt, cellWords, chosenIn, clampAt, columnsIn, everything, EXPLAIN_KEYS, filtered, groupsOf, hasFilters, inside, isLater, matrixOf, moved, namesToAdd, NO_FILTERS, PAGE_ROWS, placeName, placesProblem, rowsIn, shownFor, sinceFault, STATE_KEYS, todayOf, wheresOf, wholeColumns, wholeRow, type At, type Filters } from '../model'
import { F, ofFeature, P, places, PLACES } from './fixtures'

const words = en as Record<string, string>
const t = (key: string, values: Record<string, unknown> = {}) => (words[key] ?? words[`${key}_${values.count === 1 ? 'one' : 'other'}`] ?? `?${key}`).replace(/\{\{(\w+)\}\}/g, (_, n: string) => String(values[n]))
const failed = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code, message: 'x', details } as ConstructorParameters<typeof PlatformApiError>[0])
const matrix = matrixOf(places())
const nameOf = (c: (typeof matrix.columns)[number]) => placeName(c.place, c.n + 1, t)
const shown = (f: Partial<Filters>) => {
  const m = filtered(matrix, { ...NO_FILTERS, ...f }, nameOf)
  return [m.rows.map((r) => r.feature.title), m.columns.map((c) => c.place.name)]
}

describe('the matrix', () => {
  test('has each state in its cell, "not yet" where nothing is said, and counts what is live', () => {
    expect(matrix.rows.map((r) => matrix.columns.map((c) => cellAt(r, c).state))).toEqual([
      ['not_yet', 'live', 'pilot', 'live', 'not_yet'],
      ['not_yet', 'live', 'not_yet', 'not_yet', 'not_yet'],
      ['off', 'not_yet', 'not_yet', 'not_planned', 'not_yet'],
      ['not_yet', 'not_yet', 'not_yet', 'not_yet', 'not_yet'],
    ])
    expect(matrix.rows.map((r) => r.live)).toEqual([2, 1, 0, 0])
    expect(matrix.columns.map((c) => c.live)).toEqual([0, 2, 0, 1, 0])
    expect(matrixOf({ features: [], places: [] })).toEqual({ rows: [], columns: [] })
  })

  test('the filters: words of a feature or a place, a group, and a state in the places that are shown', () => {
    expect(shown({})).toEqual([['Checkout', 'Pay by invoice', 'Returns', 'Stock'], ['France', 'Germany', 'Belgium', 'Perú', 'Site 9']])
    expect(shown({ feature: ' INVOICE  pay ' })[0]).toEqual(['Pay by invoice'])
    // letters with accents, also typed as two signs
    expect(shown({ place: 'peru\u0301' })[1]).toEqual(['Perú'])
    expect(shown({ group: 'Wave 1' })[1]).toEqual(['France', 'Germany'])
    expect(shown({ group: '' })[1]).toEqual(['Perú', 'Site 9'])
    expect(shown({ state: 'live' })[0]).toEqual(['Checkout', 'Pay by invoice'])
    expect(shown({ state: 'live', group: '' })[0]).toEqual(['Checkout'])
    expect(shown({ state: 'not_yet' })[0]).toHaveLength(4)
    expect(shown({ state: 'off', place: 'germany' })[0]).toEqual([])
    // the number a place has among all of them stays with it
    expect(filtered(matrix, { ...NO_FILTERS, place: 'belgium' }, nameOf).columns[0]!.n).toBe(2)
    expect([hasFilters(NO_FILTERS), hasFilters({ ...NO_FILTERS, feature: '  ' }), hasFilters({ ...NO_FILTERS, group: '' }), hasFilters({ ...NO_FILTERS, state: 'off' })]).toEqual([false, false, true, true])
  })

  test('the places of somebody who may not see names are found by their numbers', () => {
    const hidden = matrixOf({ ...places(), places: PLACES.map((p) => ({ ...p, name: null, group: null })) })
    expect(filtered(hidden, { ...NO_FILTERS, place: '3' }, nameOf).columns.map((c) => nameOf(c))).toEqual(['Place 3'])
    expect(groupsOf(hidden.columns)).toEqual([{ name: null, from: 0, count: 5 }])
  })

  test('the groups with their runs of columns', () => {
    expect(groupsOf(matrix.columns)).toEqual([{ name: 'Wave 1', from: 0, count: 2 }, { name: 'Wave 2', from: 2, count: 1 }, { name: null, from: 3, count: 2 }])
    expect(groupsOf([])).toEqual([])
  })
})

describe('the keys and what is chosen', () => {
  const size = { rows: 30, columns: 5, groups: true }
  const groups = groupsOf(matrix.columns)
  const go = (from: [number, number], key: string, ctrl = false, s = size) => {
    const to = moved({ row: from[0], column: from[1] }, key, ctrl, s, groups)
    return to && [to.row, to.column]
  }
  test('an arrow goes one cell on, over the names too, and never out of the grid', () => {
    expect([go([0, 0], 'ArrowDown'), go([0, 0], 'ArrowRight'), go([0, 0], 'ArrowUp'), go([0, 0], 'ArrowLeft')]).toEqual([[1, 0], [0, 1], [-1, 0], [0, -1]])
    expect([go([29, 4], 'ArrowDown'), go([29, 4], 'ArrowRight'), go([-2, -1], 'ArrowUp'), go([-1, -1], 'ArrowLeft')]).toEqual([[29, 4], [29, 4], [-2, -1], [-1, -1]])
    // no row of groups to go to
    expect(go([-1, 2], 'ArrowUp', false, { ...size, groups: false })).toEqual([-1, 2])
    expect([go([5, 2], 'Home'), go([5, 2], 'End'), go([5, 2], 'Home', true), go([5, 2], 'End', true)]).toEqual([[5, 0], [5, 4], [0, 0], [29, 4]])
    expect([go([5, 2], 'ArrowUp', true), go([5, 2], 'ArrowDown', true), go([5, 2], 'ArrowLeft', true), go([5, 2], 'ArrowRight', true)]).toEqual([[0, 2], [29, 2], [5, 0], [5, 4]])
    expect([go([5, 2], 'PageDown'), go([25, 2], 'PageDown'), go([5, 2], 'PageUp'), go([-1, 2], 'PageUp')]).toEqual([[5 + PAGE_ROWS, 2], [29, 2], [0, 2], [-1, 2]])
    expect([go([5, 2], 'a'), go([5, 2], 'Tab'), go([5, 2], 'Enter')]).toEqual([null, null, null])
  })
  test('over the groups an arrow goes from group to group', () => {
    expect([go([-2, 0], 'ArrowRight'), go([-2, 1], 'ArrowRight'), go([-2, 2], 'ArrowRight'), go([-2, 3], 'ArrowRight')]).toEqual([[-2, 2], [-2, 2], [-2, 3], [-2, 3]])
    expect([go([-2, 4], 'ArrowLeft'), go([-2, 2], 'ArrowLeft'), go([-2, 0], 'ArrowLeft'), go([-2, -1], 'ArrowRight')]).toEqual([[-2, 2], [-2, 0], [-2, -1], [-2, 0]])
  })
  test('the Tab stop comes back into a grid that got smaller', () => {
    expect(clampAt({ row: 12, column: 9 }, { rows: 3, columns: 2, groups: false })).toEqual({ row: 2, column: 1 })
    expect(clampAt({ row: -2, column: 0 }, { rows: 3, columns: 2, groups: false })).toEqual({ row: -1, column: 0 })
    expect(clampAt({ row: 0, column: 0 }, { rows: 0, columns: 0, groups: false })).toEqual({ row: -1, column: -1 })
  })
  test('a block has the same cells from whichever corner it was drawn', () => {
    const a: At = { row: 2, column: 3 }
    const b: At = { row: 0, column: 1 }
    for (const block of [{ from: a, to: b }, { from: b, to: a }]) {
      expect([rowsIn(block), columnsIn(block)]).toEqual([[0, 2], [1, 3]])
      expect([inside(block, { row: 1, column: 2 }), inside(block, { row: 3, column: 2 }), inside(block, { row: 1, column: 0 })]).toEqual([true, false, false])
      const chosen = chosenIn(matrix, block)!
      expect([chosen.features.map((f) => f.id), chosen.places.map((c) => c.place.id)]).toEqual([[F.checkout, F.invoice, F.returns], [P.germany, P.belgium, P.peru]])
    }
    const small = { rows: 4, columns: 5, groups: true }
    expect(chosenIn(matrix, wholeRow(1, small))!.places).toHaveLength(5)
    expect(chosenIn(matrix, wholeColumns(0, 1, small))!.features).toHaveLength(4)
    const all = chosenIn(matrix, everything(small))!
    expect(all.features.length * all.places.length).toBe(20)
    expect([chosenIn(matrix, null), chosenIn({ rows: [], columns: [] }, everything(small)), chosenIn(matrix, { from: { row: 9, column: 0 }, to: { row: 9, column: 0 } })]).toEqual([null, null, null])
  })
})

test('a state goes to the chosen places, to the whole of a group of theirs, or everywhere, where that is more', () => {
  const where = (from: number, to: number) => wheresOf(chosenIn(matrix, { from: { row: 0, column: from }, to: { row: 0, column: to } })!, matrix.columns).map((w) => [w.value, w.group, w.places.length])
  expect(where(0, 0)).toEqual([['chosen', null, 1], ['group0', 'Wave 1', 2], ['all', null, 5]])
  // the whole group is chosen
  expect(where(0, 1)).toEqual([['chosen', null, 2], ['all', null, 5]])
  // a place without a group is in none
  expect(where(3, 3)).toEqual([['chosen', null, 1], ['all', null, 5]])
  expect(where(0, 4)).toEqual([['chosen', null, 5]])
  expect(wheresOf(chosenIn(filtered(matrix, { ...NO_FILTERS, place: 'germany' }, nameOf), { from: { row: 0, column: 0 }, to: { row: 3, column: 0 } })!, matrix.columns)[1]!.places.map((c) => c.place.name)).toEqual(['France', 'Germany'])
})

describe('names to add', () => {
  test('one on each line, without empty lines and spaces around them', () => {
    expect(namesToAdd('  France \r\n\n\tNew   Zealand\r日本', [])).toEqual({ names: ['France', 'New Zealand', '日本'], fault: null })
    expect(namesToAdd(' \n ', []).fault).toEqual({ kind: 'none' })
  })
  test('the first fault is named', () => {
    const long = 'x'.repeat(PLACE_LIMITS.nameChars + 1)
    expect(namesToAdd(`ok\n${long}`, []).fault).toEqual({ kind: 'tooLong', name: long })
    expect(namesToAdd('x'.repeat(PLACE_LIMITS.nameChars), []).fault).toBeNull()
    expect(namesToAdd('Peru\nFRANCE', PLACES).fault).toEqual({ kind: 'exists', name: 'FRANCE' })
    expect(namesToAdd('Peru\nperu', []).fault).toEqual({ kind: 'twice', name: 'peru' })
    const many = (n: number) => Array.from({ length: n }, (_, k) => `Site no ${k}`).join('\n')
    expect(namesToAdd(many(PLACE_LIMITS.places - 5), PLACES).fault).toBeNull()
    expect(namesToAdd(many(PLACE_LIMITS.places - 4), PLACES).fault).toEqual({ kind: 'tooMany', room: PLACE_LIMITS.places - 5 })
  })
  test('today is the day on the clock of the reader', () => {
    expect(todayOf(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect([isLater('2026-01-06', '2026-01-05'), isLater('2026-01-05', '2026-01-05')]).toEqual([true, false])
    // a year that was not typed to its end is no day to come
    expect([['needed', ''], ['possible', ''], ['none', ''], ['needed', '0202-01-05'], ['possible', '1999-12-31'], ['needed', '2000-01-01'], ['needed', '2026-01-05'], ['needed', '2026-01-06']].map(([needs, day]) => sinceFault(needs as 'needed', day!, '2026-01-05'))).toEqual([
      'specs.places.set.sinceMissing', null, null, 'specs.places.set.sinceEarly', 'specs.places.set.sinceEarly', null, null, 'specs.places.set.sinceFuture',
    ])
  })
})

describe('one feature for a place', () => {
  test('says which system counts there, with the old features only when the old one does', () => {
    const answer = ofFeature()
    expect(shownFor(answer, P.france)).toMatchObject({ key: 'specs.places.one.not_yet', number: 1, counts: 'old', old: [{ name: 'Till' }, { name: 'Invoice' }] })
    expect(shownFor(answer, P.germany)).toMatchObject({ key: 'specs.places.one.liveSince', counts: 'new', old: [] })
    expect(shownFor(answer, P.belgium)).toMatchObject({ key: 'specs.places.one.pilot', counts: 'both', old: [{ name: 'Till' }, {}] })
    expect(shownFor(answer, P.peru)).toMatchObject({ key: 'specs.places.one.off', counts: 'old' })
    expect(shownFor(answer, P.site)).toMatchObject({ key: 'specs.places.one.not_planned', counts: 'old' })
    // no place, or one that was deleted since it was chosen
    expect([shownFor(answer, null), shownFor(answer, F.stock)]).toEqual([null, null])
  })
  test('every state has its words', () => {
    for (const s of PLACE_STATES) expect([typeof words[STATE_KEYS[s]], typeof words[EXPLAIN_KEYS[s]]]).toEqual(['string', 'string'])
    const day = (d: string) => `<${d}>`
    expect([cellWords({ state: 'live', since: '2026-12-01' }, t, day), cellWords({ state: 'pilot', since: null }, t, day), cellWords({ state: 'not_yet', since: null }, t, day)]).toEqual(['Live since <2026-12-01>', 'Pilot', 'Not yet'])
  })
})

describe('what the API refuses', () => {
  test('has a sentence, and the page reads again when it showed something old', () => {
    expect(placesProblem(failed(409, 'conflict', { reason: 'place_exists', at: [1, 7] }), { names: ['Peru', 'France'], t })).toEqual({ key: 'specs.places.add.exists', stale: true, values: { names: 'France' } })
    // the first five are named, the others are counted
    const many = Array.from({ length: 7 }, (_, n) => `Place ${n}`)
    expect(placesProblem(failed(409, 'conflict', { reason: 'place_exists', at: [0, 1, 2, 3, 4, 5, 6] }), { names: many, t }).values).toEqual({ names: 'Place 0, Place 1, Place 2, Place 3, Place 4, and 2 more' })
    expect(placesProblem(failed(409, 'conflict', { reason: 'places_undone' }))).toEqual({ key: 'specs.places.undo.again', stale: true })
    expect(placesProblem(failed(409, 'conflict', { reason: 'places_step_answered' }))).toEqual({ key: 'specs.places.step.answered', stale: true })
    expect(placesProblem(failed(404, 'not_found'))).toEqual({ key: 'specs.places.problem.gone', stale: true })
    expect(placesProblem(failed(403, 'feature_disabled'))).toEqual({ key: 'specs.places.off', stale: true })
    expect(placesProblem(failed(403, 'forbidden'))).toMatchObject({ notAllowed: true })
    for (const key of ['specs.places.undo.again', 'specs.places.step.answered', 'specs.places.problem.gone', 'specs.places.off', 'specs.places.add.exists']) expect(typeof words[key]).toBe('string')
  })
})
