/**
 * ORG-3 on PostgreSQL through platform-api: the tree of units, who may do what in it, and what moves and closes. every-route.integration.ts asks
 * every route of Studio from another unit; things.integration.ts has the Runtimes, the texts and the store. Run by
 * `bun run test:platform studio/units` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  STUDIO_UNIT_LIMITS as L, StudioProject, StudioProjectList, StudioUnitCloseLook, StudioUnitEntry, StudioUnitFound, StudioUnitMoveLook, StudioUnitPeople, StudioUnitSight,
} from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { unitsWorld, type UnitsWorld } from './units-world.ts'

setDefaultTimeout(120_000)

let s: UnitsWorld
/** Olivia and Adam run the organisation. The others have a place in units alone. */
let known = 0
let [olivia, adam, eddie, victor, grace, erik, fiona, amir] = [] as Person[]
beforeAll(async () => {
  s = await unitsWorld('units')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
  grace = s.c.members.B.owner
  ;[erik, fiona, amir] = [await s.member('erik', 'editor'), await s.member('fiona', 'editor'), await s.member('amir', 'editor')]
})
afterAll(() => s?.close())
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.clear()
  known = 0
  known = (await audit()).length
})

const reasonOf = (answer: { status: number; body: any }) => [answer.status, answer.body?.error?.details?.reason ?? answer.body?.error?.code]
const titles = async (who: Person) => StudioProjectList.parse(await s.ok(who, 'GET', '/projects')).projects.map(({ title }) => title).sort()
const projectOf = async (id: string, who: Person) => StudioProject.parse(await s.ok(who, 'GET', `/projects/${id}`))
const people = async (unitId: string, which: 'administrators' | 'others', who = olivia) => StudioUnitPeople.parse(await s.ok(who, 'GET', `/units/${unitId}/people?which=${which}`)).entries.map(({ who: { name }, may, unit }) => [unit.name, name, may])
const nameOf = (who: Person) => who.email.split('@')[0]!
/** What the record got in this test. */
const audit = async () => ((await s.w.t.admin`select action, target_id as id, details from audit_events where org_id = ${s.A} and (action like 'studio.unit.%' or action like '%.placed') order by occurred_at, id offset ${known}`) as Array<{ action: string; id: string; details: unknown }>)
const place = (id: string, unitId: string | null, was: string | null, who = olivia) => s.call(who, 'PUT', `/projects/${id}/unit`, { unitId, was })

describe('the normal way', () => {
  test('Europe with Finance Europe below, whose administrator adds people and a project', async () => {
    const europe = await s.unit('Europe')
    await s.give(europe, erik, 'manage')
    // Erik goes on alone: a unit below, its people, and a project of it
    const { unit: finance } = await s.ok(erik, 'POST', '/units', { name: 'Finance Europe', parentId: europe })
    expect(finance).toEqual({ id: expect.any(String), name: 'Finance Europe', parentId: europe, may: 'manage', runs: 'all' })
    const entry = StudioUnitEntry.parse(await s.ok(erik, 'POST', `/units/${finance.id}/people`, { kind: 'person', id: fiona.userId, may: 'change' }))
    expect(entry).toMatchObject({ unit: { id: finance.id, name: 'Finance Europe' }, may: 'change', roleForbids: false, by: { id: erik.userId } })
    const invoices = await s.project('Invoice agent', erik, { unitId: finance.id })
    // Fiona works there alone, so what she makes belongs there without a word
    const refunds = await s.project('Refunds', fiona)
    expect((await projectOf(refunds, fiona)).unit).toEqual({ id: finance.id, name: 'Finance Europe' })
    expect(await titles(fiona)).toEqual(['Invoice agent', 'Refunds'])
    expect((await projectOf(invoices, fiona)).may).toBe('change')
    // Amir and Victor have no place in Europe
    for (const who of [amir, victor]) {
      expect([await titles(who), await s.tree(who)]).toEqual([[], []])
      for (const path of [`/projects/${invoices}`, `/units/${europe}`, `/units/${finance.id}/people`]) expect((await s.call(who, 'GET', path)).status).toBe(404)
    }
    expect(await s.tree(fiona)).toEqual(['Europe', 'Europe / Finance Europe'])
    expect(await s.look(europe, erik)).toMatchObject({ above: [], people: 2, has: { units: 1, projects: 2, runtimes: 0, texts: 0, storeEntries: 0 }, costUsd: '0' })
    expect(await s.look(finance.id, fiona)).toMatchObject({ unit: { may: 'change', runs: 'nothing' }, above: [{ id: europe, name: 'Europe' }], people: 1 })
    expect((await audit()).map(({ action, id, details }) => [action, id, details])).toEqual([
      ['studio.unit.created', europe, { parentId: null }],
      ['studio.unit.given', europe, { kind: 'person', whoId: erik.userId, may: 'manage', was: null }],
      ['studio.unit.created', finance.id, { parentId: europe }],
      ['studio.unit.given', finance.id, { kind: 'person', whoId: fiona.userId, may: 'change', was: null }],
    ])
  })

  test('without units nobody hears of them, and everything is for everybody as before', async () => {
    const id = await s.project('Travel')
    expect(await s.ok(victor, 'GET', '/units')).toEqual({ units: [], runsAll: false, limit: L.units })
    expect((await s.ok(olivia, 'GET', '/units')).runsAll).toBe(true)
    expect('unit' in (await s.ok(victor, 'GET', `/projects/${id}`))).toBe(false)
    expect(await titles(amir)).toEqual(['Travel'])
  })

  test('a group made here and one of the directory give their people a place, as long as they are in it', async () => {
    const asia = await s.unit('Asia')
    const [made, synced] = [await s.group('Asia team', [amir]), await s.directoryGroup('Asia directory', [fiona])]
    await s.ok(olivia, 'POST', `/units/${asia}/people`, { kind: 'group', id: made, may: 'change' })
    await s.ok(olivia, 'POST', `/units/${asia}/people`, { kind: 'directory', id: synced.id, may: 'look' })
    const id = await s.project('Customs', olivia, { unitId: asia })
    expect([(await projectOf(id, amir)).may, (await projectOf(id, fiona)).may]).toEqual(['change', 'look'])
    expect((await s.look(asia)).people).toBe(2)
    await s.w.t.admin`delete from org_group_members where org_id = ${s.A} and user_id = ${amir.userId}`
    await s.w.t.admin`update org_directory_people set active = false where org_id = ${s.A} and user_id = ${fiona.userId}`
    for (const who of [amir, fiona]) expect((await s.call(who, 'GET', `/projects/${id}`)).status).toBe(404)
  })
})

describe('who sees and does what', () => {
  test('a place holds for what is below, shows what is above, and nothing of what is beside', async () => {
    const [europe, americas] = [await s.unit('Europe'), await s.unit('Americas')]
    const [finance, logistics] = [await s.unit('Finance', europe), await s.unit('Logistics', europe)]
    const paris = await s.unit('Paris', finance)
    await s.give(finance, fiona, 'release')
    await s.give(americas, amir, 'manage')
    const ids: Record<string, string> = {}
    for (const [title, unitId] of [['of all', null], ['of Europe', europe], ['of Finance', finance], ['of Paris', paris], ['of Logistics', logistics], ['of Americas', americas]] as const) ids[title] = await s.project(title, olivia, { unitId })
    expect(await titles(fiona)).toEqual(['of Europe', 'of Finance', 'of Paris', 'of all'])
    expect(await titles(amir)).toEqual(['of Americas', 'of all'])
    expect(await titles(victor)).toEqual(['of all'])
    expect(await titles(adam)).toHaveLength(6)
    expect(await s.tree(fiona)).toEqual(['Europe', 'Europe / Finance', 'Europe / Finance / Paris'])
    const rights: Array<string | undefined> = []
    for (const title of ['of all', 'of Europe', 'of Finance', 'of Paris']) rights.push((await projectOf(ids[title]!, fiona)).may)
    expect(rights).toEqual(['release', 'look', 'release', 'release'])
    const save = (title: string) => s.call(fiona, 'POST', `/projects/${ids[title]}/versions`, { base: 1, files: [{ path: 'agents/a.yaml', content: 'id: a\n' }] })
    expect(reasonOf(await save('of Europe'))).toEqual([403, 'project_right'])
    expect((await save('of Paris')).status).toBe(200)
    expect((await save('of Americas')).status).toBe(404)
  })

  test('a person in two units with different rights has in each what they were given there', async () => {
    const [europe, asia] = [await s.unit('Europe', null, [[fiona, 'look']]), await s.unit('Asia', null, [[fiona, 'release']])]
    const [inEurope, inAsia] = [await s.project('E', olivia, { unitId: europe }), await s.project('A', olivia, { unitId: asia })]
    expect([(await projectOf(inEurope, fiona)).may, (await projectOf(inAsia, fiona)).may]).toEqual(['look', 'release'])
    // one of them moves below the other: from then on the higher right of the two holds there
    await s.ok(olivia, 'POST', `/units/${europe}/move`, { to: asia, was: null })
    expect((await projectOf(inEurope, fiona)).may).toBe('release')
  })

  test('the role in the organisation is the most that a unit gives', async () => {
    const europe = await s.unit('Europe', null, [[victor, 'manage']])
    const id = await s.project('Bills', olivia, { unitId: europe })
    expect((await projectOf(id, victor)).may).toBe('manage')
    expect((await s.look(europe, victor)).unit.runs).toBe('nothing')
    expect(reasonOf(await s.call(victor, 'POST', `/projects/${id}/versions`, { base: 1, files: [] }))).toEqual([403, 'forbidden'])
    expect(reasonOf(await s.call(victor, 'POST', '/units', { name: 'By Victor', parentId: europe }))).toEqual([403, 'forbidden'])
    expect(reasonOf(await s.call(victor, 'POST', `/units/${europe}/people`, { kind: 'person', id: amir.userId, may: 'look' }))).toEqual([403, 'forbidden'])
    const { entries } = StudioUnitPeople.parse(await s.ok(olivia, 'GET', `/units/${europe}/people?which=administrators`))
    expect(entries.map(({ roleForbids }) => roleForbids)).toEqual([true])
  })

  test('a project for some people of a unit is for those alone, and somebody from outside sees the one project that names them', async () => {
    const europe = await s.unit('Europe', null, [[erik, 'manage'], [fiona, 'change']])
    const id = await s.project('Salaries', erik, { unitId: europe, access: 'people' })
    expect((await s.call(fiona, 'GET', `/projects/${id}`)).status).toBe(404)
    await s.ok(erik, 'POST', `/projects/${id}/access/people`, { kind: 'person', id: amir.userId, may: 'change' })
    // the name of the unit is not for Amir
    expect(await projectOf(id, amir)).toMatchObject({ access: 'people', may: 'change', unit: { id: europe, name: null } })
    expect([await titles(amir), await s.tree(amir)]).toEqual([['Salaries'], []])
    expect(await titles(olivia)).toEqual([])
  })

  test('whoever shuts a project of a unit stays inside and manages it, also when their right came from the unit, and nobody else does (EVA-8)', async () => {
    const europe = await s.unit('Europe', null, [[erik, 'manage'], [fiona, 'change']])
    // whoever made a project is named in it, so somebody else did
    for (const [who, maker] of [[olivia, erik], [erik, olivia]] as const) {
      const id = await s.project(`Salaries of ${nameOf(maker)}`, maker, { unitId: europe })
      expect((await s.call(fiona, 'GET', `/projects/${id}`)).status).toBe(200)
      expect((await s.call(who, 'PUT', `/projects/${id}/access`, { access: 'people', was: 'everyone' })).status).toBe(200)
      expect(await projectOf(id, who)).toMatchObject({ access: 'people', may: 'manage' })
      expect((await s.call(fiona, 'GET', `/projects/${id}`)).status).toBe(404)
      // once more is the same, and says nothing new
      expect((await s.call(who, 'PUT', `/projects/${id}/access`, { access: 'people', was: 'people' })).status).toBe(200)
      const given = (await s.w.t.admin`select details->>'whoId' as who from audit_events where org_id = ${s.A} and action = 'studio.access.given' and target_id = ${id}`) as Array<{ who: string }>
      expect(given.map(({ who: whom }) => whom)).toEqual([who.userId])
    }
  })

  test('Grace of another organisation gets 404 for every unit, and a unit of hers cannot be used here', async () => {
    const europe = await s.unit('Europe')
    const inB = (method: string, rest: string, body?: unknown) => s.w.call(grace, method, `/api/v1/orgs/${s.B}/studio${rest}`, body)
    const { unit: hers } = (await inB('POST', '/units', { name: 'Hers', parentId: null })).body
    expect((await inB('GET', `/units/${europe}`)).status).toBe(404)
    expect((await s.call(grace, 'GET', `/units/${europe}`)).status).toBe(404)
    expect((await s.call(olivia, 'POST', '/units', { name: 'Below hers', parentId: hers.id })).status).toBe(404)
    expect((await s.call(olivia, 'POST', '/projects', { title: 'There', files: [], unitId: hers.id })).status).toBe(404)
    const id = await s.project('Here', olivia)
    expect((await place(id, hers.id, null)).status).toBe(404)
    expect((await s.call(olivia, 'POST', `/units/${europe}/people`, { kind: 'person', id: grace.userId, may: 'look' })).status).toBe(404)
  })
})

describe('the people of a unit', () => {
  test('whoever looks after the people gives and takes places, but not the right to manage', async () => {
    const europe = await s.unit('Europe', null, [[eddie, 'people'], [erik, 'manage']])
    const finance = await s.unit('Finance', europe)
    const given = await s.call(eddie, 'POST', `/units/${finance}/people`, { kind: 'person', id: fiona.userId, may: 'release' })
    expect(given.status).toBe(200)
    expect(reasonOf(await s.call(eddie, 'POST', `/units/${finance}/people`, { kind: 'person', id: amir.userId, may: 'manage' }))).toEqual([403, 'needs_manage'])
    expect(reasonOf(await s.call(eddie, 'PATCH', `/units/${finance}/people/${given.body.id}`, { may: 'manage', was: 'release' }))).toEqual([403, 'needs_manage'])
    const [managing] = StudioUnitPeople.parse(await s.ok(eddie, 'GET', `/units/${europe}/people?which=administrators`)).entries
    expect(managing).toMatchObject({ may: 'manage', who: { name: nameOf(erik) } })
    expect(reasonOf(await s.call(eddie, 'DELETE', `/units/${europe}/people/${managing!.id}`))).toEqual([403, 'needs_manage'])
    // neither does Eddie name, move or close it, or make one below
    expect(reasonOf(await s.call(eddie, 'POST', '/units', { name: 'New', parentId: europe }))).toEqual([403, 'unit_right'])
    expect(reasonOf(await s.call(eddie, 'PATCH', `/units/${finance}`, { name: 'New', was: 'Finance' }))).toEqual([403, 'unit_right'])
    expect(reasonOf(await s.call(eddie, 'POST', `/units/${finance}/close`, { projects: 'up', saw: 0 }))).toEqual([403, 'unit_right'])
    // and what they look after is for them to read
    expect(await people(europe, 'administrators')).toEqual([['Europe', nameOf(erik), 'manage'], ['Europe', nameOf(eddie), 'people']])
    expect(await people(europe, 'others')).toEqual([['Finance', nameOf(fiona), 'release']])
    expect(await people(finance, 'administrators')).toEqual([['Europe', nameOf(erik), 'manage'], ['Europe', nameOf(eddie), 'people']])
  })

  test('nobody gives themselves more than they have: not by name, not through a group, and not in another unit', async () => {
    const [europe, asia] = [await s.unit('Europe', null, [[eddie, 'people']]), await s.unit('Asia')]
    const finance = await s.unit('Finance', europe)
    const [own] = StudioUnitPeople.parse(await s.ok(eddie, 'GET', `/units/${europe}/people?which=administrators`)).entries
    const team = await s.group('Eddie and others', [eddie, fiona])
    for (const [method, path, body] of [
      ['POST', `/units/${finance}/people`, { kind: 'person', id: eddie.userId, may: 'change' }],
      ['POST', `/units/${europe}/people`, { kind: 'group', id: team, may: 'release' }],
    ] as const) expect(reasonOf(await s.call(eddie, method, path, body))).toEqual([403, 'own_right'])
    expect(reasonOf(await s.call(eddie, 'PATCH', `/units/${europe}/people/${own!.id}`, { may: 'manage', was: 'people' }))).toEqual([403, 'needs_manage'])
    expect((await s.call(eddie, 'POST', `/units/${asia}/people`, { kind: 'person', id: eddie.userId, may: 'look' })).status).toBe(404)
    expect((await s.w.t.admin`select 1 from org_unit_people where org_id = ${s.A}`)).toHaveLength(1)
    // what gives them no more works, and Eddie may give it up
    expect((await s.call(eddie, 'POST', `/units/${finance}/people`, { kind: 'group', id: team, may: 'look' })).status).toBe(200)
    expect((await s.call(eddie, 'DELETE', `/units/${europe}/people/${own!.id}`)).status).toBe(204)
    // the group still has them look
    expect(await s.tree(eddie)).toEqual(['Europe', 'Europe / Finance'])
    expect(reasonOf(await s.call(eddie, 'POST', `/units/${finance}/people`, { kind: 'person', id: amir.userId, may: 'look' }))).toEqual([403, 'unit_right'])
  })

  test('a second request finds it done; another right, somebody who is gone, and what changed meanwhile are told', async () => {
    const europe = await s.unit('Europe', null, [[fiona, 'look']])
    const add = (body: unknown) => s.call(olivia, 'POST', `/units/${europe}/people`, body)
    const first = await add({ kind: 'person', id: fiona.userId, may: 'look', reason: 'She has it already' })
    expect(first.status).toBe(200)
    expect(reasonOf(await add({ kind: 'person', id: fiona.userId, may: 'change' }))).toEqual([409, 'already_there'])
    expect(reasonOf(await add({ kind: 'person', id: Bun.randomUUIDv7(), may: 'look' }))).toEqual([404, 'who_not_found'])
    expect(reasonOf(await add({ kind: 'group', id: Bun.randomUUIDv7(), may: 'look' }))).toEqual([404, 'who_not_found'])
    const entry = `/units/${europe}/people/${first.body.id}`
    expect((await s.call(olivia, 'PATCH', entry, { may: 'change', was: 'look', reason: 'Builds the letters' })).status).toBe(200)
    expect(reasonOf(await s.call(adam, 'PATCH', entry, { may: 'release', was: 'look' }))).toEqual([409, 'changed_meanwhile'])
    expect((await s.call(adam, 'PATCH', entry, { may: 'change', was: 'look' })).status).toBe(200)
    expect(reasonOf(await s.call(olivia, 'DELETE', entry, { reason: ' ' }))[0]).toBe(400)
    expect((await s.call(olivia, 'DELETE', entry, { reason: 'Moves to Asia' })).status).toBe(204)
    expect((await add({ kind: 'person', id: amir.userId, may: 'look', reason: ' Stands in for Fiona ' })).status).toBe(200)
    expect(reasonOf(await s.call(olivia, 'DELETE', entry))).toEqual([404, 'entry_gone'])
    expect(reasonOf(await s.call(olivia, 'PATCH', entry, { may: 'look', was: 'change' }))).toEqual([409, 'changed_meanwhile'])
    expect((await audit()).filter(({ action }) => action !== 'studio.unit.created').map(({ action, details }) => [action, details])).toEqual([
      ['studio.unit.given', { kind: 'person', whoId: fiona.userId, may: 'look', was: null }],
      ['studio.unit.given', { kind: 'person', whoId: fiona.userId, may: 'change', was: 'look', reason: 'Builds the letters' }],
      ['studio.unit.taken_away', { kind: 'person', whoId: fiona.userId, was: 'change', reason: 'Moves to Asia' }],
      ['studio.unit.given', { kind: 'person', whoId: amir.userId, may: 'look', was: null, reason: 'Stands in for Fiona' }],
    ])
  })

  test('the search finds people and groups with what they have in the unit', async () => {
    const europe = await s.unit('Europe', null, [[fiona, 'change'], [erik, 'people']])
    // a name that comes after hers however the database sorts: one that sorts by characters looks at the space, one that sorts as English does not
    await s.group('Fionas team', [])
    const { found } = StudioUnitFound.parse(await s.ok(erik, 'GET', `/units/${europe}/find?q=fiona`))
    expect(found.map(({ who, may }) => [who.kind, who.name, may])).toEqual([['person', nameOf(fiona), 'change'], ['group', 'Fionas team', null]])
    expect(reasonOf(await s.call(fiona, 'GET', `/units/${europe}/find?q=a`))).toEqual([403, 'unit_right'])
  })

  test('two administrators take each other away at the same moment: those above look after the unit', async () => {
    const europe = await s.unit('Europe', null, [[erik, 'manage'], [fiona, 'manage']])
    const { entries } = StudioUnitPeople.parse(await s.ok(olivia, 'GET', `/units/${europe}/people?which=administrators`))
    const idOf = (who: Person) => entries.find((entry) => entry.who.id === who.userId)!.id
    const answers = await Promise.all([s.call(erik, 'DELETE', `/units/${europe}/people/${idOf(fiona)}`), s.call(fiona, 'DELETE', `/units/${europe}/people/${idOf(erik)}`)])
    expect(answers.map(({ status }) => status).sort()).toEqual([204, 404])
    expect((await people(europe, 'administrators')).length).toBe(1)
  })
})

describe('the tree', () => {
  test('four levels and no more, also when a unit with others below it moves', async () => {
    const ids = [await s.unit('1')]
    for (const name of ['2', '3', '4']) ids.push(await s.unit(name, ids.at(-1)))
    expect((await s.call(olivia, 'POST', '/units', { name: '5', parentId: ids[3] })).body.error.details).toEqual({ limit: 'org_unit_levels', max: 4 })
    const other = await s.unit('Other')
    await s.unit('Below', other)
    expect((await s.call(olivia, 'POST', `/units/${other}/move`, { to: ids[2], was: null })).body.error.details).toEqual({ limit: 'org_unit_levels', max: 4 })
    expect((await s.call(olivia, 'POST', `/units/${other}/move`, { to: ids[1], was: null })).status).toBe(200)
    expect(await s.tree(olivia)).toEqual(['1', '1 / 2', '1 / 2 / 3', '1 / 2 / 3 / 4', '1 / 2 / Other', '1 / 2 / Other / Below'])
  })

  test('a unit does not go under itself or under one below it', async () => {
    const europe = await s.unit('Europe')
    const finance = await s.unit('Finance', europe)
    for (const to of [europe, finance]) {
      expect(reasonOf(await s.call(olivia, 'POST', `/units/${europe}/move`, { to, was: null }))).toEqual([409, 'under_itself'])
      expect(reasonOf(await s.call(olivia, 'GET', `/units/${europe}/move?to=${to}`))).toEqual([409, 'under_itself'])
    }
    expect(await s.tree(olivia)).toEqual(['Europe', 'Europe / Finance'])
  })

  test('names are different beside one another, whatever their case, and a name is shown as it was typed', async () => {
    const europe = await s.unit('Europe')
    expect(reasonOf(await s.call(olivia, 'POST', '/units', { name: 'EUROPE', parentId: null }))).toEqual([409, 'name_taken'])
    // from a Mac or a PDF the same letter comes in two signs, and nobody sees a difference
    await s.unit('Übersee', null)
    expect(reasonOf(await s.call(olivia, 'POST', '/units', { name: 'U\u0308bersee', parentId: null }))).toEqual([409, 'name_taken'])
    const inside = await s.unit('Europe', europe)
    expect(reasonOf(await s.call(olivia, 'POST', `/units/${inside}/move`, { to: null, was: europe }))).toEqual([409, 'name_taken'])
    const long = `<b>Größe & 東京 עברית 🙂 ${'x'.repeat(200)}`.slice(0, 200)
    const { unit } = await s.ok(olivia, 'PATCH', `/units/${inside}`, { name: long, was: 'Europe' })
    expect(unit.name).toBe(long)
    expect(reasonOf(await s.call(adam, 'PATCH', `/units/${inside}`, { name: 'Another', was: 'Europe' }))).toEqual([409, 'changed_meanwhile'])
    expect((await s.call(adam, 'PATCH', `/units/${inside}`, { name: long, was: 'Europe' })).status).toBe(200)
  })

  test('the unit itself is moved and closed by whoever manages the one above it, and at the top by Owners and Admins', async () => {
    const [europe, asia] = [await s.unit('Europe', null, [[erik, 'manage']]), await s.unit('Asia')]
    const finance = await s.unit('Finance', europe, [[fiona, 'manage']])
    const paris = await s.unit('Paris', finance)
    // Fiona manages Finance: Paris is hers to move and close, Finance is not
    for (const request of [['GET', `/units/${finance}/close`], ['POST', `/units/${finance}/close`, { projects: 'up', saw: 0 }], ['POST', `/units/${finance}/move`, { to: null, was: europe }]] as const) {
      expect(reasonOf(await s.call(fiona, request[0], request[1], request[2]))).toEqual([403, 'unit_right'])
    }
    expect((await s.call(fiona, 'POST', `/units/${finance}/move`, { to: asia, was: europe })).status).toBe(403)
    expect((await s.call(fiona, 'PATCH', `/units/${finance}`, { name: 'Money', was: 'Finance' })).status).toBe(200)
    expect((await s.call(fiona, 'POST', `/units/${paris}/close`, { projects: 'up', saw: 0 })).status).toBe(204)
    // Erik manages Europe: Finance is his to move and close, Europe is not, and nothing goes to Asia, which he does not see
    expect(reasonOf(await s.call(erik, 'POST', '/units', { name: 'Top', parentId: null }))).toEqual([403, 'unit_right'])
    expect(reasonOf(await s.call(erik, 'POST', `/units/${europe}/close`, { projects: 'up', saw: 0 }))).toEqual([403, 'unit_right'])
    expect((await s.call(erik, 'POST', `/units/${finance}/move`, { to: asia, was: europe })).status).toBe(404)
    expect((await s.call(erik, 'POST', `/units/${finance}/close`, { projects: 'up', saw: 0 })).status).toBe(204)
    expect(await s.tree(olivia)).toEqual(['Asia', 'Europe'])
  })
})

describe('moving', () => {
  test('the page says before who sees it then, and a unit moves with everything in it', async () => {
    const [europe, asia] = [await s.unit('Europe', null, [[erik, 'manage']]), await s.unit('Asia', null, [[amir, 'change']])]
    const finance = await s.unit('Finance', europe, [[fiona, 'change']])
    const paris = await s.unit('Paris', finance)
    const [inFinance, inParis] = [await s.project('F', olivia, { unitId: finance }), await s.project('P', olivia, { unitId: paris })]
    await s.project('Secret', fiona, { unitId: finance, access: 'people' })
    const look = StudioUnitMoveLook.parse(await s.ok(olivia, 'GET', `/units/${finance}/move?to=${asia}`))
    expect(look).toEqual({
      has: { units: 1, projects: 2, runtimes: 0, texts: 0, storeEntries: 0 }, unseen: 1,
      sight: { before: 2, after: 2, gain: { total: 1, names: [nameOf(amir)] }, lose: { total: 1, names: [nameOf(erik)] } },
    })
    await s.ok(olivia, 'POST', `/units/${finance}/move`, { to: asia, was: europe })
    expect([await titles(erik), await titles(amir), await titles(fiona)]).toEqual([[], ['F', 'P'], ['F', 'P', 'Secret']])
    expect((await projectOf(inParis, amir)).may).toBe('change')
    expect((await projectOf(inFinance, amir)).unit).toEqual({ id: finance, name: 'Finance' })
    expect((await audit()).at(-1)).toEqual({ action: 'studio.unit.moved', id: finance, details: { from: europe, to: asia } })
    // a second request finds it done; one with another picture of it is told
    expect((await s.call(olivia, 'POST', `/units/${finance}/move`, { to: asia, was: europe })).status).toBe(200)
    expect(reasonOf(await s.call(adam, 'POST', `/units/${finance}/move`, { to: null, was: europe }))).toEqual([409, 'changed_meanwhile'])
    const top = StudioUnitMoveLook.parse(await s.ok(olivia, 'GET', `/units/${finance}/move?to=company`))
    expect([top.sight.after, top.sight.lose]).toEqual([1, { total: 1, names: [nameOf(amir)] }])
  })

  test('a unit with 200 projects moves wholly, or not at all when something goes wrong in the middle', async () => {
    const [europe, asia] = [await s.unit('Europe'), await s.unit('Asia', null, [[amir, 'look']])]
    const finance = await s.unit('Finance', europe)
    const { admin } = s.w.t
    const first = await s.project('Project 0', olivia, { unitId: finance })
    await admin`insert into studio_projects (id, org_id, title, description, version, file_count, size_bytes, stored_bytes, created_by, created_at, updated_at, unit_id)
      select gen_random_uuid(), org_id, 'Project ' || n, '', 1, file_count, size_bytes, 0, created_by, created_at, updated_at, unit_id from studio_projects, generate_series(1, 199) n where id = ${first}`
    await admin`insert into studio_versions (org_id, project_id, version, made_by, created_by, created_at, message, file_count, size_bytes, changed_count)
      select p.org_id, p.id, 1, 'person', p.created_by, p.created_at, '', 1, 10, 1 from studio_projects p where p.org_id = ${s.A} and p.id <> ${first}`
    // a unit below cannot follow: the database refuses the last row
    const below = await s.unit('Below', finance)
    await admin`create function units_test_refuse() returns trigger language plpgsql as $$ begin if new.id = tg_argv[0]::uuid then raise exception 'not this one'; end if; return new; end $$`
    try {
      await admin.unsafe(`create trigger units_test before update on org_units for each row execute function units_test_refuse('${below}')`)
      expect((await s.call(olivia, 'POST', `/units/${finance}/move`, { to: asia, was: europe })).status).toBe(500)
      expect([await s.tree(olivia), await titles(amir)]).toEqual([['Asia', 'Europe', 'Europe / Finance', 'Europe / Finance / Below'], []])
      expect((await audit()).filter(({ action }) => action === 'studio.unit.moved')).toEqual([])
    } finally {
      await admin.unsafe('drop trigger if exists units_test on org_units; drop function units_test_refuse()')
    }
    expect((await s.look(finance)).has.projects).toBe(200)
    await s.ok(olivia, 'POST', `/units/${finance}/move`, { to: asia, was: europe })
    expect((await s.look(asia, amir)).has.projects).toBe(200)
    expect(await s.tree(olivia)).toEqual(['Asia', 'Asia / Finance', 'Asia / Finance / Below', 'Europe'])
  })

  test('two administrators move at the same moment: never a circle, never a unit that is lost', async () => {
    for (let round = 0; round < 6; round++) {
      s.w.clock.now += 61_000
      const [one, two] = [await s.unit(`One ${round}`), await s.unit(`Two ${round}`)]
      await s.unit('Below', one)
      const answers = await Promise.all([s.call(olivia, 'POST', `/units/${one}/move`, { to: two, was: null }), s.call(adam, 'POST', `/units/${two}/move`, { to: one, was: null })])
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
      expect((await s.tree(olivia)).filter((way) => way.includes(` ${round}`))).toHaveLength(3)
    }
    // the same unit to two places
    const [unit, left, right] = [await s.unit('Moved'), await s.unit('Left'), await s.unit('Right')]
    const both = await Promise.all([left, right].map((to, nth) => s.call([olivia, adam][nth]!, 'POST', `/units/${unit}/move`, { to, was: null })))
    expect(both.map((answer) => reasonOf(answer)[1] ?? 200).sort()).toEqual([200, 'changed_meanwhile'])
  })

  test('a project goes to another unit for whoever manages it and may change things there', async () => {
    const [europe, asia] = [await s.unit('Europe', null, [[erik, 'manage'], [fiona, 'change']]), await s.unit('Asia', null, [[erik, 'look']])]
    const id = await s.project('Bills', erik, { unitId: europe })
    const sight = StudioUnitSight.parse(await s.ok(erik, 'GET', `/units/sight?from=${europe}&to=${asia}`))
    expect(sight).toEqual({ before: 2, after: 1, gain: { total: 0, names: [] }, lose: { total: 1, names: [nameOf(fiona)] } })
    // Erik only looks in Asia; Fiona does not manage it
    expect(reasonOf(await place(id, asia, europe, erik))).toEqual([403, 'unit_right'])
    expect(reasonOf(await place(id, null, europe, fiona))).toEqual([403, 'project_right'])
    expect((await place(id, null, europe, erik)).body).toEqual({ unit: null })
    expect(await titles(victor)).toEqual(['Bills'])
    expect(reasonOf(await place(id, asia, europe))).toEqual([409, 'changed_meanwhile'])
    expect((await place(id, asia, null)).body).toEqual({ unit: { id: asia, name: 'Asia' } })
    expect((await place(id, asia, null)).status).toBe(200)
    expect((await audit()).filter(({ action }) => action === 'studio.project.placed').map(({ details }) => details)).toEqual([{ from: europe, to: null }, { from: null, to: asia }])
    const everybody = StudioUnitSight.parse(await s.ok(olivia, 'GET', `/units/sight?from=company&to=${asia}`))
    expect([everybody.before, everybody.after, everybody.gain.total]).toEqual([null, 1, 0])
    expect(everybody.lose.total).toBeGreaterThan(3)
  })
})

describe('closing', () => {
  test('its projects, and the units below it, move up; its people lose their place', async () => {
    const europe = await s.unit('Europe', null, [[erik, 'manage']])
    const finance = await s.unit('Finance', europe, [[fiona, 'change']])
    const paris = await s.unit('Paris', finance)
    const id = await s.project('Bills', fiona)
    await s.project('Secret', fiona, { access: 'people' })
    for (const unit of [finance, paris]) {
      await s.w.t.admin`insert into studio_finding_chats (org_id, id, kind, name, unit_id, host, address_encrypted, tells, at_hour, time_zone, set_at)
        values (${s.A}, ${Bun.randomUUIDv7()}, 'slack', 'Night shift', ${unit}, 'hooks.slack.com', 'x', '{critical}', 8, 'Europe/Berlin', now())`
    }
    const look = StudioUnitCloseLook.parse(await s.ok(erik, 'GET', `/units/${finance}/close`))
    expect(look).toMatchObject({ has: { units: 1, projects: 1 }, unseen: 1, stay: { total: 0, names: [] }, chats: 1, sight: { before: 2, after: 1, lose: { total: 1, names: [nameOf(fiona)] } } })
    expect(reasonOf(await s.call(erik, 'POST', `/units/${finance}/close`, { projects: 'up', saw: 1 }))).toEqual([409, 'changed_meanwhile'])
    expect((await s.call(erik, 'POST', `/units/${finance}/close`, { projects: 'up', saw: 2 })).status).toBe(204)
    expect(await s.tree(erik)).toEqual(['Europe', 'Europe / Paris'])
    // the chat of the unit hears of nothing any more, and never of what is above it
    expect((await s.w.t.admin`select unit_id from studio_finding_chats where org_id = ${s.A}`).map((row: { unit_id: string }) => row.unit_id)).toEqual([paris])
    expect((await projectOf(id, erik)).unit).toEqual({ id: europe, name: 'Europe' })
    // Fiona made both and stays the one who manages them
    expect(await titles(fiona)).toEqual(['Bills', 'Secret'])
    expect((await audit()).at(-1)).toEqual({ action: 'studio.unit.closed', id: finance, details: { to: europe, projects: 2, runtimes: 0, texts: 0, storeEntries: 0, deleted: 0 } })
    expect((await s.call(erik, 'POST', `/units/${finance}/close`, { projects: 'up', saw: 0 })).status).toBe(404)
  })

  test('its projects are deleted when somebody says so, but none with a published release, a lock, or that they do not see', async () => {
    const europe = await s.unit('Europe', null, [[fiona, 'change']])
    const [plain, locked, released] = [await s.project('Plain', fiona), await s.project('Locked', fiona), await s.project('Released', fiona)]
    await s.project('Unseen', fiona, { access: 'people' })
    const { admin } = s.w.t
    await admin`insert into studio_project_locks (id, org_id, project_id, path, reason, version, locked_by) values (${Bun.randomUUIDv7()}, ${s.A}, ${locked}, '', 'Audit', 1, ${adam.userId})`
    await s.release(released, 'released')
    const look = StudioUnitCloseLook.parse(await s.ok(olivia, 'GET', `/units/${europe}/close`))
    expect([look.has.projects, look.unseen, look.stay]).toEqual([3, 1, { total: 2, names: ['Locked', 'Released'] }])
    expect((await s.call(olivia, 'POST', `/units/${europe}/close`, { projects: 'delete', saw: 4 })).status).toBe(204)
    expect(await titles(olivia)).toEqual(['Locked', 'Released'])
    // what somebody deleted can be brought back, and belongs to the place above
    expect((await s.call(olivia, 'POST', `/projects/${plain}/bring-back`)).status).toBe(200)
    expect((await projectOf(plain, victor)).unit).toBeUndefined()
    expect((await audit()).at(-1)!.details).toMatchObject({ to: null, projects: 3, deleted: 1 })
  })

  test('a unit below with a name that is there above is told by its name, and nothing changes', async () => {
    const [europe] = [await s.unit('Europe')]
    await s.unit('Sales', europe)
    const middle = await s.unit('Middle', europe)
    await s.unit('Sales', middle)
    const answer = await s.call(olivia, 'POST', `/units/${middle}/close`, { projects: 'up', saw: 0 })
    expect([answer.status, answer.body.error.details]).toEqual([409, { reason: 'name_taken', name: 'Sales' }])
    expect(await s.tree(olivia)).toHaveLength(4)
  })

  test('somebody makes a project in a unit while it is closed: it is in the unit above, or its maker is told', async () => {
    for (let round = 0; round < 6; round++) {
      s.w.clock.now += 61_000
      const top = await s.unit(`Top ${round}`)
      const id = await s.unit('Closing', top)
      const [closed, made] = await Promise.all([s.call(olivia, 'POST', `/units/${id}/close`, { projects: 'up', saw: 0 }), s.call(adam, 'POST', '/projects', { title: `At once ${round}`, files: [], unitId: id })])
      // the one that comes second finds what the first one did
      expect([[204, 404], [409, 201]]).toContainEqual([closed.status, made.status])
    }
  })
})

describe('what a request can get wrong', () => {
  test('a body with a missing, unknown or wrong field is 400 and names it', async () => {
    const europe = await s.unit('Europe')
    const wrong: Array<[string, string, unknown, string]> = [
      ['POST', '/units', {}, 'name'], ['POST', '/units', { name: '', parentId: null }, 'name'], ['POST', '/units', { name: 'x'.repeat(201), parentId: null }, 'name'],
      ['POST', '/units', { name: 'a\u202Eb', parentId: null }, 'name'], ['POST', '/units', { name: 'X' }, 'parentId'], ['POST', '/units', { name: 'X', parentId: 'top' }, 'parentId'],
      ['POST', '/units', { name: 'X', parentId: null, owner: 'me' }, 'owner'],
      ['PATCH', `/units/${europe}`, { name: 'X' }, 'was'], ['POST', `/units/${europe}/move`, { to: europe }, 'was'], ['POST', `/units/${europe}/close`, { projects: 'burn', saw: 0 }, 'projects'],
      ['POST', `/units/${europe}/close`, { projects: 'up', saw: -1 }, 'saw'], ['POST', `/units/${europe}/people`, { kind: 'person', id: fiona.userId, may: 'own' }, 'may'],
    ]
    for (const [method, path, body, field] of wrong) {
      const answer = await s.call(olivia, method, path, body)
      expect([path, JSON.stringify(body).slice(0, 60), answer.status, JSON.stringify(answer.body.error.details).includes(field)]).toEqual([path, JSON.stringify(body).slice(0, 60), 400, true])
    }
    expect((await s.call(olivia, 'GET', '/units/nothing')).status).toBe(400)
    expect((await s.call(olivia, 'GET', `/units/${europe}/move?to=nowhere`)).status).toBe(400)
  })

  test('the same request twice at the same moment, with one key, makes one unit', async () => {
    const key = { 'idempotency-key': crypto.randomUUID() }
    const answers = await Promise.all([1, 2].map(() => s.call(olivia, 'POST', '/units', { name: 'Once', parentId: null }, key)))
    expect(answers.some(({ status }) => status === 201)).toBe(true)
    expect(await s.tree(olivia)).toEqual(['Once'])
  })

  test('somebody who works in several units says to which one a new project belongs', async () => {
    const [europe, asia] = [await s.unit('Europe', null, [[fiona, 'change']]), await s.unit('Asia', null, [[fiona, 'change']])]
    const answer = await s.call(fiona, 'POST', '/projects', { title: 'Where?', files: [] })
    expect([answer.status, answer.body.error.details]).toEqual([400, { reason: 'which_unit', field: 'unitId', units: [{ id: asia, name: 'Asia' }, { id: europe, name: 'Europe' }] }])
    expect((await projectOf(await s.project('Here', fiona, { unitId: asia }), fiona)).unit!.name).toBe('Asia')
    // for the whole organisation, when they say so
    expect((await projectOf(await s.project('For all', fiona, { unitId: null }), victor)).unit).toBeUndefined()
    expect(reasonOf(await s.call(amir, 'POST', '/projects', { title: 'There', files: [], unitId: asia }))).toEqual([404, 'not_found'])
  })
})
