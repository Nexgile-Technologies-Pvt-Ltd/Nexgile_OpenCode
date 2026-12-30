/** SPC-06 step 6: the project timeline's filters (from the address, as a query) and the documents it links. */
import { expect, test } from 'bun:test'
import { PROJECT_LEVEL_DOC_KINDS } from '@nexgile/platform-client'
import { dayBoundary, filtersOfSearch, NO_FILTERS, notesToName, PROJECT_DOC_QUERIES, searchOfFilters, timelineDocuments, timelineQuery } from '../timeline-model'
import { DOC, SPEC } from './fixtures'

test('the address narrows to a document; anything but an id is ignored', () => {
  expect(filtersOfSearch(`?documentId=${DOC}`)).toEqual({ ...NO_FILTERS, documentId: DOC })
  expect(filtersOfSearch('?documentId=<script>')).toEqual(NO_FILTERS)
  expect(filtersOfSearch('')).toEqual(NO_FILTERS)
})

test('the address keeps every filter, for a reload, a link and Back', () => {
  const filters = { specId: SPEC, documentId: DOC, userId: SPEC, kind: 'approval' as const, since: '2026-12-01', until: '2026-12-02' }
  expect(filtersOfSearch(searchOfFilters(filters))).toEqual(filters)
  expect(searchOfFilters({ ...NO_FILTERS, kind: 'named' })).toBe('?kind=named')
  expect(searchOfFilters(NO_FILTERS)).toBe('')
  expect(filtersOfSearch('?kind=zzz&since=yesterday&until=2026-13&userId=me&specId=<b>')).toEqual(NO_FILTERS)
})

test('a knowledge note is named and opens in the editor; its name is asked for once', () => {
  const versions = [{ documentId: DOC, documentKind: 'knowledge' }, { documentId: DOC, documentKind: 'knowledge' }, { documentId: SPEC, documentKind: 'design' }] as never
  expect(notesToName(versions, new Map())).toEqual([DOC])
  const docs = timelineDocuments('acme-dev', 'NEX', [], [], [], [{ id: DOC, name: 'Rules for deputies' }])
  expect(docs.get(DOC)).toEqual({ id: DOC, label: 'Rules for deputies', href: `/o/acme-dev/specs/knowledge/${DOC}`, specId: null })
  expect(notesToName(versions, docs)).toEqual([])
})

test('the query holds the filters that are set; days run from the start of the first to the end of the last', () => {
  expect(timelineQuery(NO_FILTERS, 50)).toEqual({ limit: 50 })
  const q = timelineQuery({ specId: SPEC, documentId: DOC, userId: 'u1', kind: 'named', since: '2026-12-01', until: '2026-12-02' }, 50, 'c1')
  expect(q).toEqual({ limit: 50, cursor: 'c1', specId: SPEC, documentId: DOC, userId: 'u1', kind: 'named', since: dayBoundary('2026-12-01', false)!, until: dayBoundary('2026-12-02', true)! })
  expect(new Date(q.until!).getTime() - new Date(q.since!).getTime()).toBe(2 * 24 * 3600_000)
  expect(new Date(q.since!).getHours()).toBe(0)
  expect(dayBoundary('yesterday', false)).toBeNull()
  expect(timelineQuery({ ...NO_FILTERS, since: 'nope' }, 10)).toEqual({ limit: 10 })
})

test("a spec's documents link to the spec on that document; a project document by its name", () => {
  const docs = timelineDocuments(
    'acme-dev',
    'NEX',
    [{ id: SPEC, slug: 'checkout', title: 'Checkout', documents: [{ id: DOC, kind: 'requirements', title: 'Requirements' }] }],
    [{ id: 'pd1', kind: 'steering', name: 'tech', title: 'Tech stack' }],
  )
  expect(docs.get(DOC)).toEqual({ id: DOC, label: 'Checkout — Requirements', href: '/o/acme-dev/specs/NEX/s/checkout/requirements', specId: SPEC })
  expect(docs.get('pd1')).toEqual({ id: 'pd1', label: 'Tech stack', href: '/o/acme-dev/specs/NEX/product/tech', specId: null })
})

test('design documents, features and skills are named too and open on their own pages', () => {
  const docs = timelineDocuments('acme-dev', 'NEX', [], [
    { id: 'd1', kind: 'system_design', name: 'basket', title: 'Basket service' },
    { id: 'f1', kind: 'feature', name: 'gift-cards', title: 'Gift cards' },
    { id: 's1', kind: 'skill', name: 'run-tests', title: 'Run tests' },
  ])
  expect([...docs.values()].map((d) => [d.label, d.href, d.skill === true])).toEqual([
    ['Basket service', '/o/acme-dev/specs/NEX/design/basket', false],
    ['Gift cards', '/o/acme-dev/specs/NEX/features/gift-cards', false],
    ['Run tests', '/o/acme-dev/specs/NEX/skills/run-tests', true],
  ])
})

test('the page asks for every kind of document that belongs to no spec', () => {
  const answered = (query: { kind?: string }) => (query.kind ? [query.kind] : ['product', 'steering']) // what `specs.projectDocs.list` answers
  expect(PROJECT_DOC_QUERIES.flatMap(answered).sort()).toEqual([...PROJECT_LEVEL_DOC_KINDS].sort())
})

test('two features of one title are told apart in the history', () => {
  const docs = timelineDocuments('acme-dev', 'NEX', [], [
    { id: 'f1', kind: 'feature', name: 'basket', title: 'Basket' },
    { id: 'f2', kind: 'feature', name: 'basket-2', title: 'Basket' },
  ])
  expect([...docs.values()].map((d) => [d.label, d.href])).toEqual([['Basket (basket)', '/o/acme-dev/specs/NEX/features/basket'], ['Basket (basket-2)', '/o/acme-dev/specs/NEX/features/basket-2']])
})
