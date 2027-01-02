/**
 * Roles that an organisation puts together itself, against PostgreSQL (CTL-3): each right with it and without it, who may make, give, take and delete what, groups,
 * the company's directory and service tokens, two at the same moment, what is told to whom, and the switch. The list of rights alone is in
 * authz/__tests__/rights.test.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { actionsOfRight, BUILT_IN_ONLY_ACTIONS, MemberRights, OWN_ROLE_LIMITS, OwnRole, OwnRoleList, RIGHT_IDS, RoleHolders, withTaken, type OrgRole, type RightId } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { Action } from '../../../authz/actions.ts'
import { decide } from '../../../authz/authorize.ts'
import { acrossTheirOrganisations, memberMay, memberMayAcross, OWN_ROLES_FLAG, peopleWho, standingIn, standingOfEveryRow, standingOfRow } from '../../../authz/own-roles.ts'
import { roleAllows } from '../../../authz/policy.ts'
import { codeOrgs, isMakerHere } from '../../../signed-link/pairing.ts'
import { MEMBERSHIP_CHANGED_CHANNEL } from '../../orgs/store.ts'
import { NOTIFICATIONS_CHANNEL } from '../../../notifications/notify.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let app: WorldApp
const A = () => ctx.orgA.id
const B = () => ctx.orgB.id

async function turn(on: boolean): Promise<void> {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${OWN_ROLES_FLAG}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await app.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'roles')
  app = w.app()
  await turn(true)
})
afterAll(async () => {
  await w?.close()
})
/** Audit rows stay for 90 days: a test reads the ones since it began. */
let since = ''
beforeEach(async () => {
  // each test has its own minute for the limits on how often somebody may ask
  w.clock.now += 60_000
  since = (await w.t.admin<{ now: string }[]>`select clock_timestamp()::text as now`)[0]!.now
  for (const table of ['org_roles', 'org_groups', 'org_directory_groups', 'org_directory_people']) await w.t.admin.unsafe(`delete from ${table} where org_id is not null`)
  for (const [role, person] of Object.entries(ctx.members.A)) await w.t.admin`update memberships set role = ${role}, studio_approver = false, auditor = false where org_id = ${A()} and user_id = ${person.userId}`
})

const path = (rest = '', orgId = A()) => `/api/v1/orgs/${orgId}/roles${rest}`
const roles = async (who: Person = ctx.members.A.admin) => OwnRoleList.parse((await app.call(who, 'GET', path())).body)
async function make(name: string, rights: RightId[], who: Person = ctx.members.A.admin, more: Record<string, unknown> = {}): Promise<OwnRole> {
  const answer = await app.call(who, 'POST', path(), { name, rights, ...more })
  if (answer.status !== 201) throw new Error(`create answered ${answer.status} ${answer.text}`)
  return OwnRole.parse(answer.body)
}
type Holder = { kind: 'person' | 'group' | 'directory' | 'token'; id: string }
const person = (who: Person): Holder => ({ kind: 'person', id: who.userId })
const give = (role: { id: string }, to: Holder[], who: Person = ctx.members.A.admin, more: Record<string, unknown> = {}) => app.call(who, 'POST', path(`/${role.id}/holders`), { to, ...more })
const holders = async (roleId: string, query = '', who: Person = ctx.members.A.admin) => RoleHolders.parse((await app.call(who, 'GET', path(`/${roleId}/holders${query}`))).body)
/** A new token, made by somebody who has just signed in (`recentSignIn`). */
async function newToken(who: Person, at: string, body: Record<string, unknown>): Promise<{ id: string; token: string }> {
  const answer = await app.call(await app.signIn(who.email), 'POST', `/api/v1/orgs/${A()}/${at}`, body)
  if (answer.status !== 201) throw new Error(`the token was refused: ${answer.status} ${answer.text}`)
  return { id: answer.body.apiToken.id, token: answer.body.token }
}
const rightsOf = async (target: Person, who: Person = ctx.members.A.admin) => MemberRights.parse((await app.call(who, 'GET', `/api/v1/orgs/${A()}/members/${target.userId}/rights`)).body)
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], orgId = A()) => w.t.db.withOrg(orgId, fn, { name: 'test' })
const may = async (who: Person, action: Action, orgId = A()) => (await inOrg((tx) => decide(tx, { kind: 'user', userId: who.userId, sessionId: 's' }, action, { orgId }), orgId)).allow
const events = () => w.t.admin<{ action: string; actor_type: string; actor_id: string; target_id: string; details: Record<string, unknown> }[]>`select action, actor_type, actor_id, target_id, details from audit_events where org_id = ${A()} and action like 'role.%' and occurred_at >= ${since}::timestamptz order by occurred_at, id`

/** Another member of A. */
async function member(name: string, role: OrgRole = 'viewer', orgId = A()): Promise<Person> {
  const who = await app.signIn(uniqueEmail(name))
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${orgId}, ${who.userId}, ${role})`
  return who
}
async function group(name: string, people: Person[]): Promise<Holder> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into org_groups (id, org_id, name, created_by) values (${id}, ${A()}, ${name}, ${ctx.members.A.owner.userId})`
  for (const p of people) await w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${A()}, ${id}, ${p.userId})`
  return { kind: 'group', id }
}
async function directoryGroup(name: string, people: Person[]): Promise<Holder & { people: string[] }> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into org_directory_groups (id, org_id, display_name) values (${id}, ${A()}, ${name})`
  const made: string[] = []
  for (const p of people) {
    const personId = Bun.randomUUIDv7()
    await w.t.admin`insert into org_directory_people (id, org_id, user_name, user_id, active) values (${personId}, ${A()}, ${p.email}, ${p.userId}, true)`
    await w.t.admin`insert into org_directory_members (org_id, group_id, person_id) values (${A()}, ${id}, ${personId})`
    made.push(personId)
  }
  return { kind: 'directory', id, people: made }
}

describe('what a right opens', () => {
  test('each right: with it, its actions are allowed on the server; without it, they are refused; everything else stays as the built-in role says', async () => {
    const { viewer } = ctx.members.A
    const role = await make('One right', [])
    await give(role, [person(viewer)])
    const all = [...new Set(RIGHT_IDS.flatMap((id) => [...actionsOfRight(id)]))] as Action[]
    for (const id of RIGHT_IDS) {
      await w.t.admin`update org_roles set rights = array[${id}] where id = ${role.id}`
      const allowed = await inOrg(async (tx) => {
        const out: Action[] = []
        for (const action of [...all, ...(BUILT_IN_ONLY_ACTIONS as Action[])]) if ((await decide(tx, { kind: 'user', userId: viewer.userId, sessionId: 's' }, action, { orgId: A() })).allow) out.push(action)
        return out
      })
      expect([id, allowed.sort()]).toEqual([id, [...actionsOfRight(id)].sort() as Action[]])
      // a statement over the members says the same, and so does the list of people who may
      for (const action of actionsOfRight(id) as Action[]) {
        const [row] = await inOrg((tx) => tx.sql<{ ok: boolean }>`select ${memberMay(tx, action)} as ok from memberships m where m.org_id = ${A()} and m.user_id = ${viewer.userId}`)
        expect([action, row!.ok]).toEqual([action, true])
        expect(await inOrg((tx) => peopleWho(tx, action))).toContain(viewer.userId)
      }
    }
    await w.t.admin`update org_roles set rights = '{}' where id = ${role.id}`
    for (const action of all) {
      expect([action, await may(viewer, action)]).toEqual([action, false])
      const [row] = await inOrg((tx) => tx.sql<{ ok: boolean }>`select ${memberMay(tx, action)} as ok from memberships m where m.org_id = ${A()} and m.user_id = ${viewer.userId}`)
      expect([action, row!.ok]).toEqual([action, false])
    }
  }, 120_000)

  test('who may see the names of the secrets sees which there are, and nothing of a value; who may change them sees its last signs', async () => {
    const { viewer, admin } = ctx.members.A
    const at = `/api/v1/orgs/${A()}/secrets`
    expect((await app.call(admin, 'PUT', `${at}/DEPLOY_TOKEN`, { kind: 'env', value: 'made-up-value-that-ends-in-9876', shareWithWorkspaces: false })).status).toBe(201)
    const hint = async (who: Person) => { const { status, body } = await app.call(who, 'GET', at); return [status, body.items?.map((one: { name: string; valueHint: string | null }) => [one.name, one.valueHint])] }
    expect(await hint(viewer)).toEqual([403, undefined])
    const names = await make('Sees names', ['secrets.names'])
    await give(names, [person(viewer)])
    expect(await hint(viewer)).toEqual([200, [['DEPLOY_TOKEN', null]]])
    expect((await app.call(viewer, 'PUT', `${at}/DEPLOY_TOKEN`, { kind: 'env', value: 'another-made-up-value', shareWithWorkspaces: false })).status).toBe(403)
    expect((await app.call(viewer, 'DELETE', `${at}/DEPLOY_TOKEN`)).status).toBe(403)
    await give(await make('Changes secrets', ['secrets.manage']), [person(viewer)])
    expect(await hint(viewer)).toEqual([200, [['DEPLOY_TOKEN', '9876']]])
    expect(await hint(admin)).toEqual([200, [['DEPLOY_TOKEN', '9876']]])
  })

  test('several roles add up, through a group and the directory too, and one that is taken away leaves the others', async () => {
    const eva = await member('eva')
    const [money, audit, git] = [await make('Money', ['usage.read']), await make('Log', ['audit.read']), await make('Git', ['git.manage'])]
    const friends = await group('Friends', [eva])
    const staff = await directoryGroup('Staff', [eva])
    await give(money, [person(eva)])
    await give(audit, [friends])
    await give(git, [{ kind: 'directory', id: staff.id }])
    expect((await inOrg((tx) => standingIn(tx, eva.userId)))!).toEqual({ role: 'viewer', rights: ['audit.read', 'git.manage', 'usage.read'] })
    for (const action of ['usage.read', 'audit.read', 'git.installation.manage'] as const) expect(await may(eva, action)).toBe(true)
    // out of the group, switched off in the directory: what came from there is gone, the rest stays
    await w.t.admin`delete from org_group_members where group_id = ${friends.id}`
    expect(await may(eva, 'audit.read')).toBe(false)
    await w.t.admin`update org_directory_people set active = false where id = ${staff.people[0]!}`
    expect(await may(eva, 'git.installation.manage')).toBe(false)
    expect(await may(eva, 'usage.read')).toBe(true)
    // an own role without a right is still one: they are measured by it in a workspace
    const other = await member('other')
    await give(await make('Nothing', []), [person(other)])
    expect(await inOrg((tx) => standingIn(tx, other.userId))).toEqual({ role: 'viewer', rights: [] })
  })

  test('across organisations: a role of one gives nothing in another, and a statement over several asks each', async () => {
    const both = await member('both')
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${B()}, ${both.userId}, 'viewer')`
    await give(await make('Money', ['usage.read']), [person(both)])
    expect(await may(both, 'usage.read')).toBe(true)
    expect(await may(both, 'usage.read', B())).toBe(false)
    const rows = await w.t.db.withUser(both.userId, async (tx) => {
      await acrossTheirOrganisations(tx, both.userId)
      return tx.sql<{ id: string; ok: boolean }>`select m.org_id::text as id, ${memberMayAcross(tx, 'usage.read')} as ok from memberships m where m.user_id = ${both.userId}`
    }, { name: 'test' })
    expect(new Map(rows.map((r) => [r.id, r.ok]))).toEqual(new Map([[A(), true], [B(), false]]))
  })

  test('asked for everybody at once, each person has what they have by themselves: through a group and the directory too, with a role that gives nothing, and with the switch off', async () => {
    const [one, two, three, four, five, six] = [await member('every-one'), await member('every-two', 'editor'), await member('every-three'), await member('every-four'), await member('every-five'), await member('every-six')]
    const [build, runs, nothing] = [await make('Builds', ['studio.build']), await make('Runs', ['studio.build', 'audit.read']), await make('Nothing yet', [])]
    const away = await directoryGroup('Left the company', [six!])
    await w.t.admin`update org_directory_people set active = false where id = any(${away.people}::uuid[])`
    for (const [role, to] of [[build, [person(one!), await group('In a group', [two!, one!])]], [runs, [person(one!), await directoryGroup('From the directory', [three!]), { kind: away.kind, id: away.id }]], [nothing, [person(four!)]]] as const) {
      expect((await give(role, [...to].map(({ kind, id }) => ({ kind, id })))).status).toBe(200)
    }
    const everybody = (orgId = A()) => inOrg((tx) => tx.named('test.every')<{ id: string; row: unknown; every: unknown }>`
      select m.user_id::text as id, ${standingOfRow(tx)} as row, ${standingOfEveryRow(tx)} as every from memberships m where m.org_id = ${tx.orgId} order by 1`, orgId)
    const rows = await everybody()
    for (const { row, every } of rows) expect(every).toEqual(row)
    const of = (who: Person | undefined) => rows.find(({ id }) => id === who!.userId)!.every
    expect([one, two, three, four, five, six].map(of)).toEqual([
      { role: 'viewer', rights: ['audit.read', 'studio.build'] }, { role: 'editor', rights: ['studio.build'] }, { role: 'viewer', rights: ['audit.read', 'studio.build'] }, { role: 'viewer', rights: [] }, { role: 'viewer' }, { role: 'viewer' },
    ])
    for (const { every } of await everybody(B())) expect(every).not.toHaveProperty('rights')
    await turn(false)
    try {
      for (const { every } of await everybody()) expect(every).not.toHaveProperty('rights')
    } finally {
      await turn(true)
    }
  })

  test('a code that pairs a Runtime or a relay works as long as an own role lets its maker pair one (LST-5)', async () => {
    const { viewer } = ctx.members.A
    for (const [right, action, area] of [['studio.runtimes.manage', 'studio.runtime.manage', 'studio.runtimes'], ['knowledge.connect', 'knowledge.connect', 'relay']] as const) {
      const works = () => w.t.db.system(area, async (tx) => {
        await codeOrgs(tx, [{ orgId: A() }])
        const [row] = await tx.sql<{ ok: boolean }>`select ${isMakerHere(tx, action)} as ok from (select ${A()}::uuid as org_id, ${viewer.userId}::uuid as code_made_by) r`
        return row!.ok
      }, { name: 'test' })
      expect([right, await works()]).toEqual([right, false])
      const role = await make(`Pairs ${area}`, [right])
      await give(role, [person(viewer)])
      expect([right, await works()]).toEqual([right, true])
      await w.t.admin`update users set disabled_at = now() where id = ${viewer.userId}`
      expect([right, await works()]).toEqual([right, false])
      await w.t.admin`update users set disabled_at = null where id = ${viewer.userId}`
      await w.t.admin`delete from org_roles where id = ${role.id}`
      expect([right, await works()]).toEqual([right, false])
    }
  })

  test('/me and the list of members say it: the rights for the pages of the person, the names of the roles for whoever sees the members', async () => {
    const eva = await member('eva')
    await give(await make('Reviewer', ['cowork.comment', 'cowork.approve']), [person(eva)])
    const me = (await app.call(eva, 'GET', '/api/v1/me')).body.memberships.find((m: { orgId: string }) => m.orgId === A())
    expect(me).toMatchObject({ role: 'viewer', rights: ['cowork.approve', 'cowork.comment'] })
    const items = (await app.call(ctx.members.A.editor, 'GET', `/api/v1/orgs/${A()}/members?limit=100`)).body.items as Array<{ userId: string; ownRoles?: string[]; email?: string }>
    expect(items.find((m) => m.userId === eva.userId)!.ownRoles).toEqual(['Reviewer'])
    expect(items.filter((m) => m.ownRoles).length).toBe(1)
    // for the pages that give somebody work: where a Viewer can do some through an own role
    const where = async () => ((await app.call(ctx.members.A.editor, 'GET', `/api/v1/orgs/${A()}/members?limit=100`)).body.items as Array<{ userId: string; worksIn?: string[] }>).filter((m) => m.worksIn).map((m) => [m.userId, m.worksIn])
    expect(await where()).toEqual([[eva.userId, ['cowork']]])
    await give(await make('Writer', ['specs.work']), [person(eva), person(ctx.members.A.editor)])
    expect(await where()).toEqual([[eva.userId, ['cowork', 'specs']]])
    await give(await make('Asks databases', ['data.ask']), [person(eva)])
    expect(await where()).toEqual([[eva.userId, ['cowork', 'specs', 'data']]])
    // addresses are for those who look after the people, as before
    expect(items.some((m) => 'email' in m && m.userId !== ctx.members.A.editor.userId)).toBe(false)
    await give(await make('People', ['people.manage']), [person(ctx.members.A.editor)])
    expect(((await app.call(ctx.members.A.editor, 'GET', `/api/v1/orgs/${A()}/members?limit=100`)).body.items as Array<{ email?: string }>).every((m) => typeof m.email === 'string')).toBe(true)
  })

  test('the list of members is there in a moment, with as many roles as an organisation may have and one for each person', async () => {
    const role = await make('Reviewer', ['usage.read'])
    // what the database knows of the table is from before: it takes this organisation for one of many with one role
    await w.t.admin`with made as (insert into organizations (id, name, slug) select gen_random_uuid(), 'Of many ' || n, 'of-many-' || n from generate_series(1, 60) as n returning id)
      insert into org_roles (org_id, id, name, rights, known) select made.id, gen_random_uuid(), 'Reviewer', r.rights, r.known from made, org_roles r where r.id = ${role.id}`
    await w.t.admin`analyze org_roles`
    await w.t.admin`insert into org_roles (org_id, id, name, rights, known) select org_id, gen_random_uuid(), 'Role ' || n, rights, known from org_roles, generate_series(2, ${OWN_ROLE_LIMITS.roles}) as n where id = ${role.id}`
    await w.t.admin`with made as (insert into users (id, primary_email, email_verified, display_name) select gen_random_uuid(), 'quick' || n || '@many.test', true, 'Quick ' || n from generate_series(1, 120) as n returning id)
      insert into memberships (org_id, user_id, role) select ${A()}, id, 'viewer' from made`
    await w.t.admin`insert into org_role_grants (org_id, id, role_id, user_id) select ${A()}, gen_random_uuid(), ${role.id}, u.id from users u where u.primary_email like 'quick%@many.test'`
    const began = performance.now()
    const answer = await app.call(ctx.members.A.admin, 'GET', `/api/v1/orgs/${A()}/members?limit=100&q=quick`)
    const took = performance.now() - began
    expect((answer.body.items as Array<{ ownRoles?: string[] }>).map((m) => m.ownRoles)).toEqual(Array.from({ length: 100 }, () => ['Reviewer']))
    // each role was asked for each person: a second alone, two and a half beside others. Now 20 milliseconds
    expect(took).toBeLessThan(500)
    await w.t.admin`delete from users where primary_email like 'quick%@many.test'`
    await w.t.admin`delete from organizations where slug like 'of-many-%'`
  })
})

describe('who may make roles and give them', () => {
  test('owners and admins; others with the right; nobody else; another organisation is not there', async () => {
    const { owner, admin, editor, viewer } = ctx.members.A
    const role = await make('Reviewer', ['cowork.comment', 'cowork.merge'], owner, { description: 'Reads and says yes.\nChanges nothing.', madeFrom: 'editor' })
    // merging takes approving along
    expect(role).toMatchObject({ name: 'Reviewer', description: 'Reads and says yes.\nChanges nothing.', madeFrom: 'editor', rights: ['cowork.comment', 'cowork.approve', 'cowork.merge'], newRights: [], version: 1, holders: { people: 0, groups: 0, tokens: 0, reach: 0 }, createdBy: { id: owner.userId } })
    const calls = (orgId: string): Array<[string, string, unknown?]> => [
      ['GET', path('', orgId)], ['POST', path('', orgId), { name: 'X', rights: [] }], ['PATCH', path(`/${role.id}`, orgId), { expectedVersion: 1, name: 'Y' }], ['DELETE', path(`/${role.id}?expectedVersion=1`, orgId)],
      ['GET', path(`/${role.id}/holders`, orgId)], ['POST', path(`/${role.id}/holders`, orgId), { to: [person(viewer)] }], ['DELETE', path(`/${role.id}/holders/${crypto.randomUUID()}`, orgId)], ['GET', path(`/${role.id}/candidates`, orgId)],
    ]
    for (const who of [editor, viewer]) for (const [method, at, body] of calls(A())) expect([method, at, (await app.call(who, method, at, body)).status]).toEqual([method, at, 403])
    for (const [method, at, body] of calls(A())) expect([method, (await app.call(ctx.members.B.owner, method, at, body)).status]).toEqual([method, 404])
    // the role of A under the address of B: there is none (its list and its search are empty)
    for (const [method, at, body] of calls(B())) if (at.includes(role.id) && !(method === 'GET' && at.endsWith('/holders'))) expect([method, at, (await app.call(ctx.members.B.owner, method, at, body)).status]).toEqual([method, at, 404])
    expect((await app.call(ctx.members.B.owner, 'GET', path(`/${role.id}/holders`, B()))).body).toEqual({ items: [], total: 0, nextOffset: null })
    expect(await roles(admin)).toMatchObject({ own: [{ id: role.id, version: 1 }], limit: OWN_ROLE_LIMITS.roles })
  })

  test('the built-in ones to look at: what each has, and how many people', async () => {
    const list = await roles()
    expect(list.builtIn.map((r) => r.id)).toEqual(['owner', 'admin', 'editor', 'viewer', 'auditor', 'studio_approver'])
    expect(list.builtIn.find((r) => r.id === 'owner')!.rights).toEqual([...RIGHT_IDS])
    expect(list.builtIn.find((r) => r.id === 'viewer')!.rights).toEqual([])
    expect(list.builtIn.find((r) => r.id === 'auditor')).toEqual({ id: 'auditor', rights: ['audit.read'], people: 0 })
    expect(list.mine).toEqual([...RIGHT_IDS])
    const [n] = await w.t.admin<{ n: number }[]>`select count(*)::int as n from memberships where org_id = ${A()} and role = 'viewer'`
    expect(list.builtIn.find((r) => r.id === 'viewer')!.people).toBe(n!.n)
    const viewers = await holders('viewer')
    expect(viewers.total).toBe(n!.n)
    expect(viewers.items[0]).toMatchObject({ grantId: null, kind: 'person', role: 'viewer', by: null, at: null })
  })

  test('nobody gives a right that they do not have: not by making a role, not by changing one, not by giving it, not by a deletion, and not through a group', async () => {
    const eva = await member('eva')
    const [mine, strong] = [await make('People of roles', ['roles.manage', 'cowork.approve']), await make('Strong', ['cowork.merge', 'secrets.manage'])]
    await give(mine, [person(eva)])
    const lacks = (answer: { status: number; body: any }, rights: string[]) => expect([answer.status, answer.body.error?.code, answer.body.error?.details]).toEqual([403, 'forbidden', { reason: 'right_missing', rights }])
    lacks(await app.call(eva, 'POST', path(), { name: 'Mine', rights: ['cowork.approve', 'usage.read'] }), ['usage.read'])
    // what a right takes along counts too
    lacks(await app.call(eva, 'POST', path(), { name: 'Mine', rights: ['budgets.manage'] }), ['usage.read', 'budgets.manage'])
    const own = await make('Mine', ['cowork.approve'], eva)
    lacks(await app.call(eva, 'PATCH', path(`/${own.id}`), { expectedVersion: 1, rights: ['cowork.approve', 'cowork.merge'] }), ['cowork.merge'])
    // their own role: they cannot get more by it
    lacks(await app.call(eva, 'PATCH', path(`/${mine.id}`), { expectedVersion: 1, rights: [...RIGHT_IDS] }), RIGHT_IDS.filter((id) => id !== 'roles.manage' && id !== 'cowork.approve'))
    lacks(await give(strong, [person(eva)], eva), ['cowork.merge', 'secrets.names', 'secrets.manage'])
    lacks(await app.call(eva, 'DELETE', path(`/${own.id}?expectedVersion=1&instead=${strong.id}`)), ['cowork.merge', 'secrets.names', 'secrets.manage'])
    expect(await may(eva, 'secret.org.manage')).toBe(false)
    // whoever changes a role gives only what is new in it: the name of a strong one, and less in it, are open to them
    const renamed = await app.call(eva, 'PATCH', path(`/${strong.id}`), { expectedVersion: 1, name: 'Strong ones', rights: ['cowork.merge', 'secrets.names'] })
    expect([renamed.status, renamed.body.rights]).toEqual([200, ['cowork.approve', 'cowork.merge', 'secrets.names']])

    // a group that has the role: whoever looks after groups puts nobody in it, not themselves either
    const team = await group('Team', [])
    await give(strong, [team])
    await give(await make('Groups', ['studio.people.manage']), [person(eva)])
    lacks(await app.call(eva, 'PUT', `/api/v1/orgs/${A()}/studio/groups/${team.id}/people/${eva.userId}`), ['cowork.merge', 'secrets.names'])
  })

  test('an Admin builds no Owner: what stays with an Owner is in no role, and nobody with an own role makes an Admin, an Owner or a token of one', async () => {
    const { admin, viewer, owner } = ctx.members.A
    for (const action of [...BUILT_IN_ONLY_ACTIONS, 'owner', 'org.*']) {
      const answer = await app.call(admin, 'POST', path(), { name: 'Owner by the back door', rights: [action] })
      expect([action, answer.status, answer.body.error.code]).toEqual([action, 400, 'validation_failed'])
    }
    const eva = await member('eva')
    await give(await make('Everything', [...RIGHT_IDS]), [person(eva)])
    for (const action of BUILT_IN_ONLY_ACTIONS as Action[]) expect([action, await may(eva, action)]).toEqual([action, false])
    const change = (who: Person, target: Person, body: unknown) => app.call(who, 'PATCH', `/api/v1/orgs/${A()}/members/${target.userId}`, body)
    // she has every right, and is still no Admin: an Admin's and an Owner's place is not hers to give or to take
    expect((await change(eva, viewer, { role: 'admin' })).body.error).toMatchObject({ code: 'forbidden', details: { reason: 'right_missing', role: 'admin' } })
    expect((await change(eva, viewer, { role: 'owner' })).body.error).toMatchObject({ code: 'forbidden', details: { reason: 'owner_protected' } })
    expect((await change(eva, eva, { role: 'admin' })).status).toBe(403)
    expect((await change(eva, admin, { role: 'viewer' })).body.error).toMatchObject({ code: 'forbidden', details: { reason: 'member_protected' } })
    expect((await change(eva, owner, { role: 'viewer' })).body.error).toMatchObject({ code: 'forbidden', details: { reason: 'owner_protected' } })
    for (const target of [admin, owner]) expect((await app.call(eva, 'DELETE', `/api/v1/orgs/${A()}/members/${target.userId}`)).status).toBe(403)
    expect((await app.call(eva, 'POST', `/api/v1/orgs/${A()}/invitations`, { email: uniqueEmail('friend'), role: 'admin' })).body.error).toMatchObject({ code: 'forbidden', details: { reason: 'right_missing' } })
    expect((await app.call(eva, 'POST', `/api/v1/orgs/${A()}/api-tokens`, { name: 'admin by the back door', role: 'admin', scopes: ['org:read'] })).body.error).toMatchObject({ code: 'forbidden', details: { reason: 'role_above_creator' } })
    // what she has herself she gives: an Editor, and what an administrator can give besides
    expect((await change(eva, viewer, { role: 'editor' })).status).toBe(200)
    expect((await change(eva, viewer, { role: 'viewer', auditor: true, studioApprover: true })).status).toBe(200)
    expect((await app.call(eva, 'POST', `/api/v1/orgs/${A()}/invitations`, { email: uniqueEmail('friend'), role: 'editor' })).status).toBe(201)
    // somebody who only looks after people gives no more than they may do
    const pat = await member('pat')
    await give(await make('People', ['people.manage', 'people.invite']), [person(pat)])
    expect((await change(pat, viewer, { role: 'editor' })).body.error).toMatchObject({ code: 'forbidden', details: { reason: 'right_missing', role: 'editor' } })
    for (const extra of [{ auditor: true }, { studioApprover: true }]) {
      await w.t.admin`update memberships set auditor = false, studio_approver = false where org_id = ${A()} and user_id = ${viewer.userId}`
      expect((await change(pat, viewer, extra)).body.error).toMatchObject({ code: 'forbidden', details: { reason: 'right_missing' } })
    }
    expect((await app.call(pat, 'POST', `/api/v1/orgs/${A()}/invitations`, { email: uniqueEmail('friend'), role: 'editor' })).status).toBe(403)
    expect((await app.call(pat, 'POST', `/api/v1/orgs/${A()}/invitations`, { email: uniqueEmail('friend'), role: 'viewer' })).status).toBe(201)
    expect((await change(pat, ctx.members.A.editor, { role: 'viewer' })).status).toBe(200)
  })

  test('two with the same name, a name of a built-in role, 200 signs of every kind, line breaks and marks that turn the text around', async () => {
    const [first, second] = await Promise.all(['Reviewer', 'reviewer'].map((name) => app.call(ctx.members.A.admin, 'POST', path(), { name, rights: [] })))
    expect([first!.status, second!.status].sort()).toEqual([201, 409])
    const refused = [first!, second!].find((a) => a.status === 409)!
    expect(refused.body.error).toMatchObject({ code: 'conflict', details: { reason: 'name_taken' } })
    for (const name of ['Owner', 'ADMIN', 'editor', ' Viewer ', 'Auditor', 'Studio approver']) expect([name, (await app.call(ctx.members.A.admin, 'POST', path(), { name, rights: [] })).status]).toEqual([name, 409])
    // the same letters, composed in another way, are the same name
    const u = await make('Prüfer', [])
    expect((await app.call(ctx.members.A.admin, 'POST', path(), { name: 'Pru\u0308fer', rights: [] })).status).toBe(409)
    expect((await app.call(ctx.members.A.admin, 'PATCH', path(`/${u.id}`), { expectedVersion: 1, name: 'REVIEWER' })).status).toBe(409)
    const long = `${'Ä🙂שלום<b>x</b>'.repeat(20)}`.slice(0, 200).replace(/[\uD800-\uDBFF]$/, 'x')
    expect((await make(long, [])).name).toBe(long)
    for (const name of ['', '   ', 'x'.repeat(201), 'two\nlines', 'turned\u202Earound', 7, null]) expect([name, (await app.call(ctx.members.A.admin, 'POST', path(), { name, rights: [] })).status]).toEqual([name, 400])
    for (const body of [{}, { name: 'X' }, { name: 'X', rights: 'all' }, { name: 'X', rights: [], extra: 1 }, { name: 'X', rights: ['nothing.like.it'] }, { name: 'X', rights: [], description: 'x'.repeat(1001) }, { name: 'X', rights: [], madeFrom: 'boss' }, { name: 'X', rights: [], madeFrom: crypto.randomUUID() }]) {
      const answer = await app.call(ctx.members.A.admin, 'POST', path(), body)
      expect([body, answer.status, answer.body.error.code]).toEqual([body, 400, 'validation_failed'])
    }
  })

  test('60 own roles, by name; at the limit nobody makes another one', async () => {
    await w.t.admin`insert into org_roles (org_id, id, name, rights, known) select ${A()}, gen_random_uuid(), 'Role ' || lpad(n::text, 3, '0'), '{}', '{}' from generate_series(1, 60) as n`
    const list = await roles()
    expect(list.own.map((r) => r.name)).toEqual(Array.from({ length: 60 }, (_, i) => `Role ${String(i + 1).padStart(3, '0')}`))
    // nobody saved them with the rights of today: everything is new in them, and off
    expect(list.own[0]).toMatchObject({ rights: [], newRights: [...RIGHT_IDS] })
    await w.t.admin`insert into org_roles (org_id, id, name, rights, known) select ${A()}, gen_random_uuid(), 'More ' || n, '{}', '{}' from generate_series(1, ${OWN_ROLE_LIMITS.roles - 61}) as n`
    // two at the same moment for the last place
    const answers = await Promise.all(['One', 'Two'].map((name) => app.call(ctx.members.A.admin, 'POST', path(), { name, rights: [] })))
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409].map((s) => (s === 409 ? answers.find((a) => a.status !== 201)!.status : s)).sort())
    expect(answers.find((a) => a.status !== 201)!.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'own_roles', max: OWN_ROLE_LIMITS.roles } })
    expect((await roles()).own.length).toBe(OWN_ROLE_LIMITS.roles)
  })
})

describe('changing a role', () => {
  test('holds from the next request on; the second of two is told; a right that came later is off, and shown as new until the role is saved', async () => {
    const eva = await member('eva')
    const role = await make('Reviewer', ['audit.read', 'usage.read'])
    await give(role, [person(eva)])
    expect((await app.call(eva, 'GET', `/api/v1/orgs/${A()}/usage/summary?period=current`)).status).toBe(200)
    const save = (body: unknown, who = ctx.members.A.admin) => app.call(who, 'PATCH', path(`/${role.id}`), body)
    const [one, two] = await Promise.all([save({ expectedVersion: 1, rights: ['audit.read'] }), save({ expectedVersion: 1, description: 'second' }, ctx.members.A.owner)])
    expect([one!.status, two!.status].sort()).toEqual([200, 409])
    const told = [one!, two!].find((a) => a.status === 409)!
    expect(told.body.error.details).toEqual({ reason: 'version_conflict', currentVersion: 2 })
    if (one!.status === 409) expect((await save({ expectedVersion: 2, rights: ['audit.read'] })).status).toBe(200)
    expect((await app.call(eva, 'GET', `/api/v1/orgs/${A()}/usage/summary?period=current`)).status).toBe(403)
    // what was there when it was saved is known; what comes later is not
    await w.t.admin`update org_roles set known = array_remove(known, 'cowork.merge') where id = ${role.id}`
    expect((await roles()).own[0]).toMatchObject({ newRights: ['cowork.merge'], rights: ['audit.read'] })
    const version = (await roles()).own[0]!.version
    const seen = await save({ expectedVersion: version, rights: ['audit.read'] })
    expect(seen.body).toMatchObject({ newRights: [], rights: ['audit.read'], version: version + 1 })
    // nothing to change: nothing is written
    expect((await save({ expectedVersion: version + 1, rights: ['audit.read'] })).body.version).toBe(version + 1)
    for (const body of [{}, { expectedVersion: 1 }, { expectedVersion: 0, name: 'X' }, { name: 'X' }, { expectedVersion: version + 1, rights: ['later.right'] }]) expect([body, (await save(body)).status]).toEqual([body, 400])
  })

  test('a right of a newer version stays in the role when this version saves it, opens nothing here, and nobody gives the role on', async () => {
    const eva = await member('eva')
    const role = await make('Later', ['audit.read'])
    await w.t.admin`update org_roles set rights = rights || '{later.right}', known = known || '{later.right}' where id = ${role.id}`
    expect((await roles()).own[0]!.rights).toEqual(['audit.read'])
    expect((await app.call(ctx.members.A.admin, 'PATCH', path(`/${role.id}`), { expectedVersion: 1, rights: ['usage.read'] })).body.rights).toEqual(['usage.read'])
    const [row] = await w.t.admin<{ rights: string[]; known: string[] }[]>`select rights, known from org_roles where id = ${role.id}`
    expect(row!.rights).toEqual(['usage.read', 'later.right'])
    expect(row!.known).toContain('later.right')
    expect((await give(role, [person(eva)], ctx.members.A.owner)).body.error.details).toEqual({ reason: 'right_missing', rights: ['later.right'] })
  })

  test('is told to everybody whom it reaches: their open connections and their open pages, once each', async () => {
    const [eva, gus, sue, other] = [await member('eva'), await member('gus'), await member('sue'), await member('other')]
    const role = await make('Reviewer', ['audit.read'])
    await give(role, [person(eva), await group('Friends', [gus, eva]), { kind: 'directory', id: (await directoryGroup('Staff', [sue])).id }])
    const heard: string[] = []
    const stop = [
      await w.t.db.listen(MEMBERSHIP_CHANGED_CHANNEL, (payload) => { heard.push(`gateway:${JSON.parse(payload).user_id}:${JSON.parse(payload).org_id}`) }),
      await w.t.db.listen(NOTIFICATIONS_CHANNEL, (payload) => { heard.push(`page:${payload}`) }),
    ]
    const expected = (people: Person[]) => people.flatMap((p) => [`gateway:${p.userId}:${A()}`, `page:${p.userId}:me`]).sort()
    const after = async (work: () => Promise<{ status: number }>): Promise<string[]> => {
      heard.length = 0
      expect((await work()).status).toBeLessThan(300)
      for (let i = 0; i < 40 && heard.length === 0; i++) await Bun.sleep(25)
      await Bun.sleep(100)
      return [...heard].sort()
    }
    expect(await after(() => app.call(ctx.members.A.admin, 'PATCH', path(`/${role.id}`), { expectedVersion: 1, rights: ['usage.read'] }))).toEqual(expected([eva, gus, sue]))
    // a new name changes nobody's rights
    heard.length = 0
    await app.call(ctx.members.A.admin, 'PATCH', path(`/${role.id}`), { expectedVersion: 2, name: 'Checker' })
    await Bun.sleep(150)
    expect(heard).toEqual([])
    expect(await after(() => give(role, [person(other)]))).toEqual(expected([other]))
    const grant = (await holders(role.id, `?q=${encodeURIComponent(other.email)}`)).items[0]!
    expect(await after(() => app.call(ctx.members.A.admin, 'DELETE', path(`/${role.id}/holders/${grant.grantId}`)))).toEqual(expected([other]))
    const team = (await holders(role.id, '?q=Friends')).items[0]!
    expect(await after(() => app.call(ctx.members.A.admin, 'PUT', `/api/v1/orgs/${A()}/studio/groups/${team.id}/people/${other.userId}`))).toEqual(expected([other]))
    expect(await after(() => app.call(ctx.members.A.admin, 'DELETE', `/api/v1/orgs/${A()}/studio/groups/${team.id}/people/${other.userId}`))).toEqual(expected([other]))
    expect(await after(() => app.call(ctx.members.A.admin, 'DELETE', `/api/v1/orgs/${A()}/studio/groups/${team.id}`))).toEqual(expected([eva, gus]))
    expect(await after(() => app.call(ctx.members.A.admin, 'DELETE', path(`/${role.id}?expectedVersion=3&instead=nothing`)))).toEqual(expected([eva, sue]))
    for (const end of stop) await end.unlisten()
  }, 30_000)
})

describe('giving and taking', () => {
  test('to a person, a group, a group of the directory and a service token; twice and at the same moment it happens once; each stands in the audit log', async () => {
    const eva = await member('eva')
    const role = await make('Reviewer', ['usage.read'])
    const [friends, staff] = [await group('Friends', [eva, ctx.members.A.viewer]), await directoryGroup('Staff', [eva])]
    const token = await newToken(ctx.members.A.owner, 'api-tokens', { name: 'nightly', role: 'viewer', scopes: ['usage:read'] })
    const usage = () => app.fetch(`http://localhost:8080/api/v1/orgs/${A()}/usage/summary?period=current`, { headers: { Authorization: `Bearer ${token.token}` } })
    expect((await usage()).status).toBe(403)
    const to: Holder[] = [person(eva), friends, { kind: 'directory', id: staff.id }, { kind: 'token', id: token.id }]
    const answers = await Promise.all([give(role, to), give(role, to, ctx.members.A.owner), give(role, [...to].reverse())])
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200])
    expect(answers.reduce((n, a) => n + a.body.given, 0)).toBe(4)
    expect((await usage()).status).toBe(200)
    const listed = await holders(role.id)
    expect(listed.items.map((h) => [h.kind, h.id, h.people, h.role])).toEqual([['person', eva.userId, null, 'viewer'], ['group', friends.id, 2, null], ['directory', staff.id, 1, null], ['token', token.id, null, 'viewer']])
    expect((await roles()).own[0]!.holders).toEqual({ people: 1, groups: 2, tokens: 1, reach: 2 })
    const given = (await events()).filter((e) => e.action === 'role.given')
    expect(given.map((e) => e.details)).toEqual(expect.arrayContaining(to.map(({ kind, id }) => ({ role: 'Reviewer', kind, to: id }))))
    expect(given.length).toBe(4)

    // taken away twice at once: once done, once gone
    const grant = listed.items[0]!.grantId
    const taken = await Promise.all([1, 2].map(() => app.call(ctx.members.A.admin, 'DELETE', path(`/${role.id}/holders/${grant}`))))
    expect(taken.map((a) => a.status).sort()).toEqual([204, 404])
    expect((await events()).filter((e) => e.action === 'role.taken').map((e) => e.details)).toEqual([{ role: 'Reviewer', kind: 'person', from: eva.userId }])
    // a revoked token holds nothing any more, and is on no list
    await app.call(ctx.members.A.owner, 'DELETE', `/api/v1/orgs/${A()}/api-tokens/${token.id}`)
    expect((await holders(role.id)).items.map((h) => h.kind)).toEqual(['group', 'directory'])
    expect((await roles()).own[0]!.holders.tokens).toBe(0)
  })

  test('not to somebody of another organisation, a former member, a personal token, or nobody; nothing is given then', async () => {
    const role = await make('Reviewer', ['usage.read'])
    const personal = (await newToken(ctx.members.A.viewer, 'me/api-tokens', { name: 'mine', scopes: ['org:read'] })).id
    const gone: Holder[] = [person(ctx.members.B.viewer), { kind: 'person', id: crypto.randomUUID() }, { kind: 'group', id: crypto.randomUUID() }, { kind: 'directory', id: crypto.randomUUID() }, { kind: 'token', id: personal }, { kind: 'token', id: crypto.randomUUID() }]
    for (const who of gone) {
      const answer = await give(role, [person(ctx.members.A.viewer), who])
      expect([who.kind, answer.status, answer.body.error.details]).toEqual([who.kind, 404, { reason: 'holder_not_found', kind: who.kind, id: who.id }])
    }
    expect((await holders(role.id)).total).toBe(0)
    for (const body of [{}, { to: [] }, { to: [{ kind: 'boss', id: crypto.randomUUID() }] }, { to: [{ kind: 'person' }] }, { to: Array.from({ length: 101 }, () => ({ kind: 'person', id: crypto.randomUUID() })) }]) expect((await app.call(ctx.members.A.admin, 'POST', path(`/${role.id}/holders`), body)).status).toBe(400)
    expect((await give({ id: crypto.randomUUID() }, [person(ctx.members.A.viewer)])).status).toBe(404)
    expect((await app.call(ctx.members.A.admin, 'POST', path('/not-an-id/holders'), { to: [person(ctx.members.A.viewer)] })).status).toBe(400)
  })

  test('in place of what they have: their built-in role becomes Viewer and their other own roles go, in one step; the last Owner stays one', async () => {
    const mia = await member('mia', 'editor')
    const [reviewer, money] = [await make('Reviewer', ['cowork.approve']), await make('Money', ['usage.read'])]
    await give(money, [person(mia)])
    expect((await give(reviewer, [person(mia)], ctx.members.A.admin, { only: true })).body).toEqual({ given: 1 })
    expect(await inOrg((tx) => standingIn(tx, mia.userId))).toEqual({ role: 'viewer', rights: ['cowork.approve'] })
    expect((await events()).filter((e) => e.action === 'role.taken').map((e) => e.details)).toEqual([{ role: 'Money', kind: 'person', from: mia.userId }])
    // once more changes nothing
    expect((await give(reviewer, [person(mia)], ctx.members.A.admin, { only: true })).body).toEqual({ given: 0 })
    expect((await give(reviewer, [person(ctx.members.A.owner)], ctx.members.A.owner, { only: true })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'last_owner' } })
    expect((await give(reviewer, [person(ctx.members.A.owner)], ctx.members.A.admin, { only: true })).body.error).toMatchObject({ code: 'forbidden', details: { reason: 'owner_protected' } })
    expect((await give(reviewer, [await group('Friends', [mia])], ctx.members.A.admin, { only: true })).status).toBe(400)
    // whoever only manages roles changes nobody's built-in role
    const eva = await member('eva')
    await give(await make('Roles', ['roles.manage', 'cowork.approve']), [person(eva)])
    expect((await give(reviewer, [person(ctx.members.A.editor)], eva, { only: true })).status).toBe(403)
    expect((await give(reviewer, [person(ctx.members.A.editor)], eva)).body).toEqual({ given: 1 })
    // a service token is a key: it takes somebody who may make one
    const token = (await newToken(ctx.members.A.owner, 'api-tokens', { name: 'nightly two', role: 'viewer', scopes: ['usage:read'] })).id
    expect((await give(reviewer, [{ kind: 'token', id: token }], eva)).status).toBe(403)
    expect((await app.call(eva, 'GET', path(`/${reviewer.id}/candidates?q=nightly`))).body.found).toEqual([])
    expect((await app.call(ctx.members.A.admin, 'GET', path(`/${reviewer.id}/candidates?q=nightly`))).body.found).toMatchObject([{ kind: 'token', id: token, has: false, role: 'viewer' }])
  })

  test('the search finds people by name and address, groups and tokens, and says who has the role; words with % and _ are words', async () => {
    const role = await make('Reviewer', ['usage.read'])
    const eva = await member('eva-search')
    const team = await group('100% Eva_team', [eva])
    await give(role, [team])
    const find = async (q: string) => (await app.call(ctx.members.A.admin, 'GET', path(`/${role.id}/candidates?q=${encodeURIComponent(q)}`))).body as { found: Array<Holder & { has: boolean; people: number | null }>; more: boolean }
    expect((await find('100%')).found).toMatchObject([{ kind: 'group', id: team.id, has: true, people: 1 }])
    expect((await find('a_t')).found.map((f) => f.id)).toEqual([team.id])
    expect((await find(eva.email)).found).toMatchObject([{ kind: 'person', id: eva.userId, has: false }])
    expect((await find('nobody like that')).found).toEqual([])
    const all = await find('')
    expect(all.found.length).toBeLessThanOrEqual(OWN_ROLE_LIMITS.found)
  })

  test('a long list of holders comes in pages and can be searched', async () => {
    const role = await make('Reviewer', ['usage.read'])
    await w.t.admin`with made as (insert into users (id, primary_email, email_verified, display_name) select gen_random_uuid(), 'holder' || n || '@many.test', true, 'Holder ' || lpad(n::text, 4, '0') from generate_series(1, 120) as n returning id),
      here as (insert into memberships (org_id, user_id, role) select ${A()}, id, 'viewer' from made returning user_id)
      select count(*) from here`
    await w.t.admin`insert into org_role_grants (org_id, id, role_id, user_id) select ${A()}, gen_random_uuid(), ${role.id}, u.id from users u where u.primary_email like 'holder%@many.test'`
    const pages: string[] = []
    let offset: number | null = 0
    while (offset !== null) {
      const page: RoleHolders = await holders(role.id, `?offset=${offset}`)
      expect(page.total).toBe(120)
      pages.push(...page.items.map((h) => h.name))
      offset = page.nextOffset
    }
    expect(pages).toEqual(Array.from({ length: 120 }, (_, i) => `Holder ${String(i + 1).padStart(4, '0')}`))
    expect((await holders(role.id, '?q=holder77@')).items.map((h) => h.name)).toEqual(['Holder 0077'])
    await w.t.admin`delete from users where primary_email like 'holder%@many.test'`
    expect((await holders(role.id)).total).toBe(0)
  })
})

describe('deleting a role', () => {
  test('that somebody has: the page has to say what they get; nothing, or another role, which everybody of it gets, once', async () => {
    const people: Person[] = []
    for (let i = 0; i < 30; i++) people.push(await member(`p${i}`))
    const [old, next] = [await make('Old', ['audit.read']), await make('Next', ['usage.read'])]
    const friends = await group('Friends', [ctx.members.A.viewer])
    await give(old, [...people.map(person), friends])
    await give(next, [person(people[0]!)])
    const remove = (query: string) => app.call(ctx.members.A.admin, 'DELETE', path(`/${old.id}?${query}`))
    expect((await remove('expectedVersion=1')).body.error).toMatchObject({ code: 'conflict', details: { reason: 'role_in_use', people: 30, groups: 1, tokens: 0 } })
    expect((await remove('expectedVersion=2&instead=nothing')).body.error.details).toEqual({ reason: 'version_conflict', currentVersion: 1 })
    expect((await remove(`expectedVersion=1&instead=${old.id}`)).status).toBe(400)
    expect((await remove(`expectedVersion=1&instead=${crypto.randomUUID()}`)).status).toBe(400)
    expect((await remove('instead=nothing')).status).toBe(400)
    // twice at the same moment
    const answers = await Promise.all([remove(`expectedVersion=1&instead=${next.id}`), remove(`expectedVersion=1&instead=${next.id}`)])
    expect(answers.map((a) => a.status).sort()).toEqual([204, 404])
    const list = await roles()
    expect(list.own.map((r) => [r.name, r.holders])).toEqual([['Next', { people: 30, groups: 1, tokens: 0, reach: 31 }]])
    expect(await may(people[7]!, 'usage.read')).toBe(true)
    expect(await may(people[7]!, 'audit.read')).toBe(false)
    expect((await events()).filter((e) => e.action === 'role.deleted').map((e) => e.details)).toEqual([{ role: 'Old', people: 30, groups: 1, programs: 0, instead: next.id }])
    expect((await app.call(ctx.members.A.admin, 'DELETE', path(`/${next.id}?expectedVersion=1&instead=nothing`))).status).toBe(204)
    expect(await may(people[7]!, 'usage.read')).toBe(false)
    expect((await roles()).own).toEqual([])
  }, 60_000)

  test('while somebody gives it: they get it before, or are told that it is gone; two that take each other’s place do not wait forever', async () => {
    const eva = await member('eva')
    for (let round = 0; round < 5; round++) {
      const [one, two] = [await make(`One ${round}`, ['audit.read']), await make(`Two ${round}`, ['audit.read'])]
      const [given, a, b] = await Promise.all([
        give(one, [person(eva)]),
        app.call(ctx.members.A.admin, 'DELETE', path(`/${one.id}?expectedVersion=1&instead=${two.id}`)),
        app.call(ctx.members.A.owner, 'DELETE', path(`/${two.id}?expectedVersion=1&instead=${one.id}`)),
      ])
      expect([200, 404]).toContain(given.status)
      // one of the two is deleted, and the other one is told that its place is gone, or that it is
      expect([a.status, b.status].filter((s) => s === 204).length).toBeGreaterThanOrEqual(1)
      expect([a.status, b.status].every((s) => [204, 400, 404].includes(s))).toBe(true)
      const left = (await roles()).own
      expect(left.length).toBeLessThanOrEqual(1)
      if (left[0]) await app.call(ctx.members.A.admin, 'DELETE', path(`/${left[0].id}?expectedVersion=${left[0].version}&instead=nothing`))
    }
  }, 30_000)

  test('a person who leaves, a deleted group and a deleted organisation take what they had with them', async () => {
    const eva = await member('eva')
    const role = await make('Reviewer', ['usage.read'])
    const friends = await group('Friends', [eva])
    await give(role, [person(eva), friends])
    await app.call(ctx.members.A.admin, 'DELETE', `/api/v1/orgs/${A()}/members/${eva.userId}`)
    expect((await holders(role.id)).items.map((h) => h.kind)).toEqual(['group'])
    // invited again, they come back with nothing of it
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${A()}, ${eva.userId}, 'viewer')`
    expect(await inOrg((tx) => standingIn(tx, eva.userId))).toEqual({ role: 'viewer' })
    await w.t.admin`delete from org_groups where id = ${friends.id}`
    expect((await holders(role.id)).total).toBe(0)
  })
})

describe('what may this person do', () => {
  test('each right with everything that gives it: the built-in role, what an administrator gave, own roles, and through which group', async () => {
    const eva = await member('eva', 'editor')
    await w.t.admin`update memberships set auditor = true where org_id = ${A()} and user_id = ${eva.userId}`
    const [log, money] = [await make('Log', ['audit.read', 'cowork.comment']), await make('Money', ['usage.read'])]
    const [friends, staff] = [await group('Friends', [eva]), await directoryGroup('Staff', [eva])]
    await give(log, [person(eva), friends])
    await give(money, [{ kind: 'directory', id: staff.id }])
    const { rights, role, roles: own } = await rightsOf(eva)
    const from = (right: string) => rights.find((r) => r.right === right)?.from
    expect(role).toBe('editor')
    expect(own).toEqual([{ id: log.id, name: 'Log', direct: true, groups: ['Friends'] }, { id: money.id, name: 'Money', direct: false, groups: ['Staff'] }])
    expect(from('audit.read')).toEqual([{ via: 'auditor', role: null, group: null }, { via: 'own_role', role: { id: log.id, name: 'Log' }, group: null }, { via: 'group', role: { id: log.id, name: 'Log' }, group: { id: friends.id, name: 'Friends', fromDirectory: false } }])
    expect(from('cowork.comment')![0]).toEqual({ via: 'role', role: null, group: null })
    expect(from('usage.read')).toEqual([{ via: 'group', role: { id: money.id, name: 'Money' }, group: { id: staff.id, name: 'Staff', fromDirectory: true } }])
    expect(from('budgets.manage')).toBeUndefined()
    // everybody sees their own; that of others takes somebody who looks after roles or people
    expect((await rightsOf(eva, eva)).rights).toEqual(rights)
    expect((await app.call(ctx.members.A.viewer, 'GET', `/api/v1/orgs/${A()}/members/${eva.userId}/rights`)).status).toBe(403)
    expect((await app.call(ctx.members.B.owner, 'GET', `/api/v1/orgs/${A()}/members/${eva.userId}/rights`)).status).toBe(404)
    expect((await app.call(ctx.members.A.admin, 'GET', `/api/v1/orgs/${A()}/members/${ctx.members.B.viewer.userId}/rights`)).status).toBe(404)
    // what it says is what the server decides
    for (const id of RIGHT_IDS) for (const action of actionsOfRight(id) as Action[]) expect([id, await may(eva, action)]).toEqual([id, rights.some((r) => r.right === id)])
  })
})

describe('with a token', () => {
  test('a personal token acts with the own roles of its person, a service token with its own; the scope has to be there, and is named when it is not', async () => {
    const eva = await member('eva')
    await give(await make('Roles', ['roles.manage', 'usage.read']), [person(eva)])
    const token = async (scopes: string[]) => (await newToken(eva, 'me/api-tokens', { name: `mine ${scopes.join()}`, scopes })).token
    const ask = async (bearer: string, method = 'GET', body?: unknown) => {
      const res = await app.fetch(`http://localhost:8080${path()}`, { method, headers: { Authorization: `Bearer ${bearer}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
      return { status: res.status, body: (await res.json()) as any }
    }
    const with_ = await token(['roles:write'])
    const made = await ask(with_, 'POST', { name: 'By a program', rights: ['usage.read'] })
    expect(made).toMatchObject({ status: 201, body: { createdBy: { id: eva.userId } } })
    expect((await events()).at(-1)).toMatchObject({ action: 'role.created', actor_type: 'api_token' })
    expect((await ask(with_, 'POST', { name: 'Too much', rights: ['audit.read'] })).body.error.details).toEqual({ reason: 'right_missing', rights: ['audit.read'] })
    const without = await ask(await token(['org:read', 'members:write']))
    expect(without.status).toBe(403)
    expect(JSON.stringify(without.body)).toContain('roles:write')

    // a service token: only what it is itself, whoever made it, and it is nobody's name
    const service = await newToken(ctx.members.A.owner, 'api-tokens', { name: 'program', role: 'viewer', scopes: ['roles:write'] })
    expect((await ask(service.token)).status).toBe(403)
    await give({ id: (await roles()).own.find((r) => r.name === 'Roles')!.id }, [{ kind: 'token', id: service.id }])
    expect(await ask(service.token, 'POST', { name: 'By nobody', rights: ['usage.read'] })).toMatchObject({ status: 201, body: { createdBy: null } })
    expect((await ask(service.token, 'POST', { name: 'More', rights: ['secrets.names'] })).status).toBe(403)
  })
})

describe('the switch', () => {
  test('off: the routes say so, own roles count for nothing, everything that is stored stays, and on again it counts', async () => {
    const eva = await member('eva')
    const role = await make('Money', ['usage.read'])
    await give(role, [person(eva)])
    await turn(false)
    try {
      for (const [method, at, body] of [['GET', path()], ['POST', path(), { name: 'X', rights: [] }], ['GET', path(`/${role.id}/holders`)], ['GET', `/api/v1/orgs/${A()}/members/${eva.userId}/rights`]] as Array<[string, string, unknown?]>) {
        const answer = await app.call(ctx.members.A.owner, method, at, body)
        expect([at, answer.status, answer.body.error.code]).toEqual([at, 403, 'feature_disabled'])
      }
      expect(await may(eva, 'usage.read')).toBe(false)
      expect(await inOrg((tx) => peopleWho(tx, 'usage.read'))).not.toContain(eva.userId)
      expect((await app.call(eva, 'GET', '/api/v1/me')).body.memberships.find((m: { orgId: string }) => m.orgId === A())).not.toHaveProperty('rights')
      expect((await app.call(ctx.members.A.admin, 'GET', `/api/v1/orgs/${A()}/members?limit=100`)).text).not.toContain('ownRoles')
      // a group with a role: also now nobody puts people into it who could not give the role
      const pat = await member('pat')
      const friends = await group('Friends', [])
      await w.t.admin`insert into org_role_grants (org_id, id, role_id, group_id) values (${A()}, gen_random_uuid(), ${role.id}, ${friends.id})`
      expect((await app.call(ctx.members.A.admin, 'PUT', `/api/v1/orgs/${A()}/studio/groups/${friends.id}/people/${pat.userId}`)).status).toBe(200)
    } finally {
      await turn(true)
    }
    expect(await may(eva, 'usage.read')).toBe(true)
    expect(withTaken(['usage.read'])).toEqual(['usage.read'])
  })

  test('a database that does not answer gives no right: the request fails, it is not allowed', async () => {
    const eva = await member('eva')
    await give(await make('Money', ['usage.read']), [person(eva)])
    await w.t.admin.unsafe('alter function own_rights(uuid, uuid) rename to own_rights_away')
    try {
      const answer = await app.call(eva, 'GET', `/api/v1/orgs/${A()}/usage/summary?period=current`)
      expect(answer.status).toBeGreaterThanOrEqual(500)
    } finally {
      await w.t.admin.unsafe('alter function own_rights_away(uuid, uuid) rename to own_rights')
    }
    expect((await app.call(eva, 'GET', `/api/v1/orgs/${A()}/usage/summary?period=current`)).status).toBe(200)
  })
})
