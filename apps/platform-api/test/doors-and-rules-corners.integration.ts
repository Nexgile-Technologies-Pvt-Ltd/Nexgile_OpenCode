/**
 * The table of doors and rules at its corners (LST-3, #2403): a rule that changes in the second in which it is asked, a second copy of the platform that heard of
 * nothing, a person with two roles and three groups, and the person who set the rules. All through the door for programs, which asks for every rule on the platform.
 * Run by `bun run test:platform doors-and-rules-corners`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Ground, RULES_SET, WORKS } from '../../../infra/tests/doors-and-rules/rules.ts'
import { FIELDS, type RuleId } from '../../../infra/tests/doors-and-rules/table.ts'
import { REFRESH_MS } from '../src/modules/address-lists/address-lists.ts'
import { ground, hears, type Knock, type OpenDoor, PLATFORM_DOORS, told } from './doors-and-rules/doors.ts'
import { HOME, OFFICE } from './helpers/address-list.ts'
import { mintToken } from './helpers/api-tokens.ts'
import { BASE, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(120_000)

let door: OpenDoor
let on: Ground
beforeAll(async () => {
  door = await PLATFORM_DOORS.api!()
  on = await ground(door)
}, 120_000)
afterAll(async () => void (await door?.close()))

const says = (rule: RuleId): string => {
  const field = FIELDS[rule].api
  if (!('says' in field)) throw new Error(`${rule} says nothing at this door`)
  return field.says
}
const set = async (rule: RuleId, how: 'tighten' | 'loosen', at: Ground = on) => {
  await RULES_SET[rule]![how](at, 'pages')
}
/** The person is there and nothing is set, and nobody asked too often: a minute went by. */
const fresh = async (rule: RuleId) => {
  door.w.clock.now += 61_000
  // whoever sets the rules signed in a moment ago, as some of them want it
  await door.w.t.admin`update user_sessions set authenticated_at = ${new Date(door.w.clock.now)} where user_id = ${door.owner.userId}`
  await set('left', 'loosen')
  await set(rule, 'loosen')
  await hears(door)
}
const threads = async (): Promise<number> => ((await door.w.t.admin`select count(*)::int as n from cowork_threads where org_id = ${door.orgId}`) as unknown as Array<{ n: number }>)[0]!.n
/** A program with this token begins a thread at a copy of the platform. */
async function starts(app: WorldApp, headers: Record<string, string>, from: string): Promise<Knock & { status: number }> {
  const answer = await app.fetch(`${BASE}/api/v1/orgs/${door.orgId}/threads`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), 'x-test-ip': from }, body: JSON.stringify({ task: 'Fix the red test in cart.test.ts.', workspaceId: door.workspaceId }),
  })
  return { status: answer.status, through: answer.status < 300, says: told(answer.status, await answer.json()) }
}
/** What each rule asks that the platform knows by itself. Whoever leaves comes back without anything, so that is the last. */
const RULES: RuleId[] = ['right', 'budget', 'address', 'place', 'sign-in', 'left']

test.each(RULES)('%s changes in the second in which it is asked: who knocks after the change is refused, nobody gets half of an answer, and back again', async (rule) => {
  await fresh(rule)
  for (const how of ['tighten', 'loosen'] as const) {
    door.w.clock.now += 61_000
    const before = await threads()
    // one token may start thirty threads in an hour
    const { headers } = await mintToken(door.w, door.orgId, door.who, ['threads:read', 'threads:write'])
    let changed = Infinity
    const change = Bun.sleep(40).then(async () => {
      await set(rule, how)
      await hears(door)
      changed = performance.now()
    })
    const knocks: Array<Promise<Knock & { status: number; began: number }>> = []
    const more = () => {
      const began = performance.now()
      knocks.push(starts(door.app, headers, HOME).then((one) => ({ ...one, began })))
    }
    for (let i = 0; i < 20; i++) {
      more()
      await Bun.sleep(5)
    }
    await change
    for (let i = 0; i < 5; i++) more()
    const all = await Promise.all(knocks)
    const isTight = how === 'tighten'
    for (const one of all) if (!one.through) expect(one.says).toContain(says(rule))
    const after = all.filter(({ began }) => began > changed)
    expect([after.length >= 5, after.filter(({ through }) => through === isTight).map((one) => one.says)]).toEqual([true, []])
    // somebody knocked before it, so that there was something to change
    expect(all[0]!.through).toBe(isTight)
    expect((await threads()) - before).toBe(all.filter(({ through }) => through).length)
    // a token of somebody who left is gone with them
    if (rule === 'left') return
  }
})

test.each(RULES)('%s holds at a second copy of the platform that was asked a moment ago and heard of no change', async (rule) => {
  await fresh(rule)
  const copy = door.w.app()
  await hears({ ...door, copies: [copy] })
  const { headers } = await mintToken(door.w, door.orgId, door.who, ['threads:read', 'threads:write'])
  expect((await starts(copy, headers, HOME)).through).toBe(true)
  await set(rule, 'tighten')
  const first = await starts(copy, headers, HOME)
  if (rule === 'address') {
    // the one rule that a copy keeps in its memory: it hears of a change at once, and reads the list again by itself when no word came
    if (!first.through) expect(first.says).toContain(says(rule))
    copy.deps.addressLists.start()
    try {
      const end = performance.now() + REFRESH_MS + 2_000
      let last = first
      while (last.through && performance.now() < end) {
        await Bun.sleep(100)
        last = await starts(copy, headers, HOME)
      }
      expect(last.says).toContain(says(rule))
      await set(rule, 'loosen')
      for (const until = performance.now() + 5_000; !last.through && performance.now() < until; last = await starts(copy, headers, HOME)) await Bun.sleep(50)
      expect(last.through).toBe(true)
      // and the second time by the word alone, long before it would look by itself
      await set(rule, 'tighten')
      const told = performance.now()
      for (const until = told + 5_000; last.through && performance.now() < until; last = await starts(copy, headers, HOME)) await Bun.sleep(50)
      expect([last.through, performance.now() - told < REFRESH_MS / 2]).toEqual([false, true])
    } finally {
      await copy.deps.addressLists.stop()
    }
  } else expect([first.through, first.says]).toEqual([false, expect.stringContaining(says(rule))])
  await set(rule, 'loosen')
  await hears(door)
})

test('two roles and three groups: what one of them gives is there while the person is in it, and a budget of one of them holds for all their work', async () => {
  const { office, who } = on
  for (const key of ['studio.enabled', 'studio.gaps.org']) await door.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  await hears(door)
  await fresh('budget')
  await office.call('PATCH', `/members/${who.userId}`, { role: 'viewer' })
  const group = async (name: string): Promise<string> => (await office.call('POST', '/studio/groups', { name })).group.id
  const [shop, till, north] = [await group('Shop'), await group('Till'), await group('North')]
  const at = (id: string) => `/studio/groups/${id}/people/${who.userId}`
  for (const id of [shop, till, north]) await office.call('PUT', at(id))
  const { headers } = await mintToken(door.w, door.orgId, door.who, ['threads:read', 'threads:write'])
  const knock = () => starts(door.app, headers, HOME)
  expect((await knock()).says).toContain(says('right'))
  // one role starts work and may not merge, the other may merge and starts nothing; each comes from another group
  const role = async (name: string, rights: readonly string[], holder: string) => {
    const { id } = await office.call('POST', '/roles', { name, description: '', rights })
    await office.call('POST', `/roles/${id}/holders`, { to: [{ kind: 'group', id: holder }] })
  }
  await role('Starts work', WORKS.filter((right) => right !== 'cowork.merge'), shop)
  await role('Merges', ['cowork.comment', 'cowork.merge'], till)
  expect((await knock()).through).toBe(true)
  await office.call('DELETE', at(shop))
  expect((await knock()).says).toContain(says('right'))
  await office.call('PUT', at(shop))
  expect((await knock()).through).toBe(true)
  // ten dollars for the third group together, and the person alone used fifty: their own budget has room, and that of the group has none
  await office.call('POST', '/budgets/groups', { groupId: north, share: 'shared', work: 'all', period: 'month', amountUsd: 10 })
  await on.spend(who.userId, 50)
  const refused = await knock()
  expect([refused.through, refused.says]).toEqual([false, expect.stringContaining(says('budget'))])
  expect(refused.says).toContain('"scope":"group"')
  await office.call('DELETE', at(north))
  expect((await knock()).through).toBe(true)
  // what they used while they were in it stays used there
  await office.call('PUT', at(north))
  expect((await knock()).says).toContain('"scope":"group"')
  await office.call('DELETE', at(north))
})

test('the person who set the rules is held by them too: with a token, from elsewhere, and where the token may change settings', async () => {
  const mine: Ground = { ...on, who: { userId: door.owner.userId, workspaceId: on.who.workspaceId } }
  const { headers } = await mintToken(door.w, door.orgId, door.owner, ['threads:read', 'threads:write', 'settings_network:read', 'settings_network:write', 'settings_protected:write', 'settings_budgets:read', 'settings_budgets:write'])
  const knock = (from: string) => starts(door.app, headers, from)
  await fresh('budget')
  const config = async (method: string, path: string, from: string, body?: unknown) => {
    const answer = await door.app.fetch(`${BASE}/api/v1/orgs/${door.orgId}/config/${path}`, { method, headers: { ...headers, 'x-test-ip': from, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: answer.status, text: await answer.text() }
  }
  expect((await knock(HOME)).through).toBe(true)
  await set('budget', 'tighten', mine)
  expect((await knock(OFFICE)).says).toContain(says('budget'))
  await set('budget', 'loosen', mine)
  expect((await knock(OFFICE)).through).toBe(true)
  await set('address', 'tighten', mine)
  await hears(door)
  expect((await knock(OFFICE)).through).toBe(true)
  expect((await knock(HOME)).says).toContain(says('address'))
  // from outside they neither read the list nor take it away
  for (const [method, path, body] of [['GET', 'addresses'], ['PATCH', 'addresses/addresses', { value: { mode: 'off' } }], ['GET', 'budgets']] as const) {
    const answer = await config(method, path, HOME, body)
    expect([method, path, answer.status, answer.text]).toEqual([method, path, 403, expect.stringContaining('address_refused')])
  }
  expect((await config('GET', 'addresses', OFFICE)).status).toBe(200)
  await set('address', 'loosen', mine)
  await hears(door)
  expect((await knock(HOME)).through).toBe(true)
})
