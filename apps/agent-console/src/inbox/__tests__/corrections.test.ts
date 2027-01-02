/** Several things of one request that are wrong are put right with one no (#2215). */
import { expect, test } from 'bun:test'
import { allIn, correctionsOf } from '../corrections.ts'

type View = Parameters<typeof correctionsOf>[0]
const record = (key: string, city: string) => ({ key, name: 'Anna Miller', values: { city } })
const day = { path: ['day'], kind: 'day', written: '03/04/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing', by: null, writtenOn: null, timeZone: null }
const view = {
  agent: 'desk', takesBack: false, appointment: null, input: { customer: 'K-1', to: 'ana@hill.test', day: '2027-04-03', lines: [{ day: 'Monday' }] },
  twoWays: [day], cameIn: null, nobodyReads: [], unread: [{ path: ['to'], address: 'ana@hill.test', near: ['anna@hill.test', 'ana@hills.test'], phone: null }],
  oneOf: [{ by: 'name', name: 'Anna Miller', paths: [['customer']], took: record('K-1', 'Hamburg'), others: ['K-2', 'K-3'].map((key) => ({ ...record(key, 'Berlin'), puts: [{ path: ['customer'], value: key }] })) }],
} as unknown as View

test('each thing once, with everything that can stand in its place', () => {
  expect(correctionsOf(view, 'en').map(({ kind, written, ways }) => [kind, written, ways.map(({ name }) => name)])).toEqual([
    ['reading', '03/04/2027', ['4 March 2027']], ['address', 'ana@hill.test', ['anna@hill.test', 'ana@hills.test']], ['record', 'K-1', ['K-2 (Berlin)', 'K-3 (Berlin)']],
  ])
  expect(correctionsOf({ ...view, agent: null }, 'en')).toEqual([])
})

test('a telephone number in another country is one of them, with the right one in its place', () => {
  const phone = { path: ['phone'], address: '+441712345678', near: ['+491712345678'], phone: { is: 'added', country: 'GB', read: '0171 2345678' } }
  const both = { ...view, input: { ...view.input, phone: '+441712345678' }, unread: [...view.unread, phone] } as unknown as View
  expect(correctionsOf(both, 'en').filter(({ kind }) => kind === 'phone')).toEqual([{ kind: 'phone', written: '+441712345678', ways: [{ value: '+491712345678', name: '+491712345678', wanted: { ...both.input, phone: '+491712345678' } }] }])
})

test('the day on which a letter came in is one of them, for all the fields that have the wrong one', () => {
  const cameIn = { says: ['received_on', 'from'].map((name) => ({ path: [name], written: null, day: '2026-12-02' })), late: [], came: ['2026-11-30'] }
  const late = { ...view, input: { ...view.input, received_on: '2026-12-02', from: '2026-12-02' }, cameIn } as unknown as View
  expect(correctionsOf(late, 'en').find(({ kind }) => kind === 'came')).toEqual({
    kind: 'came', written: '2 December 2026', ways: [{ value: '30 November 2026', name: '30 November 2026', wanted: { ...late.input, received_on: '2026-11-30', from: '2026-11-30' } }],
  })
  const all = correctionsOf(late, 'en').map(({ ways }) => ways[0]!.wanted)
  expect(allIn(late.input, all)).toMatchObject({ customer: 'K-2', to: 'anna@hill.test', day: '2027-03-04', received_on: '2026-11-30', from: '2026-11-30' })
})

test('two days that are written alike are two things', () => {
  const both = { ...view, input: { from: '2027-04-03', until: '2027-04-03' }, unread: [], oneOf: [], twoWays: [{ ...day, path: ['from'] }, { ...day, path: ['until'] }] } as unknown as View
  const all = correctionsOf(both, 'en')
  expect(all).toHaveLength(2)
  expect(allIn(both.input, [all[1]!.ways[0]!.wanted])).toEqual({ from: '2027-04-03', until: '2027-03-04' })
  expect(allIn(both.input, all.map(({ ways }) => ways[0]!.wanted))).toEqual({ from: '2027-03-04', until: '2027-03-04' })
})

test('the input with all changes, and the rest as it was', () => {
  const [of, to, who] = correctionsOf(view, 'en')
  expect(allIn(view.input, [of, to, who].map((one) => one!.ways[0]!.wanted))).toEqual({ customer: 'K-2', to: 'anna@hill.test', day: '2027-03-04', lines: [{ day: 'Monday' }] })
  expect(allIn(view.input, [])).toBe(view.input)
  expect(allIn({ to: ['a', 'b', 'c'] }, [{ to: ['x', 'b', 'c'] }, { to: ['a', 'b', 'z'] }])).toEqual({ to: ['x', 'b', 'z'] })
  // the later one counts where both say something of the same field
  expect(allIn({ day: 1 }, [{ day: 2 }, { day: 3 }])).toEqual({ day: 3 })
  expect(allIn({ place: { city: 'a' } }, [{ place: null }, { place: { city: 'b' } }])).toEqual({ place: { city: 'b' } } as never)
})
