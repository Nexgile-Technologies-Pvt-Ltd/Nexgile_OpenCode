/** What somebody chooses from stands by name, whatever order the server gives: specs come with the last changed first. */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { formatDateTime } from '../../format'
import { byName, byTitle, datesApart, documentsApart, nameInWhole, projectsApart, withNames } from '../by-name'
import { allSpecs } from '../every-page'
import { managersOf } from '../project-people'

describe('by name', () => {
  test('numbers by their value, large and small letters and accents beside each other', () => {
    expect(byTitle(['Step 10', 'step 2', 'Émile', 'Zeta', 'eagle', 'Step 1', 'Äpfel', 'apple'].map((title) => ({ title }))).map((x) => x.title)).toEqual(['Äpfel', 'apple', 'eagle', 'Émile', 'Step 1', 'step 2', 'Step 10', 'Zeta'])
  })

  test('who has no name comes last, and the same name keeps its order', () => {
    expect(byName([{ name: null, n: 1 }, { name: 'Mia', n: 2 }, { name: ' ', n: 3 }, { name: 'mia', n: 4 }, { name: 'Adam', n: 5 }], (x) => x.name).map((x) => x.n)).toEqual([5, 2, 4, 1, 3])
  })

  test('the list that was given stays as it is', () => {
    const given = [{ title: 'b' }, { title: 'a' }]
    expect(byName(given, (x) => x.title)).not.toBe(given)
    expect(given.map((x) => x.title)).toEqual(['b', 'a'])
  })
})

describe('the lists to choose from, over all their pages', () => {
  const person = (n: number, displayName: string | null, role = 'editor') => ({ userId: `u${n}`, displayName, role, email: `u${n}@acme.test` })
  const client = {
    call: async (_route: string, { query }: { query: { cursor?: string } }) =>
      query.cursor === 'two' ? { items: [{ title: 'branch 2' }], nextCursor: null } : { items: [{ title: 'Payments' }, { title: 'Branch 10' }], nextCursor: 'two' },
  } as never

  test('who manages a project: its own first, then the others, each by name', () => {
    const own = [person(1, 'Zoe', 'owner'), person(2, 'Adam', 'admin'), person(3, 'Mia', 'editor')]
    const org = [person(4, 'Olivia', 'owner'), person(5, 'Ben', 'admin'), person(1, 'Zoe', 'owner')]
    expect(managersOf(own as never, org as never).map((m) => m.displayName)).toEqual(['Adam', 'Zoe', 'Ben', 'Olivia'])
  })

  test('specs', async () => {
    expect((await allSpecs(client, { orgId: 'o', projectId: 'p' })).map((s) => s.title)).toEqual(['branch 2', 'Branch 10', 'Payments'])
  })
})

describe('two of one name', () => {
  setupI18n()
  const doc = (id: string, title: string, name = id) => ({ id, title, name })
  const labels = (map: ReadonlyMap<string, string>) => [...map.values()]

  test('a document by its short name, only where another one has the title, however that is written', () => {
    expect(labels(documentsApart([doc('basket', 'Basket'), doc('pay', 'Payment'), doc('basket-2', ' basket'), doc('basket-3', 'BASKET  ')]))).toEqual(['Basket (basket)', 'Payment', ' basket (basket-2)', 'BASKET   (basket-3)'])
    expect(labels(documentsApart([]))).toEqual([])
    expect(labels(documentsApart([doc('a', 'Basket'), doc('b', 'Baskets'), doc('c', 'Básket')]))).toEqual(['Basket', 'Baskets', 'Básket'])
  })

  test('one without a title goes by its name, and one that stands there twice is no twin of itself', () => {
    expect(labels(documentsApart([doc('notes', ''), doc('notes-2', '')]))).toEqual(['notes', 'notes-2'])
    const same = doc('basket', 'Basket')
    expect(labels(documentsApart([same, { ...same }]))).toEqual(['Basket'])
  })

  test('nothing is said where nothing is known that tells them apart', () => {
    expect(labels(documentsApart([doc('1', 'Basket', ''), doc('2', 'Basket', 'basket-2')]))).toEqual(['Basket', 'Basket (basket-2)'])
  })

  test('where all that is known is the same too they are numbered, so that no line stands in a list twice', () => {
    expect(labels(documentsApart([doc('2', 'Basket', ''), doc('1', 'Basket', '')]))).toEqual(['Basket (2)', 'Basket (1)'])
    const at = '2026-12-29T09:05:10.000Z'
    const inOneGo = labels(datesApart([{ id: 'b', name: 'Returns', at }, { id: 'a', name: 'Returns', at: at.replace(':10.', ':40.') }], (e) => e.name, 'created', (e) => e.at))
    expect(inOneGo.map((l) => l.replace(/^Returns \(created Dec 29, 2026, .+ · (\d)\)$/, '$1'))).toEqual(['2', '1'])
  })

  test('a name written from right to left is set apart from what is said of it', () => {
    expect(labels(documentsApart([doc('sal', 'سلة'), doc('sal-2', 'سلة')]))).toEqual(['\u2068سلة\u2069 (sal)', '\u2068سلة\u2069 (sal-2)'])
  })

  test('a project by its key', () => {
    const projects = [{ id: '1', name: 'Storefront', key: 'SHOP' }, { id: '2', name: 'storefront', key: 'SHOPB' }, { id: '3', name: 'Till', key: 'TILL' }]
    expect(labels(projectsApart(projects))).toEqual(['Storefront (SHOP)', 'storefront (SHOPB)', 'Till'])
    const named = withNames(projects, projectsApart(projects))
    expect(named.map((p) => p.name)).toEqual(['Storefront (SHOP)', 'storefront (SHOPB)', 'Till'])
    // what needs no other name is the same object, so that nothing is drawn again for it
    expect(named[2]).toBe(projects[2]!)
    expect(withNames(projects, new Map())).toEqual(projects)
  })

  test('what has a name alone goes by its day, and those of one day by the minute', () => {
    const run = (id: string, name: string, at: string) => ({ id, name, at })
    const runs = [run('1', 'Before the release', '2026-12-28T09:05:00.000Z'), run('2', 'Before the release', '2026-12-29T09:05:00.000Z'), run('3', 'before the release', '2026-12-29T15:30:00.000Z'), run('4', 'After it', '2026-12-29T15:30:00.000Z')]
    expect(labels(datesApart(runs, (r) => r.name, 'created', (r) => r.at)).map((l) => l.replace(/\u202f/g, ' '))).toEqual([
      'Before the release (created Dec 28, 2026)', `Before the release (created ${at('2026-12-29T09:05:00.000Z')})`, `before the release (created ${at('2026-12-29T15:30:00.000Z')})`, 'After it',
    ])
    expect(labels(datesApart(runs.slice(0, 2), (r) => r.name, 'changed', (r) => r.at))).toEqual(['Before the release (changed Dec 28, 2026)', 'Before the release (changed Dec 29, 2026)'])
    expect(labels(datesApart(runs.slice(0, 2), (r) => r.name, 'since', (r) => r.at))[0]).toBe('Before the release (since Dec 28, 2026)')
  })
})

/** With the time, as the machine that runs the test says it. */
const at = (time: string) => formatDateTime(time).replace(/\u202f/g, ' ')

describe('a part of something by both names', () => {
  test('a name in Arabic is held, every other one stays letter for letter', () => {
    expect(nameInWhole('Checkout', 'Requirements')).toBe('Checkout: Requirements')
    expect(nameInWhole('سلة', 'Requirements')).toBe('\u2068سلة\u2069: Requirements')
    expect(nameInWhole('سلة', 'عقد')).toBe('\u2068سلة\u2069: \u2068عقد\u2069')
    expect([nameInWhole(null, 'سلة'), nameInWhole('', 'Handbook')]).toEqual(['سلة', 'Handbook'])
  })
})
