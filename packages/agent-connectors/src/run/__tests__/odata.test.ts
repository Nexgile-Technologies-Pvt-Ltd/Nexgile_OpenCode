/** What a value of a system of SAP means, and how one of an input stands in a question. */
import { expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../json.ts'
import { below, dayFromSap, dayIn, quoted, recordIn, rowsOf, shaped, timeFromSap, timeLiteral, versionOf } from '../odata.ts'

test('a day comes in three forms, and one that nobody has entered is nothing', () => {
  expect(['/Date(1806451200000)/', '/Date(1806451200000+0000)/', '2027-03-31', '2027-03-31T00:00:00'].map(dayFromSap)).toEqual(['2027-03-31', '2027-03-31', '2027-03-31', '2027-03-31'])
  for (const nothing of ['00000000', '0000-00-00', '', null, undefined, 0, '/Date()/', '31.03.2027', '2027-13-45']) expect([nothing, dayFromSap(nothing as Json)]).toEqual([nothing, null])
  expect(['/Date(1806489000500+0000)/', '2027-03-31T10:30:00Z', '2027-03-31T12:30:00+02:00', '2027-03-31T10:30:00'].map(timeFromSap)).toEqual(['2027-03-31T10:30:00.500Z', '2027-03-31T10:30:00Z', '2027-03-31T10:30:00Z', '2027-03-31T10:30:00Z'])
  // before 1970
  expect(dayFromSap('/Date(-86400000)/')).toBe('1969-12-31')
})

test('a day of an input is one of the calendar, and a text cannot end its quotes', () => {
  expect(dayIn(' 2028-02-29 ', 'day')).toBe('2028-02-29')
  for (const wrong of ['2027-02-29', '2027-2-1', '20270201', '', null]) expect(() => dayIn(wrong, 'day')).toThrow('"day" has to be a day')
  expect(quoted("O'Hara' or 1 eq 1\n--")).toBe("'O''Hara'' or 1 eq 1 --'")
  expect(timeLiteral('2027-03-31T12:00:00.123+02:00')).toBe("datetimeoffset'2027-03-31T10:00:00Z'")
})

test('a field has its kind, and one that an older release does not know stays away', () => {
  const row: JsonObject = { A: '0004711', B: '00010', C: '1200.00', D: '10.000', E: 'X', F: '', G: false, I: 7 }
  expect(shaped(row, { material: 'A', item: 'B:item', price: 'C:amount', quantity: 'D:number', isDone: 'E:yes', empty: 'F', isOpen: 'G:yes', unknown: 'H', count: 'I' }, 'JPY')).toEqual({ material: '0004711', item: '10', price: '1200', quantity: '10', isDone: true, empty: null, isOpen: false, count: '7' })
  expect(shaped({ B: '00000' }, { item: 'B:item' })).toEqual({ item: '0' })
})

test('what lies below a record comes in two forms, and a record without a version has none', () => {
  expect([below({ a: { results: [{ x: 1 }] } }, 'a'), below({ a: [{ x: 2 }] }, 'a'), below({ a: { __deferred: {} } }, 'a'), below({}, 'a'), below({ a: null }, 'a')]).toEqual([[{ x: 1 }], [{ x: 2 }], [], [], []])
  expect([versionOf({ __metadata: { etag: 'W/"1"' } }), versionOf({ __metadata: {} }), versionOf({})]).toEqual(['W/"1"', null, null])
  for (const value of [{ d: null }, { d: [] }, { d: 'x' }]) expect(() => recordIn({ value })).toThrow(TypeError)
})

test('a list ends when there is no next page, when a page is empty, and when there is enough', async () => {
  const asked: unknown[] = []
  const pages = (all: Json[][], next = true) => ({ ask: async (_request: unknown, _values: unknown, how?: { link?: string }) => { asked.push(how?.link ?? 'first'); const at = Number(how?.link ?? 0); return { value: { d: { results: all[at] ?? [], ...((next || at + 1 < all.length) && { __next: String(at + 1) }) } } } } }) as never
  expect(await rowsOf(pages([[1, 2], [3]], false), { set: 'A' }, 10)).toEqual([1, 2, 3] as never)
  expect(await rowsOf(pages([[1, 2], [3, 4], [5]]), { set: 'A' }, 3)).toEqual([1, 2, 3, 4] as never)
  // it always names one more
  expect(await rowsOf(pages([[1], []]), { set: 'A' }, 10)).toEqual([1] as never)
  expect(asked).toEqual(['first', '1', 'first', '1', 'first', '1'])
  for (const value of [{ d: {} }, { d: { results: null } }]) await expect(rowsOf({ ask: async () => ({ value }) } as never, { set: 'A' }, 1)).rejects.toThrow(TypeError)
})
