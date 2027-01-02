/**
 * ORG-1 on PostgreSQL through platform-api: groups that Owners and Admins make in the organisation, those that the company's directory sends,
 * and what a person has through them on a project of Studio. Run by `bun run test:platform studio/access` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_ACCESS_LIMITS as L, StudioGroup, StudioGroupDetail, StudioGroupFound, StudioGroupList, StudioProject, StudioProjectAccess, type StudioProjectRight } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { accessWorld, type AccessWorld } from './access-world.ts'

setDefaultTimeout(120_000)

let s: AccessWorld
let [olivia, adam, eddie, victor, mia, lena] = [] as Person[]
beforeAll(async () => {
  s = await accessWorld('groups')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
  mia = await s.member('mia', 'editor')
  lena = await s.member('lena', 'editor')
})
afterAll(() => s?.close())
beforeEach(() => {
  s.w.clock.now += 61_000
})

const reasonOf = (answer: { status: number; body: any }) => [answer.status, answer.body.error?.details?.reason ?? answer.body.error?.code]
const give = (id: string, kind: 'group' | 'directory' | 'person', who: string, may: StudioProjectRight) => s.ok(eddie, 'POST', `/projects/${id}/access/people`, { kind, id: who, may })
const mayOf = async (id: string, who: Person): Promise<StudioProjectRight | number> => {
  const answer = await s.call(who, 'GET', `/projects/${id}`)
  return answer.status === 200 ? StudioProject.parse(answer.body).may! : answer.status
}
const detail = async (id: string, query = '') => StudioGroupDetail.parse(await s.ok(adam, 'GET', `/groups/${id}${query}`))
async function shutProject(title: string): Promise<string> {
  const id = await s.project(title)
  await s.shut(id)
  return id
}

describe('groups of the organisation', () => {
  test('Owners and Admins make, name, fill and delete them; nobody else sees the list', async () => {
    const made = StudioGroupDetail.parse(await s.ok(olivia, 'POST', '/groups', { name: '  Accounts payable ', description: 'Pays the bills.' }))
    expect(made).toMatchObject({ group: { name: 'Accounts payable', description: 'Pays the bills.', fromDirectory: false, people: 0, projects: 0 }, people: [], total: 0 })
    const { id } = made.group
    for (const who of [eddie, victor]) {
      for (const [method, rest, body] of [['GET', '/groups'], ['GET', `/groups/${id}`], ['POST', '/groups', { name: 'x' }], ['GET', `/groups/${id}/find`], ['PATCH', `/groups/${id}`, { name: 'x' }], ['DELETE', `/groups/${id}`], ['PUT', `/groups/${id}/people/${who.userId}`], ['DELETE', `/groups/${id}/people/${who.userId}`]] as const) {
        expect([rest, (await s.call(who, method, rest, body)).status]).toEqual([rest, 403])
      }
    }
    for (const rest of ['/groups', `/groups/${id}`]) expect((await s.call(s.c.members.B.owner, 'GET', rest)).status).toBe(404)
    expect((await s.w.call(s.c.members.B.owner, 'GET', `/api/v1/orgs/${s.B}/studio/groups/${id}`)).status).toBe(404)
    // the same name twice, in any case
    expect(reasonOf(await s.call(adam, 'POST', '/groups', { name: 'ACCOUNTS PAYABLE' }))).toEqual([409, 'name_taken'])
    await s.ok(adam, 'POST', '/groups', { name: 'Purchasing' })
    // the same letters are the same name, and who looks for it needs no "ü" on the keyboard
    await s.ok(adam, 'POST', '/groups', { name: 'Prüfung Straße' })
    expect(reasonOf(await s.call(adam, 'POST', '/groups', { name: 'Pru\u0308fung Straße' }))).toEqual([409, 'name_taken'])
    for (const q of ['prüfung', 'PRU\u0308FUNG', 'prufung strasse']) expect([q, StudioGroupList.parse(await s.ok(adam, 'GET', `/groups?q=${encodeURIComponent(q)}`)).groups.map(({ name }) => name)]).toEqual([q, ['Prüfung Straße']])
    expect(reasonOf(await s.call(adam, 'PATCH', `/groups/${id}`, { name: 'purchasing' }))).toEqual([409, 'name_taken'])
    expect(StudioGroup.parse(await s.ok(adam, 'PATCH', `/groups/${id}`, { name: 'Payables' }))).toMatchObject({ name: 'Payables', description: 'Pays the bills.' })
    // two of them write at the same moment: the second one is told what stands there now
    const was = { name: 'Payables' }
    const both = await Promise.all([s.call(adam, 'PATCH', `/groups/${id}`, { name: 'Payables North', was }), s.call(olivia, 'PATCH', `/groups/${id}`, { name: 'Payables South', was })])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    const kept = both.find(({ status }) => status === 200)!.body.name
    expect(both.find(({ status }) => status === 409)!.body.error.details).toEqual({ reason: 'changed_meanwhile', now: { name: kept } })
    expect((await detail(id)).group).toMatchObject({ name: kept, description: 'Pays the bills.' })
    expect(StudioGroup.parse(await s.ok(adam, 'PATCH', `/groups/${id}`, { name: 'Payables', was: { name: kept } }))).toMatchObject({ name: 'Payables' })
    // twice the same press
    await s.ok(adam, 'PUT', `/groups/${id}/people/${mia.userId}`)
    expect(StudioGroup.parse(await s.ok(adam, 'PUT', `/groups/${id}/people/${mia.userId}`)).people).toBe(1)
    expect((await detail(id)).people).toMatchObject([{ id: mia.userId, email: mia.email, role: 'editor', by: { id: adam.userId } }])
    expect((await detail(id, '?q=nobody')).total).toBe(0)
    const found = async (q: string) => StudioGroupFound.parse(await s.ok(adam, 'GET', `/groups/${id}/find?q=${encodeURIComponent(q)}`)).found.map(({ who, isIn }) => [who.id, isIn])
    expect(await found(mia.email.toUpperCase())).toEqual([[mia.userId, true]])
    expect(await found(eddie.email)).toEqual([[eddie.userId, false]])
    // nobody of another organisation, and no sign that stands for others
    for (const q of [s.c.members.B.owner.email, '%_%', '\\']) expect(await found(q)).toEqual([])
    expect(reasonOf(await s.call(adam, 'PUT', `/groups/${id}/people/${s.c.members.B.owner.userId}`))).toEqual([404, 'who_not_found'])
    expect((await s.call(adam, 'DELETE', `/groups/${id}/people/${mia.userId}`)).status).toBe(204)
    expect(reasonOf(await s.call(adam, 'DELETE', `/groups/${id}/people/${mia.userId}`))).toEqual([404, 'entry_gone'])
    expect((await s.call(adam, 'DELETE', `/groups/${id}`)).status).toBe(204)
    expect((await s.call(adam, 'DELETE', `/groups/${id}`)).status).toBe(404)
    const rows = (await s.w.t.admin`select action, details from audit_events where org_id = ${s.A} and target_id = ${id} order by occurred_at, id`) as Array<{ action: string; details: unknown }>
    expect(rows.map(({ action }) => action)).toEqual(['studio.group.created', ...Array(3).fill('studio.group.changed'), 'studio.group.person_added', 'studio.group.person_removed', 'studio.group.deleted'])
    expect(JSON.stringify(rows)).not.toContain('Payables')
  })

  test('whoever fills or deletes one can say why, and the record keeps it; a request without a body works as before', async () => {
    const { id } = StudioGroupDetail.parse(await s.ok(adam, 'POST', '/groups', { name: 'Refunds desk' })).group
    const person = `/groups/${id}/people/${mia.userId}`
    await s.ok(adam, 'PUT', person, { reason: '  Mia joins the desk in January ' })
    // the same press again gives nothing, so it is no second line of the record
    await s.ok(adam, 'PUT', person, { reason: 'Once more' })
    expect((await s.call(adam, 'DELETE', person, { reason: 'Back to payroll' })).status).toBe(204)
    await s.ok(adam, 'PUT', person)
    expect((await s.call(adam, 'DELETE', person)).status).toBe(204)
    for (const [body, field] of [[{ reason: '   ' }, 'reason'], [{ reason: 'x'.repeat(L.reason + 1) }, 'reason'], [{ reason: 'one\ntwo' }, 'reason'], [{ why: 'x' }, 'why']] as const) {
      for (const [method, rest] of [['PUT', person], ['DELETE', person], ['DELETE', `/groups/${id}`]] as const) {
        const answer = await s.call(adam, method, rest, body)
        expect([method, rest, answer.status]).toEqual([method, rest, 400])
        expect(answer.text).toContain(field)
      }
    }
    expect((await s.call(adam, 'DELETE', `/groups/${id}`, { reason: 'x'.repeat(L.reason) })).status).toBe(204)
    const rows = (await s.w.t.admin`select action, details from audit_events where org_id = ${s.A} and target_id = ${id} order by occurred_at, id`) as Array<{ action: string; details: unknown }>
    expect(rows.slice(1).map(({ action, details }) => [action.split('.').at(-1), details])).toEqual([
      ['person_added', { userId: mia.userId, reason: 'Mia joins the desk in January' }],
      ['person_removed', { userId: mia.userId, reason: 'Back to payroll' }],
      ['person_added', { userId: mia.userId }],
      ['person_removed', { userId: mia.userId }],
      ['deleted', { people: 0, projects: 0, reason: 'x'.repeat(L.reason) }],
    ])
  })

  test('a name that is empty, too long, or holds a control character is refused; others are kept as they are', async () => {
    for (const name of ['', '   ', 'x'.repeat(L.groupName + 1), 'two\nlines', 'turned \u202e round']) expect([name, (await s.call(adam, 'POST', '/groups', { name })).status]).toEqual([name, 400])
    expect((await s.call(adam, 'POST', '/groups', { name: 'x', description: 'y'.repeat(L.groupDescription + 1) })).status).toBe(400)
    for (const name of ['Größe & Maß', '<b>bold</b>', 'שלום', '🧾', "Robert'); drop table org_groups;--"]) {
      expect(StudioGroupDetail.parse(await s.ok(adam, 'POST', '/groups', { name })).group.name).toBe(name)
      const { groups } = StudioGroupList.parse(await s.ok(adam, 'GET', `/groups?q=${encodeURIComponent(name)}`))
      expect(groups.map((group) => group.name)).toEqual([name])
    }
  })

  test('the list comes in pages, and an organisation makes at most so many', async () => {
    const before = StudioGroupList.parse(await s.ok(adam, 'GET', '/groups')).total
    await s.w.t.admin`insert into org_groups (id, org_id, name) select gen_random_uuid(), ${s.A}, 'page ' || lpad(n::text, 4, '0') from generate_series(1, ${L.groups - before}) n`
    const [first, second] = [StudioGroupList.parse(await s.ok(adam, 'GET', '/groups?q=page')), StudioGroupList.parse(await s.ok(adam, 'GET', `/groups?q=page&offset=${L.page}`))]
    expect([first.groups.length, first.total, first.groups[0]!.name, second.groups[0]!.name]).toEqual([L.page, L.groups - before, 'page 0001', 'page 0101'])
    const refused = await s.call(adam, 'POST', '/groups', { name: 'One more' })
    expect([refused.status, refused.body.error.details]).toEqual([422, { limit: 'org_groups', max: L.groups }])
    await s.w.t.admin`delete from org_groups where org_id = ${s.A} and name::text like 'page %'`
  })
})

describe('a right through a group', () => {
  test('somebody in two groups has the stronger right, and what they have themselves counts too', async () => {
    const [looks, changes] = [await s.group('They look', [mia, victor]), await s.group('They change', [mia])]
    const id = await shutProject('Two groups')
    await give(id, 'group', looks, 'look')
    await give(id, 'group', changes, 'change')
    expect([await mayOf(id, mia), await mayOf(id, victor), await mayOf(id, lena)]).toEqual(['change', 'look', 404])
    await give(id, 'person', mia.userId, 'look')
    expect(await mayOf(id, mia)).toBe('change')
    expect((await s.call(adam, 'DELETE', `/groups/${changes}/people/${mia.userId}`)).status).toBe(204)
    expect(await mayOf(id, mia)).toBe('look')
    // whoever comes into the group later has the right too
    await s.ok(adam, 'PUT', `/groups/${changes}/people/${lena.userId}`)
    expect(await mayOf(id, lena)).toBe('change')
  })

  test('a deleted group takes its right with it, and the project does not name it any more', async () => {
    const group = await s.group('Gone soon', [mia])
    const id = await shutProject('A group that goes')
    await give(id, 'group', group, 'change')
    expect(StudioGroupList.parse(await s.ok(adam, 'GET', '/groups?q=Gone')).groups[0]).toMatchObject({ people: 1, projects: 1 })
    expect((await s.call(adam, 'DELETE', `/groups/${group}`)).status).toBe(204)
    expect(await mayOf(id, mia)).toBe(404)
    expect((await s.access(id)).entries.map(({ who }) => who.kind)).toEqual(['person'])
    const [row] = (await s.w.t.admin`select details from audit_events where org_id = ${s.A} and target_id = ${group} and action = 'studio.group.deleted'`) as Array<{ details: unknown }>
    expect(row!.details).toEqual({ people: 1, projects: 1 })
  })

  test('a group through which the last person manages a project stays, and so does that person in it', async () => {
    const group = await s.group('It manages', [mia])
    const id = await shutProject('Managed by a group')
    await give(id, 'group', group, 'manage')
    expect(await mayOf(id, mia)).toBe('manage')
    const own = (await s.access(id)).entries.find(({ who }) => who.id === eddie.userId)!
    expect((await s.call(mia, 'DELETE', `/projects/${id}/access/people/${own.id}`)).status).toBe(204)
    for (const rest of [`/groups/${group}`, `/groups/${group}/people/${mia.userId}`]) {
      const refused = await s.call(adam, 'DELETE', rest)
      expect([reasonOf(refused), refused.body.error.details.projects, refused.body.error.details.total]).toEqual([[409, 'last_manager'], [{ id, title: 'Managed by a group' }], 1])
    }
    // somebody in it who only looks at things in the organisation manages nothing
    await s.ok(adam, 'PUT', `/groups/${group}/people/${victor.userId}`)
    expect(reasonOf(await s.call(adam, 'DELETE', `/groups/${group}/people/${mia.userId}`))).toEqual([409, 'last_manager'])
    await s.ok(adam, 'PUT', `/groups/${group}/people/${lena.userId}`)
    expect((await s.call(adam, 'DELETE', `/groups/${group}/people/${mia.userId}`)).status).toBe(204)
    expect([await mayOf(id, mia), await mayOf(id, lena)]).toEqual([404, 'manage'])
  })

  test('two groups that go at the same moment, each the last to manage the project: one of them stays', async () => {
    for (let round = 0; round < 5; round++) {
      s.w.clock.now += 61_000
      const groups = [await s.group(`First ${round}`, [mia]), await s.group(`Second ${round}`, [lena])]
      const id = await shutProject(`Both groups ${round}`)
      for (const group of groups) await give(id, 'group', group, 'manage')
      const own = (await s.access(id)).entries.find(({ who }) => who.id === eddie.userId)!
      await s.ok(eddie, 'DELETE', `/projects/${id}/access/people/${own.id}`)
      const answers = await Promise.all(groups.map((group) => s.call(adam, 'DELETE', `/groups/${group}`)))
      expect(answers.map(({ status }) => status).sort()).toEqual([204, 409])
    }
  })
})

describe("groups of the company's directory", () => {
  test('a project names them like the others, only the directory changes them, and nobody who is switched off there has a right', async () => {
    const { id: group, personIds } = await s.directoryGroup('IT / Finance', [mia, victor])
    const id = await shutProject('From the directory')
    const access = StudioProjectAccess.parse(await give(id, 'directory', group, 'change'))
    expect(access.entries.find(({ who }) => who.kind === 'directory')?.who).toEqual({ kind: 'directory', id: group, name: 'IT / Finance', people: 2 })
    expect([await mayOf(id, mia), await mayOf(id, victor), await mayOf(id, lena)]).toEqual(['change', 'change', 404])
    const { groups } = StudioGroupList.parse(await s.ok(adam, 'GET', '/groups?q=Finance'))
    expect(groups).toMatchObject([{ id: group, fromDirectory: true, people: 2, projects: 1 }])
    expect((await detail(group)).people.map((one) => [one.id, one.by, one.at]).sort()).toEqual([[mia.userId, null, null], [victor.userId, null, null]].sort())
    for (const [method, rest, body] of [['PATCH', `/groups/${group}`, { name: 'x' }], ['DELETE', `/groups/${group}`], ['PUT', `/groups/${group}/people/${lena.userId}`], ['DELETE', `/groups/${group}/people/${mia.userId}`]] as const) {
      expect(reasonOf(await s.call(adam, method, rest, body))).toEqual([409, 'from_directory'])
    }
    // the directory is away: nothing changes until it is heard again. Then it says that Mia is switched off
    await s.w.t.admin`update org_directory_people set active = false where id = ${personIds[0]!}`
    expect([await mayOf(id, mia), await mayOf(id, victor)]).toEqual([404, 'change'])
    // and that the group is gone
    await s.w.t.admin`delete from org_directory_groups where id = ${group}`
    expect(await mayOf(id, victor)).toBe(404)
    expect((await s.access(id)).entries).toHaveLength(1)
  })

  test('1,000 people of a directory that has just arrived: in pages, by name, and a search answers in a moment', async () => {
    const { id: group } = await s.directoryGroup('Everybody', [])
    const mine = s.w.t.admin`u.primary_email like 'many%@directory.test'`
    await s.w.t.admin`with made as (insert into users (id, primary_email, email_verified, display_name) select gen_random_uuid(), 'many' || n || '@directory.test', true, 'Many ' || lpad(n::text, 4, '0') from generate_series(1, 1000) as n returning id)
      insert into memberships (org_id, user_id, role) select ${s.A}, id, 'viewer' from made`
    await s.w.t.admin`insert into org_directory_people (id, org_id, external_id, user_name, email, active, user_id) select u.id, ${s.A}, u.id, u.primary_email, u.primary_email, u.primary_email <> 'many5@directory.test', u.id from users u where ${mine}`
    await s.w.t.admin`insert into org_directory_members (org_id, group_id, person_id) select ${s.A}, ${group}, u.id from users u where ${mine}`
    // somebody of the directory who is in no organisation here is not one of its people
    await s.w.t.admin`insert into org_directory_people (id, org_id, external_id, user_name, active) select gen_random_uuid(), ${s.A}, 'nobody', 'nobody', true`
    await s.w.t.admin`insert into org_directory_members (org_id, group_id, person_id) select ${s.A}, ${group}, id from org_directory_people where org_id = ${s.A} and external_id = 'nobody'`
    const first = await detail(group)
    expect([first.total, first.people.length, first.people[0]!.name, first.people[4]!.name]).toEqual([999, L.page, 'Many 0001', 'Many 0006'])
    expect((await detail(group, '?offset=990')).people.map(({ name }) => name)).toEqual(Array.from({ length: 9 }, (_, n) => `Many 0${992 + n}`.replace('01000', '1000')))
    const began = performance.now()
    const found = await detail(group, '?q=many%200777')
    const took = performance.now() - began
    expect([found.total, found.people.map(({ name }) => name)]).toEqual([1, ['Many 0777']])
    expect((await detail(group, '?q=MANY77@')).people.map(({ email }) => email)).toEqual(['many77@directory.test'])
    // without statistics the database compared everybody with everybody: up to 15 seconds
    expect(took).toBeLessThan(1_000)
    await s.w.t.admin`delete from org_directory_groups where id = ${group}`
    await s.w.t.admin`delete from org_directory_people where org_id = ${s.A} and (email like 'many%@directory.test' or external_id = 'nobody')`
    await s.w.t.admin`delete from users u where ${mine}`
  })
})
