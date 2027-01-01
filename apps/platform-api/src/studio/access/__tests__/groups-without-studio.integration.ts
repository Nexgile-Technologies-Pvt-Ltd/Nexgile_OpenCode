/**
 * CTL-15 on PostgreSQL through platform-api: a company that uses Cowork alone makes its groups too, since budgets, own roles, sets of rules and shared chats name them.
 * Studio is off here. Run by `bun run test:platform studio/access/__tests__/groups-without-studio` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { GROUP_FLAGS, StudioGroup, StudioGroupDetail, StudioGroupList, type FlagKey } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { accessWorld, type AccessWorld } from './access-world.ts'

setDefaultTimeout(120_000)

let s: AccessWorld
let [olivia, adam, eddie, victor] = [] as Person[]

/** The flags that are on, for organisation A alone; every other one of these is off. */
async function only(...on: FlagKey[]): Promise<void> {
  for (const key of ['studio.enabled', 'studio.gaps.org', ...GROUP_FLAGS] as const) {
    await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on.includes(key), allowOrgs: [s.A], denyOrgs: [s.B] }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  }
  // the first may be one that read before this change
  await s.w.deps.flags.refresh()
  await s.w.deps.flags.refresh()
}
const off = (flag: FlagKey) => [403, 'feature_disabled', flag]
const why = (answer: { status: number; body: any }) => [answer.status, answer.body?.error?.code, answer.body?.error?.details?.flag]
const org = (who: Person, method: string, rest: string, body?: unknown) => s.w.call(who, method, `/api/v1/orgs/${s.A}${rest}`, body)
const good = async (who: Person, method: string, rest: string, body?: unknown) => {
  const answer = await org(who, method, rest, body)
  if (answer.status >= 300) throw new Error(`${method} ${rest} answered ${answer.status} ${answer.text.slice(0, 500)}`)
  return answer.body
}

beforeAll(async () => {
  s = await accessWorld('groups-without-studio')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
})
afterAll(() => s?.close())
beforeEach(() => {
  s.w.clock.now += 61_000
})

test('with every part that names groups off, nobody reaches them, as before', async () => {
  await only()
  for (const [method, rest, body] of [['GET', '/groups'], ['POST', '/groups', { name: 'Nobody' }], ['GET', `/groups/${s.A}`]] as const) {
    expect([rest, why(await s.call(olivia, method, rest, body))]).toEqual([rest, off('studio.enabled')])
  }
  // Studio alone is not enough, as before: groups came with its parts for large organisations
  await only('studio.enabled')
  expect(why(await s.call(olivia, 'GET', '/groups'))).toEqual(off('studio.gaps.org'))
  await only('studio.gaps.org')
  expect(why(await s.call(olivia, 'GET', '/groups'))).toEqual(off('studio.enabled'))
  await only('studio.enabled', 'studio.gaps.org')
  expect((await s.call(olivia, 'GET', '/groups')).status).toBe(200)
})

test.each([...GROUP_FLAGS])('with %s alone, Owners and Admins make, name, fill and delete groups, and nothing else of Studio opens', async (flag) => {
  await only(flag)
  const { group } = StudioGroupDetail.parse(await s.ok(olivia, 'POST', '/groups', { name: `Outside help ${flag}`, description: 'Until March.' }))
  expect(StudioGroup.parse(await s.ok(adam, 'PUT', `/groups/${group.id}/people/${eddie.userId}`)).people).toBe(1)
  expect(StudioGroup.parse(await s.ok(adam, 'PATCH', `/groups/${group.id}`, { name: `Partners ${flag}` })).name).toBe(`Partners ${flag}`)
  expect((await s.ok(adam, 'GET', `/groups/${group.id}/find?q=${encodeURIComponent(victor.email)}`)).found).toMatchObject([{ who: { id: victor.userId }, isIn: false }])
  expect((await s.call(adam, 'DELETE', `/groups/${group.id}/people/${eddie.userId}`)).status).toBe(204)
  expect((await s.call(olivia, 'DELETE', `/groups/${group.id}`)).status).toBe(204)
  expect((await s.call(olivia, 'GET', `/groups/${group.id}`)).status).toBe(404)
  for (const rest of ['/projects', '/access']) expect([rest, why(await s.call(olivia, 'GET', rest))]).toEqual([rest, off('studio.enabled')])

  // the right is asked for as always, and the switch of one organisation opens nothing in another
  for (const who of [eddie, victor]) {
    for (const [method, rest, body] of [['GET', '/groups'], ['POST', '/groups', { name: 'x' }]] as const) expect([rest, why(await s.call(who, method, rest, body))]).toEqual([rest, [403, 'forbidden', undefined]])
  }
  const grace = s.c.members.B.owner
  expect((await s.call(grace, 'GET', '/groups')).status).toBe(404)
  expect(why(await s.w.call(grace, 'GET', `/api/v1/orgs/${s.B}/studio/groups`))).toEqual(off('studio.enabled'))
})

test('a group says what names it, its budgets, own roles, sets of rules, shared chats and business units, also one of the directory; all of it goes with the group', async () => {
  await only(...GROUP_FLAGS)
  const mine = await s.group('Payments', [eddie])
  const theirs = (await s.directoryGroup('Auditors', [victor])).id
  const role = (await good(olivia, 'POST', '/roles', { name: 'Releases', rights: ['cowork.approve'] })).id as string
  const set = (await good(olivia, 'POST', '/rule-sets', { name: 'Careful', rules: { threadsAtOnce: 2 } })).id as string
  const uses = async (id: string) => {
    const [listed] = StudioGroupList.parse(await s.ok(adam, 'GET', '/groups')).groups.filter((one) => one.id === id)
    const { group } = StudioGroupDetail.parse(await s.ok(adam, 'GET', `/groups/${id}`))
    expect(group).toEqual(listed!)
    return [group.budgets, group.roles, group.ruleSets, group.chats, group.units]
  }
  expect([await uses(mine), await uses(theirs)]).toEqual([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]])

  const budget = (groupId: string, share: 'shared' | 'each', period: 'day' | 'month') => good(olivia, 'POST', '/budgets/groups', { groupId, share, work: 'all', period, amountUsd: 10, warnPercent: 80, ownerId: null })
  await budget(mine, 'shared', 'month')
  await budget(mine, 'each', 'day')
  await budget(theirs, 'shared', 'month')
  await good(olivia, 'POST', `/roles/${role}/holders`, { to: [{ kind: 'group', id: mine }] })
  await good(olivia, 'POST', `/rule-sets/${set}/places`, { to: [{ kind: 'group', id: mine }, { kind: 'directory', id: theirs }] })
  // two chats, of which one is no longer open for the group, and a business unit
  const workspace = crypto.randomUUID()
  await s.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${workspace}, ${s.A}, 'Shop', ${eddie.userId}, 'interactive', 'stopped', 'stopped', 'fake')`
  const places = { mine: { group_id: mine, directory_group_id: null }, theirs: { group_id: null, directory_group_id: theirs } }
  for (const [chatId, until] of [['open', null], ['over', new Date(Date.now() - 1000)]] as const) {
    const [chat] = await s.w.t.admin`insert into shared_chats (id, org_id, workspace_id, chat_id, title, hides, created_by, created_at, changed_at)
      values (gen_random_uuid(), ${s.A}, ${workspace}, ${chatId}, 'A chat', '{}'::jsonb, ${eddie.userId}, now(), now()) returning id`
    for (const place of Object.values(places)) {
      await s.w.t.admin`insert into shared_chat_people (id, org_id, shared_chat_id, group_id, directory_group_id, can, until, given_by, given_at)
        values (gen_random_uuid(), ${s.A}, ${chat!.id}, ${place.group_id}, ${place.directory_group_id}, 'read', ${until}, ${eddie.userId}, now())`
    }
  }
  const unit = crypto.randomUUID()
  await s.w.t.admin`insert into org_units (id, org_id, path, name) values (${unit}, ${s.A}, array[${unit}]::uuid[], 'Europe')`
  await s.w.t.admin`insert into org_unit_people (id, org_id, unit_id, group_id, may) values (gen_random_uuid(), ${s.A}, ${unit}, ${mine}, 'look')`
  expect([await uses(mine), await uses(theirs)]).toEqual([[2, 1, 1, 1, 1], [1, 0, 1, 1, 0]])

  expect((await s.call(olivia, 'DELETE', `/groups/${mine}`)).status).toBe(204)
  expect(await uses(theirs)).toEqual([1, 0, 1, 1, 0])
  const left = await s.w.t.admin`select (select count(*)::int from spend_group_budgets where group_id = ${mine}) + (select count(*)::int from org_role_grants where group_id = ${mine})
    + (select count(*)::int from org_rule_set_places where group_id = ${mine}) + (select count(*)::int from shared_chat_people where group_id = ${mine})
    + (select count(*)::int from org_unit_people where group_id = ${mine}) as n`
  expect(left[0]!.n).toBe(0)
  // the audit log says how much went with it, each budget by itself
  const told = (await s.w.t.admin`select action, details from audit_events where org_id = ${s.A} and (target_id = ${mine} or action = 'budgets.group_deleted') and action like '%deleted'`) as unknown as Array<{ action: string; details: unknown }>
  expect(told.filter(({ action }) => action === 'budgets.group_deleted')).toHaveLength(2)
  expect(told.find(({ action }) => action === 'studio.group.deleted')!.details).toEqual({ people: 1, projects: 0, units: 1, roles: 1, ruleSets: 1, chats: 1 })
})
