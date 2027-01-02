/**
 * CTL-6: what named sets of rules say for the threads of a workspace: how many work at the same time over all its workstreams, how many start in a day, and
 * whose sets hold for a thread. One that has no place says why, takes none, and goes on by itself; also after a restart.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RuleKind } from '@nexgile/platform-client'
import { forgetThreadSessions, getThreadReportCallbacks } from '@nexgile/shared/agent'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { createProject } from '@nexgile/shared/projects'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { HeldRules } from '@nexgile/shared/rule-sets/join'
import { getManagedSettings, isModelAllowed } from '@nexgile/shared/managed-settings'
import { forWorkFrom, type RulesInForce, setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { onRefusedWork, type RefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { newThreadsId, readThreadsIndex, type ThreadRecord, updateThreads } from '@nexgile/shared/threads'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { stateToTell, threadState } from '@nexgile/shared/threads/state'
import { threadStateLabelKey, threadStateLabelValues, waitBlockedBy } from '@nexgile/shared/threads/waits'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { fromField, heldBackBy, heldBackRefusal, heldBackText, ruledOutWish, threadFrom, threadsADay } from './rules'
import { ThreadsService } from './service'
import { ThreadWorktrees } from './worktrees'

const until = async (isDone: () => boolean, what: string) => {
  for (let i = 0; i < 600 && !isDone(); i++) await Bun.sleep(5)
  if (!isDone()) throw new Error(`timed out: ${what}`)
}
/** Sets of rules by what the work comes from; `*` holds for everybody's. */
let sets: Record<string, { name: string; rules: HeldRules }>
function rulesFor(from: readonly string[]): RulesInForce | null {
  const held = Object.entries(sets).filter(([key]) => key === '*' || from.includes(key)).map(([, set]) => set)
  if (!held.length) return null
  const rules: HeldRules = {}
  const saidBy: Partial<Record<RuleKind, string[]>> = {}
  for (const kind of ['threadsAtOnce', 'threadsADay'] as const) {
    const least = Math.min(...held.map(set => set.rules[kind] ?? Infinity))
    if (least === Infinity) continue
    rules[kind] = least
    saidBy[kind] = held.filter(set => set.rules[kind] === least).map(set => set.name)
  }
  const models = held.flatMap(set => (set.rules.models ? [set.rules.models] : []))[0]
  return { rules: { ...rules, ...(models && { models }) }, saidBy }
}

let dir: string
let root: string
let folder: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'thread-rules-'))
  root = join(dir, 'workspace')
  folder = join(dir, 'shop')
  mkdirSync(folder, { recursive: true })
  addTrustedFolder(folder)
  sets = {}
  setRulesOfSessions(() => rulesFor([]), rulesFor)
})
afterEach(() => {
  setRulesOfSessions(null)
  forgetThreadSessions()
  removeTrustedFolder(folder)
  rmSync(dir, { recursive: true, force: true })
})

describe('what the rules say', () => {
  it('knows where a thread comes from', () => {
    expect(threadFrom({})).toEqual([])
    expect(threadFrom({ from: ['person:erin'], scheduled: { taskId: 't1', name: 'Nightly', trigger: 'schedule' } })).toEqual(['person:erin', 'task:t1'])
    expect(threadFrom({ from: ['person:erin', 'door:chat'], outside: { door: 'chat', person: { id: 'erin' } } as never })).toEqual(['person:erin', 'door:chat'])
    expect([fromField([]), fromField(['a', 'a', 'b'])]).toEqual([undefined, ['a', 'b']])
    expect(fromField(Array.from({ length: 5_000 }, (_, n) => `person:${n}`))).toHaveLength(200)
  })

  it('says how many, whose set it is, and what to do', () => {
    expect(heldBackBy([], () => 1_000)).toBeUndefined()
    expect(threadsADay([])).toBeNull()
    sets = { 'person:erin': { name: 'Outside help', rules: { threadsAtOnce: 2, threadsADay: 1 } }, 'task:t1': { name: 'Strict', rules: { threadsAtOnce: 0, threadsADay: 0 } } }
    expect(heldBackBy(['person:mia'], () => 1_000)).toBeUndefined()
    expect(heldBackBy(['person:erin'], () => 1)).toBeUndefined()
    expect(heldBackBy(['person:erin'], () => 2)).toEqual({ atOnce: 2, sets: ['Outside help'] })
    // The strictest of all that it comes from
    expect(heldBackBy(['person:erin', 'task:t1'], () => 0)).toEqual({ atOnce: 0, sets: ['Strict'] })
    expect(heldBackText({ atOnce: 1, sets: ['A', 'B'] })).toBe('at most 1 thread may work in this workspace at the same time (sets of rules: A, B)')
    expect(heldBackRefusal({ atOnce: 2, sets: ['A'] })).toBe('This thread cannot go on now: at most 2 threads may work in this workspace at the same time (set of rules: A). Send this again when another thread has stopped or finished.')
    expect(heldBackRefusal({ atOnce: 0, sets: [] })).toBe('This thread cannot go on now: no thread may work in this workspace now. Ask whoever looks after the rules.')
    expect(threadsADay(['person:erin'])).toEqual({ most: 1, refusal: 'This workspace started 1 thread today, and may not start more until tomorrow (set of rules: Outside help).' })
    expect(threadsADay(['task:t1'])).toEqual({ most: 0, refusal: 'No thread may start in this workspace (set of rules: Strict).' })
  })
})

/** What a cheap model wrote: the person would have entered a key that was there. */
const WAITS_FOR_KEY = { outcome: 'blocked', summary: 'SIGNING_KEY is empty, so nothing is signed.', waitsOn: 'The person makes SIGNING_KEY available.', couldNotReach: [] as string[] } as const
const CAREFUL: RulesInForce = { rules: { secrets: ['PACKAGE_*'], network: ['registry.npmjs.org', '*.python.test:8443'] }, saidBy: { secrets: ['Careful'], network: ['Careful', 'No strangers'] } }

describe('a report that waits for what the rules hold back', () => {
  const told = (report: Partial<Parameters<typeof ruledOutWish>[1]>, held: RulesInForce | null = CAREFUL) => {
    setRulesOfSessions((id) => (id === 's1' ? held : null))
    return ruledOutWish('s1', { ...WAITS_FOR_KEY, ...report })
  }

  it('hears which rules hold the key back, and not whether somebody entered it', () => {
    const answer = told({})
    expect(answer).toContain('they do not let SIGNING_KEY through to this chat (set of rules: Careful), whether somebody entered it or not.')
    expect(answer).toContain('Settings > Rule sets')
    expect(answer).toContain('with the same outcome')
    expect(answer).not.toContain('sets of rules')
    // wherever the report says it
    for (const report of [{ question: { text: 'May I have SIGNING_KEY?', suggestions: [] } }, { couldNotReach: ['SIGNING_KEY (empty)'] }]) expect(told({ summary: 'No key.', waitsOn: undefined, ...report })).toContain('SIGNING_KEY')
  })

  it('hears the same of an address, and both at once', () => {
    const answer = told({ couldNotReach: ['https://partner.test/a.json: 403', 'https://partner.test/b', 'http://mail.python.test:8443/x', 'https://registry.npmjs.org/left-pad: 500', 'https://pypi.python.test, not there'] })
    expect(answer).toContain('do not let SIGNING_KEY through')
    expect(answer).toContain('they do not let it reach partner.test, pypi.python.test (sets of rules: Careful, No strangers).')
  })

  it('hears nothing when it is not about the rules, or when the person reads it already', () => {
    expect(told({ outcome: 'finished' })).toBe('')
    // the rules let it through: it is really not there
    expect(told({ summary: 'PACKAGE_TOKEN is empty.', waitsOn: undefined })).toBe('')
    expect(told({ waitsOn: 'An admin lets SIGNING_KEY through in Settings > Rule sets (Careful).' })).toBe('')
    expect(told({ summary: 'The API and the README disagree.', waitsOn: 'A DECISION of the person.' })).toBe('')
    expect(told({}, null)).toBe('')
    expect(told({}, { rules: { mode: 'ask' }, saidBy: { mode: ['Careful'] } })).toBe('')
    // the workspace has not got its rules yet: no set that somebody could change
    expect(told({}, { rules: { secrets: [], network: [] }, saidBy: {}, because: 'this workspace has not got its rules yet' })).toBe('')
  })

  it('names a few, and each once', () => {
    const many = Array.from({ length: 9 }, (_, n) => `KEY_${n}`)
    expect(told({ summary: [...many, ...many].join(' '), waitsOn: undefined })).toContain('do not let KEY_0, KEY_1, KEY_2, KEY_3, KEY_4 through')
  })
})

describe('threads', () => {
  let sessions: ReturnType<typeof fakeSessions>
  let service: ThreadsService

  function fakeSessions() {
    const complete = new Set<(evt: SessionCompletionEvent) => void>()
    const state = {
      created: [] as Array<CreateSessionOptions & { id: string }>,
      sent: [] as Array<{ sessionId: string; text: string }>,
      cancelled: [] as string[],
      /** The people behind a chat now. */
      behind: {} as Record<string, string[]>,
      also: [] as Array<[string, readonly string[]]>,
      end: (sessionId: string, more: Partial<SessionCompletionEvent> = {}) => { for (const listener of [...complete]) listener({ sessionId, workspaceId: 'ws', reason: 'complete', finalText: 'Done.', ...more }) },
      api: {
        createSession: async (_ws: string, options?: CreateSessionOptions) => {
          const id = `${prefix}${state.created.length + 1}`
          state.created.push({ ...options!, id })
          return { id } as never
        },
        sendMessage: async (sessionId: string, text: string) => { state.sent.push({ sessionId, text }) },
        onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => { complete.add(listener); return () => { complete.delete(listener) } },
        onSessionActivity: () => () => {},
        cancelProcessing: async (sessionId: string) => { state.cancelled.push(sessionId); state.end(sessionId, { reason: 'interrupted', finalText: undefined }) },
        isWaitingForPerson: () => false,
        getSession: async (id: string) => ({ id, isProcessing: false }) as never,
        getSessionSnapshot: (id: string) => ({ id, tokenUsage: { inputTokens: 0, outputTokens: 1, totalTokens: 0, contextTokens: 0, costUsd: 0 } }) as never,
        getProjectUsage: async () => null as never,
        setSessionThinkingLevel: () => {},
        comesFrom: (id: string) => state.behind[id] ?? [],
        modelNotAllowedNow: (id: string) => (forWorkFrom(state.behind[id] ?? [], () => isModelAllowed(getManagedSettings(), 'big')) ? null : { model: 'big', why: 'The model "big" is not allowed (set of rules: Strict).', isBySet: true }),
        alsoFrom: (id: string, from: readonly string[]) => { state.also.push([id, from]) },
      },
    }
    return state
  }
  let prefix = 's'
  const start = () => {
    sessions = fakeSessions()
    service = new ThreadsService({
      resolveWorkspaceRoot: () => root,
      workspaceRoots: () => [root],
      sessions: sessions.api as never,
      settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 5, defaultIsolation: 'folder' }),
      onChanged: () => {},
      worktrees: new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') }),
    })
  }
  const restart = () => { forgetThreadSessions(); prefix = 'r'; start() }

  let shop: { slug: string; id: string }
  let blog: { slug: string; id: string }
  beforeEach(() => {
    prefix = 's'
    start()
    shop = createProject(root, { name: 'Shop', workingDirectory: folder })
    blog = createProject(root, { name: 'Blog', workingDirectory: folder })
    // Today, also just after midnight
    clock = Math.max(Date.now() - 1_000_000, new Date().setHours(0, 0, 0, 0))
  })
  let clock = 0
  const add = (project: { slug: string }, title: string, over: Partial<ThreadRecord> = {}) => {
    clock += 1_000
    const thread: ThreadRecord = { id: newThreadsId('thr'), title, task: title, createdAt: new Date(clock).toISOString(), folder, isolation: 'folder', waitsFor: [], doneWhen: [], labels: [], ...over }
    updateThreads(root, project.slug, threads => { threads.push(thread) })
    return thread.id
  }
  const of = (project: { slug: string }, id: string) => readThreadsIndex(root, project.slug).threads.find(one => one.id === id)!
  const states = (project: { slug: string }) => readThreadsIndex(root, project.slug).threads.map(threadState)
  const finish = async (project: { slug: string }, id: string) => {
    const { sessionId } = of(project, id)
    await getThreadReportCallbacks(sessionId!)!.report({ outcome: 'finished', summary: 'Done.', did: '' })
    sessions.end(sessionId!)
  }
  const atOnce = (threadsAtOnce: number, name = 'Strict') => { sets = { '*': { name, rules: { threadsAtOnce } } } }

  it('no more than the number work, over all workstreams; the oldest goes on first', async () => {
    atOnce(2)
    const [s1, s2, b1, s3] = [add(shop, 'S1'), add(shop, 'S2'), add(blog, 'B1'), add(shop, 'S3')]
    await service.runner.schedule('ws', shop.id)
    await service.runner.schedule('ws', blog.id)
    expect([states(shop), states(blog)]).toEqual([['working', 'working', 'queued'], ['queued']])
    expect(of(blog, b1).heldBack).toEqual({ atOnce: 2, sets: ['Strict'] })
    expect([threadStateLabelKey(of(blog, b1)), threadStateLabelValues(of(blog, b1))]).toEqual(['threads.state.waitsForRules', { count: 2 }])
    // The place goes to the one of the other workstream, which waited longer than S3
    await finish(shop, s1)
    await until(() => threadState(of(blog, b1)) === 'working', 'B1')
    expect(of(blog, b1).heldBack).toBeUndefined()
    expect(threadState(of(shop, s3))).toBe('queued')
    await finish(blog, b1)
    await until(() => threadState(of(shop, s3)) === 'working', 'S3')
    expect([s2, s3].map(id => threadState(of(shop, id)))).toEqual(['working', 'working'])
  })

  it('a thread that waits for a key hears once which rules hold it back, and its second report stands', async () => {
    const id = add(shop, 'Sign')
    await service.runner.schedule('ws', shop.id)
    const { sessionId } = of(shop, id)
    setRulesOfSessions((session) => (session === sessionId ? CAREFUL : null), rulesFor)
    const report = async (waits: string) => (await getThreadReportCallbacks(sessionId!)!.report({ outcome: 'blocked', summary: WAITS_FOR_KEY.summary, did: '', waits_on: waits })).message
    const first = await report('SIGNING_KEY')
    expect(first).toContain('Report recorded (blocked).')
    expect(first).toContain('(set of rules: Careful)')
    expect(await report('Still SIGNING_KEY')).toEndWith('End your turn now.')
    sessions.end(sessionId!)
    await until(() => of(shop, id).lastReport !== undefined, 'the report')
    expect(of(shop, id).lastReport!.report).toMatchObject({ outcome: 'blocked', waitsOn: 'Still SIGNING_KEY' })
  })

  it('two workstreams that begin at the same moment do not both take the last place', async () => {
    atOnce(1)
    for (let n = 0; n < 6; n++) { add(shop, `S${n}`); add(blog, `B${n}`) }
    for (let done = 0; done < 12; done++) {
      await Promise.all([service.runner.schedule('ws', shop.id), service.runner.schedule('ws', blog.id), service.runner.schedule('ws', shop.slug)])
      const working = [shop, blog].flatMap(project => readThreadsIndex(root, project.slug).threads.filter(th => threadState(th) === 'working').map(th => ({ project, id: th.id })))
      expect(working).toHaveLength(1)
      await finish(working[0]!.project, working[0]!.id)
      await Bun.sleep(5)
    }
    await until(() => sessions.created.length === 12, 'all had their place')
    // In the order in which they were made
    expect(sessions.sent.map(one => /\b([SB]\d)\b/.exec(one.text)?.[1])).toEqual(Array.from({ length: 6 }, (_, n) => [`S${n}`, `B${n}`]).flat())
  })

  it('0: none starts, also after a restart; with a higher number they start by themselves', async () => {
    atOnce(0, 'Closed')
    const [a, b] = [add(shop, 'A'), add(blog, 'B')]
    await Promise.all([service.runner.schedule('ws', shop.id), service.runner.schedule('ws', blog.id)])
    expect(sessions.created).toEqual([])
    restart()
    await service.rulesChanged('ws')
    expect([threadState(of(shop, a)), threadState(of(blog, b))]).toEqual(['queued', 'queued'])
    atOnce(1)
    await service.rulesChanged('ws')
    expect([threadState(of(shop, a)), of(blog, b).heldBack]).toEqual(['working', { atOnce: 1, sets: ['Strict'] }])
    sets = {}
    await service.rulesChanged('ws')
    expect([threadState(of(blog, b)), of(blog, b).heldBack]).toEqual(['working', undefined])
  })

  it('holds only for whom the set holds: what others began goes past', async () => {
    sets = { 'person:erin': { name: 'Outside help', rules: { threadsAtOnce: 1 } } }
    const [e1, e2, m1, m2] = [add(shop, 'E1', { from: ['person:erin'] }), add(shop, 'E2', { from: ['person:erin'] }), add(shop, 'M1', { from: ['person:mia'] }), add(shop, 'M2')]
    await service.runner.schedule('ws', shop.id)
    expect([e1, e2, m1, m2].map(id => threadState(of(shop, id)))).toEqual(['working', 'queued', 'working', 'working'])
    // Whoever writes to a chat now counts too
    sessions.behind[of(shop, m1).sessionId!] = ['person:erin']
    expect(service.runner.heldByRules((service as never as { runner: { resolve(ws: string, id: string): never } }).runner.resolve('ws', shop.id), of(shop, m1))).toEqual({ atOnce: 1, sets: ['Outside help'] })
  })

  it('a lower number stops the newest with the reason, and they go on by themselves, with what waited', async () => {
    const ids = [add(shop, 'S1'), add(blog, 'B1'), add(shop, 'S2')]
    await Promise.all([service.runner.schedule('ws', shop.id), service.runner.schedule('ws', blog.id)])
    expect([states(shop), states(blog)]).toEqual([['working', 'working'], ['working']])
    atOnce(1)
    await service.rulesChanged('ws')
    expect(sessions.cancelled).toHaveLength(2)
    const [s1, b1, s2] = [of(shop, ids[0]!), of(blog, ids[1]!), of(shop, ids[2]!)]
    expect([threadState(s1), threadState(b1), threadState(s2)]).toEqual(['working', 'stopped', 'stopped'])
    expect(b1).toMatchObject({ stopped: { reason: 'rules' }, heldBack: { atOnce: 1, sets: ['Strict'] } })
    expect(JSON.stringify([b1.lastReport, b1.stopped])).toContain('at most 1 thread may work in this workspace at the same time (set of rules: Strict)')
    // Whoever follows it from outside hears that it waits, not that it is over
    expect(stateToTell(b1)).toBe('queued')
    // Nothing is stopped twice
    await service.rulesChanged('ws')
    expect(sessions.cancelled).toHaveLength(2)

    // The coordinator's words wait beside it
    service.runner.messageThread('ws', blog.id, b1.id, 'Look at the header too.', { runStopped: true })
    expect(sessions.sent.filter(one => one.sessionId === b1.sessionId)).toHaveLength(1)
    await finish(shop, s1.id)
    await until(() => threadState(of(blog, b1.id)) === 'working', 'B1 goes on')
    expect(of(blog, b1.id).heldBack).toBeUndefined()
    expect(of(blog, b1.id).pendingNotes).toBeUndefined()
    await until(() => sessions.sent.filter(one => one.sessionId === b1.sessionId).length === 2, 'its words')
    expect(sessions.sent.filter(one => one.sessionId === b1.sessionId).at(-1)!.text).toContain('Look at the header too.')
    expect(threadState(of(shop, s2.id))).toBe('stopped')
    sets = {}
    await service.rulesChanged('ws')
    expect(threadState(of(shop, s2.id))).toBe('working')
  })

  it('a model that is not allowed any more stops a thread with the reason, once, and it goes on by itself when the model is allowed again', async () => {
    const only = (...models: string[]) => { sets = { '*': { name: 'Strict', rules: { models } } } }
    const stop = (id: string) => sessions.end(of(shop, id).sessionId!, { reason: 'interrupted', finalText: undefined, errorText: 'The model "big" is not allowed (set of rules: Strict).' })
    const [a, b, c, d] = [add(shop, 'A'), add(shop, 'B'), add(shop, 'C'), add(shop, 'D')]
    await service.runner.schedule('ws', shop.id)
    only('small')
    for (const id of [a, b, c]) stop(id)
    // Its turn ended by itself in that moment: nothing stopped it
    await finish(shop, d)
    await service.rulesChanged('ws')
    expect([a, b, c, d].map(id => threadState(of(shop, id)))).toEqual(['stopped', 'stopped', 'stopped', 'finished'])
    expect(of(shop, a)).toMatchObject({ stopped: { reason: 'rules', model: 'big', why: 'The model "big" is not allowed (set of rules: Strict).' }, lastReport: { report: { outcome: 'stopped', summary: 'Stopped by a set of rules: The model "big" is not allowed (set of rules: Strict).' } } })
    expect(threadStateLabelKey(of(shop, a))).toBe('threads.state.stoppedByRules')
    expect(waitBlockedBy(of(shop, a))).toBeUndefined()
    const sent = () => sessions.sent.length
    const before = sent()
    // Asked for by hand meanwhile: it is refused again, and not tried again and again
    await service.runner.resumeStopped('ws', shop.id, [a])
    expect(sent()).toBe(before + 1)
    sessions.end(of(shop, a).sessionId!, { reason: 'error', finalText: undefined, errorText: 'no' })
    await service.runner.schedule('ws', shop.id)
    expect([threadState(of(shop, a)), sent()]).toEqual(['stopped', before + 1])
    // The person ended this one
    updateThreads(root, shop.slug, threads => { threads.find(one => one.id === c)!.resolvedAt = new Date().toISOString() })
    only('small', 'b*')
    sets['*']!.rules.threadsAtOnce = 1
    await service.rulesChanged('ws')
    expect([a, b, c].map(id => threadState(of(shop, id)))).toEqual(['working', 'stopped', 'resolved'])
    expect(of(shop, a).stopped).toBeUndefined()
    // After a restart too, as soon as there is a place
    restart()
    sets = {}
    await service.rulesChanged('ws')
    expect(threadState(of(shop, b))).toBe('working')
  })

  it('what a rule stopped goes on after a restart', async () => {
    const [a, b] = [add(shop, 'A'), add(shop, 'B')]
    await service.runner.schedule('ws', shop.id)
    atOnce(1)
    await service.rulesChanged('ws')
    await finish(shop, a)
    await Bun.sleep(20)
    atOnce(0)
    await service.rulesChanged('ws')
    expect(threadState(of(shop, b))).toBe('stopped')
    restart()
    sets = {}
    await service.rulesChanged('ws')
    expect(threadState(of(shop, b))).toBe('working')
    expect(sessions.sent.map(one => one.sessionId)).toEqual([of(shop, b).sessionId!])
  })

  it('a person\'s Stop and the end of a thread win: neither goes on by itself', async () => {
    const [a, b, c] = [add(shop, 'A'), add(shop, 'B'), add(shop, 'C')]
    await service.runner.schedule('ws', shop.id)
    atOnce(0)
    await service.rulesChanged('ws')
    expect(states(shop)).toEqual(['stopped', 'stopped', 'stopped'])
    await service.runner.resolveThread('ws', shop.id, b).catch(() => {})
    sets = {}
    await service.runner.stop('ws', shop.id, c)
    await service.rulesChanged('ws')
    expect(threadState(of(shop, a))).toBe('working')
    expect(threadState(of(shop, b))).not.toBe('working')
  })

  it('a person who writes to a thread without a place hears why and keeps their words', async () => {
    const [a, b] = [add(shop, 'A'), add(shop, 'B')]
    await service.runner.schedule('ws', shop.id)
    await finish(shop, a)
    atOnce(1)
    const send = () => service.runner.sendFromPerson('ws', shop.id, a, 'And the footer?', {})
    await expect(send()).rejects.toThrow('This thread cannot go on now: at most 1 thread may work in this workspace at the same time (set of rules: Strict). Send this again when another thread has stopped or finished.')
    expect(of(shop, a).heldBack).toBeUndefined()
    expect(threadState(of(shop, a))).toBe('finished')
    // One that works takes them as ever
    await service.runner.sendFromPerson('ws', shop.id, b, 'Faster, please.', {})
    await finish(shop, b)
    await send()
    expect(threadState(of(shop, a))).toBe('working')
  })

  it('the runs of a scheduled task: its set holds for them, and what came through a door before counts on', async () => {
    sets = { 'task:nightly': { name: 'Nightly work', rules: { threadsAtOnce: 1, threadsADay: 2 } }, 'door:address': { name: 'From outside', rules: { threadsAtOnce: 0 } } }
    const run = (over: Record<string, unknown> = {}) => service.startScheduledRun('ws', shop.id, { taskId: 'nightly', name: 'Audit', prompt: 'Check it.', trigger: 'schedule', runMode: 'inside_thread', ...over } as never) as { threadId: string; skipped?: string }
    add(blog, 'By hand')
    await service.runner.schedule('ws', blog.id)
    const { threadId } = run()
    await service.runner.schedule('ws', shop.id)
    expect(of(shop, threadId)).toMatchObject({ from: ['task:nightly'], heldBack: { atOnce: 1, sets: ['Nightly work'] } })
    // A person's own thread goes past it
    const mine = add(shop, 'Mine')
    await service.runner.schedule('ws', shop.id)
    expect(threadState(of(shop, mine))).toBe('working')
    // Three have started today, two of them by hand: the task may start none any more
    updateThreads(root, shop.slug, threads => { threads.find(th => th.id === threadId)!.resolvedAt = new Date().toISOString() })
    expect(run()).toEqual({ skipped: 'This workspace started 2 threads today, and may not start more until tomorrow (set of rules: Nightly work).' } as never)
    updateThreads(root, shop.slug, threads => { delete threads.find(th => th.id === threadId)!.resolvedAt })
    // The next run goes on in its thread, and came from outside: from now on it is held by that set too
    updateThreads(root, shop.slug, (threads) => {
      const th = threads.find(one => one.id === threadId)!
      Object.assign(th, { sessionId: 's9', running: false, lastReport: { at: th.createdAt, report: { outcome: 'finished', summary: 'Done.', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } } })
    })
    run({ trigger: 'address', start: { id: 'x1', name: 'CI', at: new Date().toISOString() } })
    await service.runner.schedule('ws', shop.id)
    expect(of(shop, threadId)).toMatchObject({ from: expect.arrayContaining(['task:nightly', 'door:address']), heldBack: { atOnce: 0, sets: ['From outside'] } })
    expect(sessions.sent.filter(one => one.sessionId === 's9')).toEqual([])
    expect(of(shop, threadId).pendingNotes).toHaveLength(1)
    run()
    await service.runner.schedule('ws', shop.id)
    expect(of(shop, threadId).from).toContain('door:address')
    sets = {}
    await service.rulesChanged('ws')
    await until(() => sessions.sent.some(one => one.sessionId === 's9'), 'it goes on')
    expect(sessions.also).toContainEqual(['s9', expect.arrayContaining(['task:nightly', 'door:address'])])
  })

  it('a day over a limit says so in the chat of the workstream, whose limit it is, and counts all workstreams', () => {
    sets = { 'person:erin': { name: 'Outside help', rules: { threadsADay: 1 } } }
    expect([service.dailyCapRefusal(['person:erin']), service.dailyCapRefusal()]).toEqual([null, null])
    add(blog, 'One', { createdAt: new Date().toISOString() })
    const told: RefusedWork[] = []
    onRefusedWork(one => { told.push(one) })
    expect(service.dailyCapRefusal(['person:mia'])).toBeNull()
    expect(service.dailyCapRefusal(['person:erin', 'person:mia'])).toBe('This workspace started 1 thread today, and may not start more until tomorrow (set of rules: Outside help).')
    onRefusedWork(null)
    expect(told).toEqual([{ by: 'rules', what: 'threadsADay', from: ['person:erin', 'person:mia'] }])
  })
})
