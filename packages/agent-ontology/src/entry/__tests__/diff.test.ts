import { expect, test } from 'bun:test'
import { diffContents, diffMaps, EMPTY_MAP, mergeDrafts, newEntry, type BusinessMap, type MapEntry, type MergeReport } from '../index.ts'
import { approved, AT, content, draft, FINDER, LATER, table } from './helpers.ts'

const map = (...entries: MapEntry[]): BusinessMap => ({ entries, removed: [] })

test('says what is new, what went and which fields changed', async () => {
  const before = map(draft('a'), draft('b'), draft('c'))
  const after = map(draft('d'), draft('c', { title: 'C', fields: { id: { type: 'string' }, amount: { type: 'string', format: 'decimal' } } }), draft('a'))
  expect(diffMaps(before, after)).toEqual([
    { key: 'object/b', change: 'removed', before: before.entries[1]! },
    {
      key: 'object/c',
      change: 'changed',
      fields: [
        { path: ['title'], before: 'c', after: 'C' },
        { path: ['fields', 'id', 'type'], before: 'integer', after: 'string' },
        { path: ['fields', 'amount'], after: { type: 'string', format: 'decimal' } },
      ],
    },
    { key: 'object/d', change: 'added', after: after.entries[0]! },
  ])
  expect(diffMaps(before, before)).toEqual([])
  expect(diffMaps(EMPTY_MAP, EMPTY_MAP)).toEqual([])
})

test('says a new state, also when the words are the same', async () => {
  const signed = await approved(draft('a'))
  expect(diffMaps(map(draft('a')), map(signed))).toEqual([{ key: 'object/a', change: 'changed', fields: [], state: { before: 'draft', after: 'approved' } }])
})

test('says nothing of the order of fields and of the time at which a source was read', () => {
  const one = content('a')
  expect(diffContents(one, { ...one, source: { ...table('public.a'), read_at: LATER } })).toEqual([])
  // the same text, which counts in the company map again since a later version
  expect(diffContents({ ...one, company_map: '2027-01-02T10:00:00.000Z' }, { ...one, company_map: '2027-01-03T10:00:00.000Z', title: 'Other' })).toEqual([{ path: ['title'], before: one.title, after: 'Other' }])
  expect(diffContents(one, Object.fromEntries(Object.entries(one).reverse()) as typeof one)).toEqual([])
  expect(diffContents(one, { ...one, source: { ...table('public.b'), read_at: LATER } })).toEqual([{ path: ['source', 'place'], before: 'public.a', after: 'public.b' }])
})

test('a field with the name of something that every object has is a field like others', () => {
  const one = content('a')
  expect(diffContents(one, { ...one, fields: { toString: { type: 'string' } } })).toEqual([
    { path: ['fields', 'id'], before: { type: 'integer' } },
    { path: ['fields', 'toString'], after: { type: 'string' } },
  ])
})

test('compares two maps with 20,000 entries, and joins 20,000 finds, each in under 2 seconds', async () => {
  const many = (change: (index: number) => Record<string, unknown>) => map(...Array.from({ length: 20_000 }, (_, index) => newEntry('object', content(`object-${index}`, { fields: Object.fromEntries(Array.from({ length: 15 }, (_, field) => [`field_${field}`, { type: 'string', maxLength: 40 }])), ...change(index) }), FINDER, AT)))
  const before = many(() => ({}))
  const after = many((index) => (index % 100 === 0 ? { title: 'New' } : {}))
  /** Of three tries the fastest one counts, because other programs may work on this machine too. */
  const inTime = async (work: () => unknown) => {
    let fastest = Infinity
    for (let tries = 0; tries < 3 && fastest >= 2000; tries++) {
      const begun = performance.now()
      await work()
      fastest = Math.min(fastest, performance.now() - begun)
    }
    expect(fastest).toBeLessThan(2000)
  }
  await inTime(() => expect(diffMaps(before, after)).toHaveLength(200))

  const finds = after.entries.map(({ kind, content: { id: _id, ...rest } }) => ({ kind, content: { ...rest, title: String(rest.title) } }))
  let report: MergeReport | undefined
  await inTime(async () => { ({ report } = await mergeDrafts(before, finds, FINDER, LATER)) })
  expect([report!.updated.length, report!.unchanged.length, report!.added.length]).toEqual([200, 19_800, 0])
}, 30_000)

test('compares a content that no entry can have too: what somebody typed into a file', () => {
  const [whole, half] = [content('a', { share: 1 }), content('a', { share: 0.5 })]
  expect(diffContents(half, whole)).toEqual([{ path: ['share'], before: 0.5, after: 1 }])
  expect(diffContents(whole, half)).toEqual([{ path: ['share'], before: 1, after: 0.5 }])
  expect(diffContents(half, { ...half })).toEqual([])
})
