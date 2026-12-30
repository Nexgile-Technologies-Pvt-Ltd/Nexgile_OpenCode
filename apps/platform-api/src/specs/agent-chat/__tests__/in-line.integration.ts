/** TIM-4: questions that find all workspaces busy (../in-line.ts), against PostgreSQL and the real services of the runners. Run by `bun run test:platform agent-chat/__tests__/in-line`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { askWorld, type AskWorld } from '../../../modules/runners/line/__tests__/ask-world.ts'
import { lineWorld, type LineWorld, type Server } from '../../../modules/runners/line/__tests__/line-world.ts'
import { LINE_ADVANCE_JOB } from '../../../modules/runners/line/store.ts'

import { AGENT_CHAT_WATCHDOG_JOB, cancelTurn } from '../service.ts'
import { AGENT_CHAT_LINE_JOB } from '../in-line.ts'

setDefaultTimeout(40_000)

let l: LineWorld
let ask: AskWorld
let server: Server
let acme: { orgId: string; owner: Person }
let ben: Person
const projects: string[] = []

beforeAll(async () => {
  l = await lineWorld()
  acme = await l.org('Asking')
  ask = await askWorld(l, acme)
  ben = await l.w.signIn(uniqueEmail('ben'))
  await addMember(l.w, acme.orgId, ben, 'admin')
  for (const name of ['Shop', 'Stock', 'Billing']) projects.push(await l.project(acme, name))
  server = l.server({ registry: ask.registry, runners: ask.runners, passMs: 200 })
}, 60_000)
afterAll(async () => {
  await ask?.close()
  await l?.close()
})
beforeEach(async () => {
  for (const t of ask.turns.splice(0)) await t.answers().catch(() => undefined)
  await l.w.t.admin`update spec_agent_chat_messages set status = 'failed', finished_at = now() where status = 'streaming'`
  await l.w.t.admin`delete from workspace_line`
  await l.w.t.admin`delete from jobs`
  await l.w.t.admin`update runner_instances set stopped_at = now(), stop_reason = 'test' where stopped_at is null`
  await l.w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped', last_active_at = null, provider_ref = null where desired_state <> 'deleted'`
  l.provider.runners.clear()
  l.provider.most = 0
  l.limits.maxRunning = 1
  l.flag.on = true
  l.w.clock.now = Date.now()
  ask.script.atOnce = true
})

const wait = async (id: string) => (await ask.message(id)).codeRead?.wait
const inLine = async () => ((await l.w.t.admin`select subject, state, end_reason as reason from workspace_line order by asked_at, id`) as Array<{ subject: string; state: string; reason: string | null }>).map((r) => `${r.state}${r.reason ? `:${r.reason}` : ''}`)
const until = async (what: string, ok: () => Promise<boolean> | boolean) => {
  await server.run(ok, 15_000).catch((err: Error) => {
    throw new Error(`${what}: ${err.message}`)
  })
}
/** A question that has the only workspace, and does not end by itself. */
async function busy(project = projects[0]!) {
  ask.script.atOnce = false
  const q = await ask.ask(acme.owner, project, 'How long does the export take?')
  await until('the first question reaches its runner', () => ask.turns.some((t) => t.req.messageId === q.messageId))
  return { ...q, turn: ask.turns.find((t) => t.req.messageId === q.messageId)! }
}

describe('a question while all workspaces are busy', () => {
  test('waits, says so, and is answered by itself; nobody asks twice', async () => {
    const first = await busy()
    const second = await ask.ask(ben, projects[1]!, 'Where is the limit of a refund?')
    const third = await ask.ask(acme.owner, projects[2]!, 'Who may close a bill?')
    await until('both wait', async () => (await wait(second.messageId))?.state === 'getting' && (await wait(third.messageId))?.state === 'getting')
    expect(await wait(second.messageId)).toMatchObject({ state: 'getting', for: 'line' })
    expect(await ask.message(second.messageId)).toMatchObject({ status: 'streaming', errorCode: null })
    expect(ask.turns).toHaveLength(1)
    ask.script.atOnce = true
    await first.turn.answers('Two minutes.')
    await until('all are answered', async () => (await ask.message(third.messageId)).status !== 'streaming')
    expect([await ask.ended(first.messageId), await ask.ended(second.messageId), await ask.ended(third.messageId)]).toEqual(['done', 'done', 'done'])
    expect(ask.turns.map((t) => t.req.messageId)).toEqual([first.messageId, second.messageId, third.messageId])
    expect(l.provider.most).toBe(1)
    expect(await inLine()).toEqual(['ended:done', 'ended:done', 'ended:done'])
    // only that it waited and until when stays, because the time of its answer counts from there
    expect((await ask.message(second.messageId)).codeRead).toEqual({ main: 0, onDemand: 0, opened: [], wait: { state: 'over', at: expect.any(String), for: 'line' } })
  })

  test('a second question to a project that works needs no place', async () => {
    await busy()
    const same = await ask.ask(ben, projects[0]!, 'And the import?')
    await until('it reaches the runner beside the first', () => ask.turns.length === 2)
    expect((await wait(same.messageId))?.for).toBeUndefined()
    expect(l.provider.most).toBe(1)
  })

  test('two messages of one chat: the second waits for the answer, not in line', async () => {
    const first = await busy()
    const one = await ask.ask(ben, projects[1]!, 'One')
    await until('it waits', async () => (await wait(one.messageId))?.state === 'getting')
    const sent = await l.w.app().call(ben, 'POST', `/api/v1/orgs/${acme.orgId}/agent-chats/${one.chatId}/messages`, { text: 'Two', delivery: 'queue' })
    expect(sent.status).toBe(202)
    expect(await inLine()).toEqual(['started', 'waiting'])
    ask.script.atOnce = true
    await first.turn.answers()
    await until('both are answered', () => ask.turns.length === 3)
    expect(ask.turns[2]!.req.chatId).toBe(one.chatId)
  })

  test('stopped while it waits, it leaves the line, reaches no runner, and the next one goes on', async () => {
    const first = await busy()
    const second = await ask.ask(ben, projects[1]!, 'Never mind')
    await until('it waits', async () => (await wait(second.messageId))?.state === 'getting')
    const third = await ask.ask(acme.owner, projects[2]!, 'Who may close a bill?')
    await until('the third waits', async () => (await wait(third.messageId))?.state === 'getting')
    await cancelTurn(ask.env, acme.orgId, { userId: ben.userId }, second.chatId)
    expect((await ask.message(second.messageId)).status).toBe('canceled')
    ask.script.atOnce = true
    await first.turn.answers()
    await until('the third is answered', async () => (await ask.message(third.messageId)).status === 'done')
    expect(ask.turns.map((t) => t.req.messageId)).toEqual([first.messageId, third.messageId])
  })

  test('its chat is deleted, or its person leaves the organisation: nothing is asked of the agent', async () => {
    const first = await busy()
    const cleo = await l.w.signIn(uniqueEmail('cleo'))
    await addMember(l.w, acme.orgId, cleo, 'admin')
    const left = await ask.ask(cleo, projects[1]!, 'I leave')
    const deleted = await ask.ask(ben, projects[2]!, 'Delete me')
    await until('both wait', async () => (await wait(left.messageId))?.state === 'getting' && (await wait(deleted.messageId))?.state === 'getting')
    const gone = await l.w.app().call(ben, 'DELETE', `/api/v1/orgs/${acme.orgId}/agent-chats/${deleted.chatId}`)
    expect(gone.status).toBeLessThan(300)
    await l.w.t.admin`delete from spec_project_members where org_id = ${acme.orgId} and user_id = ${cleo.userId}`
    await l.w.t.admin`delete from memberships where org_id = ${acme.orgId} and user_id = ${cleo.userId}`
    await first.turn.answers()
    await until('nobody waits any more', async () => !(await inLine()).some((s) => s === 'waiting' || s === 'started'))
    expect((await ask.message(left.messageId)).status).toBe('failed')
    expect(ask.turns).toHaveLength(1)
  })

  test('its project is deleted: it ends without the agent, and the next one goes on', async () => {
    const first = await busy()
    const gone = await l.project(acme, 'Gone')
    const inIt = await ask.ask(acme.owner, gone, 'Anybody?')
    await until('it waits', async () => (await wait(inIt.messageId))?.state === 'getting')
    const next = await ask.ask(acme.owner, projects[1]!, 'And here?')
    await until('the next one waits', async () => (await wait(next.messageId))?.state === 'getting')
    expect((await l.w.app().call(acme.owner, 'DELETE', `/api/v1/orgs/${acme.orgId}/spec-projects/${gone}`)).status).toBe(202)
    ask.script.atOnce = true
    await first.turn.answers()
    await until('the next one is answered', async () => (await ask.message(next.messageId)).status === 'done')
    expect((await ask.message(inIt.messageId)).status).toBe('canceled')
    expect(ask.turns).toHaveLength(2)
    expect((await inLine()).every((s) => s.startsWith('ended'))).toBe(true)
  })

  test('the wait does not count as time of the answer: the watchdog leaves it alone, and begins to count when it has its place', async () => {
    const first = await busy()
    const second = await ask.ask(ben, projects[1]!, 'Slow')
    await until('it waits', async () => (await wait(second.messageId))?.state === 'getting')
    l.w.clock.now += 3 * 3_600_000
    await l.w.t.admin`update jobs set run_at = now() where kind = ${AGENT_CHAT_WATCHDOG_JOB} and payload->>'messageId' = ${second.messageId}`
    await until('the watchdog looked', async () => ((await l.w.t.admin`select count(*)::int as n from jobs where kind = ${AGENT_CHAT_WATCHDOG_JOB} and status = 'done' and payload->>'messageId' = ${second.messageId}`)[0] as { n: number }).n === 1)
    expect((await ask.message(second.messageId)).status).toBe('streaming')
    ask.script.atOnce = true
    await first.turn.answers()
    await until('it is answered', async () => (await ask.message(second.messageId)).status === 'done')
  })

  test('the agent is turned off for the workspace while it waits: the answer ends with a reason, not with a place', async () => {
    const first = await busy()
    const second = await ask.ask(ben, projects[1]!, 'Too late')
    await until('it waits', async () => (await wait(second.messageId))?.state === 'getting')
    await l.w.t.admin`update workspaces set suspended_at = now(), suspended_reason = 'abuse', suspended_by = 'operator' where spec_project_id = ${projects[1]!}`
    await first.turn.answers()
    await until('it ends', async () => (await ask.message(second.messageId)).status !== 'streaming')
    expect(await ask.message(second.messageId)).toMatchObject({ status: 'failed', errorCode: 'runner_unavailable' })
    await l.w.t.admin`update workspaces set suspended_at = null, suspended_reason = null, suspended_by = null`
    expect((await inLine()).filter((s) => !s.startsWith('ended'))).toEqual([])
  })

  test('the job that goes on with it runs twice: the agent is asked once', async () => {
    const first = await busy()
    const second = await ask.ask(ben, projects[1]!, 'Once')
    await until('it waits', async () => (await wait(second.messageId))?.state === 'getting')
    ask.script.atOnce = false
    await first.turn.answers()
    await until('it reaches the runner', () => ask.turns.length === 2)
    await l.w.t.admin`insert into jobs (id, org_id, kind, payload, run_at, max_attempts) select gen_random_uuid(), org_id, kind, payload, now(), 3 from jobs where kind = ${AGENT_CHAT_LINE_JOB} limit 1`
    await until('the second job ran', async () => ((await l.w.t.admin`select count(*)::int as n from jobs where kind = ${AGENT_CHAT_LINE_JOB} and status <> 'done'`)[0] as { n: number }).n === 0)
    expect(ask.turns).toHaveLength(2)
    await ask.turns[1]!.answers()
    expect(await ask.ended(second.messageId)).toBe('done')
  })

  test('with the switch off it fails at once, as before', async () => {
    await busy()
    l.flag.on = false
    l.w.clock.now += 1_000
    const second = await ask.ask(ben, projects[1]!, 'No line')
    expect(await ask.ended(second.messageId)).toBe('failed')
    expect((await ask.message(second.messageId)).errorCode).toBe('running_limit')
    expect(await l.w.t.admin`select 1 from jobs where kind = ${LINE_ADVANCE_JOB} and status = 'queued'`).toHaveLength(0)
  })
})
