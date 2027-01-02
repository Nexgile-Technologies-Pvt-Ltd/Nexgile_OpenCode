import { expect, test } from 'bun:test'
import { addressOf, FIELDS, type Filter, filterOf, isMore, isNot, keptOf, queryOf, timeOfBar, valuesOf, withFields, withPart, withTime, withValues } from '../filter.ts'

const read = (text: string): Filter => filterOf(new URLSearchParams(text))

test('without a word of a filter it is the last seven days, and with one of them it is all of the time', () => {
  for (const text of ['', '?show=list', '?view=1', '?something=else', '?state=', '?state=%20']) expect(read(text)).toEqual({ last: '7d' })
  expect(read('?time=all')).toEqual({})
  // an address from before the charts finds what it always found
  expect(read('?state=failed')).toEqual({ state: 'failed' })
  expect(read('?search=INV-7&state=failed,overdue&ended=24')).toEqual({ search: 'INV-7', state: 'failed,overdue', endedWithinHours: '24' })
  expect(read('?before=2026-12-24~run')).toEqual({})
  // Studio leads here from a proof, about all of the time
  expect([read('?proof=texts'), read('?proof=roles')]).toEqual([{ proof: 'texts' }, { last: '7d' }])
})

test('the address holds the whole filter, and the same address is the same filter', () => {
  const all: Filter = {
    last: '30d', package: 'bookings', workflow: 'pay', agent: 'refund-booker', tool: 'get-invoice', search: 'Ärger & Söhne 🧾 #1', state: 'failed,overdue', release: 'r1', who: 'p1', startedBy: 'person',
    model: 'own/made-up:1', longerThanMs: '10000', dearerThanUsd: '0.05', error: 'unavailable', choice: 'supplier:south', tag: 'to look at, 50% off', costCentre: '4711 & more', endedWithinHours: '168', proof: 'texts,stops', has: 'wait,-file',
    moreTokensThan: '4000', fewerTokensThan: '90000', moreThinkingThan: '10', firstWordOverMs: '2000', scoreFrom: '1.5', scoreTo: '5', mark: 'bad', severity: 'high,critical', rule: 'own/Discounts, large ones\nvalue/iban', channel: 'teams,-', language: 'de,-', conversation: 'talk-1', case: 'case-1,case-2',
    document: 'knowledge/price-lists/Lamps, 2027\nhttps://intranet.example/prices', documentVersion: '3,4', documentBy: 'touched', not: 'agent,tag',
  }
  expect(FIELDS.filter((field) => all[field] === undefined)).toEqual(['from', 'to'])
  expect(read(addressOf(all, { isList: true, view: 'v1', before: 'x' }))).toEqual(all)
  for (const filter of [{}, { last: '7d' }, { last: '90d' }, { from: '2026-12-01', to: '2026-12-24' }, { to: '2026-12-24' }, { state: 'done' }] satisfies Filter[]) {
    expect(read(addressOf(filter))).toEqual(filter)
    expect(read(addressOf(filter, { view: 'v1' }))).toEqual(filter)
    expect(read(addressOf(filter, { before: '2026-12-24~run' }))).toEqual(filter)
  }
  expect(addressOf({ last: '7d' })).toBe('')
  expect(addressOf({ last: '7d' }, { isList: true })).toBe('?show=list')
  expect(addressOf({})).toBe('?time=all')
  for (const has of ['sources', 'sources_refused', 'sources,-sources_unmatched', 'answers_untrue', 'answers_unsourced,-answers_untrue', 'answers_incomplete']) expect(read(addressOf({ has }))).toEqual({ has })
  // an address that somebody has kept since long keeps its words
  expect(addressOf({ state: 'done', endedWithinHours: '24' })).toBe('?state=done&ended=24')
})

test('the versions of a document, and what rests on it, say nothing without the document', () => {
  const filter: Filter = { last: '7d', document: 'knowledge/price-lists/prices', documentVersion: '3', documentBy: 'touched', not: 'document' }
  expect(withFields(filter, { document: undefined })).toEqual({ last: '7d' })
  expect(withValues(filter, 'document', [], false)).toEqual({ last: '7d' })
  expect(read('?documentVersion=3&documentBy=touched&state=done')).toEqual({ state: 'done' })
  // the run itself has read it: that is what the filter says without a word
  expect(read('?document=knowledge/a/b&documentBy=read')).toEqual({ document: 'knowledge/a/b' })
})

test('what nobody can choose counts as nothing, and days go before a time until now', () => {
  expect(read('?last=5y&state=broken&ended=3')).toEqual({ last: '7d' })
  expect(read('?state=done,broken')).toEqual({ last: '7d' })
  for (const text of ['has=file,dog', 'has=--file', 'mark=good,none', 'language=german', 'moreTokensThan=-1', 'moreTokensThan=1e3', 'scoreFrom=0', 'scoreTo=5.5', 'firstWordOverMs=2.5']) expect({ text, filter: read(`?${text}`) }).toEqual({ text, filter: { last: '7d' } })
  expect(read('?last=24h&from=2026-12-24')).toEqual({ from: '2026-12-24' })
})

test('the route gets numbers where it wants numbers', () => {
  expect(queryOf({ moreTokensThan: '0', fewerTokensThan: '9', moreThinkingThan: '1', firstWordOverMs: '2', scoreFrom: '1.5', scoreTo: '5', not: 'agent' })).toEqual({ moreTokensThan: 0, fewerTokensThan: 9, moreThinkingThan: 1, firstWordOverMs: 2, scoreFrom: 1.5, scoreTo: 5, not: 'agent' } as never)
  expect(queryOf({ last: '7d', longerThanMs: '10000', endedWithinHours: '24', dearerThanUsd: '0.05' })).toEqual({ last: '7d', longerThanMs: 10000, endedWithinHours: 24, dearerThanUsd: '0.05' })
})

test('a field that is taken away is gone, and one time takes the place of the other', () => {
  expect(withFields({ state: 'done', model: 'm' }, { state: '', tag: 'x' })).toEqual({ model: 'm', tag: 'x' })
  expect(withTime({ last: '7d', state: 'done' }, { from: '2026-12-24', to: '2026-12-24' })).toEqual({ state: 'done', from: '2026-12-24', to: '2026-12-24' })
  expect(withTime({ from: '2026-12-24', state: 'done' }, {})).toEqual({ state: 'done' })
  // everything but the time is cleared
  expect(withTime({}, { last: '30d', state: 'done', tag: 'x' } as Filter)).toEqual({ last: '30d' })
})

test('several values stand together, those with a comma in their name on a line each, and all but these are named beside them', () => {
  const one = withValues({ last: '7d' }, 'tag', ['late', 'a, b'], true)
  expect(one).toEqual({ last: '7d', tag: 'late\na, b', not: 'tag' })
  expect([valuesOf(one, 'tag'), isNot(one, 'tag'), isNot(one, 'state')]).toEqual([['late', 'a, b'], true, false])
  expect(read(addressOf(one))).toEqual(one)
  expect(withValues(one, 'state', ['done', 'failed'], false)).toEqual({ ...one, state: 'done,failed' })
  expect(withValues(one, 'state', ['done'], true)).toEqual({ ...one, state: 'done', not: 'tag,state' })
  // with the last value goes what asked it the other way round
  for (const none of [withValues(one, 'tag', [], true), withFields(one, { tag: '' })]) expect(none).toEqual({ last: '7d' })
  expect(read('?not=agent')).toEqual({ last: '7d' })
  expect(read('?agent=clerk&not=agent,cost')).toEqual({ agent: 'clerk' })
})

test('several things of packages each say of which one they are', () => {
  const agents = ['refunds/clerk', 'help/writer']
  expect(withValues({ package: 'refunds', agent: 'clerk', tool: 'pay' }, 'agent', agents, false)).toEqual({ agent: agents.join(), tool: 'refunds/pay' })
  expect(withValues({}, 'agent', ['refunds/clerk'], true)).toEqual({ agent: 'refunds/clerk', not: 'agent' })
  // whoever asked for a package alone goes on with it, as long as everything is of this one
  expect(withValues({ package: 'refunds' }, 'agent', ['refunds/clerk', 'refunds/helper'], false)).toEqual({ package: 'refunds', agent: 'refunds/clerk,refunds/helper' })
  expect(withValues({ package: 'refunds' }, 'agent', agents, false)).toEqual({ agent: agents.join() })
  // and one more of them beside several
  expect(withPart({ agent: agents.join() }, 'tool', { package: 'help', id: 'find' })).toEqual({ agent: agents.join(), tool: 'help/find' })
  expect(withPart({ agent: 'refunds/clerk', not: 'agent' }, 'agent', { package: 'help', id: 'writer' })).toEqual({ package: 'help', agent: 'writer' })
})

test('a tool brings its package, and what was asked of another package goes', () => {
  const one = withPart({ state: 'done' }, 'tool', { package: 'bookings', id: 'get-invoice' })
  expect(one).toEqual({ state: 'done', package: 'bookings', tool: 'get-invoice' })
  expect(withPart(one, 'workflow', { package: 'bookings', id: 'pay' })).toEqual({ state: 'done', package: 'bookings', tool: 'get-invoice', workflow: 'pay' })
  expect(withPart(one, 'agent', { package: 'refunds', id: 'clerk' })).toEqual({ state: 'done', package: 'refunds', agent: 'clerk' })
  expect(withPart(one, 'tool', null)).toEqual({ state: 'done' })
  expect(withPart({ package: 'bookings', workflow: 'pay', tool: 'x' }, 'tool', null)).toEqual({ package: 'bookings', workflow: 'pay' })
})

test('a view never keeps what somebody searched for', () => {
  expect(keptOf({ last: '7d', search: 'Ada Example', state: 'done' })).toEqual({ last: '7d', state: 'done' })
})

test('the time alone is no filter that one clears', () => {
  expect([{}, { last: '30d' }, { from: '2026-12-24' }].map((filter) => isMore(filter as Filter))).toEqual([false, false, false])
  expect(isMore({ search: 'x' })).toBe(true)
  expect(isMore({ moreTokensThan: '1' })).toBe(true)
})

test('a bar of whole days becomes days of the area, also when the clock changes, and an hour stays an hour', () => {
  expect(timeOfBar({ from: '2026-12-23T15:00:00.000Z', to: '2026-12-24T15:00:00.000Z' }, 'Asia/Tokyo')).toEqual({ from: '2026-12-24', to: '2026-12-24' })
  // 25 hours in Berlin
  expect(timeOfBar({ from: '2026-10-24T22:00:00.000Z', to: '2026-10-25T23:00:00.000Z' }, 'Europe/Berlin')).toEqual({ from: '2026-10-25', to: '2026-10-25' })
  expect(timeOfBar({ from: '2026-12-20T23:00:00.000Z', to: '2026-12-27T23:00:00.000Z' }, 'Europe/Berlin')).toEqual({ from: '2026-12-21', to: '2026-12-27' })
  expect(timeOfBar({ from: '2026-12-24T09:00:00.000Z', to: '2026-12-24T10:00:00.000Z' }, 'UTC')).toEqual({ from: '2026-12-24T09:00:00.000Z', to: '2026-12-24T10:00:00.000Z' })
})
