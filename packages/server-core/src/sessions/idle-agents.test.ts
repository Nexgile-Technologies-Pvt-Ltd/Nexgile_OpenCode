/**
 * When the runner's memory gets short, chats that nobody works in end their agent's process, the longest idle first,
 * and one that works never does (idle-agents.ts): the kernel used to end the agent that was working instead.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { AGENT_SETTLE_MS, AGENT_SETTLE_WHEN_SHORT_MS, AGENTS_KEPT_READY, agentIsIdle, bookTurn, BOOKED_MS, idleAgentEnded, idleAgentsMb, makeRoomForAgent, type Places, ROOM_FOR_TURN_MB, ROOM_WHILE_WORKING_MB, TURN_MB, WAIT_FOR_ROOM_MS, watchIdleAgents, watchRestingAgents, whenThereIsRoom } from './session-manager/idle-agents.ts'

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

  it('ends an agent once, however many ask for its memory, and whoever writes there meanwhile gets a new one', async () => {
    const { sm } = manager({ one: { idleMin: 9 }, two: { idleMin: 8 }, three: { idleMin: 7 } })
    const ends: Array<[string, () => void]> = []
    for (const id of ['one', 'two', 'three']) Object.assign(sm.sessions.get(id)!.agent!, { disposeForRestart: () => new Promise<void>(resolve => { ends.push([id, resolve]) }) })
    const asks = () => sm.releaseIdleAgents({ roomMb: 400, freeMb: () => 140, now: NOW })
    const all = [asks(), asks(), asks()]
    // 260 MB are missing, and two that end give them back: the others that ask end no third one
    expect(ends.map(([id]) => id)).toEqual(['one', 'two'])
    expect(idleAgentsMb.call(sm, () => 100, NOW)).toBe(150)
    const before = sm.sessions.get('one')!.agent
    sm.releaseIdleAgents = async () => { throw new Error('begins') }
    const writes = sm.getOrCreateAgent(sm.sessions.get('one')!).then(() => 'old', () => 'begins')
    expect(await Promise.race([writes, Bun.sleep(5)])).toBeUndefined()
    for (const [, end] of ends) end()
    expect([await writes, before === null, sm.sessions.get('one')!.agent]).toEqual(['begins', false, null])
    expect(await Promise.all(all)).toEqual([['one', 'two'], [], []])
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
    expect(asked).toEqual([{ roomMb: ROOM_FOR_TURN_MB, keep: 'starting', settleMs: AGENT_SETTLE_WHEN_SHORT_MS, freeMb: expect.any(Function), now: expect.any(Number) }])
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
    const starts = (id: string, at: number) => makeRoomForAgent.call(sm, sm.sessions.get(id)!, { now: () => at, freeMb: () => null })
    await Promise.all(['one', 'two', 'there', 'three'].map(id => starts(id, NOW)))
    // one that has its agent already takes nothing new
    expect(asked).toEqual([0, 1, 2, 2].map(begun => ROOM_FOR_TURN_MB + begun * TURN_MB))
    await starts('one', NOW + BOOKED_MS)
    expect(asked.at(-1)).toBe(ROOM_FOR_TURN_MB)
  })

  describe('a message waits for memory', () => {
    const waits = (chats: Parameters<typeof manager>[0], freeMb: (second: number) => number) => {
      const { sm, ended } = manager(chats)
      let at = NOW
      const said: string[] = []
      sm.sendEvent = ((event: { type: string; sessionId: string; message: string; statusType: string }) => { said.push([event.type, event.sessionId, event.message, event.statusType].join(' ')) }) as never
      const begins = (id: string, onSecond: (second: number) => void = () => {}) =>
        makeRoomForAgent.call(sm, sm.sessions.get(id)!, { now: () => at, freeMb: () => freeMb((at - NOW) / 1000), sleep: async (ms) => { at += ms; onSecond((at - NOW) / 1000) } }).then(() => (at - NOW) / 1000)
      return { sm, ended, said, begins }
    }
    const asks = { idleMin: 0, working: true, agent: false }

    it('until another chat is through, and its chat says so meanwhile', async () => {
      const { sm, ended, said, begins } = waits({ works: { idleMin: 1, working: true }, asks }, () => 210)
      // the other one answers after five seconds, its agent ends three seconds later
      const seconds = await begins('asks', (second) => {
        if (second !== 5) return
        const other = sm.sessions.get('works')!
        other.isProcessing = false
        other.lastMessageAt = NOW + 5_000
        Object.assign(other.agent!, { isProcessing: () => false })
      })
      expect(ended).toEqual(['works'])
      expect(seconds).toBe(8)
      expect(said).toEqual(['status asks memory waiting_for_memory', 'status asks  waiting_for_memory'])
    })

    it('two minutes at most, and not a moment where nobody else works, where the limit is not known, or for a chat that has its agent', async () => {
      const works = { idleMin: 1, working: true }
      expect(await waits({ works, asks }, () => 100).begins('asks')).toBe(120)
      const alone = waits({ sleeps: { idleMin: 1, agent: false }, asks }, () => 100)
      expect([await alone.begins('asks'), alone.said]).toEqual([0, []])
      expect(await waits({ works, asks }, () => null as never).begins('asks')).toBe(0)
      expect(await waits({ works, asks: { ...asks, agent: true } }, () => 100).begins('asks')).toBe(0)
    })

    it('and after two minutes they begin one after the other, each when the memory of the one before counts', async () => {
      const { begins } = waits({ works: { idleMin: 1, working: true }, a: asks, b: asks, c: asks }, () => 100)
      // the three share a clock, which each of them moves by half a second
      const apart = BOOKED_MS / 1000 - 1
      const seconds = await Promise.all(['a', 'b', 'c'].map(id => begins(id)))
      const [first, second, third] = seconds.toSorted((x, y) => x - y) as [number, number, number]
      expect(first).toBeGreaterThanOrEqual(WAIT_FOR_ROOM_MS / 1000)
      expect(second - first).toBeGreaterThanOrEqual(apart)
      expect(third - second).toBeGreaterThanOrEqual(apart)
    })

    it('no longer than its person wants: whoever stops it while it waits ends the wait', async () => {
      const { sm, said, begins } = waits({ works: { idleMin: 1, working: true }, asks }, () => 100)
      expect(await begins('asks', (second) => { if (second === 2) sm.sessions.get('asks')!.isProcessing = false })).toBe(2)
      expect(said).toHaveLength(2)
    })

    it('ten in the same second start as many as the memory holds, the others when it is free again', async () => {
      const names = Array.from({ length: 10 }, (_, i) => `chat ${i}`)
      let at = NOW
      const { sm } = manager(Object.fromEntries(names.map(name => [name, asks])))
      sm.sendEvent = (() => {}) as never
      const began: Record<number, number> = {}
      const running = () => Object.entries(began).filter(([second]) => at - NOW - Number(second) * 1000 < 20_000).reduce((sum, [, n]) => sum + n, 0)
      let ticks = 0
      const sleep = async () => { await Promise.resolve(); if (++ticks % 5 === 0) at += 500; await Bun.sleep(0) }
      await Promise.all(names.map(async (name) => {
        // the kernel counts what an agent takes only after some seconds
        await makeRoomForAgent.call(sm, sm.sessions.get(name)!, { now: () => at, sleep, freeMb: () => 1_200 - TURN_MB * Object.entries(began).filter(([s]) => { const age = at - NOW - Number(s) * 1000; return age >= 5_000 && age < 20_000 }).reduce((sum, [, n]) => sum + n, 0) })
        const second = (at - NOW) / 1000
        began[second] = (began[second] ?? 0) + 1
        expect(running()).toBeLessThanOrEqual(6)
      }))
      expect(Object.values(began).reduce((sum, n) => sum + n, 0)).toBe(10)
      expect(began[0]).toBe(5)
    })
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

describe('restIdleAgents', () => {
  /** As `manager`, with agents whose program ends by itself, and tool servers that run on this computer. */
  function opened(chats: Parameters<typeof manager>[0], servers: Record<string, string[]> = {}) {
    const { sm, ended } = manager(chats)
    const rested: string[] = []
    const stopped: string[] = []
    for (const managed of sm.sessions.values()) {
      let runs = true
      if (managed.agent) Object.assign(managed.agent, { hasIdleProcess: () => runs && !managed.isProcessing, endIdleProcess: async () => { runs = false; rested.push(managed.id) } })
      managed.mcpPool = { restPrograms: async () => { stopped.push(managed.id); return servers[managed.id] ?? [] } } as never
    }
    return { sm, ended, rested, stopped }
  }
  const rest = (sm: SessionManager, now = NOW) => sm.restIdleAgents({ freeMb: () => null, now })

  it('ends the programs of chats that nobody came back to, and keeps those of the last ones ready', async () => {
    const { sm, ended, rested } = opened({ long: { idleMin: 31 }, a: { idleMin: 6 }, b: { idleMin: 7 }, c: { idleMin: 8 }, d: { idleMin: 9 }, e: { idleMin: 10 }, f: { idleMin: 4 } })
    // f is too fresh to count, a to d are the four that are kept
    expect((await rest(sm)).sort()).toEqual(['e', 'long'])
    expect(rested.sort()).toEqual(['e', 'long'])
    // The agent stays, and with it what was allowed for the chat
    expect(ended).toEqual([])
    expect([...sm.sessions.values()].every(managed => managed.agent)).toBe(true)
    expect(await rest(sm)).toEqual([])
    // Half an hour later the last ones end as well
    expect((await rest(sm, NOW + 27 * 60_000)).sort()).toEqual(['a', 'b', 'c', 'd', 'f'])
  })

  it('keeps as many as it says, whatever else is open', async () => {
    const { sm } = opened(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`chat-${i}`, { idleMin: 6 + i / 10 }])))
    expect(await rest(sm)).toHaveLength(30 - AGENTS_KEPT_READY)
  })

  it('never touches a chat that works, waits with a message or has work in the background, however old its last word is', async () => {
    const { sm, rested, stopped } = opened({
      working: { idleMin: 900, working: true },
      queued: { idleMin: 900, queued: true },
      background: { idleMin: 900, background: 'running' },
      done: { idleMin: 900, background: 'completed' },
    })
    expect(await rest(sm)).toEqual(['done'])
    expect(rested).toEqual(['done'])
    expect(stopped).toEqual(['done'])
  })

  it('leaves the tool servers of a chat alone for hours, also of one whose program ended long ago', async () => {
    const { sm, stopped } = opened({ lunch: { idleMin: 90 }, yesterday: { idleMin: 241 } })
    await rest(sm)
    expect(stopped.splice(0)).toEqual(['yesterday'])
    await rest(sm, NOW + 151 * 60_000)
    expect(stopped).toContain('lunch')
  })

  it('does nothing where the memory decides', async () => {
    const { sm, rested } = opened({ old: { idleMin: 900 } })
    expect(await sm.restIdleAgents({ freeMb: () => 10_000, now: NOW })).toEqual([])
    expect(rested).toEqual([])
  })

  it('whoever writes while the program ends waits until it is gone', async () => {
    const { sm } = opened({ old: { idleMin: 90 } })
    const managed = sm.sessions.get('old')!
    let gone = () => {}
    Object.assign(managed.agent!, { endIdleProcess: () => new Promise<void>(resolve => { gone = resolve }) })
    const rests = rest(sm)
    let begins = false
    const waits = idleAgentEnded(managed).then(() => { begins = true })
    await Bun.sleep(5)
    expect(begins).toBe(false)
    expect(agentIsIdle(managed, NOW)).toBe(false)
    gone()
    await Promise.all([rests, waits])
    expect(begins).toBe(true)
  })

  it('looks once a minute, and an error of one look does not end the next', async () => {
    let looks = 0
    const stop = watchRestingAgents({ restIdleAgents: async () => { looks++; throw new Error('gone') } }, 5)
    await Bun.sleep(60)
    stop()
    expect(looks).toBeGreaterThan(1)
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

describe('whenThereIsRoom', () => {
  const line = (count: number, freeMb: (second: number, running: number) => number | null) => {
    const { sm } = manager({ works: { idleMin: 0, working: true }, ...Object.fromEntries(Array.from({ length: count }, (_, i) => [`chat ${i}`, { idleMin: count - i, agent: false }])) })
    let at = NOW
    const began: Array<[string, number]> = []
    const second = () => (at - NOW) / 1000
    const goes = (id: string, begins = () => {}, places?: Places) => whenThereIsRoom.call(sm, sm.sessions.get(id)!, () => { began.push([id, second()]); begins() }, {
      ...(places && { places }), now: () => at, sleep: async (ms) => { at += ms; await Bun.sleep(0) }, freeMb: () => freeMb(second(), began.filter(([, since]) => second() - since >= 5 && second() - since < 20).length),
    })
    return { sm, began, goes, all: async () => { for (let i = 0; i < 5_000 && began.length < count; i++) await Bun.sleep(0) } }
  }
  const names = (count: number) => Array.from({ length: count }, (_, i) => `chat ${i}`)

  it('sixty chats that go on in the same moment begin as the memory allows, the one where something happened last first', async () => {
    const { began, goes, all } = line(60, (_second, running) => 1_230 - running * TURN_MB)
    for (const name of names(60)) goes(name)
    // the first one finds room at once, and the others stand in the line behind those that work
    expect(began.length).toBeLessThanOrEqual(4)
    await all()
    expect(began.map(([id]) => id).toSorted()).toEqual(names(60).toSorted())
    for (const [, from] of began) expect(began.filter(([, at]) => at >= from && at < from + 10).length).toBeLessThanOrEqual(4)
    const [, ...behind] = began.map(([id]) => Number(id.slice(5)))
    expect(behind.slice(-5)).toEqual(behind.slice(-5).toSorted((a, b) => b - a))
  })

  it('at once where the limit is not known, each chat once, and the others also when one of them fails', async () => {
    const free = line(3, () => null)
    for (const name of names(3)) free.goes(name)
    expect(free.began.map(([, second]) => second)).toEqual([0, 0, 0])
    const { began, goes, all } = line(3, second => (second < 30 ? 100 : 2_000))
    goes('chat 0')
    goes('chat 0')
    goes('chat 2', () => { throw new Error('gone') })
    goes('chat 1')
    await all()
    expect(began).toEqual([['chat 2', 30], ['chat 1', 30], ['chat 0', 30]])
  })

  it('of those that share places each waits for one, and chats without them go past', async () => {
    const { began, goes, all } = line(6, () => 2_000)
    let asked = 0
    const working = () => began.filter(([id, at]) => id !== 'chat 0' && second() - at < 30).length
    const second = () => Math.max(0, ...began.map(([, at]) => at), clock)
    let clock = 0
    // two places; somebody else has both of them for the first minute
    const look = () => { asked++; clock += 0.5; const isFree = clock > 60 && working() < 2; return () => isFree }
    for (const name of names(6)) goes(name, () => {}, name === 'chat 0' ? undefined : { of: 'project', id: name, look })
    await all()
    expect(began[0]).toEqual(['chat 0', 0])
    const [first, ...others] = began.slice(1)
    expect(first![0]).toBe('chat 5')
    expect(first![1]).toBeGreaterThanOrEqual(55)
    for (const [, from] of others) expect(began.slice(1).filter(([, at]) => at >= from && at < from + 20).length).toBeLessThanOrEqual(2)
    // once for all of them at each look
    expect(asked).toBeLessThan(600)
  })

  it('one that has its place already goes on, also behind those that wait for one', async () => {
    const { began, goes, all } = line(4, () => 2_000)
    for (const name of names(4)) goes(name, () => {}, { of: 'project', id: name, look: () => id => id === 'chat 1' || id === 'chat 2' })
    await all()
    expect(began).toEqual([['chat 2', 0.5], ['chat 1', 0.5], ['chat 3', 120.5], ['chat 0', 240.5]])
  })

  it('where no place comes free for two minutes, the next one begins all the same', async () => {
    const { began, goes, all } = line(2, () => 2_000)
    for (const name of names(2)) goes(name, () => {}, { of: 'project', id: name, look: () => () => false })
    await all()
    expect(began).toEqual([['chat 1', 120], ['chat 0', 240]])
  })

  it('without any room one begins every two minutes, and none when the runner ends', async () => {
    const { sm, began, goes, all } = line(3, () => 100)
    for (const name of names(3)) goes(name)
    await all()
    expect(began.map(([, second]) => second)).toEqual([120, 240, 360])
    const ends = line(1, () => 100)
    ends.goes('chat 0')
    Object.assign(ends.sm, { quitting: true })
    await Bun.sleep(20)
    expect([ends.began, sm.sessions.size]).toEqual([[], 4])
  })
})

/** An idle agent gives its memory back in the moment in which its sources are built again: the building waits, and nothing holds the agent meanwhile. */
describe('a change of sources while an idle agent ends', () => {
  const ROOT = mkdtempSync(join(tmpdir(), 'idle-sources-'))
  afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

  function chats(...ids: string[]) {
    const sm = new SessionManager()
    const told: string[] = [], written: string[] = [], events: unknown[] = []
    Object.assign(sm, { persistSession: (m: { id: string }) => { written.push(m.id) }, sendEvent: (e: unknown) => { events.push(e) } })
    for (const id of ids) {
      const managed = createManagedSession({ id, name: id }, { ...WORKSPACE, rootPath: ROOT } as never, { messagesLoaded: true })
      managed.enabledSourceSlugs = ['desk']
      managed.agent = {
        isProcessing: () => false,
        dispose: () => {},
        // the first thing that is asked of it when its servers are built; the agent is gone before they are
        getSummarizeCallback: () => { if (id === 'resting') managed.agent = null },
        setAllSources: () => {},
        setSourceServers: async () => { if (id === 'broken') throw new Error('no'); told.push(id) },
      } as never
      sm.sessions.set(id, managed)
    }
    return { sm, told, written, events }
  }

  it('the chats behind it hear that a source is off, and it is no failure', async () => {
    const { sm, told } = chats('first', 'resting', 'behind')
    await sm.reloadSourcesForWorkspace(ROOT)
    expect(told).toEqual(['first', 'behind'])
  })

  it('one that fails keeps none of the others from hearing it, and whoever asked is told', async () => {
    const { sm, told } = chats('first', 'broken', 'behind')
    await expect(sm.reloadSourcesForWorkspace(ROOT)).rejects.toThrow('no')
    expect(told).toEqual(['first', 'behind'])
  })

  it('what somebody chose for it is kept and told', async () => {
    const { sm, told, written, events } = chats('resting')
    await sm.setSessionSources('resting', ['desk', 'wiki'])
    expect([told, written, sm.sessions.get('resting')!.enabledSourceSlugs]).toEqual([[], ['resting'], ['desk', 'wiki']])
    expect(events).toEqual([{ type: 'sources_changed', sessionId: 'resting', enabledSourceSlugs: ['desk', 'wiki'] }])
  })
})
