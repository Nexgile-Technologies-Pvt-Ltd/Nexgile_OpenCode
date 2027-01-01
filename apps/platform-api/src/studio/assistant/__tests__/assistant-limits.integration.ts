/**
 * Studio's assistant on PostgreSQL (STU-3): who may use it, whose chat is whose, its limits of time, cost and number, and what happens when
 * the runner, the instance or the AI connection is not there. assistant.integration.ts has the conversation itself.
 * Run by `bun run test:platform assistant` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ORG_ROLES, STUDIO_ASSISTANT_LIMITS as L, STUDIO_ASSISTANT_ROUTES, StudioAssistant, StudioChatStart } from '@nexgile/platform-client'
import { addMember, uniqueEmail, type Person } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { changeFlag } from '../../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { forgetRunnerWorkspace } from '../../../specs/agent-jobs/runner-workspace.ts'
import { deleteStudioChatsOf, studioPersonalPart } from '../../privacy.ts'
import { purgeAssistantChats, registerStudioAssistantJobs } from '../jobs.ts'
import { assistantEnvOf } from '../routes.ts'
import { STUDIO_WATCHDOG_JOB } from '../service.ts'
import { assistantTurnsIdle, resetAssistantTurnsForTests, stopAssistantTurns } from '../turns.ts'
import { assistantWorld, edited, until, WORKFLOW, type AssistantWorld, type ToolSaid } from './assistant-world.ts'

setDefaultTimeout(60_000)

let world: AssistantWorld
let editor: Person
beforeAll(async () => {
  world = await assistantWorld('stu3limits')
  editor = world.c.members.A.editor
}, 120_000)
beforeEach(() => {
  world.w.clock.now += 61_000
  world.model = (turn) => turn.done('Understood.')
})
afterAll(() => world?.close(), 60_000)

const TITLE = edited(WORKFLOW, 'title: Read the letter', 'title: Read what the customer wrote')
const HOUR = 3_600_000
const code = (answer: { status: number; body: any }) => [answer.status, answer.body.error?.code]
const start = (who: Person, id: string, text = 'Hello') => world.call(who, 'POST', id, '/chats', { text })
/** An answer that goes on until somebody ends it. */
async function working(who: Person, id: string, chatId?: string) {
  world.model = (turn) => turn.say('One moment')
  const sent = await world.send(who, id, 'A long job.', chatId)
  await until('the answer to begin', () => world.messages(who, id, sent.chatId), (all) => all.at(-1)!.text === 'One moment')
  return sent
}

describe('who may use it', () => {
  test('Owners, Admins and Editors, each with chats of their own; nobody of another organisation', async () => {
    const id = await world.project()
    const { chatId } = await world.ask(editor, id, 'A better name.', async (turn) => {
      await turn.call('propose_package_change', { summary: 'A better name.', files: [TITLE] })
      turn.done()
    })
    // one that waits for a message of this editor
    const { id: documentId } = await world.give(editor, id, 'mine.txt', 'Returns are refused.')
    const CALLS: Record<keyof typeof STUDIO_ASSISTANT_ROUTES, [method: string, rest: string, body?: unknown]> = {
      'studio.assistant.get': ['GET', ''],
      'studio.assistant.start': ['POST', '/chats', { text: 'Hello' }],
      'studio.assistant.addDocument': ['POST', '/documents?name=rules.txt', 'Returns are refused.'],
      'studio.assistant.removeDocument': ['DELETE', `/documents/${documentId}`],
      'studio.assistant.chat': ['GET', `/chats/${chatId}`],
      'studio.assistant.send': ['POST', `/chats/${chatId}/messages`, { text: 'Hello' }],
      'studio.assistant.events': ['GET', `/chats/${chatId}/events`],
      'studio.assistant.stop': ['POST', `/chats/${chatId}/stop`],
      'studio.assistant.draft': ['GET', `/chats/${chatId}/draft`],
      'studio.assistant.accept': ['POST', `/chats/${chatId}/draft/accept`, { revision: 1 }],
      'studio.assistant.refuse': ['POST', `/chats/${chatId}/draft/refuse`, { revision: 1 }],
      'studio.assistant.delete': ['DELETE', `/chats/${chatId}`],
    }
    const OF_A_CHAT = Object.keys(CALLS).filter((route) => !['studio.assistant.get', 'studio.assistant.start', 'studio.assistant.addDocument'].includes(route))
    const ask = (who: Person, method: string, rest: string, body?: unknown) => (rest.startsWith('/documents?') ? world.upload(who, id, 'rules.txt', body as string) : world.call(who, method, id, rest, body))
    for (const role of ORG_ROLES) {
      const who = await world.w.signIn(uniqueEmail(`stu3-${role}`))
      await addMember(world.w, world.A, who, role)
      for (const [route, [method, rest, body]] of Object.entries(CALLS)) {
        const { status } = await ask(who, method, rest, body)
        const mayWrite = role === 'owner' || role === 'admin' || role === 'editor'
        // the chat of somebody else is not there, for an Owner either
        const expected = !mayWrite ? 403 : OF_A_CHAT.includes(route) ? 404 : route === 'studio.assistant.start' || route === 'studio.assistant.addDocument' ? 201 : 200
        expect([role, route, status]).toEqual([role, route, expected])
      }
    }
    for (const [method, rest, body] of Object.values(CALLS)) expect((await ask(world.c.members.B.owner, method, rest, body)).status).toBe(404)
    // nor is it there under another project
    const other = await world.project()
    expect((await world.call(editor, 'GET', other, `/chats/${chatId}`)).status).toBe(404)
    expect((await world.call(editor, 'GET', other, `/chats/${chatId}/events`)).status).toBe(404)
    await assistantTurnsIdle()
  })

  test('the tools stop for somebody who lost the right while the answer is written', async () => {
    const id = await world.project()
    const who = await world.w.signIn(uniqueEmail('stu3-demoted'))
    await addMember(world.w, world.A, who, 'editor')
    let said: ToolSaid | undefined
    world.model = async (turn) => {
      await world.w.t.admin`update memberships set role = 'viewer' where org_id = ${world.A} and user_id = ${who.userId}`
      said = await turn.call('propose_package_change', { summary: 'A better name.', files: [TITLE] })
      turn.done()
    }
    await start(who, id)
    await until('the call', () => said, (value) => value !== undefined)
    expect([said!.isError, said!.result.code]).toEqual([true, 'forbidden'])
    await assistantTurnsIdle()
  })
})

describe('the AI connection', () => {
  test('is asked for on the page and at the first message', async () => {
    const { B } = world.c.members
    const made = await world.app.call(B.owner, 'POST', `/api/v1/orgs/${world.c.orgB.id}/studio/projects`, { title: 'Of B' })
    const at = (rest = '') => world.url(made.body.id, rest, world.c.orgB.id)
    const page = StudioAssistant.parse((await world.app.call(B.owner, 'GET', at())).body)
    expect(page).toMatchObject({ readiness: { ready: false, canFix: true }, chats: [] })
    const refused = await world.app.call(B.owner, 'POST', at('/chats'), { text: 'Hello' })
    expect(code(refused)).toEqual([409, 'agent_not_ready'])
    expect(StudioAssistant.parse((await world.app.call(B.owner, 'GET', at())).body).chats).toEqual([])
    // an Editor cannot repair it, and with a connection the page says that it can work
    const mine = StudioAssistant.parse((await world.call(editor, 'GET', await world.project())).body)
    expect(mine.readiness).toMatchObject({ ready: true, canFix: false })
  })
})

describe('limits', () => {
  test('one answer at a time in a chat, and only a message that says something', async () => {
    const id = await world.project()
    const { chatId } = await working(editor, id)
    expect(code(await world.call(editor, 'POST', id, `/chats/${chatId}/messages`, { text: 'And?' }))).toEqual([409, 'turn_in_progress'])
    await world.call(editor, 'POST', id, `/chats/${chatId}/stop`)
    for (const body of [{ text: '  \n ' }, { text: 'x'.repeat(L.messageChars + 1) }, {}, { text: 'a', answers: { messageId: chatId, skipped: true } }]) expect((await world.call(editor, 'POST', id, `/chats/${chatId}/messages`, body)).status).toBe(400)
    expect(StudioChatStart.safeParse({ text: 'x', more: 1 }).success).toBe(false)
    // ten at once: one is taken. Its answer ends after the ten: on a slow machine it would be over before the last of them comes
    const { promise: tenAnswered, resolve: go } = Promise.withResolvers<void>()
    world.model = (turn) => tenAnswered.then(() => turn.done())
    const answers = await Promise.all(Array.from({ length: 10 }, () => world.call(editor, 'POST', id, `/chats/${chatId}/messages`, { text: 'Now' }))).finally(go)
    expect(answers.map(({ status }) => status).sort()).toEqual([201, ...Array.from({ length: 9 }, () => 409)])
    await assistantTurnsIdle()
  })

  test('the answers of a person in a day, and the cost of the organisation in a day', async () => {
    const id = await world.project()
    const { cfg, w } = world
    // not across midnight, when a new day begins
    if (24 * HOUR - (w.clock.now % (24 * HOUR)) < HOUR / 2) w.clock.now += HOUR / 2
    const who = await world.w.signIn(uniqueEmail('stu3-busy'))
    await addMember(world.w, world.A, who, 'editor')
    cfg.chatTurnsPerPersonPerDay = 2
    try {
      const { chatId } = await world.ask(who, id, 'One', (turn) => turn.done())
      // a deleted chat still counts
      expect((await world.call(who, 'DELETE', id, `/chats/${chatId}`)).status).toBe(204)
      await world.ask(who, id, 'Two', (turn) => turn.done())
      const third = await start(who, id)
      expect([...code(third), Number(third.headers.get('retry-after')) > 0]).toEqual([429, 'rate_limited', true])
    } finally {
      cfg.chatTurnsPerPersonPerDay = 500
    }
    // what the answers of today cost already, and those of Specs with them
    const [{ spent }] = (await world.w.t.admin`select coalesce(sum(cost_usd), 0)::float8 as spent from studio_chat_messages where org_id = ${world.A}`) as [{ spent: number }]
    expect(spent).toBeGreaterThan(0)
    try {
      // room for a small answer only
      cfg.orgDailyCostUsd = spent + 1
      await world.ask(editor, id, 'A small one', (turn) => turn.done())
      expect(world.requests.at(-1)!.maxCostUsd).toBe(cfg.chatMaxCostUsd)
      cfg.orgDailyCostUsd = spent + 0.1
      const refused = await start(editor, id)
      expect([refused.status, refused.body.error.code, refused.body.error.details.limitKey]).toEqual([expect.any(Number), 'quota_exceeded', expect.any(String)])
      // an answer that is written holds what it may cost
      cfg.orgDailyCostUsd = spent + 0.6
      const { chatId } = await working(editor, id)
      expect((await start(editor, id)).body.error.code).toBe('quota_exceeded')
      await world.call(editor, 'POST', id, `/chats/${chatId}/stop`)
    } finally {
      cfg.orgDailyCostUsd = 1_000
    }
  })

  test('messages in a chat, and chats of a person', async () => {
    const id = await world.project()
    const { chatId } = await world.ask(editor, id, 'One', (turn) => turn.done())
    await world.w.t.admin`
      insert into studio_chat_messages (id, org_id, chat_id, role, text, created_at)
      select gen_random_uuid(), ${world.A}, ${chatId}, 'person', 'x', now() - interval '1 day' from generate_series(1, ${L.messages - 3})`
    expect(code(await world.call(editor, 'POST', id, `/chats/${chatId}/messages`, { text: 'One more' }))).toEqual([409, 'chat_full'])
    await world.w.t.admin`
      insert into studio_chats (id, org_id, project_id, user_id, title) select gen_random_uuid(), ${world.A}, ${id}, ${editor.userId}, 'Old' from generate_series(1, ${L.chats - 2})`
    // one place is left, and three windows begin a chat in it at once
    const answers = await Promise.all([1, 2, 3].map(() => start(editor, id)))
    expect(answers.map(({ status }) => status < 300).sort()).toEqual([false, false, true])
    for (const refused of answers.filter(({ status }) => status >= 300)) {
      expect([...code(refused), refused.body.error.details]).toEqual([422, 'limit_reached', { limit: 'studio_chats', max: L.chats }])
      expect(refused.body.error.message).toContain(String(L.chats))
    }
    await assistantTurnsIdle()
  })

  test('time and cost of one answer', async () => {
    const id = await world.project()
    for (const [error, said] of [['cost_limit', 'cost_limit'], ['timeout', 'timeout'], ['context_full', 'context_full'], ['turn_failed', 'turn_failed']] as const) {
      const { answer } = await world.ask(editor, id, 'A big job', (turn) => {
        turn.say('So far')
        turn.push({ kind: 'error', error, usage: { inputTokens: 1, outputTokens: 1, costUsd: 5, toolCalls: 0 } })
      })
      expect(answer).toMatchObject({ status: 'failed', error: said, text: 'So far', costUsd: 5 })
    }
    const { answer } = await world.ask(editor, id, 'Hello', (turn) => turn.push({ kind: 'error', error: 'turn_failed', toolsUnreachable: true }))
    expect(answer).toMatchObject({ status: 'failed', error: 'tools_unreachable' })
  })
})

describe('what is not there', () => {
  test('a workspace that does not start, a runner that refuses, and one that goes away', async () => {
    const id = await world.project()
    const { runner } = world
    const taken = world.requests.length
    const ask = async () => {
      const { chatId, answerId } = await world.send(editor, id, 'Hello')
      return world.ended(editor, id, chatId, answerId)
    }
    runner.onCall('workspaces:get', () => {
      throw new RunnerCallError('workspace_unavailable', 'It does not start', 'failed')
    })
    const [workspace] = (await world.w.t.admin`select id from workspaces where org_id = ${world.A} and kind = 'studio_agent'`) as [{ id: string }] | []
    if (workspace) forgetRunnerWorkspace(workspace.id)
    expect(await ask()).toMatchObject({ status: 'failed', error: 'runner_unavailable', text: '' })
    runner.onCall('workspaces:get', () => [{ id: 'engine-ws-studio', rootPath: '/data/config/workspaces/cloud' }])
    // a chat goes on after that, with the message that nobody answered
    world.model = (turn) => turn.done('Here I am.')
    expect(await ask()).toMatchObject({ status: 'done', text: 'Here I am.' })
    // the connection breaks in the middle of an answer
    world.model = (turn) => {
      turn.say('One mom')
      setTimeout(() => runner.end('specs:agentChatEvent'), 400)
    }
    expect(await ask()).toMatchObject({ status: 'failed', text: 'One mom' })
    expect(world.requests.length).toBe(taken + 2)
  })

  test('the turn before, which the runner has not ended yet: the message waits for it', async () => {
    const id = await world.project()
    world.busy = 1
    const { answer } = await world.ask(editor, id, 'Hello', (turn) => {
      turn.say('Once. ')
      // an event that comes a second time is written once
      turn.push({ kind: 'delta', text: 'Once. ', seq: 1 })
      turn.push({ kind: 'delta', text: 'Twice.', seq: 2 })
      setTimeout(() => turn.push({ kind: 'error', error: 'timeout', seq: 3 }), 100)
    })
    expect([answer.status, answer.text]).toEqual(['failed', 'Once. Twice.'])
  })

  test('the answers of others take the memory of the machine: the message is sent until there is room, however often that is', async () => {
    const id = await world.project()
    // once more than a message waits for the turn before it, with a second between two of them
    world.noRoom = 9
    world.model = (turn) => turn.done('There was room.')
    const { chatId, answerId } = await world.send(editor, id, 'Hello')
    await until('the message to be sent again and again', () => world.noRoom, (left) => left < 0, 30_000)
    expect(await world.ended(editor, id, chatId, answerId)).toMatchObject({ status: 'done', text: 'There was room.' })
  }, 40_000)

  test('the instance that writes an answer: the watchdog ends it, and a new one can begin', async () => {
    const id = await world.project()
    const { chatId, answerId } = await working(editor, id)
    const [job] = (await world.w.t.admin`select payload, org_id as "orgId", run_at as "runAt" from jobs where kind = ${STUDIO_WATCHDOG_JOB} and payload->>'messageId' = ${answerId}`) as [{ payload: Record<string, unknown>; orgId: string; runAt: Date }]
    expect(job.runAt.getTime() - world.w.clock.now).toBeGreaterThan(world.cfg.chatWorkflowTimeoutMs)
    const registry = new JobRegistry()
    registerStudioAssistantJobs(registry, 180, () => assistantEnvOf(world.app.deps))
    // a minute after its time: an answer that stood in the line has its time from the moment it began
    const now = () => new Date(job.runAt.getTime() + 60_000)
    const run = () => registry.get(STUDIO_WATCHDOG_JOB)!.handler(job.payload, { db: world.w.t.db, orgId: job.orgId, log: world.app.deps.logger, now } as unknown as JobContext)
    await run()
    expect(await world.ended(editor, id, chatId, answerId)).toMatchObject({ status: 'failed', error: 'lost', text: 'One moment' })
    await run()
    // the instance that is still there sees that the answer has ended, and stops the runner
    await until('the runner to be stopped', () => world.stopped, (stops) => stops.includes(answerId), 5_000)
    expect((await world.ask(editor, id, 'Again', (turn) => turn.done('Yes.'), chatId)).answer.text).toBe('Yes.')
  })

  test('an instance that shuts down ends its answers', async () => {
    const id = await world.project()
    const { chatId, answerId } = await working(editor, id)
    await stopAssistantTurns()
    try {
      expect(await world.ended(editor, id, chatId, answerId)).toMatchObject({ status: 'failed', error: 'lost', text: 'One moment' })
      expect(world.stopped).toContain(answerId)
      // one that comes now is not begun
      const late = await world.send(editor, id, 'Too late', chatId)
      expect(await world.ended(editor, id, chatId, late.answerId)).toMatchObject({ status: 'failed', error: 'lost' })
    } finally {
      resetAssistantTurnsForTests()
    }
  })

  test('Studio, when somebody turned it off: no route, no tool, and the answer ends', async () => {
    const id = await world.project()
    const said: ToolSaid[] = []
    let tools: ((name: string) => Promise<ToolSaid>) | undefined
    world.model = (turn) => {
      tools = (name) => turn.call(name)
      turn.say('One moment')
    }
    const { answerId } = await world.send(editor, id, 'A long job.')
    await until('the tools', () => tools, (value) => value !== undefined)
    const audit = createAuditSink({ db: world.w.t.db, env: 'test' })
    const set = async (rules: Parameters<typeof changeFlag>[2]) => {
      await changeFlag(world.w.t.db, 'studio.enabled', rules, { audit, operator: 'ops@nexgile.test', reason: 'STU-3 test' })
      world.w.clock.now += 61_000
      await world.app.deps.flags.refresh()
    }
    await set(() => ({ enabled: false }))
    try {
      expect(code(await world.call(editor, 'GET', id))).toEqual([403, 'feature_disabled'])
      said.push(await tools!('read_package'))
      expect([said[0]!.isError, said[0]!.result.code]).toEqual([true, 'forbidden'])
      const [row] = await until('the end', async () => (await world.w.t.admin`select status, error_code as error from studio_chat_messages where id = ${answerId}`) as Array<{ status: string; error: string | null }>, ([message]) => message!.status !== 'streaming')
      expect(row).toEqual({ status: 'canceled', error: 'feature_disabled' })
      expect(world.stopped).toContain(answerId)
    } finally {
      await set(() => ({ enabled: true }))
    }
  })
})

describe('what stays, and for how long', () => {
  test('a deleted chat is gone at once, its draft with it, and for good a day later; an unused one after half a year', async () => {
    const id = await world.project()
    const { chatId, answerId } = await working(editor, id)
    const page = await world.stream(editor, id, chatId)
    expect((await world.call(editor, 'DELETE', id, `/chats/${chatId}`)).status).toBe(204)
    expect((await world.call(editor, 'GET', id, `/chats/${chatId}`)).status).toBe(404)
    await until('the page to hear it', () => page.isOver, Boolean)
    await until('the runner to be stopped', () => world.stopped, (stops) => stops.includes(answerId))
    const left = async (chat: string) => ((await world.w.t.admin`select 1 from studio_chats where id = ${chat}`) as unknown[]).length
    const { db } = world.w.t
    const now = world.w.clock.now
    await purgeAssistantChats(db, now + 23 * HOUR, 180)
    expect(await left(chatId)).toBe(1)
    const { chatId: kept } = await world.ask(editor, id, 'Hello', (turn) => turn.done())
    await purgeAssistantChats(db, now + 25 * HOUR, 180)
    expect([await left(chatId), await left(kept)]).toEqual([0, 1])
    await purgeAssistantChats(db, now + 181 * 24 * HOUR, 180)
    expect([await left(kept), (await world.w.t.admin`select 1 from studio_chat_messages where chat_id = ${kept}`).length]).toEqual([0, 0])
  })

  test('the log of the organisation has the numbers of each answer and no word of it, and its use is counted', async () => {
    const id = await world.project()
    const { chatId, answer } = await world.ask(editor, id, 'A secret plan for Mrs Example', async (turn) => {
      await turn.call('propose_package_change', { summary: 'A better name.', files: [TITLE] })
      turn.done('A secret answer')
    })
    const rows = (await world.w.t.admin`select action, details, target_id as target, actor_id as actor from audit_events where org_id = ${world.A} and details->>'chatId' = ${chatId} order by seq`) as Array<{ action: string; details: any; target: string; actor: string }>
    expect(rows).toEqual([{ action: 'studio.assistant.answered', target: id, actor: editor.userId, details: { chatId, messageId: answer.id, status: 'done', costUsd: 0.02, rounds: 1, questions: 0, durationMs: expect.any(Number) } }])
    const log = [...world.app.lines, ...world.w.lines].join('\n')
    for (const words of ['secret plan', 'secret answer', world.requests.at(-1)!.mcp!.token]) expect(log.includes(words)).toBe(false)
    const used = (await world.w.t.admin`select quantity::int as quantity, user_id as "userId" from usage_events where org_id = ${world.A} and meter = 'studio.assistant_answers' and idempotency_key = ${`studio-assistant-answer:${answer.id}`}`) as unknown[]
    expect(used).toEqual([{ quantity: 1, userId: editor.userId }])
  })

  test('a person takes their chats with them, and they go with the account', async () => {
    const id = await world.project()
    const who = await world.w.signIn(uniqueEmail('stu3-leaves'))
    await addMember(world.w, world.A, who, 'editor')
    const { chatId } = await world.ask(who, id, 'A better name, please', async (turn) => {
      await turn.call('propose_package_change', { summary: 'A better name.', files: [TITLE] })
      turn.done('Here it is.')
    })
    const files = new Map<string, any>()
    const ctx = { db: world.w.t.db, userId: who.userId, signal: new AbortController().signal, archive: { addRedactedJson: (name: string, value: unknown) => files.set(name, value) }, count: () => {} }
    await studioPersonalPart(ctx as unknown as Parameters<typeof studioPersonalPart>[0])
    expect(files.get('studio-chats.json')).toEqual([
      expect.objectContaining({ id: chatId, project: 'Refunds', title: 'A better name, please', messages: [expect.objectContaining({ role: 'person', text: 'A better name, please' }), expect.objectContaining({ role: 'assistant', text: 'Here it is.', costUsd: 0.02 })], draft: { baseVersion: 1, summary: 'A better name.', testsBecause: '', files: [TITLE] } }),
    ])
    expect([await deleteStudioChatsOf(world.w.t.db, who.userId), await deleteStudioChatsOf(world.w.t.db, who.userId)]).toEqual([1, 0])
  })
})
