/**
 * When the runner's memory gets short, chats that nobody works in end their agent's process, the longest idle first,
 * and one that works never does (idle-agents.ts): the kernel used to end the agent that was working instead.
 */
import { describe, expect, it } from 'bun:test'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { AGENT_SETTLE_MS, AGENT_SETTLE_WHEN_SHORT_MS, agentIsIdle, bookTurn, BOOKED_MS, idleAgentsMb, makeRoomForAgent, ROOM_FOR_TURN_MB, ROOM_WHILE_WORKING_MB, TURN_MB, watchIdleAgents } from './session-manager/idle-agents.ts'

const WORKSPACE = { id: 'ws-idle', name: 'Idle', rootPath: '/tmp/ws-idle', createdAt: 1 }
const NOW = 1_800_000_000_000

function manager(chats: Record<string, { idleMin: number; working?: boolean; background?: 'running' | 'completed'; queued?: boolean; agent?: boolean }>) {
  const sm = new SessionManager()
  const ended: string[] = []
  for (const [id, chat] of Object.entries(chats)) {
    const managed = createManagedSession({ id, name: id }, WORKSPACE as never, { messagesLoaded: true })
    managed.lastMessageAt = NOW - chat.idleMin * 60_000
    managed.isProcessing = !!chat.working
    if (chat.agent !== false) managed.agent = { isProcessing: () => !!chat.working, dispose: () => { ended.push(id) } } as never
    if (chat.background) managed.backgroundTaskRegistry.set('t1', { status: chat.background } as never)
    if (chat.queued) managed.messageQueue.push({ message: 'and then?' } as never)
    sm.sessions.set(id, managed)
  }
  return { sm, ended }
}

describe('releaseIdleAgents', () => {
  it('ends the chats that are idle the longest, as many as the memory needs', async () => {
    const { sm, ended } = manager({ newest: { idleMin: 1 }, oldest: { idleMin: 90 }, middle: { idleMin: 30 } })
    // 260 MB are missing: two chats of 150 MB
    expect(await sm.releaseIdleAgents({ roomMb: 400, freeMb: () => 140, now: NOW })).toEqual(['oldest', 'middle'])
    expect(ended).toEqual(['oldest', 'middle'])
    expect(sm.sessions.get('oldest')!.agent).toBeNull()
    expect(sm.sessions.get('newest')!.agent).not.toBeNull()
  })

  it('never ends a chat that works, waits with a message, has work in the background or asks for the room', async () => {
    const { sm, ended } = manager({
      working: { idleMin: 90, working: true },
      queued: { idleMin: 90, queued: true },
      background: { idleMin: 90, background: 'running' },
      asking: { idleMin: 90 },
      asleep: { idleMin: 90, agent: false },
      done: { idleMin: 5, background: 'completed' },
    })
    expect(await sm.releaseIdleAgents({ roomMb: 2_000, keep: 'asking', freeMb: () => 0, now: NOW })).toEqual(['done'])
    expect(ended).toEqual(['done'])
  })

  it("ends an idle Claude chat's program, which counts as processing between its turns, and not one that still answers", async () => {
    const { sm, ended } = manager({ claude: { idleMin: 90 }, asked: { idleMin: 90 } })
    Object.assign(sm.sessions.get('claude')!.agent!, { isProcessing: () => true, hasIdleProcess: () => true })
    // It writes the chat's title
    Object.assign(sm.sessions.get('asked')!.agent!, { isProcessing: () => false, hasIdleProcess: () => false })
    expect(await sm.releaseIdleAgents({ roomMb: 2_000, freeMb: () => 0, now: NOW })).toEqual(['claude'])
    expect(ended).toEqual(['claude'])
  })

  it('ends nothing while there is room, and nothing on a machine whose limit is not known', async () => {
    const { sm, ended } = manager({ idle: { idleMin: 90 } })
    expect(await sm.releaseIdleAgents({ roomMb: 400, freeMb: () => 400, now: NOW })).toEqual([])
    expect(await sm.releaseIdleAgents({ roomMb: 400, freeMb: () => null, now: NOW })).toEqual([])
    expect(ended).toEqual([])
  })

  it('says how much memory the idle chats would give back', () => {
    const { sm } = manager({ one: { idleMin: 90 }, two: { idleMin: 5 }, working: { idleMin: 90, working: true }, asleep: { idleMin: 90, agent: false } })
    expect(idleAgentsMb.call(sm, () => 100, NOW)).toBe(300)
    expect(idleAgentsMb.call(sm, () => null, NOW)).toBe(0)
  })

  it('leaves a chat its process for some seconds after the answer', () => {
    const { sm } = manager({ idle: { idleMin: 10 } })
    const managed = sm.sessions.get('idle')!
    managed.messages.push({ id: 'a', role: 'assistant', content: 'Done.', timestamp: NOW - 1_000 } as never)
    expect(agentIsIdle(managed, NOW)).toBe(false)
    expect(agentIsIdle(managed, NOW + AGENT_SETTLE_MS)).toBe(true)
  })

  it('is asked for room before a chat gets its agent', async () => {
    const { sm } = manager({ starting: { idleMin: 0, agent: false } })
    const asked: unknown[] = []
    sm.releaseIdleAgents = async options => { asked.push(options); throw new Error('asked') }
    await expect(sm.getOrCreateAgent(sm.sessions.get('starting')!)).rejects.toThrow('asked')
    expect(asked).toEqual([{ roomMb: ROOM_FOR_TURN_MB, keep: 'starting', settleMs: AGENT_SETTLE_WHEN_SHORT_MS }])
  })

  it('ends chats that have just answered where the memory is short, after those that are idle for long', async () => {
    const { sm, ended } = manager({ now: { idleMin: 1 / 60 }, justNow: { idleMin: 5 / 60 }, before: { idleMin: 8 / 60 }, long: { idleMin: 10 } })
    expect(await sm.releaseIdleAgents({ roomMb: 400, freeMb: () => 0, now: NOW })).toEqual(['long'])
    expect(await sm.releaseIdleAgents({ roomMb: 200, freeMb: () => 100, now: NOW, settleMs: AGENT_SETTLE_WHEN_SHORT_MS })).toEqual(['before'])
    expect(await sm.releaseIdleAgents({ roomMb: 2_000, freeMb: () => 0, now: NOW, settleMs: AGENT_SETTLE_WHEN_SHORT_MS })).toEqual(['justNow'])
    expect(ended).toEqual(['long', 'before', 'justNow'])
  })

  it('asks for the room of each agent that starts in the same moment, and for one again when the kernel counts them', async () => {
    const { sm } = manager({ one: { idleMin: 0, agent: false }, two: { idleMin: 0, agent: false }, three: { idleMin: 0, agent: false }, there: { idleMin: 0 } })
    const asked: number[] = []
    sm.releaseIdleAgents = async ({ roomMb }) => { asked.push(roomMb); return [] }
    const starts = (id: string, at: number) => makeRoomForAgent.call(sm, sm.sessions.get(id)!, at)
    await Promise.all(['one', 'two', 'there', 'three'].map(id => starts(id, NOW)))
    // one that has its agent already takes nothing new
    expect(asked).toEqual([0, 1, 2, 2].map(begun => ROOM_FOR_TURN_MB + begun * TURN_MB))
    await starts('one', NOW + BOOKED_MS)
    expect(asked.at(-1)).toBe(ROOM_FOR_TURN_MB)
  })

  it('looks again and again while the runner works, one look at a time', async () => {
    let looks = 0
    let open = () => {}
    const stop = watchIdleAgents({ releaseIdleAgents: (options) => { expect(options).toEqual({ roomMb: ROOM_WHILE_WORKING_MB, settleMs: AGENT_SETTLE_WHEN_SHORT_MS }); looks++; return new Promise(resolve => { open = () => resolve([]) }) } }, 5)
    await Bun.sleep(40)
    expect(looks).toBe(1)
    open()
    await Bun.sleep(40)
    expect(looks).toBeGreaterThan(1)
    stop()
  })
})

describe('bookTurn', () => {
  const answers = (sm: SessionManager, freeMb: number | null, now = NOW, times = 8, isJob = false) => Array.from({ length: times }, () => bookTurn.call(sm, { isJob }, () => freeMb, now)).filter(Boolean).length

  it('lets as many turns begin in one moment as the memory holds, and the next ones once that is free', () => {
    const { sm } = manager({})
    // each takes 200 MB, and 400 MB have to be free for the next one
    expect(answers(sm, 1_230)).toBe(5)
    expect(answers(sm, 1_230, NOW + BOOKED_MS - 1)).toBe(0)
    // the kernel counts the five by now
    for (const id of ['a', 'b', 'c', 'd', 'e']) sm.sessions.set(id, Object.assign(createManagedSession({ id, name: id }, WORKSPACE as never, { messagesLoaded: true }), { isProcessing: true }))
    expect(answers(sm, 230, NOW + BOOKED_MS)).toBe(0)
    expect(answers(sm, 430, NOW + BOOKED_MS)).toBe(1)
  })

  it('keeps the room of one answer free from jobs, so that a question to the agent does not wait for them', () => {
    const { sm } = manager({})
    expect(answers(sm, 1_230, NOW, 8, true)).toBe(4)
    expect(answers(sm, 1_230)).toBe(1)
    // the first turn of a machine may begin, also a job
    expect(answers(manager({}).sm, 100, NOW, 8, true)).toBe(1)
    expect(answers(manager({ working: { idleMin: 0, working: true } }).sm, null, NOW, 8, true)).toBe(8)
  })

  it('counts what the chats give back that nobody works in', () => {
    const { sm } = manager({ working: { idleMin: 0, working: true }, one: { idleMin: 90 }, two: { idleMin: 5 } })
    expect(answers(sm, 110)).toBe(1)
  })

  it('always lets the first turn begin, and every one where the memory is not known', () => {
    expect(answers(manager({}).sm, 100)).toBe(1)
    expect(answers(manager({ working: { idleMin: 0, working: true } }).sm, 100)).toBe(0)
    expect(answers(manager({ working: { idleMin: 0, working: true } }).sm, null)).toBe(8)
  })
})
