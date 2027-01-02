/**
 * The routes of the graph (GRF-1, docs/cloud/company-map-graph.md; docs/security/company-map.md: S1, S2): each person gets the entries that are for them and the places of those boxes, whoever
 * may write moves boxes for everybody, and nothing about a source comes to somebody who may not ask it: no entry, no end of a line, no place, no group and no name.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { CompanyMapGraph, type CompanyMapGraphPlace } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, from, type CompanyWorld } from '../../__tests__/company-world.ts'

let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('graph')
  await m.source('CRM')
  await m.source('HR Vault', [])
  await m.addApproved('object/customer', { title: 'Customer', source: from('crm', 'crm.customers'), owner: `person:${m.editor.userId}` }, m.owner)
  await m.addApproved('object/wages', { title: 'Wages of the board', source: from('hr-vault', 'hr.wages'), owner: 'role:board-secretary', questions: { connection: 'hr-vault', also: ['quorum'], rows: [{ who: 'role:sales', all: true }] } }, m.owner)
  await m.decide('object/wages', { decision: 'area', revision: (await m.entry('object/wages')).revision, area: 'Boardroom' }, m.owner)
  await m.addApproved('link/paid', { title: 'is paid by', from: { object: 'wages', fields: ['number'] }, to: { object: 'customer', fields: ['number'] }, source: from('crm') }, m.owner)
  await m.addApproved('thing/customer', { title: 'Customer', in: { crm: { object: 'customer', key: 'number' }, 'hr-vault': { object: 'wages', key: 'number' } }, leading: 'crm', source: from('crm') }, m.owner)
  await m.add('number/count', { title: 'Customers', object: 'customer', formula: 'count()', unit: undefined, day: undefined, source: from('crm') }, m.editor)
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const graph = async (who: Person): Promise<CompanyMapGraph> => {
  const answer = await m.w.call(who, 'GET', m.url('/graph'))
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  expect(answer.headers.get('cache-control')).toBe('no-store')
  return CompanyMapGraph.parse(answer.body)
}
const keys = ({ entries }: CompanyMapGraph): string[] => entries.map(({ kind, id }) => `${kind}/${id}`)
const move = (who: Person, places: readonly CompanyMapGraphPlace[], view = 'none', orgId?: string) => m.w.call(who, 'PUT', m.url('/graph/places', orgId), { view, places })
const at = (key: string, x = 10, y = 20): CompanyMapGraphPlace => ({ key, x, y })

describe('what somebody gets', () => {
  test('whoever may write sees drafts, and whoever only reads sees what counts', async () => {
    expect(keys(await graph(m.admin))).toEqual(['link/paid', 'number/count', 'object/customer', 'object/wages', 'thing/customer'])
    expect(keys(await graph(m.editor))).toEqual(['number/count', 'object/customer', 'thing/customer'])
    expect(keys(await graph(m.viewer))).toEqual(['object/customer', 'thing/customer'])
    expect([await graph(m.admin), await graph(m.editor), await graph(m.viewer)].map(({ may }) => may)).toEqual([{ write: true, approve: true }, { write: true, approve: false }, { write: false, approve: false }])
  })

  test('a match of two lists has no box, and is counted for whoever sees it as in the list', async () => {
    expect((await graph(m.admin)).beside).toBeUndefined()
    const sides = { from: { object: 'customer' }, to: { object: 'wages' }, compare: [{ as: 'number', from: ['number'], to: ['number'] }] }
    await m.add('match/same', { title: 'The same people', ...sides, source: from('crm') }, m.owner)
    const answer = await graph(m.admin)
    expect([keys(answer).some((key) => key.startsWith('match/')), answer.beside]).toEqual([false, { entries: 1, waiting: 1 }])
    // one of its lists is closed for them
    for (const who of [m.editor, m.viewer]) expect((await graph(who)).beside).toBeUndefined()
    await m.decide('match/same', { decision: 'reject', means: 'out', revision: (await m.entry('match/same')).revision, note: 'Made up for a test' }, m.owner)
    expect((await graph(m.admin)).beside).toBeUndefined()
  })

  test('an entry says what it is and what it names, and nothing of what it says', async () => {
    const { entries, people, sources } = await graph(m.admin)
    expect(entries.find(({ kind, id }) => kind === 'link' && id === 'paid')).toEqual({ kind: 'link', id: 'paid', title: 'is paid by', state: 'approved', owner: `person:${m.owner.userId}`, sources: ['crm'], from: 'object/wages', to: 'object/customer', many: 'from' })
    expect(entries.find(({ id }) => id === 'count')).toEqual({ kind: 'number', id: 'count', title: 'Customers', state: 'draft', owner: `person:${m.editor.userId}`, sources: ['crm'], about: ['object/customer'] })
    const wages = entries.find(({ id }) => id === 'wages')!
    expect([wages.area, wages.owner, wages.sources, wages.also, wages.fields?.map(({ name }) => name)]).toEqual(['Boardroom', 'role:board-secretary', ['hr-vault'], ['quorum'], ['number', 'customer', 'amount', 'day']])
    expect(JSON.stringify(entries)).not.toContain('Made up for a test')
    expect(Object.keys(people).sort()).toEqual([`person:${m.editor.userId}`, `person:${m.owner.userId}`].sort())
    expect(people[`person:${m.editor.userId}`]).toBeTruthy()
    expect(sources).toEqual({ crm: 'CRM', 'hr-vault': 'HR Vault' })
  })

  test('nothing of a source that they may not ask: no entry, no part, no end, no name, no place', async () => {
    expect((await move(m.owner, [at('object/wages'), at('thing/customer')])).status).toBe(204)
    expect((await move(m.owner, [at('group/Boardroom'), at('group/')], 'area')).status).toBe(204)
    expect((await move(m.owner, [at('group/hr-vault'), at('group/crm')], 'source')).status).toBe(204)
    for (const who of [m.editor, m.viewer]) {
      const seen = await graph(who)
      expect(seen.entries.find(({ kind }) => kind === 'thing')).toMatchObject({ parts: ['object/customer'], sources: ['crm'] })
      expect(seen.places).toEqual({ none: [at('thing/customer')], source: [at('group/crm')], area: [at('group/')], owner: [] })
      expect(seen.sources).toEqual({ crm: 'CRM' })
      expect(JSON.stringify(seen)).not.toMatch(/wages|board|quorum|hr.?vault/i)
    }
    expect((await graph(m.admin)).places).toEqual({ none: [at('object/wages'), at('thing/customer')], source: [at('group/crm'), at('group/hr-vault')], area: [at('group/'), at('group/Boardroom')], owner: [] })
  })

  test('two sources that somebody joined are one in the graph, by the key and the name of the list', async () => {
    await m.source('CRM old')
    await m.addApproved('object/lead', { title: 'Lead', source: from('crm-old') }, m.owner)
    expect((await graph(m.admin)).entries.find(({ id }) => id === 'lead')!.sources).toEqual(['crm-old'])
    const { source } = (await m.w.call(m.admin, 'GET', m.url('/sources/crm'))).body as { source: { version: number } }
    const joined = await m.w.call(m.admin, 'POST', m.url('/sources/crm/join'), { expectedVersion: source.version, with: { kind: 'source', key: 'crm-old' } })
    expect([joined.status, joined.text.slice(0, 200)]).toEqual([200, expect.any(String)])
    const seen = await graph(m.admin)
    expect([seen.entries.find(({ id }) => id === 'lead')!.sources, seen.sources]).toEqual([['crm'], { crm: 'CRM', 'hr-vault': 'HR Vault' }])
  })
})

describe('moving boxes', () => {
  test('a place is for everybody, and the last one counts', async () => {
    expect((await move(m.editor, [at('object/customer', -5, 7)])).status).toBe(204)
    expect((await graph(m.viewer)).places.none).toContainEqual(at('object/customer', -5, 7))
    const both = await Promise.all([move(m.editor, [at('object/customer', 1, 1), at('number/count', 1, 1)]), move(m.admin, [at('number/count', 2, 2), at('object/customer', 2, 2)])])
    expect(both.map(({ status }) => status)).toEqual([204, 204])
    const { none } = (await graph(m.admin)).places
    expect(new Set(none.filter(({ key }) => key !== 'object/wages' && key !== 'thing/customer').map(({ x, y }) => `${x} ${y}`)).size).toBe(1)
  })

  test('a box that is not there for somebody is left out without a word, whether somebody else has it or not', async () => {
    const before = (await graph(m.admin)).places
    const [unseen, unknown] = [await move(m.editor, [at('object/wages', 900, 900)]), await move(m.editor, [at('object/nobody', 900, 900)])]
    expect([unseen.status, unseen.text]).toEqual([unknown.status, unknown.text])
    expect(unseen.status).toBe(204)
    expect((await move(m.editor, [at('group/Boardroom', 900, 900)], 'area')).status).toBe(204)
    expect((await graph(m.admin)).places).toEqual(before)
  })

  test('only for whoever may write in the map, with their session, and only what is a place', async () => {
    expect((await move(m.viewer, [at('object/customer')])).status).toBe(403)
    expect((await m.w.call(null, 'PUT', m.url('/graph/places'), { view: 'none', places: [at('object/customer')] })).status).toBe(401)
    for (const wrong of [{ view: 'mine', places: [at('object/customer')] }, { view: 'none', places: [] }, { view: 'none', places: [at('object/customer'), at('object/customer')] }, { view: 'none', places: [at('customer')] }, { view: 'none', places: [at('object/customer', 0.5)] }, { view: 'none', places: [{ ...at('object/customer'), note: 'x' }] }]) {
      expect((await m.w.call(m.editor, 'PUT', m.url('/graph/places'), wrong)).status).toBe(400)
    }
  })

  test('another organisation has nothing here: neither the graph nor its places', async () => {
    const stranger = m.c.members.B.owner
    expect((await m.w.call(stranger, 'GET', m.url('/graph'))).status).toBe(404)
    expect((await move(stranger, [at('object/customer', 77, 77)])).status).toBe(404)
    expect(JSON.stringify((await graph(m.admin)).places)).not.toContain('77')
    expect(await m.w.call(stranger, 'GET', m.url('/graph', m.c.orgB.id)).then(({ body }) => body)).toMatchObject({ entries: [], people: {}, sources: {}, places: { none: [], source: [], area: [], owner: [] } })
  })
})

test('a source that somebody may not ask any more is gone from their graph with the next look', async () => {
  await m.openFor('hr-vault', [m.editor])
  expect(keys(await graph(m.editor))).toContain('object/wages')
  await m.openFor('hr-vault', [])
  expect(keys(await graph(m.editor))).not.toContain('object/wages')
})

test('with the switch off there is no graph', async () => {
  const sql = m.w.t.admin
  await sql`update feature_flags set rules = ${{ enabled: false }} where key = 'cloud.company_map'`
  await m.w.deps.flags.refresh()
  const [read, moved] = [await m.w.call(m.admin, 'GET', m.url('/graph')), await move(m.admin, [at('object/customer')])]
  expect([read.status, read.body.error?.code, moved.status]).toEqual([403, 'feature_disabled', 403])
  await sql`update feature_flags set rules = ${{ enabled: true, percent: 100 }} where key = 'cloud.company_map'`
  await m.w.deps.flags.refresh()
})
