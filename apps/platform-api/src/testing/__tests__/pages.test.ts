/** The cursors of the lists of Tests (#2538): a place that reads back, what an earlier release wrote, and 400 for everything else. */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../http/errors.ts'
import { fromMoment, fromNumber, numberCursor, pageByMoment } from '../pages.ts'

const ID = '01a2273d-97a2-7000-9e62-918f72541c90'
const OTHER = '01a2273d-97a2-7000-9e62-918f72541c91'
const MOMENT = '2026-12-02T14:05:00.123456Z'
const cursor = (text: string) => Buffer.from(text).toString('base64url')
const refused = (read: () => unknown) => {
  try {
    return read()
  } catch (error) {
    return error instanceof ApiError ? [error.code, (error.details as Array<{ path: string }>)[0]!.path] : error
  }
}
const REFUSED = ['validation_failed', 'query.cursor']

describe('a list by time', () => {
  const rows = [{ id: ID, moment: MOMENT, n: 1 }, { id: OTHER, moment: MOMENT, n: 2 }, { id: ID, moment: MOMENT, n: 3 }]
  test('goes on after the last row of the page, and the last page says no next one', () => {
    const page = pageByMoment(rows, 2)
    expect(page.rows.map(({ n }) => n)).toEqual([1, 2])
    expect(fromMoment(page.nextCursor!)).toEqual({ after: { id: OTHER, moment: MOMENT }, skip: 0 })
    expect(pageByMoment(rows, 3)).toEqual({ rows, nextCursor: null })
    expect(pageByMoment([], 3)).toEqual({ rows: [], nextCursor: null })
    expect(fromMoment(undefined)).toEqual({ after: null, skip: 0 })
  })
  test('another text is refused', () => {
    for (const bad of ['!', 'nope', cursor(`m.${MOMENT}.`), cursor(`m.${MOMENT}.${ID}x`), cursor(`m.${MOMENT}.${ID.toUpperCase()}`), cursor(`m.2026-02-30T00:00:00.000000Z.${ID}`), cursor(`n.none..5`), cursor('o.-1'), cursor('o.12345678'), cursor(`m.${MOMENT}.${ID}\u0000`)]) {
      expect({ bad, is: refused(() => fromMoment(bad)) }).toEqual({ bad, is: REFUSED })
    }
  })
})

describe('a list by number', () => {
  test('goes on after the number, in the group that it stands in', () => {
    expect(fromNumber('none', null, numberCursor('none', { group: null, number: 12 }))).toEqual({ after: { group: null, number: 12 }, skip: 0 })
    expect(fromNumber('status', ['untested', 'passed'], numberCursor('status', { group: 'passed', number: 3 }))).toEqual({ after: { group: 'passed', number: 3 }, skip: 0 })
    for (const group of [ID, null]) expect(fromNumber('assignee', 'people', numberCursor('assignee', { group, number: 3 }))).toEqual({ after: { group, number: 3 }, skip: 0 })
  })
  test('a cursor of another order, of a group that there is not, or of nothing is refused', () => {
    const wrong: Array<[string, readonly string[] | 'people' | null, string]> = [
      ['none', null, numberCursor('status', { group: 'passed', number: 3 })], ['status', ['untested', 'passed'], numberCursor('status', { group: 'mended', number: 3 })], ['status', ['untested'], numberCursor('none', { group: null, number: 3 })],
      ['none', null, numberCursor('none', { group: 'passed', number: 3 })], ['assignee', 'people', numberCursor('assignee', { group: 'olivia', number: 3 })], ['none', null, cursor('n.none..1234567890')], ['none', null, cursor('n.none..')], ['none', null, cursor(`m.${MOMENT}.${ID}`)],
    ]
    for (const [by, groups, bad] of wrong) expect({ bad, is: refused(() => fromNumber(by, groups, bad)) }).toEqual({ bad, is: REFUSED })
  })
})

test('a cursor of an earlier release says how many rows were shown', () => {
  expect(fromMoment(cursor('o.50'))).toEqual({ after: null, skip: 50 })
  expect(fromNumber('status', ['untested'], cursor('o.0'))).toEqual({ after: null, skip: 0 })
})
