/** The end of a budget in money in a chat (CTL-1): what does not begin, what stops, what waits, and how it goes on, each thing once. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BudgetEndNotice } from '@nexgile/core/types'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { type KeptTurnPersons, keepTurnPersonsIn, type SessionWork } from './session-manager/turn-persons'
import { BUDGET_GO_ON_MESSAGE, setTurnBudgets } from './session-manager/budget-end'
import { createManagedSession, type SessionCompletionEvent, SessionManager } from './SessionManager'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

const until = async (isDone: () => boolean, what: string) => {
  for (let i = 0; i < 300 && !isDone(); i++) await Bun.sleep(5)
  if (!isDone()) throw new Error(`timed out: ${what}`)
}
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()
const by = (id: string): SendMessageOptions => ({ author: { id, name: id } })

describe('a chat at the end of a budget', () => {
  let root: string
  let sm: SessionManager
  /** Null: there is money. */
  let end: BudgetEndNotice | null
  let events: Any[]
  let turns: string[]
  let completions: SessionCompletionEvent[]
  let persons: Map<string, KeptTurnPersons>
  /** What a turn does; it ends when this does. */
  let during: (message: string) => AsyncGenerator<Any>

  const start = () => {
    sm = new SessionManager()
    Object.assign(sm as Any, {
      decisionFeatureActive: () => false, persistSession: () => {}, flushSession: async () => {}, keepBackgroundTasksAlive: true,
      applyTurnOutcome: async () => {}, refreshTitleIfDrifted: async () => {},
      getOrCreateAgent: async (managed: Any) => (managed.agent = {
        getModel: () => 'claude-sonnet-4-6', setAllSources: () => {}, getSessionId: () => 'sdk', stopTurn: () => false, forceAbort: () => {}, isProcessing: () => false,
        chat: async function* (message: string) { turns.push(message); yield* during(message); yield { type: 'complete' } },
      }),
    })
    sm.setEventSink((_channel, _target, event) => events.push(event))
    sm.onSessionComplete(event => completions.push(event))
  }
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'budget-end-'))
    end = { scope: 'person', work: 'all', period: 'day', amountUsd: 25, resetsAt: inHours(5), timeZone: 'Europe/Berlin', person: 'mia' }
    events = []; turns = []; completions = []; persons = new Map()
    during = async function* () { yield { type: 'text_complete', text: 'Done.', turnId: `t${turns.length}` } }
    keepTurnPersonsIn({ read: id => persons.get(id), write: (id, kept) => void (kept ? persons.set(id, kept) : persons.delete(id)) })
    setTurnBudgets(async () => end)
    start()
  })
  afterEach(() => {
    setTurnBudgets(null)
    keepTurnPersonsIn(null)
    rmSync(root, { recursive: true, force: true })
  })

  const chat = (id = 'c1', fields: Record<string, unknown> = {}) => {
    const managed: Any = createManagedSession({ id, name: id }, { id: 'ws', name: 'T', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    Object.assign(managed, fields)
    ;(sm as Any).sessions.set(id, managed)
    return managed
  }
  const said = (managed: Any) => managed.messages.filter((m: Any) => !m.hidden).map((m: Any) => (m.budgetEnd ? 'END' : m.content))
  const waitsShown = () => events.filter(event => event.type === 'session_metadata_changed').map(event => event.changes.budgetWait)
  const working = (id: string, work: SessionWork) => sm.setWork(id, work)

  it('begins no turn: the message stays, the notice says whose budget it is, and the caller hears why', async () => {
    const managed = chat()
    const acks: string[] = []
    await sm.sendMessage('c1', 'Sort the list', undefined, undefined, by('mia'), undefined, undefined, (_id: string, how: Any) => acks.push(how))
    expect(turns).toEqual([])
    expect(managed.isProcessing).toBe(false)
    expect(said(managed)).toEqual(['Sort the list', 'END'])
    // The text is for a reader whose app is older, and for others: without the amount
    expect(managed.messages.at(-1)).toMatchObject({ role: 'info', infoLevel: 'warning', budgetEnd: { amountUsd: 25, person: 'mia' } })
    expect(managed.messages.at(-1).content).toContain("Today's budget of the person whom this work is for is used. Nothing is lost.")
    expect(managed.messages.at(-1).content).not.toMatch(/25 US|\$/)
    expect(managed.budgetWait).toEqual({ until: end!.resetsAt, messages: [managed.messages[0].id] })
    expect(completions).toMatchObject([{ reason: 'error', refused: true, budgetEnd: { period: 'day' } }])
    expect(events.map(event => event.type)).toEqual(expect.arrayContaining(['user_message', 'info', 'complete']))
    expect(waitsShown()).toEqual([{ until: end!.resetsAt }]) // not what waits
    expect(acks).toEqual(['started'])
  })

  it('goes on by itself with all that waited, in one turn and in its order, and only once', async () => {
    const managed = chat()
    await sm.sendMessage('c1', 'One', undefined, undefined, by('mia'))
    await sm.sendMessage('c1', 'Two', undefined, undefined, by('adam'))
    expect(said(managed)).toEqual(['One', 'END', 'Two', 'END'])
    expect(persons.get('c1')!.turn).toEqual(['mia', 'adam'])
    // Its time has not come, and there is none
    expect(await sm.goOnAfterBudget()).toBe(0)
    end = null
    expect(await sm.goOnAfterBudget()).toBe(0)
    // A budget was changed
    expect(await sm.goOnAfterBudget(true)).toBe(1)
    await until(() => completions.length === 3, 'the turn')
    expect(turns).toHaveLength(1)
    expect(turns[0]!.indexOf('One')).toBeLessThan(turns[0]!.indexOf('Two'))
    expect(turns[0]).not.toContain('END')
    expect(managed.budgetWait).toBeUndefined()
    expect(waitsShown().at(-1)).toBeNull()
    expect(await sm.goOnAfterBudget(true)).toBe(0)
    await Bun.sleep(20)
    expect(turns).toHaveLength(1)
  })

  it('goes on when the new day begins, and tells a sleeping workspace when that is', async () => {
    const managed = chat()
    chat('c2')
    await sm.sendMessage('c1', 'One', undefined, undefined, by('mia'))
    expect(sm.nextBudgetWait()).toBe(Date.parse(end!.resetsAt))
    managed.budgetWait.until = inHours(-0.001)
    end = null
    expect(await sm.goOnAfterBudget()).toBe(1)
    expect(sm.nextBudgetWait()).toBeNull()
    await until(() => turns.length === 1, 'the turn')
  })

  it('waits again when there is still no money at that time, without a second notice', async () => {
    const managed = chat()
    await sm.sendMessage('c1', 'One', undefined, undefined, by('mia'))
    managed.budgetWait.until = inHours(-1)
    end = { ...end!, resetsAt: inHours(29) }
    expect(await sm.goOnAfterBudget()).toBe(0)
    expect(managed.budgetWait).toEqual({ until: end.resetsAt, messages: [managed.messages[0].id] })
    expect(said(managed)).toEqual(['One', 'END'])
    expect(turns).toEqual([])
  })

  it('stops a turn that is under way after its step; what it wrote stays, and it carries on from there', async () => {
    const managed = chat()
    const cut = end!
    end = null
    const gate = Promise.withResolvers<void>()
    during = async function* () { yield { type: 'text_complete', text: 'First half.', turnId: 't1' }; await gate.promise }
    const sending = sm.sendMessage('c1', 'Write it', undefined, undefined, by('mia'))
    await until(() => managed.messages.some((m: Any) => m.content === 'First half.'), 'the first half')
    end = cut
    await Promise.all([sm.stopTurnAtBudget('c1', cut), sm.stopTurnAtBudget('c1', cut)])
    gate.resolve()
    await sending
    await until(() => completions.length === 1, 'the stop')
    expect(completions[0]).toMatchObject({ reason: 'interrupted', budgetEnd: { period: 'day', isCut: true } })
    expect(said(managed).filter((one: string) => one === 'END')).toHaveLength(1)
    expect(managed.messages.find((m: Any) => m.budgetEnd).content).toContain('The step was finished, and nothing is lost.')
    expect(managed.budgetWait).toEqual({ until: cut.resetsAt, isCut: true })
    // A message meanwhile waits with it
    await sm.sendMessage('c1', 'And in blue', undefined, undefined, by('mia'))
    expect(managed.budgetWait).toEqual({ until: cut.resetsAt, isCut: true, messages: [managed.messages.find((m: Any) => m.content === 'And in blue').id] })
    end = null
    during = async function* () { yield { type: 'text_complete', text: 'All.', turnId: 't2' } }
    await sm.goOnAfterBudget(true)
    await until(() => completions.length === 3, 'the second turn')
    expect(turns).toHaveLength(2)
    expect(turns[1]).toContain(BUDGET_GO_ON_MESSAGE)
    expect(turns[1]).toContain('And in blue')
    // The person never sees the app's own words
    expect(said(managed)).not.toContain(BUDGET_GO_ON_MESSAGE)
    expect(persons.get('c1')!.turn).toEqual(['mia'])
  })

  it('knows after a restart what waited and for whom, also when the chat\'s file names somebody else', async () => {
    const before = chat()
    await sm.sendMessage('c1', 'One', undefined, undefined, by('mia'))
    const stored = structuredClone(before.messages).map((m: Any) => ({ ...m, ...(m.author ? { author: { id: 'olivia', name: 'O' } } : {}) }))
    const wait = structuredClone(before.budgetWait)
    start()
    const managed = chat('c1', { messages: stored, budgetWait: wait })
    end = null
    const asked: string[][] = []
    setTurnBudgets(async id => { asked.push(persons.get(id)!.turn as string[]); return end })
    expect(await sm.goOnAfterBudget(true)).toBe(1)
    await until(() => turns.length === 1, 'the turn')
    expect(turns[0]).toContain('One')
    expect(asked[0]).toEqual(['mia'])
    expect(managed.budgetWait).toBeUndefined()
  })

  it('goes on now when there is a model that costs nothing, or with the next message, and that takes along what waited', async () => {
    const managed = chat()
    await sm.sendMessage('c1', 'One', undefined, undefined, by('mia'))
    expect(await sm.goOnWith('c1')).toMatchObject({ state: 'ended', end: { period: 'day' } })
    end = null
    await sm.sendMessage('c1', 'Two', undefined, undefined, by('mia'))
    await until(() => completions.length === 2, 'the turn')
    expect(turns).toHaveLength(1)
    expect(turns[0]).toContain('One')
    expect(turns[0]).toContain('Two')
    expect(managed.messages.filter((m: Any) => m.role === 'user').map((m: Any) => m.content)).toEqual(['One', 'Two'])
    expect(await sm.goOnWith('c1')).toEqual({ state: 'nothing' })
    expect(await sm.goOnWith('unknown')).toEqual({ state: 'nothing' })
  })

  it('asks anew for a person who says that there is more now, and not for the clock', async () => {
    chat()
    await sm.sendMessage('c1', 'One', undefined, undefined, by('mia'))
    const asked: Array<boolean | undefined> = []
    setTurnBudgets(async (_, isAskedAgain) => { asked.push(isAskedAgain); return end })
    await sm.goOnWith('c1', true)
    await sm.goOnWith('c1')
    await sm.goOnAfterBudget(true)
    expect(asked).toEqual([true, false, false])
  })

  it('does not go on by itself when the person said so; the next message goes on with all', async () => {
    const managed = chat()
    await sm.sendMessage('c1', 'One', undefined, undefined, by('mia'))
    sm.leaveBudgetWait('c1')
    sm.leaveBudgetWait('c1')
    expect(waitsShown()).toEqual([{ until: end!.resetsAt }, { until: end!.resetsAt, isLeft: true }])
    end = null
    expect(await sm.goOnAfterBudget(true)).toBe(0)
    expect(sm.nextBudgetWait()).toBeNull()
    await sm.sendMessage('c1', 'Two', undefined, undefined, by('mia'))
    await until(() => turns.length === 1, 'the turn')
    expect(turns[0]).toContain('One')
    expect(managed.budgetWait).toBeUndefined()
  })

  it('leaves out a message that was taken back meanwhile', async () => {
    const managed = chat()
    await sm.sendMessage('c1', 'One', undefined, undefined, by('mia'))
    managed.messages.splice(0)
    end = null
    expect(await sm.goOnAfterBudget(true)).toBe(0)
    expect(managed.budgetWait).toBeUndefined()
    expect(turns).toEqual([])
  })

  it('is asked for nothing by an archived chat, which does not go on', async () => {
    const managed = chat()
    await sm.sendMessage('c1', 'One', undefined, undefined, by('mia'))
    managed.isArchived = true
    end = null
    expect([sm.nextBudgetWait(), await sm.goOnAfterBudget(true)]).toEqual([null, 0])
  })

  it('goes on with a chat that another one started, and with a step of a task; both count for whoever asked first', async () => {
    chat('c1', { worksFor: 'mia' })
    const child = chat('child', { parentSessionId: 'c1' })
    await sm.sendMessage('child', 'Go')
    expect(child.budgetWait).toEqual({ until: end!.resetsAt, messages: [child.messages[0].id] })
    expect(completions[0]).toMatchObject({ refused: true, goesOn: true })
    expect(sm.spendingOf('child')).toEqual({ payer: 'mia', work: 'chat' })
    end = null
    expect(await sm.goOnAfterBudget(true)).toBe(1)
    await until(() => completions.length === 2, 'the turn')
    expect(completions[1]).toMatchObject({ reason: 'complete', finalText: 'Done.' })
    expect(completions[1]).not.toHaveProperty('goesOn')
  })

  it('keeps no wait where somebody else goes on: Specs, a coordinator, a sub-task, a run of an automation that did not begin', async () => {
    const specs = chat('specs'); working('specs', { kind: 'specs', askedBy: 'mia', goesOnBy: 'sender' })
    const child = chat('child', { parentSessionId: 'c1' }); chat('c1'); working('child', { kind: 'chat', goesOnBy: 'sender' })
    const run = chat('run', { triggeredBy: { automationName: 'Nightly', automationId: 'a1', timestamp: 1 } })
    for (const id of ['specs', 'child', 'run']) await sm.sendMessage(id, 'Go')
    expect([specs, child, run].map(one => one.budgetWait)).toEqual([undefined, undefined, undefined])
    expect(completions.map(one => [one.refused, !!one.budgetEnd, one.goesOn])).toEqual([[true, true, undefined], [true, true, undefined], [true, true, undefined]])
    end = null
    expect(await sm.goOnAfterBudget(true)).toBe(0)
  })

  it('leaves a thread to its project, which goes on with it', async () => {
    const thread = chat('t1'); working('t1', { kind: 'thread', goesOnBy: 'thread' })
    await sm.sendMessage('t1', 'Build it', undefined, undefined, by('mia'))
    expect(thread.budgetWait).toEqual({ until: end!.resetsAt, isOfThread: true, messages: [thread.messages[0].id] })
    expect(waitsShown()).toEqual([{ until: end!.resetsAt, isOfThread: true }])
    sm.leaveBudgetWait('t1')
    expect(thread.budgetWait.isLeft).toBeUndefined()
    end = null
    expect([sm.nextBudgetWait(), await sm.goOnAfterBudget(true)]).toEqual([null, 0])
    expect(await sm.goOnWith('t1')).toEqual({ state: 'started' })
    await until(() => turns.length === 1, 'the turn')
  })

  it('goes on with a run of an automation that was cut, for the automation\'s person', async () => {
    const run = chat('run', { triggeredBy: { automationName: 'Nightly', automationId: 'a1', timestamp: 1 }, isProcessing: true })
    await sm.stopTurnAtBudget('run', end!)
    run.isProcessing = false; run.stopRequested = false; run.turnBudgetEnd = undefined
    expect(run.budgetWait).toEqual({ until: end!.resetsAt, isCut: true })
    expect(sm.spendingOf('run')).toEqual({ payer: 'automation:a1', work: 'automation' })
    end = null
    expect(await sm.goOnAfterBudget(true)).toBe(1)
    await until(() => turns.length === 1, 'the turn')
    expect(turns[0]).toContain(BUDGET_GO_ON_MESSAGE)
    expect(sm.spendingOf('run')).toEqual({ payer: 'automation:a1', work: 'automation' })
  })

  it('a budget that cannot be asked stops nothing', async () => {
    chat()
    setTurnBudgets(async () => { throw new Error('no connection') })
    await sm.sendMessage('c1', 'One', undefined, undefined, by('mia'))
    await until(() => turns.length === 1, 'the turn')
  })
})
