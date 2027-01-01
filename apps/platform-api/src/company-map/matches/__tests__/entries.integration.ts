/** ONE-3 (#2443): what the map says about a match becomes two lists of two sources, for somebody and at this moment. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { FIELDS } from '@nexgile/data-across/match'
import { ITSELF, join, takeInCowork } from '../../sources/changes.ts'
import type { SourcesEnv } from '../../sources/env.ts'
import { sourceByKey } from '../../sources/store.ts'
import { type MapTexts, matchEntries } from '../entries.ts'
import type { Reader } from '../lists.ts'
import { digestOf } from '../resolve.ts'
import { runMatch } from '../run.ts'
import { NoMatch } from '../why.ts'
import { type ListsWorld, listsWorld } from './lists-world.ts'

const COLUMN = { name: 'name', street: 'street', postalCode: 'postal_code', town: 'town', country: 'country', phone: 'phone', mail: 'mail', born: 'born', number: 'vat' } as const
let w: ListsWorld
let sources: SourcesEnv
/** The store of the map in these tests: what counts, and what somebody has written since. */
const texts: Record<'counts' | 'now', Map<string, unknown>> = { counts: new Map(), now: new Map() }
const store: MapTexts = { text: async (_tx, _reader, kind, id, which) => texts[which].get(`${kind}:${id}`) ?? null }

const HEAD = { description: 'Made up.', state: 'approved', source: { kind: 'person', ref: 'Adam' }, owner: 'role:support-lead', valid: { from: '2026-12-01', until: null } }
const field = (more: object = {}) => ({ type: 'string', description: 'A field.', personal: true, agents_may: ['join'], ...more })
const object = (id: string, table: string, connection: string) => ({
  id, title: id === 'customer' ? 'Customer' : 'Client of Support', ...HEAD, table, key: ['number'], questions: { connection, rows: [] },
  fields: { number: { type: 'string', description: 'Its number.', column: 'No', agents_may: ['show', 'join'] }, changed_at: { type: 'string', format: 'date-time', description: 'When.', agents_may: ['show'] }, ...Object.fromEntries(FIELDS.map((as) => [`f_${COLUMN[as]}`, field({ column: COLUMN[as] })])) },
})
const match = (more: object = {}) => ({
  id: 'clients', title: 'Clients of Support with Customer', ...HEAD, from: { object: 'client', changed: 'changed_at' }, to: { object: 'customer' },
  compare: FIELDS.map((as) => ({ as, from: [`f_${COLUMN[as]}`], to: [`f_${COLUMN[as]}`] })), ...more,
})
const put = (kind: string, text: { id: string } & Record<string, unknown>, which: 'counts' | 'now' = 'counts') => texts[which].set(`${kind}:${text.id}`, text)

beforeAll(async () => {
  w = await listsWorld({ seed: 5, left: 60, right: 60, both: 40 })
  sources = { ...w.x.env, isOn: () => true, isDataOn: () => true, countEntries: null }
  await w.x.env.db.withOrg(w.x.A, (tx) => takeInCowork(sources, tx, ITSELF), { name: 'test' })
}, 120_000)
afterAll(() => w?.close(), 60_000)

const find = (which: 'counts' | 'now' = 'counts', reader: Reader = w.editor, env: Partial<SourcesEnv> = {}) =>
  w.x.env.db.withOrg(reader.orgId, (tx) => matchEntries({ ...sources, ...env }, store).find(tx, reader, 'clients', which), { name: 'test' })
const why = async (asked: Promise<unknown>) => asked.then(() => 'found', (error) => { if (error instanceof NoMatch) return [error.reason, error.details]; throw error })
const begin = () => {
  texts.counts.clear()
  texts.now.clear()
  put('object', object('client', 'sales.clients', 'support'))
  put('object', object('customer', 'sales.customers_of_crm', 'crm'))
  put('match', match())
}

describe('a match of the map', () => {
  test('leads to the two lists, by the columns of their sources, and finds their pairs', async () => {
    begin()
    const found = (await find())!
    expect(found.title).toBe('Clients of Support with Customer')
    expect(found.match).toEqual({ ...w.match, from: { ...w.match.from, title: 'Client of Support' }, to: { ...w.match.to, title: 'Customer', changed: null } })
    const ran = await runMatch(w.x.env, w.editor, found.match, { isKept: false }, AbortSignal.timeout(30_000))
    expect(ran).toMatchObject({ kind: 'all', numbers: { lefts: 60, rights: 60 } })
  }, 40_000)

  test('is there with the text that counts, and with the one that somebody is writing only for whoever asks for it', async () => {
    begin()
    put('match', match({ sure: 0.97 }), 'now')
    put('object', { ...object('client', 'sales.other', 'support') }, 'now')
    const [counts, now] = [(await find())!, (await find('now'))!]
    expect([counts.match.borders.sure, now.match.borders.sure]).toEqual([0.92, 0.97])
    // an object that somebody approved is taken as it was approved, also for a try
    expect([counts.match.from.table, now.match.from.table]).toEqual(['sales.clients', 'sales.clients'])
    expect(digestOf(counts.match)).not.toBe(digestOf(now.match))
    texts.counts.delete('object:client')
    expect(await why(find())).toEqual(['no_object', { object: 'client' }])
    expect((await find('now'))!.match.from.table).toBe('sales.other')
    texts.counts.delete('match:clients')
    expect(await find()).toBeNull()
  })

  test('says what is missing in it, by the names of the map', async () => {
    const cases: Array<[object, object, [string, object]]> = [
      [{}, { compare: [{ as: 'name', from: ['f_gone'], to: ['f_name'] }] }, ['no_field', { list: 'Client of Support', field: 'f_gone' }]],
      [{ table: undefined, questions: undefined }, {}, ['no_source', { list: 'Client of Support' }]],
      [{ questions: { connection: 'nowhere', rows: [] } }, {}, ['no_source', { list: 'Client of Support' }]],
    ]
    for (const [ofObject, ofMatch, expected] of cases) {
      begin()
      put('object', { ...object('client', 'sales.clients', 'support'), ...ofObject })
      put('match', match(ofMatch))
      expect(await why(find())).toEqual(expected)
    }
    // to compare two lists is to join them: a field is compared only where somebody has said that it may be joined by
    for (const agents_may of ['never', undefined, ['show', 'group']]) {
      begin()
      const client = object('client', 'sales.clients', 'support')
      put('object', { ...client, fields: { ...client.fields, f_mail: field({ column: 'mail', agents_may }) } })
      expect(await why(find())).toEqual(['closed_field', { list: 'Client of Support', field: 'f_mail' }])
    }
  })

  test('has no source for somebody who may not see it, and for another organisation', async () => {
    begin()
    const { x, crmDb } = w
    await x.change(crmDb.id, { audience: { of: 'people', people: [x.P.admin.userId] } })
    try {
      expect(await why(find())).toEqual(['no_source', { list: 'Customer' }])
      expect(await why(find('counts', { orgId: x.A, userId: x.P.admin.userId, manages: true }))).toBe('found')
    } finally {
      await x.change(crmDb.id, { audience: { of: 'everyone', people: [] } })
    }
    expect(await why(find('counts', { orgId: x.c.orgB.id, userId: x.outsider.userId, manages: true }))).toEqual(['no_source', { list: 'Client of Support' }])
  })

  test('goes the other way to the same system while the first one is closed, and over the first one when none is open', async () => {
    begin()
    const { x, crm, crmDb } = w
    const second = await x.connected(crm.body({ name: 'CRM for reports' }), { seen: { schemas: ['sales'], tables: [] } })
    await x.env.db.withOrg(x.A, async (tx) => join(sources, tx, ITSELF, (await sourceByKey(tx, 'crm', { userId: x.P.admin.userId, manages: true }))!, { kind: 'cowork', connectionId: second.id }), { name: 'test' })
    const to = async () => (await find())!.match.to.connectionId
    const before = await to()
    const [one, other] = before === crmDb.id ? [crmDb.id, second.id] : [second.id, crmDb.id]
    await x.change(one, { isPaused: true })
    expect(await to()).toBe(other)
    await x.change(other, { isPaused: true })
    // the source itself says then why it gives nothing
    expect(await to()).toBe(one)
    expect(await why(runMatch(x.env, w.editor, (await find())!.match, { isKept: false }, AbortSignal.timeout(30_000)))).toMatchObject(['away', { list: 'Customer' }])
    await x.change(crmDb.id, { isPaused: false })
  }, 40_000)
})
