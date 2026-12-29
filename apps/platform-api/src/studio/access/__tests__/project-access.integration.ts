/**
 * ORG-1 on PostgreSQL through platform-api: who sees a project of Studio and what they may do there. The members page of a project, projects
 * that only some people see, the last person who manages one, two people who change it at once, and Owners and Admins who let themselves in.
 * every-route.integration.ts has every route with every right. Run by `bun run test:platform studio/access` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  STUDIO_ACCESS_LIMITS as L, StudioAccessFound, StudioAccessSettings, StudioProject, StudioProjectAccess, StudioProjectList, StudioShutProjects, type StudioAccessEntry, type StudioProjectRight,
} from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { accessWorld, FILE, type AccessWorld } from './access-world.ts'

setDefaultTimeout(120_000)

let s: AccessWorld
let [olivia, adam, eddie, victor, mia] = [] as Person[]
beforeAll(async () => {
  s = await accessWorld('project-access')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
  mia = await s.member('mia', 'editor')
})
afterAll(() => s?.close())
beforeEach(() => {
  s.w.clock.now += 61_000
})

const reasonOf = (answer: { status: number; body: any }) => [answer.status, answer.body.error?.details?.reason ?? answer.body.error?.code]
const named = (entries: readonly StudioAccessEntry[]) => entries.map(({ who, may, how }) => [who.kind === 'person' ? who.id : who.name, may, how])
const entryOf = async (id: string, who: Person, as = eddie) => (await s.access(id, as)).entries.find((entry) => entry.who.id === who.userId)!
const titles = async (who: Person) => StudioProjectList.parse(await s.ok(who, 'GET', '/projects')).projects.map(({ title }) => title)
const add = (id: string, who: Person, may: StudioProjectRight, by = eddie) => s.call(by, 'POST', `/projects/${id}/access/people`, { kind: 'person', id: who.userId, may })
const auditOf = async (id: string) => ((await s.w.t.admin`select action, actor_id as by, details from audit_events where org_id = ${s.A} and target_id = ${id} and action like 'studio.access.%' order by occurred_at, id`) as Array<{ action: string; by: string; details: unknown }>)

describe('the normal way', () => {
  test('a project is for everybody at first, and its maker manages it', async () => {
    const id = await s.project('Pay a bill')
    const seen = StudioProject.parse(await s.ok(victor, 'GET', `/projects/${id}`))
    expect([seen.access, seen.may]).toEqual(['everyone', 'release'])
    expect(StudioProject.parse(await s.ok(eddie, 'GET', `/projects/${id}`)).may).toBe('manage')
    expect(StudioProject.parse(await s.ok(mia, 'GET', `/projects/${id}`)).may).toBe('release')
    // Owners and Admins may say who sees any project that they see
    expect(StudioProject.parse(await s.ok(adam, 'GET', `/projects/${id}`)).may).toBe('manage')
    const access = await s.access(id, victor)
    expect(access).toMatchObject({ access: 'everyone', mayManage: false, elsewhere: { repository: null, store: false }, limit: L.entries })
    expect(named(access.entries)).toEqual([[eddie.userId, 'manage', 'made']])
  })

  test('make it private, add a group to change and Olivia to approve, and Victor does not find it', async () => {
    const id = await s.project('Refund a customer')
    const group = await s.group('Accounts payable', [mia])
    const shut = StudioProjectAccess.parse(await s.ok(eddie, 'PUT', `/projects/${id}/access`, { access: 'people', was: 'everyone' }))
    expect([shut.access, named(shut.entries)]).toEqual(['people', [[eddie.userId, 'manage', 'made']]])
    for (const who of [olivia, adam, victor, mia]) expect([(await s.call(who, 'GET', `/projects/${id}`)).status, (await titles(who)).includes('Refund a customer')]).toEqual([404, false])
    await s.ok(eddie, 'POST', `/projects/${id}/access/people`, { kind: 'group', id: group, may: 'change' })
    await s.ok(eddie, 'POST', `/projects/${id}/access/people`, { kind: 'person', id: olivia.userId, may: 'release' })
    expect(await titles(mia)).toContain('Refund a customer')
    const saved = await s.call(mia, 'POST', `/projects/${id}/versions`, { base: 1, files: [{ path: 'agents/a.yaml', content: 'id: a\n' }] })
    expect(saved.status).toBe(200)
    expect(StudioProject.parse(await s.ok(olivia, 'GET', `/projects/${id}`))).toMatchObject({ access: 'people', may: 'release' })
    expect((await s.call(victor, 'GET', `/projects/${id}`)).status).toBe(404)
    // whoever may only change it says nothing about who sees it
    expect(reasonOf(await add(id, victor, 'look', mia))).toEqual([403, 'project_right'])
    const { entries } = await s.access(id, mia)
    expect(named(entries)).toEqual([[eddie.userId, 'manage', 'made'], ['Accounts payable', 'change', 'added'], [olivia.userId, 'release', 'added']])
    expect(entries[1]).toMatchObject({ who: { kind: 'group', people: 1 }, by: { id: eddie.userId }, roleForbids: [], reason: null })
    expect((await auditOf(id)).map(({ action, details }) => [action, details])).toEqual([
      ['studio.access.set', { access: 'people', was: 'everyone' }],
      ['studio.access.given', { kind: 'group', whoId: group, may: 'change', was: null }],
      ['studio.access.given', { kind: 'person', whoId: olivia.userId, may: 'release', was: null }],
    ])
    // open again: everybody finds it, and the list stays for the next time
    await s.ok(eddie, 'PUT', `/projects/${id}/access`, { access: 'everyone', was: 'people' })
    expect(await titles(victor)).toContain('Refund a customer')
    expect((await s.access(id)).entries).toHaveLength(3)
  })

  test('a right is another one from the next request on, and the refusal comes from the right on the project', async () => {
    const id = await s.project('Order spare parts')
    await s.shut(id, [[mia, 'look']])
    const save = () => s.call(mia, 'POST', `/projects/${id}/versions`, { base: 1, files: [{ ...FILE, path: `agents/${crypto.randomUUID()}.yaml` }] })
    expect(reasonOf(await save())).toEqual([403, 'project_right'])
    const entry = await entryOf(id, mia)
    await s.ok(eddie, 'PATCH', `/projects/${id}/access/people/${entry.id}`, { may: 'change', was: 'look' })
    expect((await save()).status).toBe(200)
    expect((await s.call(eddie, 'DELETE', `/projects/${id}/access/people/${entry.id}`)).status).toBe(204)
    expect((await save()).status).toBe(404)
    expect((await s.call(mia, 'GET', `/projects/${id}`)).status).toBe(404)
  })

  test('what somebody may do never goes past their role, and the list says what the role does not allow', async () => {
    const id = await s.project('Answer a complaint')
    await s.shut(id, [[victor, 'manage'], [mia, 'release']])
    expect((await entryOf(id, victor)).roleForbids).toEqual(['change', 'release', 'manage'])
    expect((await entryOf(id, mia)).roleForbids).toEqual(['release'])
    expect((await entryOf(id, eddie)).roleForbids).toEqual(['release'])
    expect((await s.access(id, victor)).mayManage).toBe(false)
    expect(reasonOf(await add(id, adam, 'look', victor))).toEqual([403, 'forbidden'])
  })
})

describe('the last person who manages it', () => {
  test('nobody takes them away or gives them less; with a second one it works', async () => {
    const id = await s.project('Close the month')
    await s.shut(id, [[mia, 'change'], [victor, 'manage']])
    const own = await entryOf(id, eddie)
    // Victor's role does not let him say who sees a project, so he is none who manages it
    expect(reasonOf(await s.call(eddie, 'DELETE', `/projects/${id}/access/people/${own.id}`))).toEqual([409, 'last_manager'])
    expect(reasonOf(await s.call(eddie, 'PATCH', `/projects/${id}/access/people/${own.id}`, { may: 'release', was: 'manage' }))).toEqual([409, 'last_manager'])
    const second = await entryOf(id, mia)
    await s.ok(eddie, 'PATCH', `/projects/${id}/access/people/${second.id}`, { may: 'manage', was: 'change' })
    expect((await s.call(eddie, 'DELETE', `/projects/${id}/access/people/${own.id}`)).status).toBe(204)
    expect((await s.call(eddie, 'GET', `/projects/${id}`)).status).toBe(404)
    expect(reasonOf(await s.call(mia, 'DELETE', `/projects/${id}/access/people/${second.id}`))).toEqual([409, 'last_manager'])
  })

  test('two people who take each other away at the same moment: one of them stays', async () => {
    for (let round = 0; round < 5; round++) {
      s.w.clock.now += 61_000
      const id = await s.project(`Both at once ${round}`)
      await s.shut(id, [[mia, 'manage']])
      const [ofEddie, ofMia] = [await entryOf(id, eddie), await entryOf(id, mia)]
      const answers = await Promise.all([s.call(eddie, 'DELETE', `/projects/${id}/access/people/${ofMia.id}`), s.call(mia, 'DELETE', `/projects/${id}/access/people/${ofEddie.id}`)])
      expect(answers.map(({ status }) => status).sort()).toEqual([204, 404])
      const left = await s.w.t.admin`select user_id from studio_project_people where project_id = ${id} and may = 'manage'`
      expect(left).toHaveLength(1)
    }
  })

  test('whoever leaves the organisation loses the right, also when they come back, and an Admin finds what nobody manages any more', async () => {
    const lena = await s.member('lena', 'editor')
    const id = await s.project('What Lena left', lena)
    await s.ok(lena, 'PUT', `/projects/${id}/access`, { access: 'people', was: 'everyone' })
    expect((await s.w.call(olivia, 'DELETE', `/api/v1/orgs/${s.A}/members/${lena.userId}`)).status).toBeLessThan(300)
    expect((await s.call(lena, 'GET', `/projects/${id}`)).status).toBe(404)
    await s.w.t.admin`insert into memberships (org_id, user_id, role) values (${s.A}, ${lena.userId}, 'owner')`
    expect((await s.call(lena, 'GET', `/projects/${id}`)).status).toBe(404)
    const { projects } = StudioShutProjects.parse(await s.ok(adam, 'GET', '/access/shut?q=Lena'))
    expect(projects.map(({ id: shut, title, managers }) => ({ shut, title, managers }))).toEqual([{ shut: id, title: 'What Lena left', managers: [] }])
  })
})

describe('Owners and Admins', () => {
  test('find a project that is shut to them, let themselves in with a reason, and the project shows it and its manager is told', async () => {
    const id = await s.project('Salaries of the board')
    await s.shut(id, [[mia, 'manage']])
    expect(reasonOf(await s.call(mia, 'GET', '/access/shut'))).toEqual([403, 'forbidden'])
    const found = StudioShutProjects.parse(await s.ok(adam, 'GET', '/access/shut?q=board'))
    expect(found).toMatchObject({ total: 1, projects: [{ id, title: 'Salaries of the board', deletedAt: null }] })
    expect(found.projects[0]!.managers).toHaveLength(2)
    for (const reason of ['', '   ', 'x'.repeat(L.reason + 1)]) expect((await s.call(adam, 'POST', `/access/shut/${id}`, { may: 'look', reason })).status).toBe(400)
    expect((await s.call(adam, 'GET', `/projects/${id}`)).status).toBe(404)
    const project = StudioProject.parse(await s.ok(adam, 'POST', `/access/shut/${id}`, { may: 'look', reason: 'An auditor asks what it does.' }))
    expect(project).toMatchObject({ id, access: 'people', may: 'look' })
    expect(await entryOf(id, adam)).toMatchObject({ may: 'look', how: 'took', reason: 'An auditor asks what it does.', by: { id: adam.userId } })
    const told = (await s.w.t.admin`select user_id, payload from notifications where org_id = ${s.A} and type = 'studio.access.let_in' and payload->>'projectId' = ${id}`) as Array<{ user_id: string; payload: unknown }>
    expect(told.map(({ user_id }) => user_id).sort()).toEqual([eddie.userId, mia.userId].sort())
    expect(told[0]!.payload).toMatchObject({ name: 'Salaries of the board', may: 'look' })
    expect((await auditOf(id)).at(-1)).toMatchObject({ action: 'studio.access.let_in', by: adam.userId, details: { may: 'look', was: null, reason: 'An auditor asks what it does.' } })
    // the same press again gives nothing new, and more takes another reason
    await s.ok(adam, 'POST', `/access/shut/${id}`, { may: 'look', reason: 'Again.' })
    expect((await auditOf(id)).filter(({ action }) => action === 'studio.access.let_in')).toHaveLength(1)
    expect(StudioProject.parse(await s.ok(adam, 'POST', `/access/shut/${id}`, { may: 'manage', reason: 'Nobody else is here this week.' })).may).toBe('manage')
    expect(await entryOf(id, adam)).toMatchObject({ may: 'manage', reason: 'Nobody else is here this week.' })
    expect(StudioShutProjects.parse(await s.ok(adam, 'GET', '/access/shut?q=board')).total).toBe(0)
    expect((await s.call(s.c.members.B.owner, 'POST', `/access/shut/${id}`, { may: 'look', reason: 'x' })).status).toBe(404)
  })

  test('a project of another organisation, one that is gone and one that is for everybody', async () => {
    expect((await s.call(adam, 'POST', `/access/shut/${Bun.randomUUIDv7()}`, { may: 'look', reason: 'x' })).status).toBe(404)
    const foreign = StudioProject.parse((await s.w.call(s.c.members.B.editor, 'POST', `/api/v1/orgs/${s.B}/studio/projects`, { title: 'Of B', files: [FILE] })).body).id
    expect((await s.call(adam, 'POST', `/access/shut/${foreign}`, { may: 'look', reason: 'x' })).status).toBe(404)
    const open = await s.project('For everybody')
    expect(StudioProject.parse(await s.ok(adam, 'POST', `/access/shut/${open}`, { may: 'manage', reason: 'x' }))).toMatchObject({ access: 'everyone', may: 'manage' })
    expect((await s.access(open)).entries).toHaveLength(1)
  })
})

describe('new projects', () => {
  test('are for everybody or for their maker alone, as the organisation says; the ones that are there stay as they are', async () => {
    const before = await s.project('Before the change')
    expect(StudioAccessSettings.parse(await s.ok(victor, 'GET', '/access'))).toEqual({ newProjects: 'everyone' })
    expect(reasonOf(await s.call(eddie, 'PATCH', '/access', { newProjects: 'people' }))).toEqual([403, 'forbidden'])
    await s.ok(adam, 'PATCH', '/access', { newProjects: 'people' })
    try {
      const id = await s.project('After the change')
      expect((await s.call(adam, 'GET', `/projects/${id}`)).status).toBe(404)
      expect((await s.call(victor, 'GET', `/projects/${before}`)).status).toBe(200)
      // the maker says otherwise for one of them
      const open = await s.project('Open all the same', eddie, { access: 'everyone' })
      expect((await s.call(victor, 'GET', `/projects/${open}`)).status).toBe(200)
      expect((await auditOf(s.A)).at(-1)).toMatchObject({ action: 'studio.access.new_projects', details: { access: 'people', was: 'everyone' } })
    } finally {
      await s.ok(adam, 'PATCH', '/access', { newProjects: 'everyone' })
    }
  })

  test('a copy of a private project is private too, whatever the copy asks for', async () => {
    const id = await s.project('The original')
    await s.shut(id, [[mia, 'look']])
    const copy = await s.project('A copy of the original', mia, { files: undefined, access: 'everyone', from: { projectId: id, version: 1 } })
    expect(named((await s.access(copy, mia)).entries)).toEqual([[mia.userId, 'manage', 'made']])
    for (const who of [eddie, adam, victor]) expect((await s.call(who, 'GET', `/projects/${copy}`)).status).toBe(404)
    // and somebody who does not see the original hears that there is none
    expect((await s.call(adam, 'POST', '/projects', { title: 'Mine', from: { projectId: id, version: 1 } })).status).toBe(404)
  })
})

describe('what people press and send', () => {
  test('the same press twice does it once; what changed meanwhile is said, and nothing changes', async () => {
    const id = await s.project('Twice')
    await s.shut(id)
    await s.ok(eddie, 'PUT', `/projects/${id}/access`, { access: 'people', was: 'everyone' })
    expect((await add(id, mia, 'look')).status).toBe(200)
    expect((await add(id, mia, 'look')).status).toBe(200)
    const again = await add(id, mia, 'change')
    expect([reasonOf(again), again.body.error.details.may]).toEqual([[409, 'already_there'], 'look'])
    const entry = await entryOf(id, mia)
    await s.ok(eddie, 'PATCH', `/projects/${id}/access/people/${entry.id}`, { may: 'change', was: 'look' })
    await s.ok(eddie, 'PATCH', `/projects/${id}/access/people/${entry.id}`, { may: 'change', was: 'look' })
    expect(reasonOf(await s.call(eddie, 'PATCH', `/projects/${id}/access/people/${entry.id}`, { may: 'manage', was: 'look' }))).toEqual([409, 'changed_meanwhile'])
    expect((await s.call(eddie, 'DELETE', `/projects/${id}/access/people/${entry.id}`)).status).toBe(204)
    expect(reasonOf(await s.call(eddie, 'DELETE', `/projects/${id}/access/people/${entry.id}`))).toEqual([404, 'entry_gone'])
    expect(reasonOf(await s.call(eddie, 'PATCH', `/projects/${id}/access/people/${entry.id}`, { may: 'manage', was: 'change' }))).toEqual([409, 'changed_meanwhile'])
    expect((await auditOf(id)).map(({ action }) => action)).toEqual(['studio.access.set', 'studio.access.given', 'studio.access.given', 'studio.access.taken_away'])
  })

  test('somebody who is not in the organisation, or a group that is not there, is refused without a word about them', async () => {
    const id = await s.project('Strangers')
    expect(reasonOf(await add(id, s.c.members.B.owner, 'look'))).toEqual([404, 'who_not_found'])
    for (const kind of ['group', 'directory'] as const) expect(reasonOf(await s.call(eddie, 'POST', `/projects/${id}/access/people`, { kind, id: Bun.randomUUIDv7(), may: 'look' }))).toEqual([404, 'who_not_found'])
  })

  test('whoever changes who sees a project can say why, and the record keeps it with their name', async () => {
    const id = await s.project('Why')
    const people = `/projects/${id}/access/people`
    await s.ok(eddie, 'PUT', `/projects/${id}/access`, { access: 'people', was: 'everyone', reason: 'The audit begins on Monday' })
    await s.ok(eddie, 'POST', people, { kind: 'person', id: mia.userId, may: 'look', reason: ' She checks the numbers ' })
    const entry = await entryOf(id, mia)
    await s.ok(eddie, 'PATCH', `${people}/${entry.id}`, { may: 'change', was: 'look', reason: 'She repairs them too' })
    await s.ok(eddie, 'PATCH', `${people}/${entry.id}`, { may: 'look', was: 'change' })
    expect((await s.call(eddie, 'DELETE', `${people}/${entry.id}`, { reason: 'The audit is over' })).status).toBe(204)
    const mine = { kind: 'person', whoId: mia.userId }
    expect((await auditOf(id)).map(({ action, by, details }) => [action, by, details])).toEqual([
      ['studio.access.set', eddie.userId, { access: 'people', was: 'everyone', reason: 'The audit begins on Monday' }],
      ['studio.access.given', eddie.userId, { ...mine, may: 'look', was: null, reason: 'She checks the numbers' }],
      ['studio.access.given', eddie.userId, { ...mine, may: 'change', was: 'look', reason: 'She repairs them too' }],
      ['studio.access.given', eddie.userId, { ...mine, may: 'look', was: 'change' }],
      ['studio.access.taken_away', eddie.userId, { ...mine, was: 'look', reason: 'The audit is over' }],
    ])
    // it is for the record, not for everybody who opens the page
    expect(JSON.stringify(await s.ok(eddie, 'GET', `/projects/${id}/access`))).not.toContain('audit')
  })

  test('bodies that are not right are refused with the name of the field, and nothing changes', async () => {
    const id = await s.project('Bodies')
    const people = `/projects/${id}/access/people`
    const entry = await entryOf(id, eddie)
    const wrong: Array<[string, string, unknown, string]> = [
      ['PUT', `/projects/${id}/access`, { access: 'nobody', was: 'everyone' }, 'access'],
      ['PUT', `/projects/${id}/access`, { access: 'people' }, 'was'],
      ['POST', people, { kind: 'robot', id: mia.userId, may: 'look' }, 'kind'],
      ['POST', people, { kind: 'person', id: "x' or 1=1 --", may: 'look' }, 'id'],
      ['POST', people, { kind: 'person', id: mia.userId, may: 'everything' }, 'may'],
      ['PATCH', `${people}/${entry.id}`, { may: 'look' }, 'was'],
      ['POST', people, { kind: 'person', id: mia.userId, may: 'look', reason: ' ' }, 'reason'],
      ['PUT', `/projects/${id}/access`, { access: 'people', was: 'everyone', reason: 'x'.repeat(L.reason + 1) }, 'reason'],
      ['DELETE', `${people}/${entry.id}`, { reason: 7 }, 'reason'],
      ['PATCH', '/access', { newProjects: null }, 'newProjects'],
      ['PATCH', '/access', { newProjects: 'people', more: 1 }, 'more'],
    ]
    for (const [method, rest, body, field] of wrong) {
      const answer = await s.call(rest === '/access' ? adam : eddie, method, rest, body)
      expect([rest, answer.status]).toEqual([rest, 400])
      expect(answer.text).toContain(field)
    }
    for (const rest of [`/projects/none/access`, `${people}/none`]) expect((await s.call(eddie, rest.endsWith('access') ? 'GET' : 'DELETE', rest)).status).toBeOneOf([400, 404])
    expect(named((await s.access(id)).entries)).toEqual([[eddie.userId, 'manage', 'made']])
    expect(await auditOf(id)).toEqual([])
  })

  test('the search finds people and groups by name and address, says who has a right already, and takes %, _ and \\ as they are', async () => {
    const id = await s.project('Search')
    const strange = ['100% _sure_', 'Größe & Maß', '<b>bold</b>', 'שלום', '🧾 receipts', 'x'.repeat(L.groupName)]
    for (const name of strange) await s.group(name, [])
    await add(id, mia, 'look')
    const search = async (q: string) => StudioAccessFound.parse(await s.ok(eddie, 'GET', `/projects/${id}/access/find?q=${encodeURIComponent(q)}`))
    for (const name of strange) expect((await search(name)).found.map(({ who }) => who.name)).toContain(name)
    expect((await search('%')).found.map(({ who }) => who.name)).toEqual(['100% _sure_'])
    expect((await search('\\')).found).toEqual([])
    expect((await search(mia.email)).found).toMatchObject([{ who: { kind: 'person', id: mia.userId, email: mia.email, role: 'editor' }, may: 'look' }])
    expect((await search(s.c.members.B.owner.email)).found).toEqual([])
    expect((await search('')).found.length).toBeLessThanOrEqual(L.found)
    expect(reasonOf(await s.call(victor, 'GET', `/projects/${id}/access/find`))).toEqual([403, 'forbidden'])
    expect(reasonOf(await s.call(mia, 'GET', `/projects/${id}/access/find`))).toEqual([403, 'project_right'])
  })

  test('a project names at most so many', async () => {
    const id = await s.project('Full')
    await s.w.t.admin`insert into org_groups (id, org_id, name) select gen_random_uuid(), ${s.A}, 'many ' || n from generate_series(1, ${L.entries}) n`
    await s.w.t.admin`insert into studio_project_people (id, org_id, project_id, group_id, may, how) select gen_random_uuid(), org_id, ${id}, id, 'look', 'added' from org_groups where org_id = ${s.A} and name like 'many %' limit ${L.entries - 1}`
    const answer = await add(id, mia, 'look')
    expect([answer.status, answer.body.error.code, answer.body.error.details]).toEqual([422, 'limit_reached', { limit: 'studio_access_entries', max: L.entries }])
    expect((await s.access(id)).entries).toHaveLength(L.entries)
    await s.w.t.admin`delete from org_groups where org_id = ${s.A} and name like 'many %'`
  })
})

test('the switch is off: nobody changes who sees a project, and one that is shut stays shut', async () => {
  const id = await s.project('Before the switch went off')
  await s.shut(id, [[mia, 'look']])
  await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.org', ${{ enabled: false }}::jsonb, now(), 'test')`
  await s.w.deps.flags.refresh()
  try {
    for (const [method, rest, body] of [['GET', `/projects/${id}/access`], ['PUT', `/projects/${id}/access`, { access: 'everyone', was: 'people' }], ['GET', '/groups'], ['GET', '/access/shut']] as const) {
      const answer = await s.call(method === 'GET' && rest !== `/projects/${id}/access` ? adam : eddie, method, rest, body)
      expect([rest, answer.status, answer.body.error.code]).toEqual([rest, 403, 'feature_disabled'])
    }
    expect((await s.call(eddie, 'POST', '/projects', { title: 'Private', access: 'people' })).body.error.code).toBe('feature_disabled')
    expect((await s.call(adam, 'GET', `/projects/${id}`)).status).toBe(404)
    expect((await s.call(mia, 'GET', `/projects/${id}`)).status).toBe(200)
    expect(await titles(victor)).not.toContain('Before the switch went off')
  } finally {
    await s.w.t.admin`delete from feature_flags where key = 'studio.gaps.org'`
    await s.w.deps.flags.refresh()
  }
})

test('500 projects, half of them of some people, with groups of 1,000 people: the list, the start page and one project are quick', async () => {
  const { admin } = s.w.t
  const big = await Promise.all([1, 2, 3].map((n) => s.group(`A large group ${n}`, [])))
  await admin`insert into users (id, primary_email, display_name) select gen_random_uuid(), 'person-' || n || '@a.test', 'Person ' || n from generate_series(1, 1000) n`
  await admin`insert into memberships (org_id, user_id, role) select ${s.A}, id, 'viewer' from users where primary_email::text like 'person-%@a.test'`
  await admin`insert into org_group_members (org_id, group_id, user_id) select ${s.A}, g.id, u.id from users u cross join org_groups g where u.primary_email::text like 'person-%@a.test' and g.org_id = ${s.A} and g.name::text like 'A large group %'`
  await admin`insert into org_group_members (org_id, group_id, user_id) values (${s.A}, ${big[0]!}, ${victor.userId})`
  await admin`update studio_projects set deleted_at = now() where org_id = ${s.A}`
  await admin`
    insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes, created_by, access)
    select gen_random_uuid(), ${s.A}, 'Many ' || n, 1, 0, 0, 0, ${eddie.userId}, case when n % 2 = 0 then 'people' else 'everyone' end from generate_series(1, 500) n`
  await admin`
    insert into studio_versions (org_id, project_id, version, made_by, created_by, file_count, size_bytes, changed_count)
    select org_id, id, 1, 'person', created_by, 0, 0, 0 from studio_projects where org_id = ${s.A} and title like 'Many %'`
  await admin`
    insert into studio_project_people (id, org_id, project_id, group_id, may, how)
    select gen_random_uuid(), p.org_id, p.id, g.id, 'look', 'added' from studio_projects p join org_groups g on g.org_id = p.org_id and g.name::text like 'A large group %' where p.org_id = ${s.A} and p.title like 'Many %' and p.access = 'people'`
  await admin.unsafe('analyze')
  const took = async (who: Person, rest: string): Promise<number> => {
    const times: number[] = []
    for (let i = 0; i < 9; i++) {
      const start = performance.now()
      await s.ok(who, 'GET', rest)
      times.push(performance.now() - start)
    }
    return times.sort((x, y) => x - y)[4]!
  }
  const listed = (await titles(victor)).filter((title) => title.startsWith('Many '))
  expect(listed).toHaveLength(500)
  expect((await titles(mia)).filter((title) => title.startsWith('Many '))).toHaveLength(250)
  const one = (await admin`select id from studio_projects where org_id = ${s.A} and title = 'Many 2'`)[0].id
  const numbers: Record<string, number> = {}
  for (const [name, who, rest] of [['list, in a group', victor, '/projects'], ['list, in none', mia, '/projects'], ['one project', victor, `/projects/${one}`], ['its members', victor, `/projects/${one}/access`], ['agents', victor, '/agents'], ['progress', victor, '/progress'], ['shut to me', adam, '/access/shut'], ['groups', adam, '/groups']] as const) {
    numbers[name] = Math.round(await took(who, rest))
  }
  console.info('[ORG-1] middle of 9 requests, in ms:', JSON.stringify(numbers))
  for (const [name, ms] of Object.entries(numbers)) expect([name, ms < 200]).toEqual([name, true])
})
