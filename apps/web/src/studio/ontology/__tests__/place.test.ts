/** The address of the review of the map (ONT-6): it keeps the filters and what is open, and an address that somebody typed breaks nothing. */
import { expect, test } from 'bun:test'
import { askFor, filterCount, NO_FILTERS, placeOf, queryOf, type MapPlace } from '../place'

const search = (query: Record<string, string | null>) => new URLSearchParams(Object.entries(query).filter((pair): pair is [string, string] => pair[1] !== null)).toString()
const NOTHING_OPEN: MapPlace = { filters: NO_FILTERS, view: null, entry: null, page: null, work: null }

test('what is open and every filter come back from the address as they were', () => {
  const places: MapPlace[] = [
    { ...NOTHING_OPEN },
    { filters: { state: 'approved', kind: 'action', risk: 'high', owner: 'role:finance-lead', source: 'document Handbook & rules.pdf', search: 'größe 退款 المبلغ 🙂' }, entry: { kind: 'rule', id: 'refund-limit' }, view: 'questions', page: null, work: null },
    { filters: { ...NO_FILTERS, state: 'all', owner: 'none' }, view: 'all', entry: null, page: 'together', work: null },
    { ...NOTHING_OPEN, page: 'drafts' },
    { ...NOTHING_OPEN, page: 'people' },
    { ...NOTHING_OPEN, page: 'number', view: 'questions' },
    { ...NOTHING_OPEN, page: 'database', work: '0190c6e2-7f1e-7abc-8def-0123456789ab' },
    { ...NOTHING_OPEN, page: 'texts', texts: { source: null, show: null, call: null } },
    { ...NOTHING_OPEN, page: 'texts', texts: { source: { kind: 'service', ref: 'shop & größe v2.yaml' }, show: 'open', call: 'read/ord-st-get' } },
    { ...NOTHING_OPEN, page: 'texts', texts: { source: { kind: 'tool', ref: 'crm' }, show: null, call: 'action/close-case' } },
  ]
  for (const place of places) expect(placeOf(`?${search(queryOf(place))}`)).toEqual(place)
  // the list that waits is the usual one, so its address stays short
  expect(search(queryOf(places[0]!))).toBe('')
})

test('what no address of ours says is left out', () => {
  for (const wrong of ['?state=x&kind=y&risk=z&page=w', '?entry=', '?entry=rule', '?entry=rule/', '?entry=dream/a', `?entry=rule/${'a'.repeat(65)}`, '?entry=../../a', '?owner=&source=&search=', '?view=x', '?work=0190c6e2-7f1e-7abc-8def-0123456789ab']) {
    expect(placeOf(wrong), wrong).toEqual(NOTHING_OPEN)
  }
  expect(placeOf('?page=database&work=../../a')).toEqual({ ...NOTHING_OPEN, page: 'database' })
  // the page of better texts opens with what fits, whatever else the address says
  for (const wrong of ['&of=shop.yaml', '&of=document%20a.pdf', '&of=service%20', '&show=x', '&call=rule/a', '&call=read', '&call=read/../a', `&call=read/${'a'.repeat(65)}`]) {
    expect(placeOf(`?page=texts${wrong}`), wrong).toEqual({ ...NOTHING_OPEN, page: 'texts', texts: { source: null, show: null, call: null } })
  }
  // an entry is on top of a page
  expect(placeOf('?entry=rule/a&page=drafts')).toMatchObject({ entry: { kind: 'rule', id: 'a' }, page: null })
  const long = placeOf(`?search=${'a'.repeat(500)}&owner=${'b'.repeat(500)}&source=${'c'.repeat(2_000)}`).filters
  expect([long.search.length, long.owner!.length, long.source!.length]).toEqual([200, 300, 1_100])
})

test('the service gets only the filters that are set', () => {
  expect(askFor(NO_FILTERS)).toEqual({ state: 'open' })
  expect(askFor({ state: 'all', kind: 'link', risk: 'low', owner: 'none', source: 'database a', search: '  b ' })).toEqual({ state: 'all', kind: 'link', risk: 'low', owner: 'none', source: 'database a', search: 'b' })
  expect(askFor({ ...NO_FILTERS, search: '   ' })).toEqual({ state: 'open' })
  // the state and the words stand outside the folded filters, so they do not count there
  expect([filterCount(NO_FILTERS), filterCount({ ...NO_FILTERS, state: 'all', search: 'a' }), filterCount({ ...NO_FILTERS, kind: 'rule', owner: 'none' })]).toEqual([0, 0, 2])
})
