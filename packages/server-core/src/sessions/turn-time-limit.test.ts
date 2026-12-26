/**
 * OPS-13 step 4: the host's turn time limit (`setTurnTimeLimit`, set by the cloud runner from
 * NEXGILE_RUNNER_MAX_TURN_MINUTES). A turn that runs longer gets the `cloud.task.durationLimit` notice and is stopped
 * as the person's Stop stops it; without a limit (the desktop app) nothing changes.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SessionManager, createManagedSession, setTurnTimeLimit } from './SessionManager'
import { turnTimeLimitNotice } from './session-manager/turn-lifecycle'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

describe('the turn time limit', () => {
  let tmpRoot: string
  let sm: SessionManager

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'turn-limit-'))
    sm = new SessionManager()
  })
  afterEach(() => {
    setTurnTimeLimit(null)
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  function build(id: string) {
    const workspace = { id: 'ws_test', name: 'T', rootPath: tmpRoot, createdAt: Date.now() }
    const managed: Any = createManagedSession({ id, name: 't' }, workspace as never, { messagesLoaded: true })
    managed.isProcessing = false
    const aborts: string[] = []
    managed.agent = { forceAbort: (reason: string) => aborts.push(reason), stopTurn: () => false }
    ;(sm as Any).sessions.set(id, managed)
    const events: Any[] = []
    ;(sm as Any).sendEvent = (event: Any) => events.push(event)
    ;(sm as Any).persistSession = () => {}
    return { managed, events, aborts }
  }

  it('stops a turn that runs past the limit, after the notice, and keeps a turn that ends in time', async () => {
    setTurnTimeLimit(60)
    const { managed, events, aborts } = build('s1')
    sm.setProcessing(managed, true)
    await Bun.sleep(150)
    const notice = managed.messages.find((m: Any) => m.role === 'info' && m.infoLevel === 'warning')
    expect(notice?.content).toBe(turnTimeLimitNotice(1))
    expect(events.find((e) => e.type === 'info')).toMatchObject({ sessionId: 's1', level: 'warning', message: notice.content })
    // Stopped as the Stop button stops a turn: the agent aborts and the chat says the response was interrupted.
    expect(managed.stopRequested).toBe(true)
    expect(aborts).toHaveLength(1)
    expect(events.some((e) => e.type === 'interrupted')).toBe(true)
    const noticeAt = managed.messages.indexOf(notice)
    expect(managed.messages.slice(noticeAt + 1).some((m: Any) => m.content === 'Response interrupted')).toBe(true)

    const quick = build('s2')
    sm.setProcessing(quick.managed, true)
    await Bun.sleep(20)
    sm.setProcessing(quick.managed, false)
    expect(quick.managed.turnLimitTimer).toBeUndefined()
    await Bun.sleep(100)
    expect(quick.managed.messages).toEqual([])
    expect(quick.aborts).toEqual([])
    expect(quick.managed.turnLimitTimer).toBeUndefined()
  })

  it('tells whoever waits for the turn why it ended; a person\'s Stop in the next turn says nothing of a limit', async () => {
    const { managed } = build('s5')
    const ends: Any[] = []
    sm.onSessionComplete((evt) => ends.push(evt))
    setTurnTimeLimit(40)
    sm.setProcessing(managed, true)
    await Bun.sleep(120)
    await sm.onProcessingStopped('s5', 'interrupted')
    sm.setProcessing(managed, true)
    await sm.cancelProcessing('s5')
    await sm.onProcessingStopped('s5', 'interrupted')
    expect(ends.map((evt) => [evt.reason, evt.errorText])).toEqual([['interrupted', turnTimeLimitNotice(1)], ['interrupted', undefined]])
  })

  it('each turn gets the whole limit again', async () => {
    setTurnTimeLimit(80)
    const { managed, aborts } = build('s3')
    for (let i = 0; i < 3; i++) {
      sm.setProcessing(managed, true)
      await Bun.sleep(50)
      sm.setProcessing(managed, false)
    }
    await Bun.sleep(100)
    expect(aborts).toEqual([])
  })

  it('without a limit (the desktop app) a long turn is left alone; a bad limit is refused', async () => {
    const { managed, aborts } = build('s4')
    sm.setProcessing(managed, true)
    expect(managed.turnLimitTimer).toBeUndefined()
    await Bun.sleep(50)
    expect(aborts).toEqual([])
    expect(() => setTurnTimeLimit(0)).toThrow('turn time limit')
    expect(() => setTurnTimeLimit(Number.NaN)).toThrow('turn time limit')
  })

  it('names whole minutes, at least one, in the English of en.json', () => {
    expect(turnTimeLimitNotice(240)).toBe('This task was stopped at the 240-minute limit for one task in Nexgile Cloud. Send a message to continue from here.')
    expect(turnTimeLimitNotice(1)).toContain('the 1-minute limit')
  })
})
