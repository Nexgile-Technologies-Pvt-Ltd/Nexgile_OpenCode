/** WIS-6: what the look back at a chat counts is what Usage counts: 50 made-up chats go through the real session manager with a clock that the test turns. */
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Message } from '@nexgile/core/types'
import { createProject, getProjectPath, readProjectUsageRecords } from '@nexgile/shared/projects'
import { lookAt } from '@nexgile/shared/look-back'
import { loadSession } from '@nexgile/shared/sessions'
import { SessionManager, createManagedSession } from '../../sessions/SessionManager'
import { sessionRuntimeHooks } from '../../sessions/session-manager/runtime'
import { isLookBackOn, noteTurn, ofAnotherPlace, ofTheChatBefore } from '../recorder'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

const START = Date.UTC(2026, 11, 28, 9)
let root: string
let project: { id: string; slug: string }
let sm: SessionManager
let clock = START
const pass = (ms: number) => { clock += ms; setSystemTime(new Date(clock)) }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'look-record-'))
  project = createProject(root, { name: 'Shop' })
  sm = new SessionManager()
  sm.setEventSink((() => {}) as never)
  clock = START
  pass(0)
})
afterEach(() => {
  sessionRuntimeHooks.lookBack = undefined as never
  setSystemTime()
  rmSync(root, { recursive: true, force: true })
})

/** A chat whose engine and person the test plays. */
function play(id: string, fields: Record<string, unknown> = {}) {
  const managed: Any = createManagedSession({ id, name: id, projectId: project.id } as never, { id: 'ws', name: 'T', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
  managed.isProcessing = false
  Object.assign(managed, fields)
  ;(sm as Any).sessions.set(id, managed)
  const fire = (event: Any) => (sm as Any).processEvent(managed, event)
  const tell = (event: Any) => (sm as Any).sendEvent({ ...event, sessionId: id }, 'ws')
  let calls = 0
  return {
    managed,
    says: (text: string) => managed.messages.push({ id: `${id}-u${managed.messages.length}`, role: 'user', content: text, timestamp: (sm as Any).monotonic() }),
    used: (costUsd: number) => fire({ type: 'usage_update', usage: { inputTokens: 1_000 }, turn: { inputTokens: 1_000, outputTokens: 50, costUsd } }),
    begin: async (input: Record<string, unknown> = { command: 'npm test' }, toolName = 'Bash') => {
      const toolUseId = `${id}-t${++calls}`
      await fire({ type: 'tool_start', toolName, toolUseId, input })
      return toolUseId
    },
    end: (toolUseId: string, { isError = false, result = 'ok' } = {}) => fire({ type: 'tool_result', toolUseId, toolName: 'Bash', result, isError }),
    asks: (requestId: string) => tell({ type: 'permission_request', request: { requestId, toolName: 'Bash', description: 'x' } }),
    answers: (requestId: string) => tell({ type: 'permission_answered', requestId }),
    text: (text: string) => fire({ type: 'text_complete', text }),
    done: (costUsd: number, more = {}) => fire({ type: 'complete', usage: { inputTokens: 1_000, outputTokens: 80, costUsd, ...more } }),
    stopped: async () => { await fire({ type: 'complete' }); await (sm as Any).onProcessingStopped(id, 'interrupted') },
    look: async (now = clock) => {
      const chat = (await sm.chatToLookAt(id))!
      return { chat, numbers: lookAt(chat.messages, { usd: chat.usd, openUsd: chat.openUsd, isWorking: chat.isWorking, now }) }
    },
  }
}

/** The same dice every time. */
function dice(seed: number) {
  let state = seed
  return (most: number) => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((state / 2_147_483_648) * most) }
}

describe('the record of a chat', () => {
  it('50 chats: the steps add up to the cost in Usage and to the time on the clock, to the last cent and the last second', async () => {
    let steps = 0
    for (let index = 0; index < 50; index++) {
      const roll = dice(index + 1)
      const chat = play(`c${index}`)
      let [worked, waited, spent] = [0, 0, 0]
      const turns = 1 + roll(4)
      for (let turn = 0; turn < turns; turn++) {
        if (turn > 0) { const read = 1_000 + roll(600_000); pass(read); waited += read }
        chat.says(turn === 0 ? 'Fix the total' : `And part ${turn}`)
        const work = (ms: number) => { pass(ms); worked += ms }
        let told = 0
        for (let tool = 0; tool < roll(12); tool++) {
          work(500 + roll(20_000))
          told += roll(90_000) / 1e6
          if (roll(5) > 0) await chat.used(told)
          const call = await chat.begin({ command: `echo ${roll(40)}` })
          if (roll(4) === 0) {
            chat.asks(call)
            const wait = 1_000 + roll(200_000)
            pass(wait)
            waited += wait
            chat.answers(call)
          }
          work(100 + roll(30_000))
          await chat.end(call, { isError: roll(6) === 0, result: 'exit code 1' })
          steps++
        }
        work(200 + roll(9_000))
        const cost = told + roll(50_000) / 1e6
        if (roll(5) > 0) {
          await chat.text('Done')
          await chat.done(cost)
          spent += cost
        } else {
          // Stopped: its engine says nothing at the end, and what it said last counts
          await chat.text('Not yet')
          spent += chat.managed.openTurnUsage?.costUsd ?? 0
          await chat.stopped()
        }
      }
      const { chat: seen, numbers } = await chat.look()
      const shown = sm.getSessionSnapshot(`c${index}`)?.tokenUsage?.costUsd ?? 0
      const parts = numbers.dearest.reduce((sum, { usd }) => sum + usd, 0) + numbers.others.usd + numbers.restUsd
      expect(seen.usd).toBe(shown)
      expect(shown).toBeCloseTo(spent, 9)
      expect(numbers.usd).toBe(shown)
      expect(parts).toBeCloseTo(shown, 9)
      expect(numbers.restUsd).toBeCloseTo(0, 9)
      // The ledger is written beside the turn
      await Bun.sleep(5)
      const ledger = (await readProjectUsageRecords(getProjectPath(root, project.slug))).filter(({ sessionId }) => sessionId === `c${index}`)
      expect(ledger.reduce((sum, { costUsd }) => sum + costUsd, 0)).toBeCloseTo(shown, 6)
      // The clock of the messages goes on by a millisecond for each of them
      expect(Math.abs(numbers.workedMs - worked)).toBeLessThan(200)
      expect(Math.abs(numbers.waitedMs - waited)).toBeLessThan(200)
      expect(numbers.turns).toBe(turns)
    }
    expect(steps).toBeGreaterThan(100)
  }, 60_000)

  it('a step knows how long it ran, how long it waited, that a person said no, and what the turn had cost until then', async () => {
    const chat = play('a', { agent: { respondToPermission: () => {}, getModel: () => 'claude-sonnet-5-5' }, isProcessing: true })
    chat.says('Go')
    await chat.used(0.02)
    const call = await chat.begin()
    pass(2_000)
    chat.asks('ask')
    chat.asks('ask')
    ;(sm as Any).pendingPermissionRequests.set('ask', { sessionId: 'a' })
    pass(60_000)
    // Two asks at once are one wait
    chat.asks('second')
    pass(30_000)
    await sm.respondToPermission('a', 'ask', false, false)
    chat.answers('ask')
    chat.answers('second')
    pass(3_000)
    await chat.end(call, { isError: true, result: 'The person said no' })
    const { took } = chat.managed.messages.at(-1)
    expect(took).toMatchObject({ waitedMs: 90_000, spentUsd: 0.02, refused: true })
    expect(Math.abs(took.ms - 95_000)).toBeLessThan(10)
    const { numbers } = await chat.look()
    expect(numbers.corrections).toMatchObject([{ kind: 'refused' }])
    expect(numbers.waitedMs).toBe(90_000)
  })

  it('a chat that still works says what it cost until now', async () => {
    const chat = play('a', { isProcessing: true })
    chat.says('Go')
    pass(4_000)
    await chat.used(0.03)
    const call = await chat.begin()
    pass(5_000)
    await chat.end(call)
    await chat.used(0.05)
    await chat.begin()
    pass(6_000)
    const { chat: seen, numbers } = await chat.look()
    expect(seen).toMatchObject({ isWorking: true, usd: 0.05, openUsd: 0.05 })
    expect(numbers.usd).toBe(0.05)
    expect(numbers.dearest.reduce((sum, { usd }) => sum + usd, 0)).toBeCloseTo(0.05, 12)
    expect(Math.abs(numbers.workedMs - 15_000)).toBeLessThan(20)
    chat.managed.isProcessing = false
  })

  it('is kept with the chat, and read again after a restart', async () => {
    const chat = play('a')
    chat.says('Go')
    const call = await chat.begin()
    pass(2_000)
    await chat.end(call)
    await chat.text('Done')
    await chat.done(0.11)
    const before = (await chat.look()).numbers
    sm.persistSession(chat.managed)
    await sm.flushSession('a')
    const stored = loadSession(root, 'a')!
    expect(stored.messages.map(message => (message as Any).took).filter(Boolean)).toHaveLength(2)
    chat.managed.messages = []
    chat.managed.messagesLoaded = false
    expect((await chat.look()).numbers).toEqual(before)
  })

  it('writes nothing while the look back is off', async () => {
    sessionRuntimeHooks.lookBack = { isOn: () => false, may: () => true }
    const chat = play('a')
    chat.says('Go')
    const call = await chat.begin()
    chat.asks('ask')
    await chat.end(call)
    await chat.text('Done')
    await chat.done(0.11)
    expect(isLookBackOn()).toBe(false)
    expect(JSON.stringify(chat.managed.messages)).not.toContain('"took"')
    // A chat from before: its cost stands as one sum, and its time comes from the messages
    sessionRuntimeHooks.lookBack = undefined as never
    expect((await chat.look()).numbers).toMatchObject({ usd: 0.11, restUsd: 0.11, turns: 1 })
  })

  it('a rewind takes steps away and no cost', async () => {
    const chat = play('a')
    for (const text of ['One', 'Two']) {
      chat.says(text)
      await chat.end(await chat.begin())
      await chat.text('Done')
      await chat.done(0.1)
    }
    chat.managed.messages = chat.managed.messages.slice(0, chat.managed.messages.length / 2)
    const { numbers } = await chat.look()
    expect(numbers.usd).toBeCloseTo(0.2, 9)
    expect(numbers.restUsd).toBeCloseTo(0.1, 9)
    expect(numbers.turns).toBe(1)
  })
})

it('two turns that end on one message are one, and cost what both cost', () => {
  const managed = { messages: [{ id: 'm1', role: 'assistant', content: 'Done', timestamp: 1 }] } as unknown as Parameters<typeof noteTurn>[0]
  sessionRuntimeHooks.lookBack = undefined as never
  noteTurn(managed, 0.3, 0.2, 10)
  noteTurn(managed, 0.05, 0.05, 20)
  expect(managed.messages[0]!.took).toEqual({ turn: { costUsd: 0.35, toldUsd: 0.25, endedAt: 20 } })
})

describe('messages from elsewhere', () => {
  const messages = [
    { id: 'm1', role: 'user', content: 'Go', timestamp: 1 },
    { id: 'm2', role: 'tool', content: '', timestamp: 2, took: { ms: 5_000, waitedMs: 1_000, spentUsd: 0.4, turn: { costUsd: 0.5, toldUsd: 0.4, endedAt: 9 } } },
  ] as Message[]

  it('a branch does not count what the chat before it did', () => {
    const taken = ofTheChatBefore(messages)
    expect(taken.map(({ took }) => took)).toEqual([{ elsewhere: 'chat' }, { elsewhere: 'chat' }])
    expect(messages[1]!.took!.spentUsd).toBe(0.4)
    expect(lookAt([...taken, { id: 'm3', role: 'user', content: 'And now?', timestamp: 100_000 }] as Message[], { usd: 0.1, openUsd: 0, isWorking: false, now: 100_000 })).toMatchObject({ steps: 1, turns: 1, detours: [] })
  })

  it('a chat from another place keeps its times, and its cost there is not counted here', () => {
    expect(ofAnotherPlace(messages).map(({ took }) => took)).toEqual([undefined, { ms: 5_000, waitedMs: 1_000, elsewhere: 'place' }])
    expect(lookAt(ofAnotherPlace(messages), { usd: 0, openUsd: 0, isWorking: false, now: 10_000 })).toMatchObject({ usd: 0, restUsd: 0, waitedMs: 1_000 })
  })
})
