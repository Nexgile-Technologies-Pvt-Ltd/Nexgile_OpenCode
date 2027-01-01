/** The calls of the company map, and the stores of Studio's map over them (CMP-4), against a map in memory that keeps to the schemas of the routes. */
import { describe, expect, test } from 'bun:test'
import { EntryStore } from '../../studio/ontology/entry-store'
import { entriesOf, MapStore, waitingOf } from '../../studio/ontology/map-store'
import { conflictOf } from '../../studio/ontology/map-words'
import { companyMap } from '../map'
import { ALL, type CompanyFilters } from '../place'
import { ADAM, EDDIE, madeUpMap, OLIVIA, ORG, VICTOR, type CompanyServer, type Person } from './server'

const storesOf = (server: CompanyServer, who: Person) => {
  const calls = companyMap(server.clientOf(who), ORG)
  return { calls, list: new MapStore<CompanyFilters>(calls, 0, ALL), one: new EntryStore(calls) }
}
const nobody = () => { throw new Error('Nobody missed anything.') }
const CHANGE = `sha256:${'a'.repeat(64)}`
const REFUND = { kind: 'rule', id: 'refund-allowed' } as const

describe('the list of the company map', () => {
  test('is asked with the filters that the company has, and never for what only a project has', async () => {
    const server = madeUpMap()
    const { list } = storesOf(server, OLIVIA)
    await list.read(ALL)
    await list.read({ ...ALL, state: 'open', kind: 'number', risk: 'high', owner: 'role:finance-lead', source: 'database crm', area: 'Sales', search: ' net ' })
    await list.read({ ...ALL, kind: 'variant' })
    expect(server.asked.map(({ input }) => (input as { query: unknown }).query)).toEqual([
      { state: 'all', search: '', limit: 50 },
      { state: 'open', kind: 'number', risk: 'high', owner: 'role:finance-lead', source: 'database crm', area: 'Sales', search: 'net', limit: 50 },
      { state: 'all', search: '', limit: 50 },
    ])
  })

  test('finds an entry by its area and by a word of what it says', async () => {
    const server = madeUpMap()
    const { list } = storesOf(server, OLIVIA)
    await list.read({ ...ALL, area: 'none' })
    const without = list.getSnapshot().entries
    expect(without.length).toBeGreaterThan(0)
    expect(without.every((item) => (item as { area?: unknown }).area === null)).toBe(true)
    await list.read({ ...ALL, search: 'no such word in any entry' })
    expect(list.getSnapshot()).toMatchObject({ entries: [], about: { total: 0 } })
  })

  test('shows somebody who only reads what counts, and says nothing of what waits', async () => {
    const server = madeUpMap()
    const { list } = storesOf(server, VICTOR)
    await list.read(ALL)
    expect(new Set(list.getSnapshot().entries.map(({ state }) => state))).toEqual(new Set(['approved']))
    expect(list.getSnapshot().about?.states.draft).toBe(0)
  })
})

test('an approved entry beside which a change waits is among those to decide, until somebody decided about the change', async () => {
  const server = madeUpMap()
  const row = server.row('rule', REFUND.id)
  Object.assign(row, { state: 'approved', approved: { by: ADAM.id, at: '2027-01-01T08:00:00Z', content: row.content, note: null }, proposals: [] })
  const { list, one } = storesOf(server, EDDIE)
  await list.read(ALL)
  const before = list.getSnapshot().about!
  row.proposals = [{ digest: CHANGE, content: { ...row.content, title: 'Refunds, as the repository says it' } }]
  await list.read({ ...ALL, state: 'open' })
  const about = list.getSnapshot().about!
  expect(list.getSnapshot().entries.filter(({ proposed }) => proposed)).toMatchObject([{ ...REFUND, state: 'approved' }])
  expect([about.proposed, waitingOf(about) - waitingOf(before), entriesOf(about) - entriesOf(before), waitingOf(about)]).toEqual([1, 1, 0, list.getSnapshot().entries.length])

  // the list goes on without asking again
  await one.open(REFUND)
  const decided = await one.decide(REFUND, { decision: 'turn_down', revision: one.getSnapshot().entry!.revision, proposal: CHANGE, note: '' }, nobody)
  list.changed(decided!.entry)
  expect(list.getSnapshot().entries.filter(({ proposed }) => proposed)).toEqual([])
  expect([list.getSnapshot().about!.proposed, waitingOf(list.getSnapshot().about!)]).toEqual([0, waitingOf(before)])

  const victor = storesOf(server, VICTOR).list
  row.proposals = [{ digest: CHANGE, content: row.content }]
  await victor.read({ ...ALL, state: 'open' })
  expect(victor.getSnapshot()).toMatchObject({ entries: [], about: { proposed: 0 } })
})

describe('two people at once', () => {
  test('the second one is told, and sees the entry as it is now beside what they saw', async () => {
    const server = madeUpMap()
    server.row('rule', REFUND.id).state = 'draft'
    const [olivia, adam] = [storesOf(server, OLIVIA).one, storesOf(server, ADAM).one]
    await olivia.open(REFUND)
    await adam.open(REFUND)
    const { digest, revision, content } = olivia.getSnapshot().entry!
    await adam.decide(REFUND, { decision: 'change', revision, content: { ...content, title: 'Refunds, as Adam says it' } }, nobody)
    expect(await olivia.decide(REFUND, { decision: 'approve', seen: digest, revision }, nobody)).toBeNull()
    const { entry, was, refused } = olivia.getSnapshot()
    expect(conflictOf(refused)?.reason).toBe('changed')
    expect([was?.title, entry?.title]).toEqual([content.title as string, 'Refunds, as Adam says it'])
    // nothing was approved that was not shown
    expect(server.row('rule', REFUND.id).state).toBe('draft')
  })

  test('an entry that somebody stopped or took out meanwhile is read again', async () => {
    const server = madeUpMap()
    Object.assign(server.row('rule', REFUND.id), { state: 'approved' })
    const { one } = storesOf(server, OLIVIA)
    await one.open(REFUND)
    for (const reason of ['nothing_to_stop', 'nothing_to_reject', 'taken_out', 'not_taken_out', 'no_such_proposal', 'nothing_to_approve', 'not_complete', 'owner_left', 'last_day_is_over']) {
      const before = server.asked.filter(({ id }) => id === 'companyMap.get').length
      server.failing.set('companyMap.decide', { status: 409, code: 'conflict', details: { reason } })
      await one.decide(REFUND, { decision: 'stop', revision: 1, note: 'wrong' }, nobody)
      expect([reason, server.asked.filter(({ id }) => id === 'companyMap.get').length - before]).toEqual([reason, 1])
    }
  })

  test('nobody approves what they wrote, and an editor approves nothing', async () => {
    const server = madeUpMap()
    server.row('rule', REFUND.id).state = 'draft'
    const { one } = storesOf(server, OLIVIA)
    await one.open(REFUND)
    const { revision, content } = one.getSnapshot().entry!
    await one.decide(REFUND, { decision: 'change', revision, content: { ...content, title: 'Mine' } }, nobody)
    expect(one.getSnapshot().entry!.blocks).toContain('you_wrote')
    const eddie = storesOf(server, EDDIE).one
    await eddie.open(REFUND)
    const { digest, revision: now } = eddie.getSnapshot().entry!
    expect(await eddie.decide(REFUND, { decision: 'approve', seen: digest, revision: now }, nobody)).toBeNull()
    expect(eddie.getSnapshot().refused).toMatchObject({ status: 403 })
  })
})

describe('a new entry', () => {
  test('is made once, however often its button is pressed while the line is slow', async () => {
    const server = madeUpMap()
    const { calls } = storesOf(server, OLIVIA)
    const body = { kind: 'number', content: { title: 'Open offers' }, area: 'Sales' } as const
    const [one, two] = [await calls.create(body, 'the-same-key'), await calls.create(body, 'the-same-key')]
    expect(two).toEqual(one)
    expect(one.entry).toMatchObject({ kind: 'number', id: 'open-offers', area: 'Sales', state: 'draft' })
  })

  test('leads to the entry that has its id already', async () => {
    const server = madeUpMap()
    const { calls } = storesOf(server, OLIVIA)
    const error = await calls.create({ kind: 'rule', content: { id: REFUND.id, title: 'Refunds' } }, 'a').catch((caught: unknown) => caught)
    expect(conflictOf(error)).toMatchObject({ reason: 'taken', entry: { id: REFUND.id } })
  })
})
