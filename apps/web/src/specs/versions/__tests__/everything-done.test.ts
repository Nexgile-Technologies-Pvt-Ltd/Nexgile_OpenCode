/**
 * **What happened** begins with everything that was done: which address shows what, what the server is asked for, and where a line
 * leads to. (The sentences: `../../__tests__/activity.test.ts`; the page in a browser: `e2e/specs/specs-versions.e2e.ts`.)
 */
import { describe, expect, test } from 'bun:test'
import { SPEC_ACTIVITY_AREAS, SpecActivityQuery, type SpecActivityEntry } from '@nexgile/platform-client'
import { activityRows } from '../../components/ActivityList'
import { en } from '../../__tests__/fixtures'
import { activityFiltersOfSearch, activityQuery, newerThan, NO_FILTERS, placeOfEntry, searchOfActivity, searchOfVersions, showsOfSearch, type TimelineDocument } from '../timeline-model'

const MIA = '00000000-0000-4000-8000-0000000000e1'
const SPEC = '00000000-0000-4000-8000-0000000000e3'
const [REQUIREMENTS, PRODUCT, GONE] = ['00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000d9']
const NO_ACTIVITY_FILTERS = { userId: '', by: '', about: '', since: '', until: '' } as const

const entry = (over: Partial<SpecActivityEntry>): SpecActivityEntry => ({ id: '1', verb: 'specs.comment.replied', objectType: 'spec_comment', objectId: 'c', source: 'person', sourceRef: null, chainDepth: 0, actorUserId: MIA, data: {}, at: '2026-12-01T10:00:00.000Z', ...over })
const document = (id: string, label: string, href: string): [string, TimelineDocument] => [id, { id, label, href, specId: null }]
const at = {
  orgSlug: 'acme',
  projectKey: 'SHOP',
  t: (key: string, values?: Record<string, string>) => en(key, values),
  specs: [{ id: SPEC, slug: 'checkout', title: 'Checkout' }],
  documents: new Map([document(REQUIREMENTS, 'Checkout — Requirements', '/o/acme/specs/SHOP/s/checkout/requirements'), document(PRODUCT, 'Who buys here', '/o/acme/specs/SHOP/product/product')]),
}
const place = (over: Partial<SpecActivityEntry>) => placeOfEntry(entry(over), at)

describe('what the address shows', () => {
  test('everything, until somebody chooses the versions or comes with what only versions have', () => {
    for (const search of ['', '?', '?since=2026-12-01', `?userId=${MIA}`, '?by=agent', '?show=nothing', '?kind=nothing', '?documentId=nothing']) expect([search, showsOfSearch(search)]).toEqual([search, 'all'])
    for (const search of ['?show=versions', `?documentId=${REQUIREMENTS}`, `?specId=${SPEC}`, '?kind=named', searchOfVersions(NO_FILTERS)]) expect([search, showsOfSearch(search)]).toEqual([search, 'versions'])
  })

  test('the filters of the versions stay beside the choice', () => {
    expect(searchOfVersions(NO_FILTERS)).toBe('?show=versions')
    expect(searchOfVersions({ ...NO_FILTERS, kind: 'named', since: '2026-12-01' })).toBe('?show=versions&kind=named&since=2026-12-01')
  })

  test('the filters of what was done: a person, or an agent, never both; what is none is left out', () => {
    expect(activityFiltersOfSearch(`?userId=${MIA}&since=2026-12-01`)).toEqual({ ...NO_ACTIVITY_FILTERS, userId: MIA, since: '2026-12-01' })
    expect(activityFiltersOfSearch(`?userId=${MIA}&by=agent`)).toEqual({ ...NO_ACTIVITY_FILTERS, by: 'agent' })
    expect(activityFiltersOfSearch('?by=somebody&since=yesterday&userId=mia&about=money')).toEqual(NO_ACTIVITY_FILTERS)
    expect(searchOfActivity(NO_ACTIVITY_FILTERS)).toBe('')
    expect(searchOfActivity({ ...NO_ACTIVITY_FILTERS, by: 'automation', until: '2026-12-02' })).toBe('?by=automation&until=2026-12-02')
  })

  test('one place of the menu, beside a person and days: it stays in the address and the server is asked for it', () => {
    const filters = activityFiltersOfSearch(`?about=settings&userId=${MIA}`)
    expect(filters).toEqual({ ...NO_ACTIVITY_FILTERS, userId: MIA, about: 'settings' })
    expect(activityFiltersOfSearch(searchOfActivity(filters))).toEqual(filters)
    expect(showsOfSearch('?about=settings')).toBe('all')
    expect(activityQuery(filters, 50)).toEqual({ limit: 50, userId: MIA, area: 'settings' })
    for (const area of SPEC_ACTIVITY_AREAS) expect(SpecActivityQuery.safeParse(activityQuery({ ...NO_ACTIVITY_FILTERS, about: area }, 50)).success).toBe(true)
  })
})

test('a value that changed: its line opens the page with the list of its places, where it can still be taken back', () => {
  const id = '00000000-0000-4000-8000-0000000000f1'
  expect(place({ verb: 'specs.value_change.changed', objectType: 'value_change', objectId: id, documentId: REQUIREMENTS })).toEqual({ label: 'Checkout — Requirements', href: `/o/acme/specs/SHOP/s/checkout/requirements?value=${id}` })
})

test('the server is asked for whole days of the person, and takes what it is asked', () => {
  expect(activityQuery(NO_ACTIVITY_FILTERS, 50)).toEqual({ limit: 50 })
  const query = activityQuery({ ...NO_ACTIVITY_FILTERS, userId: MIA, since: '2026-12-01', until: '2026-12-01' }, 50, 'next')
  expect(query).toMatchObject({ limit: 50, cursor: 'next', userId: MIA })
  expect(Date.parse(String(query.until)) - Date.parse(String(query.since))).toBe(24 * 3_600_000)
  expect(SpecActivityQuery.safeParse(query).success).toBe(true)
  expect(activityQuery({ ...NO_ACTIVITY_FILTERS, by: 'agent' }, 50)).toEqual({ limit: 50, source: 'agent' })
})

describe('where a line leads to', () => {
  test('to what it names by a key', () => {
    expect(place({ data: { item: 'SHOP-12' } })).toEqual({ label: 'SHOP-12', href: '/o/acme/specs/SHOP/items/SHOP-12' })
    expect(place({ data: { bug: 'BUG-3' } })).toEqual({ label: 'BUG-3', href: '/o/acme/specs/SHOP/tests/bugs/3' })
    expect(place({ data: { case: 'TC-7' } })).toEqual({ label: 'TC-7', href: '/o/acme/specs/SHOP/tests/cases/7' })
    expect(place({ data: { request: 'CR-4' } })).toEqual({ label: 'CR-4', href: '/o/acme/specs/SHOP/changes/CR-4' })
    expect(place({ data: { point: 'OP-5' } })).toEqual({ label: 'OP-5', href: '/o/acme/specs/SHOP/open-points/OP-5' })
  })

  test('nowhere for a thing that was deleted before the lines kept names: its page is gone', () => {
    expect(place({ verb: 'specs.work_item.updated', objectType: 'work_item', objectId: GONE, data: { item: 'SHOP-12' } })).toBeNull()
    expect(place({ verb: 'specs.test_bug.updated', objectType: 'test_bug', objectId: GONE, data: { bug: 'BUG-3' } })).toEqual({ label: 'BUG-3', href: null })
    expect(place({ verb: 'specs.work_item.updated', objectType: 'work_item', objectId: GONE, data: { item: 'SHOP-12' }, about: { name: 'Card payment' } })).toEqual({ label: 'SHOP-12 Card payment', href: '/o/acme/specs/SHOP/items/SHOP-12' })
  })

  test('to its document by name, else to its spec, at the phase it is about', () => {
    expect(place({ documentId: REQUIREMENTS, specId: SPEC })).toEqual({ label: 'Checkout — Requirements', href: '/o/acme/specs/SHOP/s/checkout/requirements' })
    expect(place({ documentId: PRODUCT })?.label).toBe('Who buys here')
    expect(place({ verb: 'specs.phase.approval_added', objectType: 'spec', objectId: SPEC, data: { phase: 'design' } })).toEqual({ label: 'Checkout', href: '/o/acme/specs/SHOP/s/checkout/design' })
    expect(place({ verb: 'specs.phase.created', specId: SPEC, data: { phase: 'alpha' } })?.href).toBe('/o/acme/specs/SHOP/s/checkout')
  })

  test('to what the platform names: a release, a file, also one that is deleted, by its name alone', () => {
    const release = { verb: 'specs.release.updated', objectType: 'release', objectId: GONE }
    expect(place({ ...release, about: { name: 'Release 2.4' } })).toEqual({ label: 'Release 2.4', href: `/o/acme/specs/SHOP/releases#release-${GONE}` })
    expect(place({ ...release, verb: 'specs.release.deleted', about: { name: 'Release 2.4', isGone: true } })).toEqual({ label: 'Release 2.4', href: null })
    // the document as this page knows it, unless it is deleted; one that this page did not read by its name, with its versions
    const text = { verb: 'specs.document.changed', objectType: 'spec_document', objectId: REQUIREMENTS, documentId: REQUIREMENTS, specId: SPEC }
    expect(place({ ...text, about: { name: 'Requirements' } })?.label).toBe('Checkout — Requirements')
    expect(place({ ...text, about: { name: 'Requirements', isGone: true } })).toEqual({ label: 'Requirements', href: null })
    expect(place({ ...text, objectId: GONE, documentId: GONE, specId: undefined, about: { name: 'Interview with Ana' } })).toEqual({ label: 'Interview with Ana', href: `/o/acme/specs/SHOP/history?documentId=${GONE}` })
    // a ticket that was made of a work item is looked for by the work item, not by the tracker
    expect(place({ verb: 'specs.tracker.ticket_made', objectType: 'tracker_project', data: { item: 'SHOP-12' }, about: { name: 'Shop in Jira' } })?.label).toBe('SHOP-12')
    // the sentence of a deleted spec has its name already
    expect(place({ verb: 'specs.spec.deleted', objectType: 'spec', objectId: GONE, about: { name: 'Checkout', isGone: true } })).toBeNull()
  })

  test('nowhere, when it was deleted, when the page does not know it, or when a key is none', () => {
    expect(place({ verb: 'specs.work_item.deleted', data: { item: 'SHOP-12' } })).toBeNull()
    expect(place({ verb: 'specs.spec.deleted', objectType: 'spec', objectId: SPEC })).toBeNull()
    expect(place({ documentId: GONE })).toBeNull()
    expect(place({ data: { item: '<b>', bug: 'BUG-', case: 7, point: 'x' } })).toBeNull()
    expect(place({ verb: 'specs.member.added', objectType: 'user', objectId: MIA })).toBeNull()
  })
})

test('entries that say the same about two documents are two lines, and one about each', () => {
  const lookup = { person: () => 'Mia', spec: () => null }
  const entries = [entry({ id: '4', documentId: REQUIREMENTS }), entry({ id: '3', documentId: REQUIREMENTS }), entry({ id: '2', documentId: PRODUCT }), entry({ id: '1', documentId: PRODUCT })]
  const rows = (placeOf?: (one: SpecActivityEntry) => string) => activityRows(entries, lookup, (key, values) => en(key, values), placeOf).map(({ entry: { id }, count }) => [id, count])
  expect(rows((one) => placeOfEntry(one, at)?.href ?? '')).toEqual([['4', 2], ['2', 2]])
  // without places they say the same, so they are one line
  expect(rows()).toEqual([['4', 4]])
})

test('what came after the newest line that is shown', () => {
  const shown = [{ id: '5' }, { id: '4' }, { id: '3' }]
  const page = (ids: string, nextCursor: string | null = null) => ({ items: [...ids].map((id) => ({ id })), nextCursor })
  const ids = (ofPage: ReturnType<typeof page>, known = shown) => { const { entries, isAll } = newerThan(ofPage, known); return [entries.map(({ id }) => id).join(''), isAll] }
  expect(ids(page('76543', 'c'))).toEqual(['76', true])
  expect(ids(page('543', 'c'))).toEqual(['', true])
  // the newest one shown is gone meanwhile, or the answer is older than the lines
  expect(ids(page('7643', 'c'))).toEqual(['76', true])
  expect(ids(page('43', 'c'))).toEqual(['', true])
  // more than a page came: there may be others below it
  expect(ids(page('98', 'c'))).toEqual(['98', false])
  expect(ids(page('98'))).toEqual(['98', true])
})
