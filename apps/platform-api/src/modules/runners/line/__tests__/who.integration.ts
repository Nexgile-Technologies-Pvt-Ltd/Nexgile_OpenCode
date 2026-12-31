/** TIM-4: who is busy, asking them, and other words for a question that waits, by the routes. Run by `bun run test:platform line/__tests__/who`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { WORKSPACE_LINE_LIMITS, WorkspaceLine, type BusyWorkspace } from '@nexgile/platform-client'
import { guestRows } from '../../../../../test/helpers/guests.ts'
import { addMember, uniqueEmail, type Person, type WorldApp } from '../../../../../test/helpers/two-orgs.ts'
import type { ExportPartContext } from '../../../../privacy/index.ts'
import { FlagService, staticFlagSource } from '../../../../flags/flags.ts'
import { cancelTurn } from '../../../../specs/agent-chat/service.ts'
import { workspaceLinePart } from '../privacy.ts'
import { askWorld, type AskWorld } from './ask-world.ts'
import { lineWorld, type LineWorld, type Server } from './line-world.ts'

setDefaultTimeout(40_000)

let l: LineWorld
let ask: AskWorld
let server: Server
let app: WorldApp
let off: WorldApp
let acme: { orgId: string; owner: Person }
let globex: { orgId: string; owner: Person }
/** Ben, an Admin; Eve, an Editor and Vic, a Viewer, who are in no project; Gus, the guest of the first project. */
let ben: Person
let eve: Person
let vic: Person
let gus: Person
const projects: string[] = []

beforeAll(async () => {
  l = await lineWorld()
  ;[acme, globex] = [await l.org('Asking'), await l.org('Globex')]
  ask = await askWorld(l, acme)
  ;[ben, eve, vic, gus] = [await l.w.signIn(uniqueEmail('ben')), await l.w.signIn(uniqueEmail('eve')), await l.w.signIn(uniqueEmail('vic')), await l.w.signIn(`gus-${crypto.randomUUID().slice(0, 8)}@client.test`)]
  for (const [who, role] of [[ben, 'admin'], [eve, 'editor'], [vic, 'viewer']] as const) await addMember(l.w, acme.orgId, who, role)
  for (const name of ['Shop', 'Stock', 'Billing <b>"ä 🚲"</b>']) projects.push(await l.project(acme, name))
  await guestRows(l.w.t.admin, { orgId: acme.orgId, projectId: projects[0]!, by: acme.owner.userId, userId: gus.userId, email: gus.email, role: 'editor', now: l.w.clock.now })
  await l.w.t.admin`insert into org_guest_settings (org_id, ai_enabled, ai_answers, updated_at) values (${acme.orgId}, true, 100, now())`
  const withFlag = async (enabled: boolean) => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.full_depth', { enabled, percent: 100 }]])), logger: l.w.deps.logger })
    await flags.start()
    return l.w.app({ deps: { runners: ask.runners, flags } })
  }
  ;[app, off] = [await withFlag(true), await withFlag(false)]
  server = l.server({ registry: ask.registry, runners: ask.runners, passMs: 200 })
}, 60_000)
afterAll(async () => {
  await ask?.close()
  await l?.close()
})
beforeEach(async () => {
  for (const t of ask.turns.splice(0)) await t.answers().catch(() => undefined)
  await l.w.t.admin`update spec_agent_chat_messages set status = 'failed', finished_at = now() where status = 'streaming'`
  for (const table of ['workspace_line', 'jobs', 'notifications', 'email_outbox', 'rate_limit_windows']) await l.w.t.admin.unsafe(`delete from ${table}`)
  await l.w.t.admin`update runner_instances set stopped_at = now(), stop_reason = 'test' where stopped_at is null`
  await l.w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped', last_active_at = null, provider_ref = null where desired_state <> 'deleted'`
  l.provider.runners.clear()
  l.limits.maxRunning = 1
  l.flag.on = true
  l.w.clock.now = Date.now()
  ask.script.atOnce = false
})

const path = (rest = '', orgId = acme.orgId) => `/api/v1/orgs/${orgId}/workspace-line${rest}`
const inProject = (id = projects[0]!, orgId = acme.orgId) => `/api/v1/orgs/${orgId}/spec-projects/${id}/workspace-line`
async function look(who: Person, at = path()) {
  const answer = await app.call(who, 'GET', at)
  if (answer.status !== 200) throw new Error(`answered ${answer.status} ${answer.text}`)
  return { text: answer.text, line: WorkspaceLine.parse(answer.body) }
}
const until = (what: string, ok: () => Promise<boolean> | boolean) => server.run(ok, 15_000).catch((err: Error) => { throw new Error(`${what}: ${err.message}`) })
const waits = async (id: string) => (await ask.message(id)).codeRead?.wait?.for === 'line'
/** The owner's question has the only workspace, and does not end by itself. */
async function busy(who = acme.owner, project = projects[0]!) {
  const q = await ask.ask(who, project, 'How long does the export take?')
  await until('the first question reaches its runner', () => ask.turns.some((t) => t.req.messageId === q.messageId))
  return { ...q, turn: ask.turns.find((t) => t.req.messageId === q.messageId)! }
}
async function waiting(who: Person, project: string, text: string, chatId?: string) {
  l.w.clock.now += 1_000
  const q = await ask.ask(who, project, text, chatId)
  await until('it waits', () => waits(q.messageId))
  const [row] = (await l.w.t.admin`select id, text from spec_agent_chat_messages where chat_id = ${q.chatId} and role = 'person' order by created_at desc limit 1`) as Array<{ id: string; text: string }>
  return { ...q, questionId: row!.id }
}
const only = (line: WorkspaceLine): BusyWorkspace => {
  expect(line.busy).toHaveLength(1)
  return line.busy![0]!
}

describe('who is busy', () => {
  test('nothing runs and nobody waits', async () => {
    expect((await look(eve)).line).toEqual({ running: 0, max: 1, waiting: 0, mine: [], mineMore: 0, busy: [], busyMore: 0 })
  })

  test('one own answer, two that wait: each person finds their place, and what to stop', async () => {
    const first = await busy()
    const second = await waiting(ben, projects[1]!, 'Where is the limit of a refund?')
    const third = await waiting(acme.owner, projects[2]!, 'Who may close a bill?')
    const mine = (await look(acme.owner)).line
    expect(mine).toMatchObject({ running: 1, max: 1, waiting: 2, mineMore: 0, busyMore: 0 })
    expect(mine.mine).toMatchObject([
      { kind: 'chat', place: 2, reason: 'plan', project: { id: projects[2], name: 'Billing <b>"ä 🚲"</b>' }, title: 'Who may close a bill?', work: { type: 'chat', projectId: projects[2], chatId: third.chatId, messageId: third.messageId } },
    ])
    expect(mine.mine[0]!.aboutSeconds).toBeGreaterThan(0)
    // the project's home says that it waits, not that it is answered now
    const home = await app.call(acme.owner, 'GET', `/api/v1/orgs/${acme.orgId}/spec-projects/${projects[2]!}/agents-at-work`)
    expect(home.body).toMatchObject({ active: 1, items: [{ kind: 'chat_answer', messageId: third.messageId, state: 'waits', inLine: true }], missing: [] })
    expect(only(mine)).toMatchObject({
      of: 'agent', state: 'works', name: null, owner: null, project: { id: projects[0], name: 'Shop' }, mine: true, canAsk: false,
      work: [{ kind: 'chat', mine: true, person: { userId: acme.owner.userId }, title: 'How long does the export take?', work: { type: 'chat', chatId: first.chatId, messageId: first.messageId } }],
    })
    // Ben may open the project, and learns that somebody asks there; whose chat it is and what it is about stays with its person
    const bens = await look(ben)
    expect(bens.line.mine).toMatchObject([{ place: 1, work: { chatId: second.chatId } }])
    expect(only(bens.line)).toMatchObject({ project: { name: 'Shop' }, mine: false, canAsk: true, work: [{ kind: 'chat', mine: false, person: null, title: null, work: null }] })
    for (const secret of ['How long does', first.chatId, first.messageId, acme.owner.userId, third.chatId, 'Who may close']) expect(bens.text).not.toContain(secret)
  })

  test('the names only of projects that somebody may open, and a guest sees only what is theirs', async () => {
    const first = await busy()
    await waiting(ben, projects[1]!, 'Where is the limit of a refund?')
    for (const who of [eve, vic]) {
      const seen = await look(who)
      expect(seen.line).toMatchObject({ running: 1, max: 1, waiting: 1, mine: [] })
      expect(only(seen.line)).toMatchObject({ project: null, name: null, owner: null, mine: false, canAsk: false, work: [{ kind: 'chat', person: null, project: null, title: null, work: null }] })
      for (const secret of ['Shop', 'Stock', projects[0]!, projects[1]!, first.chatId, acme.owner.userId]) expect(seen.text).not.toContain(secret)
    }
    // the organisation's route is not there for a guest, their project's is, and it says nothing of who is busy
    expect((await app.call(gus, 'GET', path())).status).toBe(404)
    expect((await app.call(gus, 'GET', inProject(projects[1]!))).status).toBe(404)
    const guest = await look(gus, inProject())
    expect(guest.line).toEqual({ running: 1, max: 1, waiting: 1, mine: [], mineMore: 0, busy: null, busyMore: 0 })
    // the same answer for a member on both routes
    expect((await look(ben, inProject())).line).toEqual((await look(ben)).line)
    expect((await app.call(eve, 'GET', inProject())).status).toBe(404)
  })

  test("a guest's own question: their place, other words, and out of the line at once", async () => {
    await busy(acme.owner, projects[1]!)
    const own = await waiting(gus, projects[0]!, 'Is the form ready?')
    const seen = (await look(gus, inProject())).line
    expect(seen.mine).toMatchObject([{ kind: 'chat', place: 1, project: { name: 'Shop' }, title: 'Is the form ready?', work: { chatId: own.chatId } }])
    const changed = await app.call(gus, 'PATCH', `/api/v1/orgs/${acme.orgId}/agent-chats/${own.chatId}/messages/${own.questionId}`, { text: 'Is the form for refunds ready?', was: 'Is the form ready?' })
    expect([changed.status, changed.body.message?.text]).toEqual([200, 'Is the form for refunds ready?'])
    // in a transaction of the guest, to whom the database shows nothing of the line but this
    const rows = async (who: Person) => (await l.w.t.db.withOrg(acme.orgId, (tx) => tx.named('test.line')<{ id: string }>`select id from workspace_line`, { userId: who.userId, name: 'test' })).length
    expect([await rows(gus), await rows(acme.owner)]).toEqual([1, 2])
    await cancelTurn(ask.env, acme.orgId, { userId: gus.userId }, own.chatId)
    expect((await look(gus, inProject())).line).toMatchObject({ waiting: 0, mine: [] })
  })

  test('another organisation: 404 for its line, and nothing of it in the own one', async () => {
    const first = await busy()
    const [ws] = (await l.w.t.admin`select workspace_id as id from workspace_line where subject = ${`chat:${first.messageId}`}`) as Array<{ id: string }>
    for (const [method, at] of [['GET', path()], ['GET', inProject()], ['POST', path(`/workspaces/${ws!.id}/ask`)]] as const) {
      const answer = await app.call(globex.owner, method, at, method === 'POST' ? {} : undefined)
      expect([method, answer.status, answer.body.error.code]).toEqual([method, 404, 'not_found'])
    }
    expect((await look(globex.owner, path('', globex.orgId))).line).toMatchObject({ running: 0, waiting: 0, busy: [] })
    expect((await app.call(globex.owner, 'GET', inProject(projects[0]!, globex.orgId))).status).toBe(404)
    expect((await app.call(globex.owner, 'POST', path(`/workspaces/${ws!.id}/ask`, globex.orgId), {})).status).toBe(404)
  })

  test("a workspace that rests says so, and one in Cowork has a name for those who may open it", async () => {
    l.limits.maxRunning = 3
    const first = await busy()
    await first.turn.answers()
    await until('the work is over', async () => (await look(ben)).line.busy?.[0]?.state === 'rests')
    expect(only((await look(ben)).line)).toMatchObject({ state: 'rests', work: [], canAsk: false, project: { name: 'Shop' } })
    const box = Bun.randomUUIDv7()
    await l.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) values (${box}, ${acme.orgId}, 'Eve''s box', ${eve.userId}, 'interactive', 'running', 'running', 'fake')`
    await l.w.t.admin`insert into workspace_access (org_id, workspace_id, user_id, role, added_by) values (${acme.orgId}, ${box}, ${eve.userId}, 'owner', ${eve.userId})`
    const of = async (who: Person) => (await look(who)).line.busy!.find((w) => w.workspaceId === box)
    expect(await of(eve)).toMatchObject({ of: 'person', state: 'works', name: "Eve's box", owner: { userId: eve.userId }, mine: true, work: [] })
    expect(await of(ben)).toMatchObject({ name: "Eve's box", owner: { userId: eve.userId }, mine: false })
    expect(await of(vic)).toMatchObject({ name: null, owner: null, mine: false })
    // The machine of one of its threads (MCH-1) is named by the same rule, and by whose workspace it is in, never by its thread
    const machine = Bun.randomUUIDv7()
    await l.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, thread_of, desired_state, state, provider) values (${machine}, ${acme.orgId}, 'a machine', ${eve.userId}, 'thread', ${box}, 'running', 'running', 'fake')`
    await l.w.t.admin`insert into thread_machines (workspace_id, org_id, parent_id, thread_id, started_by, created_at) values (${machine}, ${acme.orgId}, ${box}, 'secret-thread', ${eve.userId}, now())`
    const thread = async (who: Person) => (await look(who)).line.busy!.find((w) => w.workspaceId === machine)
    expect(await thread(eve)).toMatchObject({ of: 'thread', name: "Eve's box", threadOf: box, owner: { userId: eve.userId }, mine: true, work: [] })
    expect(await thread(ben)).toMatchObject({ of: 'thread', name: "Eve's box", mine: false })
    expect(await thread(vic)).toMatchObject({ of: 'thread', name: null, owner: null, mine: false })
    expect((await thread(vic))!.threadOf).toBeUndefined()
    for (const who of [eve, ben, vic]) expect((await look(who)).text).not.toContain('secret-thread')
    await l.w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted', deleted_at = now() where id in ${l.w.t.admin([box, machine])}`
  })

  test('with the switch off the routes are closed, and somebody without a session gets nothing', async () => {
    for (const [method, at] of [['GET', path()], ['GET', inProject()], ['POST', path(`/workspaces/${Bun.randomUUIDv7()}/ask`)]] as const) {
      const answer = await off.call(acme.owner, method, at, method === 'POST' ? {} : undefined)
      expect([method, answer.status, answer.body.error.code, answer.body.error.details]).toEqual([method, 403, 'feature_disabled', { flag: 'specs.full_depth' }])
      expect((await app.call(null as never, method, at, method === 'POST' ? {} : undefined)).status).toBe(401)
    }
  })

  test("the personal export has the person's own requests, without a word of them", async () => {
    await busy()
    await waiting(ben, projects[1]!, 'Where is the limit of a refund?')
    const files: Record<string, unknown> = {}
    const counts: Record<string, number> = {}
    const ctx = (who: Person) => ({ userId: who.userId, db: l.w.t.db, archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value) }, count: (name: string, n: number) => void (counts[name] = n) }) as unknown as ExportPartContext
    await workspaceLinePart(ctx(ben))
    expect(files['workspace-requests.json']).toEqual([{ orgId: acme.orgId, projectId: projects[1], kind: 'chat', state: 'waiting', askedAt: expect.stringMatching(/^20.*Z$/), startedAt: null, endedAt: null }])
    expect([counts, JSON.stringify(files)]).toEqual([{ workspace_line: 1 }, expect.not.stringContaining('refund')])
    await workspaceLinePart(ctx(globex.owner))
    expect(files['workspace-requests.json']).toEqual([])
  })

  test('1,000 that wait: the answer is short and quick', async () => {
    const first = await busy()
    const [at] = (await l.w.t.admin`select workspace_id as ws, project_id as project from workspace_line where subject = ${`chat:${first.messageId}`}`) as Array<{ ws: string; project: string }>
    const other = await l.agentWorkspace(acme, projects[1]!)
    await l.w.t.admin`
      insert into workspace_line (id, org_id, workspace_id, project_id, kind, rank, subject, user_id, start_reason, actor_type, state, blocked_by, asked_at, seen_at)
      select gen_random_uuid(), ${acme.orgId}, ${other}, ${projects[1]!}, 'chat', 1, 'chat:' || gen_random_uuid(), case when i % 2 = 0 then ${ben.userId}::uuid else ${acme.owner.userId}::uuid end, 'platform_call', 'system', 'waiting', 'plan',
        now() + i * interval '1 millisecond', now() + interval '1 hour' from generate_series(1, 1000) i`
    const began = performance.now()
    const { line } = await look(ben)
    expect(performance.now() - began).toBeLessThan(1_500)
    expect(line).toMatchObject({ waiting: 1_000, mineMore: 500 - WORKSPACE_LINE_LIMITS.mine })
    expect(line.mine).toHaveLength(WORKSPACE_LINE_LIMITS.mine)
    expect(line.mine.map((m) => m.place)).toEqual([...line.mine.map((m) => m.place)].sort((a, b) => a - b))
    // no message has these ids: a request whose work is gone has no title and nothing to stop
    expect(line.mine[0]).toMatchObject({ title: null, work: null, project: { name: 'Stock' } })
    expect(at!.project).toBe(projects[0]!)
  })
})

describe('asking the people of a busy workspace', () => {
  const told = async () => (await l.w.t.admin`select user_id as who, actor_id as "by", payload from notifications where type = 'workspace.asked_for' order by created_at`) as Array<{ who: string; by: string; payload: unknown }>

  test('they are told who waits, once in an hour, and not by email', async () => {
    await busy()
    await waiting(ben, projects[1]!, 'Where is the limit of a refund?')
    const ws = only((await look(ben)).line)
    const answer = await app.call(ben, 'POST', path(`/workspaces/${ws.workspaceId}/ask`), {})
    expect([answer.status, answer.body]).toEqual([202, { people: 1 }])
    const [ben2] = (await l.w.t.admin`select display_name as name from users where id = ${ben.userId}`) as Array<{ name: string }>
    expect(await told()).toEqual([{ who: acme.owner.userId, by: ben.userId, payload: { name: 'Shop', work: 'chat', byName: ben2!.name } }])
    expect((await l.w.t.admin`select 1 from email_outbox where template = 'workspace.asked_for'`).length).toBe(0)
    const again = await app.call(ben, 'POST', path(`/workspaces/${ws.workspaceId}/ask`), {})
    expect([again.status, again.body.error.code]).toEqual([429, 'rate_limited'])
    expect(await told()).toHaveLength(1)
  })

  test('only somebody who waits may ask, only others are asked, and only about a workspace that is busy', async () => {
    await busy()
    const { workspaceId } = only((await look(acme.owner)).line)
    const post = async (who: Person, id = workspaceId, body: unknown = {}) => {
      const a = await app.call(who, 'POST', path(`/workspaces/${id}/ask`), body)
      return [a.status, a.body.error?.details?.reason ?? a.body.error?.code]
    }
    for (const who of [ben, eve, vic]) expect(await post(who)).toEqual([409, 'not_in_line'])
    expect(await post(gus)).toEqual([404, 'not_found'])
    await waiting(acme.owner, projects[2]!, 'Who may close a bill?')
    expect(await post(acme.owner)).toEqual([409, 'nobody_to_ask'])
    expect(await post(acme.owner, Bun.randomUUIDv7())).toEqual([404, 'not_found'])
    expect((await post(acme.owner, 'x'))[0]).toBe(400)
    expect((await post(acme.owner, workspaceId, { to: 'everybody' }))[0]).toBe(400)
    expect(await told()).toEqual([])
  })
})

describe('other words for a question that waits', () => {
  const change = (who: Person, q: { chatId: string; questionId: string }, body: unknown) => app.call(who, 'PATCH', `/api/v1/orgs/${acme.orgId}/agent-chats/${q.chatId}/messages/${q.questionId}`, body)
  const text = async (id: string) => ((await l.w.t.admin`select text from spec_agent_chat_messages where id = ${id}`)[0] as { text: string }).text

  test('it keeps its place, and the agent gets the new words', async () => {
    const first = await busy()
    const q = await waiting(ben, projects[1]!, 'Where is the limit?')
    const after = await waiting(acme.owner, projects[2]!, 'Who may close a bill?')
    const answer = await change(ben, q, { text: 'Where is the limit of a **refund**?\r\nAnd who sets it?', was: 'Where is the limit?' })
    expect(answer.status).toBe(200)
    expect(answer.body.message).toMatchObject({ id: q.questionId, role: 'person', text: 'Where is the limit of a **refund**?\nAnd who sets it?' })
    expect((await look(ben)).line.mine).toMatchObject([{ place: 1 }])
    // another page that shows the chat hears of it
    expect((await ask.message(q.messageId)).codeRead?.wait?.changed).toBeString()
    ask.script.atOnce = true
    await first.turn.answers()
    await until('all are answered', async () => (await ask.message(after.messageId)).status === 'done')
    expect(ask.turns.map((t) => t.req.messageId)).toEqual([first.messageId, q.messageId, after.messageId])
    expect(JSON.stringify(ask.turns[1]!.req)).toContain('And who sets it?')
    // the time of its answer counts from when it began, and is told as long as the answer is there
    const { codeRead } = await ask.message(q.messageId)
    expect(codeRead?.wait).toEqual({ state: 'over', at: expect.any(String), for: 'line' })
    expect(Date.parse(codeRead!.wait!.at)).toBeLessThanOrEqual(l.w.clock.now)
    expect((await ask.message(first.messageId)).codeRead?.wait).toBeUndefined()
    // it has begun: too late
    const late = await change(ben, q, { text: 'Never mind', was: await text(q.questionId) })
    expect([late.status, late.body.error.code]).toEqual([409, 'not_queued'])
  })

  test('two pages at the same moment: the second is told, and nothing is overwritten', async () => {
    await busy()
    const q = await waiting(ben, projects[1]!, 'Where is the limit?')
    const both = await Promise.all(['One', 'Two'].map((t) => change(ben, q, { text: t, was: 'Where is the limit?' })))
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    const lost = both.find((a) => a.status === 409)!
    expect([lost.body.error.code, lost.body.error.details]).toEqual(['conflict', { reason: 'changed' }])
    expect(await text(q.questionId)).toBe(both[0]!.status === 200 ? 'One' : 'Two')
  })

  test('a question that an earlier part of its answer worked on stays as it is', async () => {
    await busy()
    const q = await waiting(ben, projects[1]!, 'Write down every rule of a refund')
    await l.w.t.admin`update workspace_line set resume = jsonb_set(resume, '{payload,turn,work}', '{"part": 2}'::jsonb) where subject = ${`chat:${q.messageId}`}`
    const answer = await change(ben, q, { text: 'Never mind', was: 'Write down every rule of a refund' })
    expect([answer.status, answer.body.error?.code]).toEqual([409, 'not_queued'])
    expect(await text(q.questionId)).toBe('Write down every rule of a refund')
  })

  test('nobody else changes it, and nothing but a question that waits is changed', async () => {
    const first = await busy()
    const q = await waiting(ben, projects[1]!, 'Where is the limit?')
    const words = { text: 'Mine now', was: 'Where is the limit?' }
    for (const who of [acme.owner, eve, vic, gus, globex.owner]) expect((await change(who, q, words)).status).toBe(404)
    // the answer itself, a message of another chat, one that is not there, and a question that is answered now
    expect((await change(ben, { ...q, questionId: q.messageId }, words)).status).toBe(404)
    expect((await change(ben, { ...q, questionId: Bun.randomUUIDv7() }, words)).status).toBe(404)
    const [asked] = (await l.w.t.admin`select id from spec_agent_chat_messages where chat_id = ${first.chatId} and role = 'person'`) as Array<{ id: string }>
    const now = await change(acme.owner, { chatId: first.chatId, questionId: asked!.id }, { text: 'Other', was: 'How long does the export take?' })
    expect([now.status, now.body.error.code]).toEqual([409, 'not_queued'])
    for (const body of [{}, { text: 'No was' }, { text: '  ', was: 'x' }, { text: 1, was: 'x' }, { ...words, more: true }, { text: 'x'.repeat(200_000), was: 'x' }]) expect([JSON.stringify(body).slice(0, 40), (await change(ben, q, body)).status]).toEqual([JSON.stringify(body).slice(0, 40), 400])
    expect((await change(ben, q, { text: 'x'.repeat(600_000), was: 'x' })).status).toBe(413)
    expect((await off.call(ben, 'PATCH', `/api/v1/orgs/${acme.orgId}/agent-chats/${q.chatId}/messages/${q.questionId}`, words)).status).toBe(403)
    expect(await text(q.questionId)).toBe('Where is the limit?')
  })
})
