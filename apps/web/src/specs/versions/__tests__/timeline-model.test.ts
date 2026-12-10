/** SPC-06 step 6: the project timeline's filters (from the address, as a query) and the documents it links. */
import { expect, test } from 'bun:test'
import { dayBoundary, filtersOfSearch, NO_FILTERS, timelineDocuments, timelineQuery } from '../timeline-model'
import { DOC, SPEC } from './fixtures'

test('the address narrows to a document; anything but an id is ignored', () => {
  expect(filtersOfSearch(`?documentId=${DOC}`)).toEqual({ ...NO_FILTERS, documentId: DOC })
  expect(filtersOfSearch('?documentId=<script>')).toEqual(NO_FILTERS)
  expect(filtersOfSearch('')).toEqual(NO_FILTERS)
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
    [{ id: 'pd1', name: 'tech', title: 'Tech stack' }],
  )
  expect(docs.get(DOC)).toEqual({ id: DOC, label: 'Checkout — Requirements', href: '/o/acme-dev/specs/NEX/s/checkout/requirements', specId: SPEC })
  expect(docs.get('pd1')).toEqual({ id: 'pd1', label: 'Tech stack', href: '/o/acme-dev/specs/NEX/product/tech', specId: null })
})
