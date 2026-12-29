/**
 * FIN-3 on PostgreSQL through platform-api: what one person sees and why, what they answer for, and what nobody else looks after when they
 * leave. The last test makes up organisations and holds each answer against what the person really sees. Run by
 * `bun run test:platform one-person` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  STUDIO_ONE_PERSON_LIMITS as L, STUDIO_PROJECT_RIGHTS, StudioOnePeople, StudioPersonAccess, StudioPersonProjects, StudioProjectList, STUDIO_UNIT_RIGHTS, type StudioPersonProject, type StudioSightReason,
} from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { unitsWorld, type UnitsWorld } from '../../units/__tests__/units-world.ts'

setDefaultTimeout(180_000)

let s: UnitsWorld
let [olivia, adam, eddie, victor, grace, erik, fiona] = [] as Person[]
beforeAll(async () => {
  s = await unitsWorld('one-person')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
  grace = s.c.members.B.owner
  ;[erik, fiona] = [await s.member('erik', 'editor'), await s.member('fiona', 'editor')]
})
afterAll(() => s?.close())
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.clear()
  for (const table of ['org_groups', 'org_directory_groups', 'org_directory_people', 'studio_registry_outside', 'api_tokens']) await s.w.t.admin`delete from ${s.w.t.admin(table)} where org_id = ${s.A}`
})

const of = async (who: Person, query = '', by = adam) => StudioPersonProjects.parse(await s.ok(by, 'GET', `/access/people/${who.userId}/projects${query}`))
const about = async (who: Person, by = adam) => StudioPersonAccess.parse(await s.ok(by, 'GET', `/access/people/${who.userId}`))
const answered = ({ status, body }: { status: number; body: any }) => [status, body?.error?.details?.reason ?? body?.error?.code]
/** A reason in a few words. */
const short = (why: StudioSightReason): string =>
  why.kind === 'unit' ? `${why.isBelow ? 'below' : 'unit'} ${why.unit.name} ${why.may}${why.through ? ` by ${why.through.name}` : ''}` : why.kind === 'entry' ? `${why.how} ${why.may}${why.through ? ` by ${why.through.name}` : ''}` : why.kind
const table = ({ projects }: StudioPersonProjects) => projects.map(({ title, may, why }: StudioPersonProject) => [title, may, why.map(short)])

describe('the projects that somebody sees, and why', () => {
  test('one for everybody, one for some people, by themselves, by a group and by a group of the directory', async () => {
    await s.project('A for everybody')
    const own = await s.project('B by name')
    await s.shut(own, [[erik, 'change']])
    const [grouped, directory, both, hidden] = [await s.project('C by a group'), await s.project('D by the directory'), await s.project('E by both'), await s.project('F that erik does not see')]
    const desk = await s.group('Refund desk', [erik, fiona])
    const it = await s.directoryGroup('IT / Finance', [erik])
    for (const id of [grouped, directory, both, hidden]) await s.shut(id)
    const add = (id: string, kind: string, who: string, may: string) => s.ok(eddie, 'POST', `/projects/${id}/access/people`, { kind, id: who, may })
    await add(grouped, 'group', desk, 'release')
    await add(directory, 'directory', it.id, 'look')
    await add(both, 'person', erik.userId, 'look')
    await add(both, 'group', desk, 'manage')

    const answer = await of(erik)
    expect(answer.total).toBe(5)
    expect(table(answer)).toEqual([
      ['A for everybody', 'release', ['everyone']], ['B by name', 'change', ['added change']], ['C by a group', 'release', ['added release by Refund desk']], ['D by the directory', 'look', ['added look by IT / Finance']],
      ['E by both', 'manage', ['added look', 'added manage by Refund desk']],
    ])
    // an editor approves nothing without the mark of an Owner, whatever the project says
    expect(answer.projects.map(({ roleForbids }) => roleForbids)).toEqual([['release'], [], ['release'], [], ['release']])
    const [entry] = answer.projects[1]!.why
    expect(entry).toMatchObject({ kind: 'entry', through: null, reason: null, by: { id: eddie.userId } })
    // whoever only looks at things in the organisation does no more here
    expect((await of(victor)).projects).toMatchObject([{ title: 'A for everybody', may: 'release', roleForbids: ['change', 'release'], why: [{ kind: 'everyone' }] }])

    // switched off in the directory, out of the group
    await s.w.t.admin`update org_directory_people set active = false where org_id = ${s.A} and user_id = ${erik.userId}`
    await s.ok(adam, 'DELETE', `/groups/${desk}/people/${erik.userId}`)
    expect(table(await of(erik)).map(([title]) => title)).toEqual(['A for everybody', 'B by name', 'E by both'])
  })

  test('an Owner or Admin sees what is for everybody by their role, and one that they let themselves into with their reason', async () => {
    const europe = await s.unit('Europe')
    await s.project('Open')
    await s.project('Of Europe', olivia, { unitId: europe })
    const shut = await s.project('Shut')
    await s.shut(shut)
    expect(table(await of(adam, '', olivia))).toEqual([['Of Europe', 'manage', ['role']], ['Open', 'manage', ['role']]])
    await s.ok(adam, 'POST', `/access/shut/${shut}`, { may: 'look', reason: 'The auditor asks.' })
    const answer = await of(adam, '?q=shut', olivia)
    expect(answer.projects[0]).toMatchObject({ may: 'look', why: [{ kind: 'entry', how: 'took', reason: 'The auditor asks.', by: { id: adam.userId } }] })
  })

  test('in units: a place above the project counts there, one below lets somebody look, and one beside does not', async () => {
    const europe = await s.unit('Europe')
    const [berlin, paris] = [await s.unit('Berlin', europe), await s.unit('Paris', europe)]
    for (const [title, unitId] of [['Of Berlin', berlin], ['Of Europe', europe], ['Of Paris', paris]] as const) await s.project(title, olivia, { unitId })
    await s.give(berlin, erik, 'change')
    await s.give(europe, fiona, 'release')
    await s.give(paris, fiona, 'people')
    expect(table(await of(erik))).toEqual([['Of Berlin', 'change', ['unit Berlin change']], ['Of Europe', 'look', ['below Berlin look']]])
    expect((await of(erik)).projects.map(({ unit }) => unit?.name)).toEqual(['Berlin', 'Europe'])
    expect(table(await of(fiona))).toEqual([['Of Berlin', 'release', ['unit Europe release']], ['Of Europe', 'release', ['unit Europe release', 'below Paris look']], ['Of Paris', 'release', ['unit Paris look', 'unit Europe release']]])
  })

  test('words find a title, signs are signs, and a long list comes in parts', async () => {
    await s.w.t.admin`insert into studio_projects (id, org_id, title, created_by, version, file_count, size_bytes, stored_bytes) select gen_random_uuid(), ${s.A}, 'Many ' || lpad(n::text, 3, '0'), ${eddie.userId}, 1, 0, 0, 0 from generate_series(1, ${L.page + 30}) n`
    await s.project('100% of it')
    const first = await of(erik)
    expect([first.total, first.projects.length]).toEqual([L.page + 31, L.page])
    const rest = await of(erik, `?offset=${L.page}`)
    expect(rest.projects.length).toBe(31)
    expect(new Set([...first.projects, ...rest.projects].map(({ id }) => id)).size).toBe(L.page + 31)
    expect((await of(erik, `?q=${encodeURIComponent('0%')}`)).projects.map(({ title }) => title)).toEqual(['100% of it'])
    expect(await of(erik, `?q=${encodeURIComponent("nothing' or 1=1 --")}`)).toEqual({ projects: [], total: 0 })
    expect(await of(erik, `?offset=5000`)).toEqual({ projects: [], total: L.page + 31 })
  })
})

describe('what somebody answers for', () => {
  test('groups and units, and whether they look after a unit alone', async () => {
    const [europe, americas] = [await s.unit('Europe'), await s.unit('Americas')]
    await s.give(europe, erik, 'manage')
    await s.give(americas, erik, 'change')
    const desk = await s.group('Refund desk', [erik])
    await s.ok(olivia, 'POST', `/units/${americas}/people`, { kind: 'group', id: desk, may: 'people' })
    const answer = await about(erik)
    expect(answer.person).toMatchObject({ id: erik.userId, email: erik.email, role: 'editor', approver: false, endsAt: null })
    expect(answer.groups).toEqual({ items: [{ kind: 'group', id: desk, name: 'Refund desk' }], total: 1 })
    expect(answer.units.items.map(({ unit, may, through, isAlone }) => [unit.name, may, through?.name ?? null, isAlone])).toEqual([['Americas', 'change', null, false], ['Americas', 'people', 'Refund desk', true], ['Europe', 'manage', null, true]])
    // somebody else in the group, and another administrator: neither unit is theirs alone
    await s.ok(adam, 'PUT', `/groups/${desk}/people/${fiona.userId}`)
    await s.give(europe, fiona, 'people')
    expect((await about(erik)).units.items.map(({ isAlone }) => isAlone)).toEqual([false, false, false])
  })

  test('agents, agents from elsewhere, skills, decision tables and tests name their project, and one that was deleted is not there', async () => {
    const [id, gone] = [await s.project('Refunds'), await s.project('Deleted')]
    const { admin } = s.w.t
    for (const [project, agent] of [[id, 'clerk'], [gone, 'old-clerk']] as const) await admin`insert into studio_registry_notes (org_id, project_id, agent, owner_id, changed_at) values (${s.A}, ${project}, ${agent}, ${erik.userId}, now())`
    await admin`insert into studio_registry_outside (id, org_id, name, platform, purpose, does, sees, owner_id, created_at, changed_at) values (gen_random_uuid(), ${s.A}, 'Travel helper', 'Made elsewhere', 'Books', 'acts', 'Names', ${erik.userId}, now(), now())`
    await admin`insert into studio_texts (id, org_id, name, version, owner_id) values (gen_random_uuid(), ${s.A}, 'polite-letters', 1, ${erik.userId})`
    await admin`insert into studio_decision_tables (id, org_id, name, version, owner_id) values (gen_random_uuid(), ${s.A}, 'delay-points', 1, ${erik.userId})`
    await admin`insert into studio_test_sets (id, org_id, project_id, title, tests_kind, tests_id, owner_id, secret) values (gen_random_uuid(), ${s.A}, ${id}, 'Last year', 'rule', 'refund-allowed', ${erik.userId}, ${'s'.repeat(64)})`
    await s.ok(eddie, 'DELETE', `/projects/${gone}`)
    const { items, total } = (await about(erik)).answersFor
    expect(items.map(({ kind, name, project }) => [kind, name, project?.name ?? null])).toEqual([['agent', 'clerk', 'Refunds'], ['outside', 'Travel helper', null], ['skill', 'polite-letters', null], ['table', 'delay-points', null], ['tests', 'Last year', 'Refunds']])
    expect([total, (await about(fiona)).answersFor.total]).toEqual([5, 0])
  })

  test('projects that nobody else manages: a group with only them in it, somebody who left and somebody who may only look do not count', async () => {
    const names = async (who = eddie) => (await about(who)).onlyManagerOf.items.map(({ name }) => name)
    const id = await s.project('Refunds')
    expect(await names()).toEqual([]) // it is for everybody: Owners and Admins manage it
    await s.shut(id, [[erik, 'release'], [victor, 'manage']])
    expect(await names()).toEqual(['Refunds'])
    const add = (kind: string, who: string) => s.ok(eddie, 'POST', `/projects/${id}/access/people`, { kind, id: who, may: 'manage' })
    const alone = await s.group('Only Eddie', [eddie])
    await add('group', alone)
    expect(await names()).toEqual(['Refunds'])
    await s.ok(adam, 'PUT', `/groups/${alone}/people/${fiona.userId}`)
    expect(await names()).toEqual([])
    expect(await names(fiona)).toEqual([])
    await s.w.t.admin`update memberships set ends_at = now() - interval '1 minute' where org_id = ${s.A} and user_id = ${fiona.userId}`
    expect(await names()).toEqual(['Refunds'])
    await s.w.t.admin`update memberships set ends_at = null where org_id = ${s.A} and user_id = ${fiona.userId}`
    await s.ok(adam, 'DELETE', `/groups/${alone}/people/${fiona.userId}`)
    await add('directory', (await s.directoryGroup('IT', [erik])).id)
    expect(await names()).toEqual([])
    await s.w.t.admin`update org_directory_people set active = false where org_id = ${s.A}`
    expect(await names()).toEqual(['Refunds'])
    await s.ok(eddie, 'DELETE', `/projects/${id}`)
    expect(await names()).toEqual([])
  })

  test('the keys that work, with their last use, and never the key', async () => {
    const add = (name: string, { used = null, ends = '30 days', revoked = false }: { used?: string | null; ends?: string; revoked?: boolean } = {}) => s.w.t.admin`
      insert into api_tokens (id, org_id, kind, user_id, name, token_hash, display_prefix, scopes, created_by, created_at, expires_at, last_used_at, revoked_at, revoked_reason)
      values (gen_random_uuid(), ${s.A}, 'personal', ${erik.userId}, ${name}, ${Buffer.from(crypto.getRandomValues(new Uint8Array(32)))}, 'ngp_Ab1x', '{org:read}'::text[], ${erik.userId}, now() - interval '60 days', now() + ${ends}::interval,
        ${used}, ${revoked ? new Date() : null}, ${revoked ? 'revoked' : null})`
    await add('Never used')
    await add('Nightly build', { used: '2026-12-01T10:00:00Z' })
    await add('Over', { ends: '-1 day' })
    await add('Taken back', { revoked: true })
    const { keys } = await about(erik)
    expect(keys.items.map(({ name, lastUsedAt }) => [name, lastUsedAt])).toEqual([['Nightly build', '2026-12-01T10:00:00.000Z'], ['Never used', null]])
    expect(keys.total).toBe(2)
    expect(JSON.stringify(keys)).not.toContain('ngp_')
  })
})

test('people are found by name and by address, and only Owners and Admins ask, about people of their organisation', async () => {
  const everybody = StudioOnePeople.parse(await s.ok(adam, 'GET', '/access/people'))
  expect(everybody.total).toBe(everybody.people.length)
  expect(everybody.people.map(({ id }) => id)).toEqual(expect.arrayContaining([olivia, adam, eddie, victor, erik, fiona].map(({ userId }) => userId)))
  expect(StudioOnePeople.parse(await s.ok(olivia, 'GET', `/access/people?q=${encodeURIComponent(erik.email.toUpperCase())}`)).people.map(({ id }) => id)).toEqual([erik.userId])
  expect(await s.ok(olivia, 'GET', '/access/people?q=%25_%25')).toEqual({ people: [], total: 0 })

  for (const rest of ['/access/people', `/access/people/${erik.userId}`, `/access/people/${erik.userId}/projects`]) {
    for (const who of [eddie, victor, erik]) expect([rest, (await s.call(who, 'GET', rest)).status]).toEqual([rest, 403])
    expect((await s.call(null, 'GET', rest)).status).toBe(401)
    expect((await s.call(grace, 'GET', rest)).status).toBe(404)
  }
  for (const nobody of [grace.userId, Bun.randomUUIDv7()]) {
    expect(answered(await s.call(adam, 'GET', `/access/people/${nobody}`))).toEqual([404, 'who_not_found'])
    expect(answered(await s.call(adam, 'GET', `/access/people/${nobody}/projects`))).toEqual([404, 'who_not_found'])
  }
  expect((await s.call(adam, 'GET', '/access/people/not-an-id')).status).toBe(400)
  // whoever left is not there any more
  const gone = await s.member('gone', 'editor')
  expect((await about(gone)).person.id).toBe(gone.userId)
  await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${gone.userId}`
  expect(answered(await s.call(adam, 'GET', `/access/people/${gone.userId}`))).toEqual([404, 'who_not_found'])
})

test('in made-up organisations it says of everybody what they really see and may do, and a reason for each', async () => {
  let seed = 20261229
  const random = (below: number): number => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % below
  const { admin } = s.w.t
  const everybody = [adam, eddie, victor, erik, fiona]
  for (let round = 0; round < 6; round++) {
    s.w.clock.now += 700_000
    await s.clear()
    await admin`delete from org_groups where org_id = ${s.A}`
    const units: string[] = []
    for (let i = 0; i < 5; i++) units.push(await s.unit(`Unit ${round}-${i}`, random(3) === 0 || units.length === 0 ? null : units[random(units.length)]!))
    const groups = [await s.group(`Group ${round}-0`, everybody.filter(() => random(2) === 0)), await s.group(`Group ${round}-1`, everybody.filter(() => random(3) === 0))]
    const who = () => (random(3) === 0 ? { userId: null, groupId: groups[random(2)]! } : { userId: everybody[random(everybody.length)]!.userId, groupId: null })
    for (let i = 0; i < 9; i++) {
      const { userId, groupId } = who()
      await admin`insert into org_unit_people (id, org_id, unit_id, user_id, group_id, may) values (gen_random_uuid(), ${s.A}, ${units[random(5)]!}, ${userId}, ${groupId}, ${STUDIO_UNIT_RIGHTS[random(5)]!}) on conflict do nothing`
    }
    for (let i = 0; i < 14; i++) {
      const id = await s.project(`Project ${i}`, olivia)
      await admin`update studio_projects set access = ${random(3) === 0 ? 'people' : 'everyone'}, unit_id = ${random(3) === 0 ? null : units[random(5)]!} where id = ${id}`
      for (let n = random(4); n > 0; n--) {
        const { userId, groupId } = who()
        await admin`insert into studio_project_people (id, org_id, project_id, user_id, group_id, may, how) values (gen_random_uuid(), ${s.A}, ${id}, ${userId}, ${groupId}, ${STUDIO_PROJECT_RIGHTS[random(4)]!}, 'added') on conflict do nothing`
      }
    }
    for (const person of everybody) {
      const really = StudioProjectList.parse(await s.ok(person, 'GET', '/projects')).projects.map(({ id, may }) => `${id} ${may}`).sort()
      const said = await of(person, '', olivia)
      expect([round, person.email, said.projects.map(({ id, may }) => `${id} ${may}`).sort()]).toEqual([round, person.email, really])
      for (const { title, may, why } of said.projects) {
        // the best of the reasons is what they may do
        const best = Math.max(...why.map((one) => (one.kind === 'role' ? 3 : one.kind === 'everyone' ? 2 : STUDIO_PROJECT_RIGHTS.indexOf(one.may))))
        expect([round, person.email, title, STUDIO_PROJECT_RIGHTS[best]]).toEqual([round, person.email, title, may])
      }
    }
  }
})
