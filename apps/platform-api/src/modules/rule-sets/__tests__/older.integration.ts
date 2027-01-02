/** A workspace that runs an older version than the rules need: who names it, and since when. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { BudgetList, OwnRoleList, Workspace } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { MESSAGE_RULES_FLAG } from '../../message-rules/switch.ts'
import { A, app, B, ctx, give, here, list, make, openRulesWorld, runner, start, turn, w, workspace } from './rules-world.ts'

openRulesWorld()

const ORG = () => `/api/v1/orgs/${A()}`
const get = async (path: string, who: Person = ctx.members.A.admin): Promise<Record<string, any>> => {
  const answer = await app.call(who, 'GET', `${ORG()}${path}`)
  if (answer.status !== 200) throw new Error(`${path} answered ${answer.status} ${answer.text}`)
  return answer.body
}
const view = async (id: string, who?: Person) => Workspace.parse((await get(`/workspaces/${id}`, who)).workspace)
/** Two minutes and a second: a runner of today has said by then what it holds. */
const wait = () => { w.clock.now += 121_000 }
/** Only what this test began runs. */
beforeEach(async () => { await w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped' where org_id = ${A()}` })

describe('a workspace that runs an older version', () => {
  test('the page of the sets names it after two minutes without a word, its row says so, and nobody does once its runner said that it holds them', async () => {
    const at = await workspace()
    const one = await runner(at)
    await make('Strict', { mode: 'safe' })
    expect([(await list()).older, (await view(at)).isOlder]).toEqual([{ count: 0, first: [] }, undefined])
    wait()
    const { name } = await view(at)
    expect((await list()).older).toEqual({ count: 1, first: [{ id: at, name }] })
    const rows = async (who?: Person) => (await get('/workspaces?limit=100', who)).items.filter((ws: Workspace) => ws.isOlder).map((ws: Workspace) => ws.id)
    expect([(await view(at)).isOlder, (await view(at, ctx.members.A.editor)).isOlder, await rows(), await rows(ctx.members.A.editor)]).toEqual([true, true, [at], [at]])
    const version = (await one.version()) as string
    expect((await one.ask('POST', 'rules/held', { version, unknown: ['weather'] })).status).toBe(204)
    expect([(await list()).older?.count, (await view(at)).isOlder]).toEqual([1, true])
    expect((await one.ask('POST', 'rules/held', { version })).status).toBe(204)
    expect([(await list()).older, (await view(at)).isOlder]).toEqual([{ count: 0, first: [] }, undefined])
  })

  test('"What holds here?" names every kind that a set says there and its machine does not hold, and not the size, which the platform holds', async () => {
    const at = await workspace()
    const set = await make('Strict', { mode: 'safe', threadsAtOnce: 2, size: 'small' })
    await give(set, [{ kind: 'workspace', id: at }])
    await runner(at)
    const says = async () => { const { heldSince, notHeld } = await here({ workspaceId: at }); return [heldSince, notHeld] }
    expect(await says()).toEqual([null, []])
    wait()
    expect(await says()).toEqual([null, ['mode', 'threadsAtOnce']])
    await w.t.admin`update workspaces set state = 'stopped' where id = ${at}`
    expect(await says()).toEqual([null, []])
  })

  test('what a machine held says nothing of the one that starts after it', async () => {
    const at = await workspace()
    const set = await make('Strict', { mode: 'safe' })
    await give(set, [{ kind: 'workspace', id: at }])
    const one = await runner(at)
    await one.ask('POST', 'rules/held', { version: (await one.version()) as string })
    wait()
    expect([(await here({ workspaceId: at })).heldSince, (await list()).older?.count]).toEqual([expect.any(String), 0])
    expect((await app.call(ctx.members.A.editor, 'POST', `${ORG()}/workspaces/${at}/stop`)).status).toBe(200)
    await start(at)
    expect((await app.call(ctx.members.A.editor, 'POST', `${ORG()}/workspaces/${at}/start`)).status).toBe(200)
    await runner(at)
    expect((await here({ workspaceId: at })).heldSince).toBeNull()
    wait()
    expect([(await here({ workspaceId: at })).notHeld, (await list()).older?.count]).toEqual([['mode'], 1])
  })

  test('the pages of sets, roles and budgets name it where the organisation has one', async () => {
    const at = await workspace()
    await runner(at)
    wait()
    await turn(true, 'cloud.own_roles')
    await turn(true, 'cloud.person_budgets')
    const roles = async () => OwnRoleList.parse(await get('/roles')).older?.first.map(({ id }) => id)
    const budgets = async () => BudgetList.parse(await get('/budgets')).older?.first.map(({ id }) => id)
    expect([await roles(), await budgets(), (await list()).older?.first]).toEqual([[], [], []])
    const role = await app.call(ctx.members.A.admin, 'POST', `${ORG()}/roles`, { name: 'Without merging', rights: ['cowork.threads.start'] })
    expect(role.status).toBe(201)
    expect([await roles(), await budgets()]).toEqual([[at], []])
    expect((await app.call(ctx.members.A.admin, 'POST', `${ORG()}/budgets`, { scope: 'each_person', period: 'day', amountUsd: 5 })).status).toBe(200)
    expect(await budgets()).toEqual([at])
  })

  test('at most five are named; the machine of a thread stands there as its workspace, and one that builds an image does not', async () => {
    const at = await workspace()
    const add = (kind: string, name: string, threadOf: string | null = null) => w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, thread_of, desired_state, state, state_changed_at, provider, created_at)
      values (${Bun.randomUUIDv7()}, ${A()}, ${name}, ${ctx.members.A.editor.userId}, ${kind}, ${threadOf}, 'running', 'running', ${new Date(w.clock.now - 121_000)}, 'fake', ${new Date(w.clock.now)})`
    await make('Strict', { mode: 'safe' })
    await add('thread', 'thread', at)
    await add('code_index', 'index')
    expect((await list()).older).toMatchObject({ count: 1, first: [{ id: at }] })
    for (const name of ['f', 'E', 'd', 'C', 'b', 'A']) await add('interactive', name)
    const { older } = await list()
    expect([older?.count, older?.first.map(({ name }) => name)]).toEqual([7, ['A', 'b', 'C', 'd', 'E']])
  })

  test('another organisation hears nothing of it, and with the switch off nobody does', async () => {
    const at = await workspace()
    await runner(at)
    wait()
    expect((await app.call(ctx.members.B.owner, 'GET', `/api/v1/orgs/${B()}/rule-sets`)).body.older).toEqual({ count: 0, first: [] })
    await turn(false)
    try {
      expect((await view(at)).isOlder).toBeUndefined()
    } finally {
      await turn(true)
    }
    expect((await view(at)).isOlder).toBe(true)
  })

  test('one that holds the sets and does not look at messages is older too, where the organisation can have rules for messages', async () => {
    const at = await workspace()
    const one = await runner(at)
    await one.ask('POST', 'rules/held', { version: (await one.version()) as string })
    wait()
    expect((await view(at)).isOlder).toBeUndefined()
    await turn(true, MESSAGE_RULES_FLAG)
    expect((await view(at)).isOlder).toBe(true)
    await one.ask('POST', 'rules/held', { version: (await one.version()) as string, messages: true })
    expect((await view(at)).isOlder).toBeUndefined()
  })
})
