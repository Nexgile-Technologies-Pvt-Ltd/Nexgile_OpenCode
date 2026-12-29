import { describe, expect, test } from 'bun:test'
import { FactMapSchema, singleSides, wordsOf } from '../map.ts'
import { BadPath, checkPath, jsonIn, type NamedThing, PATH_LIMITS } from '../path.ts'
import { KINDS } from './company.ts'

const THINGS: NamedThing[] = [
  { id: '11', kind: 'part', name: 'P-20' }, { id: '12', kind: 'supplier', name: 'Alder AG' }, { id: '13', kind: 'order', name: '4711' }, { id: '14', kind: 'supplier', name: 'Nordwerk' },
]
const check = (written: unknown) => checkPath(KINDS, THINGS, written)
const refused = (written: unknown): [string, string] => {
  try {
    check(written)
    return ['', '']
  } catch (error) {
    if (!(error instanceof BadPath)) throw error
    return [error.code, error.message]
  }
}
const ORDERS = { start: 1, path: [{ link: 'built_into' }, { link: 'waited_for' }], answer: 'order' }

describe('A path that a model has written', () => {
  test('goes over approved links, each from where the one before has led', () => {
    expect(check(ORDERS)).toEqual({ start: THINGS[0]!, steps: [{ link: 'built_into', isBack: false }, { link: 'waited_for', isBack: false }], answer: 'order', end: null })
    expect(check({ ...ORDERS, end: 3 }).end).toEqual(THINGS[2]!)
    expect(check({ start: 3, path: [{ link: 'waited_for', back: true }, { link: 'built_into', back: true }], answer: 'part', end: null }).steps.every(({ isBack }) => isBack)).toBe(true)
  })

  test('is not taken when a part of it is unknown, does not fit, or is too much', () => {
    const steps = (count: number) => Array.from({ length: count }, () => ({ link: 'belongs_to' }))
    const cases: Array<[string, unknown]> = [
      ['shape', null], ['shape', []], ['shape', 'select * from knowledge_facts'], ['shape', { ...ORDERS, start: '1' }], ['shape', { ...ORDERS, start: 1.5 }], ['shape', { ...ORDERS, limit: 100_000 }],
      ['shape', { ...ORDERS, path: [{ link: 'built_into', where: '1 = 1' }] }], ['shape', { ...ORDERS, sql: 'drop table knowledge_facts' }],
      ['thing', { ...ORDERS, start: 0 }], ['thing', { ...ORDERS, start: -1 }], ['thing', { ...ORDERS, start: 5 }], ['thing', { ...ORDERS, end: 9 }],
      ['link', { ...ORDERS, path: [{ link: 'approves' }] }], ['link', { ...ORDERS, path: [{ link: "built_into' or 'a' = 'a" }] }], ['link', { ...ORDERS, path: [{ link: '__proto__' }] }],
      ['direction', { ...ORDERS, path: [{ link: 'waited_for' }] }], ['direction', { ...ORDERS, path: [{ link: 'built_into', back: true }] }],
      ['length', { ...ORDERS, path: [] }], ['length', { start: 2, path: steps(PATH_LIMITS.links + 1), answer: 'supplier' }],
      ['end', { ...ORDERS, answer: 'unit' }], ['end', { ...ORDERS, answer: 'nothing' }], ['end', { ...ORDERS, end: 4 }], ['end', { start: 2, path: steps(1), answer: 'supplier', end: 2 }],
    ]
    for (const [code, written] of cases) expect([JSON.stringify(written), refused(written)[0]]).toEqual([JSON.stringify(written), code])
    expect(check({ start: 2, path: steps(PATH_LIMITS.links), answer: 'supplier' }).steps).toHaveLength(6)
  })

  test('that is wrong says why, so that the model can put it right, and names no thing', () => {
    expect(refused({ ...ORDERS, path: [{ link: 'built_into', back: true }] })[1]).toContain('Write "back": false')
    for (const one of [{ ...ORDERS, start: 9 }, { ...ORDERS, end: 4 }, { ...ORDERS, path: [{ link: 'delivers' }] }]) expect(refused(one)[1]).not.toMatch(/P-20|Alder|Nordwerk|4711/)
  })

  test('is found in what a model writes around it', () => {
    expect(jsonIn('Here it is:\n```json\n{"start": 1, "answer": "a } b \\" {"}\n```')).toEqual({ start: 1, answer: 'a } b " {' })
    expect(jsonIn('{not json} then {"cannot": true}')).toEqual({ cannot: true })
    for (const none of ['', 'none', '{', '{"a": 1', '{{{{{{']) expect(jsonIn(none)).toBeUndefined()
    const begun = performance.now()
    jsonIn('{'.repeat(50_000))
    expect(performance.now() - begun).toBeLessThan(200)
  })
})

describe('The kinds of things and links', () => {
  const problems = (map: unknown): string[] => FactMapSchema.safeParse(map).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`) ?? []
  test('are taken as they are, and what is wrong with them is said at its place', () => {
    expect(problems(KINDS)).toEqual([])
    expect(problems({ kinds: [{ id: 'part', title: 'Part' }, { id: 'part', title: 'part' }], links: [] })).toEqual(['kinds.1.id: "part" stands here twice.', 'kinds.1.title: Two kinds are called "part".'])
    expect(problems({ kinds: [{ id: 'part', title: 'Part' }], links: [{ id: 'in', title: 'is in', from: 'part', to: 'unit' }] })).toEqual(['links.0.to: There is no kind "unit".'])
    expect(problems({ kinds: [{ id: 'Part 1', title: '' }], links: [] })).toHaveLength(2)
    expect(problems({ kinds: [], links: [], trusted: ['somebody'] })).toHaveLength(1)
    expect(problems({ kinds: [], links: [], more: true })).toHaveLength(1)
  })
  test('say on which side there can be only one', () => {
    expect([singleSides({ one: 'to' }), singleSides({ one: 'from' }), singleSides({ one: 'both' }), singleSides({ one: null })]).toEqual([['from'], ['to'], ['from', 'to'], []])
    expect([wordsOf({ title: 'delivers', back: 'is delivered by' }, true), wordsOf({ title: 'delivers', back: '' }, true), wordsOf({ title: 'delivers', back: '' }, false)]).toEqual(['is delivered by', '← delivers', 'delivers'])
  })
})
