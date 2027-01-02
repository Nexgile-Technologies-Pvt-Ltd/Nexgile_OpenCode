/**
 * The facts that stand under the name of a design, a product page and a skill (PGE-5): the words of the line and what it opens. Where they are read
 * and what a press does is looked at in a browser: `apps/web/e2e/specs/specs-one-page.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type DesignMark, type DocumentLink, type LookedAfter, type OpenPointList } from '@nexgile/platform-client'
import { en, project, render, textOf } from '../../__tests__/fixtures'
import type { Fact } from '../../editor/FactsLine'
import { codeFact, FACTS_LISTED, marksFact, personFact, pointsFact } from '../facts'
import { linkPlace } from '../ProjectDocFacts'

const open = (fact: Fact | null) => render(<>{fact?.details}</>)

describe('a place in the code', () => {
  const link = (more: Partial<DocumentLink>) => linkPlace({ href: '../src/cart.ts', targetPath: 'src/cart.ts', lineFrom: null, lineTo: null, ...more })
  test('has its path, its lines and the repository that it names', () => {
    expect(link({})).toBe('src/cart.ts')
    expect(link({ lineFrom: 12 })).toBe('src/cart.ts:12')
    expect(link({ lineFrom: 12, lineTo: 12 })).toBe('src/cart.ts:12')
    expect(link({ lineFrom: 12, lineTo: 40 })).toBe('src/cart.ts:12-40')
    expect(link({ lineFrom: 3, repository: { id: null, name: 'shop/api' } as DocumentLink['repository'] })).toBe('shop/api//src/cart.ts:3')
  })

  test('that leads nowhere in a repository stands as it was written', () => {
    expect(link({ targetPath: null, href: '../../../elsewhere.ts', lineFrom: 3 })).toBe('../../../elsewhere.ts')
  })
})

describe('how much code belongs to a page', () => {
  const places = (count: number) => Array.from({ length: count }, (_, i) => `src/file-${i + 1}.ts`)

  test('is not said where there is none', () => {
    expect(codeFact([], 0, 0, en)).toBeNull()
  })

  test('is one number, and lists the first of them with the way to all', () => {
    const fact = codeFact(places(60), 60, 0, en)!
    expect([fact.words, fact.isWarning]).toEqual(['60 places in the code', false])
    const markup = open(fact)
    expect(markup.match(/<li/g)).toHaveLength(FACTS_LISTED)
    expect(markup).toContain('data-fact-all="design-docs.links"')
    expect(codeFact(places(1), 1, 0, en)!.words).toBe('1 place in the code')
    // of a feature the server gives the first and the number of all
    expect(codeFact(places(20), 1234, 0, en)!.words).toBe('1,234 places in the code')
  })

  test('says how many of them are gone, as something to know', () => {
    const fact = codeFact(places(3), 3, 2, en)!
    expect([fact.words, fact.isWarning]).toEqual(['3 places in the code, 2 not found', true])
  })
})

describe('what is not decided yet', () => {
  const place = { orgSlug: 'shop', projectKey: 'SHOP' }
  test('is said while it is open', () => {
    expect(pointsFact(null, place, en)).toBeNull()
    expect(pointsFact({ items: [], counts: { open: 0 } } as unknown as OpenPointList, place, en)).toBeNull()
  })
  test('one page of them is listed, and the others are counted with the way to all', () => {
    const list = (shown: number, all: number) => ({ items: Array.from({ length: shown }, (_, n) => ({ number: n + 1, title: `Point ${n + 1}` })), counts: { open: all } }) as unknown as OpenPointList
    const markup = open(pointsFact(list(50, 1262), place, en)!)
    expect(markup.match(/<li/g)).toHaveLength(51)
    expect(markup).toContain('href="/o/shop/specs/SHOP/open-points"')
    expect(textOf(markup)).toContain('and 1,212 more')
    expect(open(pointsFact(list(3, 3), place, en)!)).not.toContain('data-points-more')
  })
})

describe('who looks after a page', () => {
  const me = '01a2273d-97a2-7000-9e62-000000000001'
  const fact = (value: Partial<LookedAfter> | null, status: 'ready' | 'loading' = 'ready') => {
    const state = status === 'ready' ? { status, value: value && ({ person: null, mayChange: false, ...value } as LookedAfter) } : { status }
    return personFact({ client: { call: async () => undefined } as never, orgId: 'o1', project: project(), documentId: 'd1', read: { state, reload: async () => {} } }, me, en)
  }
  const person = (userId: string | null, name: string | null) => ({ person: { userId, name } }) as unknown as Partial<LookedAfter>

  test('is the person by name, or the reader', () => {
    expect(fact(person('01a2273d-97a2-7000-9e62-000000000002', 'Olivia Owner'))!.words).toBe('Olivia Owner looks after it')
    expect(fact(person(me, 'Mia Member'))!.words).toBe('You look after it')
    expect(fact(person(null, null))!.words).toBe(`${en('specs.members.unnamed')} looks after it`)
  })

  test('nobody is said only to whoever may choose somebody', () => {
    expect(fact({ mayChange: true })!.words).toBe('Nobody looks after it')
    expect(fact({})).toBeNull()
  })

  test('nothing is said while it is read, or where it is not told', () => {
    expect([fact(null, 'loading'), fact(null)]).toEqual([null, null])
  })
})

describe('what must not be touched in its code', () => {
  const mark = (number: number, more: Partial<DesignMark> = {}) =>
    ({ pointId: `p${number}`, number, title: `The total is rounded ${number}`, why: null, foundBy: null, foundAt: '2026-12-01T10:00:00.000Z', isDecided: true, difference: null, places: [], hasHiddenPlaces: false, isOfDocument: true, components: [], ...more }) as unknown as DesignMark
  const fact = (state: Parameters<typeof marksFact>[0]) => marksFact(state, { orgSlug: 'shop', project: project(), again: () => {} }, en)

  test('is a warning in the line, and has each entry when it is open', () => {
    const one = fact({ status: 'ready', value: [mark(3)] })!
    expect([one.words, one.isWarning]).toEqual(['Do not touch', true])
    expect(open(one)).toContain('The total is rounded 3')
    // the row says what it is: the block has no heading of its own
    expect(open(one)).not.toMatch(/<h[1-6]/)
    expect(fact({ status: 'ready', value: [mark(3), mark(4)] })!.words).toBe('Do not touch: 2 things')
  })

  test('what belongs to a component of the text stands in its card, not in the line', () => {
    expect(fact({ status: 'ready', value: [mark(3, { isOfDocument: false, components: ['PriceCheck'] })] })).toBeNull()
    expect(fact({ status: 'ready', value: [] })).toBeNull()
    expect(fact({ status: 'loading' })).toBeNull()
  })

  test('that it could not be read is said; a document that is gone or closed says so itself', () => {
    const failed = (status: number, code: string) => fact({ status: 'error', error: new PlatformApiError({ status, code, message: 'no' } as ConstructorParameters<typeof PlatformApiError>[0]) })
    expect(failed(500, 'internal')!.words).toBe('What must not be touched here could not be read.')
    expect([failed(404, 'not_found'), failed(403, 'forbidden')]).toEqual([null, null])
  })
})

test('the words of an open fact have no key of a translation in them', () => {
  expect(textOf(open(codeFact(['src/a.ts'], 1, 1, en)))).not.toContain('specs.')
})
