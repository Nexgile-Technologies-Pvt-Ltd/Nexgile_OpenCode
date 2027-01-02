/**
 * Where a thread works, as a person chooses it (MCH-2): for a thread before it starts, for one that waits for its machine, and what a
 * person says to the notes that a thread on a machine of its own wrote for the memory. And what the machine of a thread may ask of the
 * workspace: nothing but what is its thread's.
 */
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config'
import { createProject, getProjectMemoryPath, readProjectUsageRecords } from '@nexgile/shared/projects'
import { setRulesOfSessions } from '@nexgile/shared/rule-sets/in-force'
import { newThreadsId, readProjectChat, readThreadsIndex, threadMachineState, updateThreads, type ThreadMachinesOffer, type ThreadRecord } from '@nexgile/shared/threads'
import { ThreadsService, type ThreadsServiceHost } from '../service'
import type { FarTiming } from './home'
import type { HomeThreadRunner } from './home-runner'
import { LineError, type SeenMachine, type WorkspaceLine } from './line'
import { partOf, writePack } from './pack'

const SMALL = { size: 'small', cpus: 1, memoryMiB: 2048 } as const
const MEDIUM = { size: 'medium', cpus: 2, memoryMiB: 4096 } as const
let dir: string
let root: string
let slug: string
let offer: (ThreadMachinesOffer & { isOn: boolean; items: SeenMachine[] }) | Error
let asked: number
let ended: string[]
let services: ThreadsService[]
let restFails = 0
/** What the platform answers when it is asked for a machine; none: it is away. */
let start: (() => Promise<SeenMachine>) | undefined
/** What the machine answers when it is asked whether everything is told; none: it cannot be reached. */
let settle: ((usedWithinMs?: number) => object) | undefined

const make = (far = true, timing?: Partial<FarTiming>): ThreadsService => {
  const line: WorkspaceLine = {
    machines: async () => { asked++; if (offer instanceof Error) throw offer; return offer },
    start: async () => { if (start) return start(); throw new LineError('away', 'not now') },
    rest: async (id: string, how: string) => { ended.push(`${id} ${how}`); if (restFails-- > 0) throw new LineError('away', 'not now'); return undefined as never },
    call: async (_id: string, message: { kind: string; usedWithinMs?: number }) => {
      if (message.kind === 'settle' && settle) return settle(message.usedWithinMs)
      throw new LineError('away', 'not now')
    },
  } as never
  const made = new ThreadsService({
    resolveWorkspaceRoot: () => root,
    onChanged: () => {},
    settings: () => ({ maxAtOnce: 3 }),
    sessions: { getSession: () => undefined, deleteSession: async () => {}, onSessionComplete: () => () => {}, onSessionActivity: () => () => {} },
    ...(far ? {
      far: {
        line, workspaces: () => [{ id: 'ws', rootPath: root }], credentials: { list: async () => [], get: async () => null },
        // What the workspace does after its start is not looked at here
        chats: { waitForSessionsLoaded: () => new Promise(() => {}), sessionIdsOf: () => [], farThreadOf: () => undefined, keepFarSession: async () => {}, deleteSession: async () => {}, farSender: null },
        dataFolder: root, browserFolder: join(root, 'browser'), scratch: join(dir, 'scratch'), push: () => {}, ...(timing ? { timing } : {}),
      },
    } : {}),
  } as unknown as ThreadsServiceHost)
  services.push(made)
  return made
}
const thread = (id: string) => readThreadsIndex(root, slug).threads.find(th => th.id === id)!
function add(over: Partial<ThreadRecord> = {}): string {
  const id = newThreadsId('thr')
  updateThreads(root, slug, threads => {
    threads.push({ id, title: 'Voucher', task: 'Repair it.', createdAt: new Date().toISOString(), folder: dir, isolation: 'worktree', waitsFor: ['thr_never'], doneWhen: [], labels: [], ...over })
  })
  return id
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mch2-choice-'))
  root = join(dir, 'workspace')
  slug = createProject(root, { name: 'Shop' }).slug
  offer = { isOn: true, max: 3, sizes: [SMALL, MEDIUM], ownSize: 'small', items: [] }
  asked = 0
  ended = []
  services = []
  restFails = 0
  start = undefined
  settle = undefined
})
afterEach(async () => {
  for (const made of services) made.farThreads?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('what a page offers', () => {
  it('is what the platform has, asked once for many pages, and nothing with the switch off, on a desktop, or before the platform answered', async () => {
    const service = make()
    expect(await service.machinesOffer()).toEqual({ max: 3, sizes: [SMALL, MEDIUM], ownSize: 'small' })
    await Promise.all([service.machinesOffer(), service.machinesOffer()])
    expect(asked).toBe(1)
    expect(await make(false).machinesOffer()).toBeNull()

    offer = { isOn: false, max: 3, sizes: [SMALL], items: [] }
    expect(await make().machinesOffer()).toBeNull()
    offer = new LineError('not_offered', 'no')
    expect(await make().machinesOffer()).toBeNull()
    offer = new LineError('away', 'later')
    expect(await make().machinesOffer()).toBeNull()
  })

  it('has the machines on the first page that is opened after somebody turned them on', async () => {
    const service = make()
    offer = { isOn: false, max: 3, sizes: [SMALL], items: [] }
    expect(await service.machinesOffer()).toBeNull()
    const on = { max: 3, sizes: [SMALL] }
    offer = { isOn: true, items: [], ...on }
    setSystemTime(Date.now() + 31_000)
    try {
      expect(await service.machinesOffer()).toEqual(on)
    } finally {
      setSystemTime()
    }
  })
})

describe('who stops a thread while the platform is asked for its machine', () => {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Ann', '-c', 'user.email=ann@example.com', ...args], { cwd: dir, stdio: 'pipe' })
  afterEach(() => { removeTrustedFolder(dir) })
  const begins = () => {
    git('init', '-q', '-b', 'main')
    git('commit', '-q', '--allow-empty', '-m', 'first')
    addTrustedFolder(dir)
    return add({ waitsFor: [], worksOn: { own: true } })
  }

  it('whether it has any: the thread gets none', async () => {
    const id = begins()
    const service = make()
    const { far } = service.runner as HomeThreadRunner
    const isOffered = far.isOffered.bind(far)
    far.isOffered = async () => {
      const is = await isOffered()
      await service.runner.stop('ws', slug, id)
      return is
    }
    let asks = 0
    start = async () => { asks++; return { id: 'm1', threadId: id, state: 'starting', problem: null } as SeenMachine }
    await service.runner.schedule('ws', slug)
    expect(thread(id).stopped?.reason).toBe('person')
    expect(thread(id).machine).toBeUndefined()
    expect(asks).toBe(0)
  })

  it('for one: the machine that comes afterwards is deleted, and costs nothing', async () => {
    const id = begins()
    const service = make()
    let answer = (_seen: SeenMachine) => {}
    start = () => new Promise((resolve) => { answer = resolve })
    await service.runner.schedule('ws', slug)
    expect(thread(id).machine).toBeDefined()
    await service.runner.stop('ws', slug, id)
    expect(ended).toEqual([])
    answer({ id: 'm1', threadId: id, state: 'starting', problem: null } as SeenMachine)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(ended).toEqual(['m1 now'])
    expect(thread(id).machine).toBeUndefined()
    expect(thread(id).stopped?.reason).toBe('person')
  })
})

describe('a machine that sleeps', () => {
  it('and was deleted meanwhile is not named any more, once a page asked what there is; one that is there stays', async () => {
    const at = new Date().toISOString()
    const [gone, there] = [add({ sessionId: 's1', resolvedAt: at, machine: { at, id: 'm1', since: at, asleep: true } }), add({ sessionId: 's2', resolvedAt: at, machine: { at, id: 'm2', since: at, asleep: true } })]
    ;(offer as { items: SeenMachine[] }).items = [{ id: 'm2', threadId: there, state: 'stopped', problem: null }]
    const service = make()
    const { far } = service.runner as HomeThreadRunner
    far.projects = () => [{ workspaceId: 'ws', project: service.project('ws', slug) }]
    void far.waiting('ws', service.project('ws', slug), gone)
    void far.waiting('ws', service.project('ws', slug), there)
    await service.machinesOffer()
    expect(thread(gone).machine).toEqual({ at, asleep: true })
    expect(threadMachineState(thread(gone))).toBe('deleted')
    expect(thread(there).machine).toMatchObject({ id: 'm2', since: at })
    expect(threadMachineState(thread(there))).toBe('asleep')
  })
})

describe('the machine of a finished thread', () => {
  const OVER_MS = 30
  const report = { report: { outcome: 'finished', asked: 'Repair it.', did: 'Done.', summary: 'Done.', assumed: [], couldNotReach: [], doneWhen: [] }, at: new Date().toISOString() } as unknown as ThreadRecord['lastReport']
  /** A machine that nothing is on: it is let go without a question. */
  const finished = (over: Partial<ThreadRecord['machine'] & object> = {}, more: Partial<ThreadRecord> = {}) => {
    const at = new Date().toISOString()
    return add({ sessionId: 's1', lastReport: report, machine: { at, id: 'm1', since: at, ...over }, ...more })
  }
  const farOf = (service: ThreadsService) => {
    const { far } = service.runner as HomeThreadRunner
    far.projects = () => [{ workspaceId: 'ws', project: service.project('ws', slug) }]
    return far
  }
  const soon = (ms: number) => new Date(Date.now() + ms).toISOString()
  const settles = async (what: () => unknown, is: unknown) => {
    for (let i = 0; i < 100 && JSON.stringify(what()) !== JSON.stringify(is); i++) await Bun.sleep(10)
    expect(what()).toEqual(is)
  }

  it('goes when nobody uses it; while others may open its app it only sleeps, and goes when they may not any more', async () => {
    const service = make(true, { overMs: OVER_MS })
    const id = finished({ asleep: true })
    const far = farOf(service)
    far.shared('ws', service.project('ws', slug), id, soon(300))
    expect(thread(id).machine!.sharedUntil).toBeString()
    await Bun.sleep(OVER_MS * 4)
    expect(ended).toEqual([])
    await settles(() => ended, ['m1 over'])
  })

  it('goes at once when its address is ended, and when the thread is resolved', async () => {
    const service = make(true, { overMs: OVER_MS })
    const id = finished({ asleep: true })
    const far = farOf(service)
    far.shared('ws', service.project('ws', slug), id, soon(60_000))
    await Bun.sleep(OVER_MS * 3)
    expect(ended).toEqual([])
    far.shared('ws', service.project('ws', slug), id, null)
    expect(thread(id).machine!.sharedUntil).toBeUndefined()
    await settles(() => ended, ['m1 over'])

    const other = finished({ asleep: true, id: 'm2', sharedUntil: soon(60_000) }, { sessionId: 's2' })
    updateThreads(root, slug, threads => { threads.find(th => th.id === other)!.resolvedAt = new Date().toISOString() })
    far.mayRest('ws', service.project('ws', slug), other)
    await settles(() => ended, ['m1 over', 'm2 over'])
  })

  it('CTL-6: a model that a set of rules forbids stopped it: its machine hears once that it goes on, when the model is allowed again', async () => {
    let models: string[] | undefined = ['small-*']
    const rules = () => (models ? { rules: { models }, saidBy: { models: ['Strict'] } } : null)
    setRulesOfSessions(rules, rules)
    try {
      const service = make()
      const id = finished({}, { sessionId: 's1', stopped: { reason: 'rules', at: new Date().toISOString(), why: 'The model "big" is not allowed.', model: 'big' } })
      const told = () => farOf(service).waiting('ws', service.project('ws', slug), id).map((note) => note.do)
      await service.rulesChanged('ws')
      expect(told()).toEqual([])
      models = undefined
      await service.rulesChanged('ws')
      await service.rulesChanged('ws')
      expect(told()).toEqual(['resume'])
    } finally {
      setRulesOfSessions(null)
    }
  })

  it('is tried again when the platform does not answer, and not without a pause', async () => {
    const service = make(true, { overMs: OVER_MS })
    restFails = 2
    const id = finished({ asleep: true })
    farOf(service).mayRest('ws', service.project('ws', slug), id)
    await settles(() => ended, ['m1 over', 'm1 over', 'm1 over'])
    await Bun.sleep(OVER_MS * 3)
    expect(ended).toHaveLength(3)
  })

  it('goes when the thread is resolved although a page of it is open; not while it works, and one that finished stays for who uses it', async () => {
    const service = make(true, { overMs: OVER_MS })
    const far = farOf(service)
    let asks = 0
    settle = () => { asks++; return { ok: true, works: false, busy: true } }
    const used = finished()
    far.mayRest('ws', service.project('ws', slug), used)
    await settles(() => asks > 1, true)
    expect(ended).toEqual([])
    updateThreads(root, slug, threads => { threads.find(th => th.id === used)!.resolvedAt = new Date().toISOString() })
    far.mayRest('ws', service.project('ws', slug), used)
    await settles(() => ended, ['m1 over'])

    // It still writes its last words: asked again, and not without a pause
    asks = 0
    settle = () => { asks++; return { ok: true, works: true, busy: true } }
    const works = finished({ id: 'm2' }, { sessionId: 's2', resolvedAt: new Date().toISOString() })
    far.mayRest('ws', service.project('ws', slug), works)
    await Bun.sleep(OVER_MS * 5)
    expect(asks).toBeGreaterThan(1)
    expect(asks).toBeLessThanOrEqual(6)
    expect(ended).toEqual(['m1 over'])
    // A machine with the image of before says only that it is busy
    settle = () => ({ ok: true, busy: true })
    await Bun.sleep(OVER_MS * 2)
    expect(ended).toEqual(['m1 over'])
    settle = () => ({ ok: true, busy: false })
    await settles(() => ended, ['m1 over', 'm2 over'])
  })

  it('says its last words after it was let go: they are heard, and it sleeps, with all that it had told; another run of it is awake', async () => {
    const service = make(true, { overMs: 60_000 })
    const far = farOf(service)
    Object.assign((far as unknown as { host: { chats: object } }).host.chats, { waitForSessionsLoaded: async () => {} })
    settle = () => ({ ok: true, works: false, busy: false })
    const id = finished({}, { resolvedAt: new Date().toISOString(), resolvedBy: 'person' })
    const told = (run: string, branch: string) => far.take('m1', id, { kind: 'told', run, done: 0, record: { ...thread(id), branch } })
    await told('first', 'nexgile/a')
    await settles(() => ended, ['m1 over'])
    await settles(() => thread(id).machine!.settled, true)
    await told('first', 'nexgile/last')
    expect([thread(id).branch, thread(id).machine!.asleep, thread(id).machine!.settled]).toEqual(['nexgile/last', true, true])
    await told('second', 'nexgile/awake')
    expect([thread(id).branch, thread(id).machine!.asleep, thread(id).machine!.settled]).toEqual(['nexgile/awake', undefined, undefined])
  })

  it('goes, for twenty threads that finish at the same moment, and each is told once: its branch, its report and what it cost', async () => {
    const service = make(true, { overMs: 60_000 })
    const far = farOf(service)
    Object.assign((far as unknown as { host: { chats: object } }).host.chats, { waitForSessionsLoaded: async () => {} })
    settle = () => ({ ok: true, works: false, busy: false })
    const at = new Date().toISOString()
    const numbers = Array.from({ length: 20 }, (_, n) => n + 1)
    const ids = numbers.map(n => finished({ id: `m${n}` }, { sessionId: `s${n}`, resolvedAt: at, resolvedBy: 'person' }))
    const tell = (n: number) => far.take(`m${n}`, ids[n - 1]!, {
      kind: 'told', run: `run ${n}`, done: 0, record: { ...thread(ids[n - 1]!), branch: `nexgile/${n}` },
      entries: [{ id: `ent_${n}`, at, kind: 'thread_report', threadId: ids[n - 1]!, report: thread(ids[n - 1]!).lastReport!.report }],
      usage: [{ ts: n, sessionId: `s${n}`, costUsd: n, inputTokens: 1, outputTokens: 1 }],
    } as never)
    // An answer that got lost is told again, also while the others tell
    await Promise.all([...numbers, ...numbers].map(tell))
    await settles(() => [...ended].sort(), numbers.map(n => `m${n} over`).sort())
    expect(ids.map(id => thread(id).branch)).toEqual(numbers.map(n => `nexgile/${n}`))
    const project = service.project('ws', slug)
    expect(readProjectChat(root, slug).map(entry => entry.id).sort()).toEqual(numbers.map(n => `ent_${n}`).sort())
    expect(readProjectUsageRecords(project.folderPath).map(row => row.costUsd).sort((a, b) => a - b)).toEqual(numbers)
  })

  it('goes soon when another thread waits for a place, unless somebody uses it', async () => {
    const service = make(true, { overMs: 60_000, roomMs: OVER_MS })
    const far = farOf(service)
    const project = service.project('ws', slug)
    let isUsed = true
    const within: Array<number | undefined> = []
    settle = (usedWithinMs) => {
      within.push(usedWithinMs)
      return { ok: true, works: false, busy: isUsed }
    }
    const done = finished()
    far.mayRest('ws', project, done)
    await Bun.sleep(OVER_MS * 3)
    expect(ended).toEqual([])

    const waits = add({ sessionId: 's2', machine: { at: new Date().toISOString() } })
    offer = { isOn: true, max: 3, sizes: [SMALL, MEDIUM], ownSize: 'small', items: [{ id: 'm1', threadId: done, state: 'running' } as SeenMachine, { id: 'm2', threadId: waits, state: 'waiting', line: { place: 1, running: 3, max: 3 } } as SeenMachine] }
    far.mayRest('ws', project, waits)
    await (far as unknown as { lookNow(): Promise<void> }).lookNow()
    expect(thread(waits).machine!.line).toEqual({ place: 1, running: 3, max: 3 })
    await Bun.sleep(OVER_MS * 3)
    expect(ended).toEqual([])
    // whoever used it before that does not hold it any more: it was ten minutes, whoever waited
    expect(new Set(within)).toEqual(new Set([OVER_MS]))
    isUsed = false
    await settles(() => ended, ['m1 over'])
  })
})

describe('Works on, for one thread', () => {
  it('is kept until it starts, with a size of the plan, and goes back to what the workstream says', async () => {
    const service = make()
    const id = add()
    expect((await service.setThreadMachine('ws', slug, id, { own: true, size: 'medium' })).worksOn).toEqual({ own: true, size: 'medium' })
    expect(thread(id).worksOn).toEqual({ own: true, size: 'medium' })
    await expect(service.setThreadMachine('ws', slug, id, { own: true, size: 'large' })).rejects.toThrow('no machine of this size')
    await service.setThreadMachine('ws', slug, id, { own: false })
    expect(thread(id).worksOn).toEqual({ own: false })
    await service.setThreadMachine('ws', slug, id, null)
    expect(thread(id).worksOn).toBeUndefined()
  })

  it('is refused where there are no machines, and once the thread started, has its machine or is resolved', async () => {
    const id = add()
    await expect(make(false).setThreadMachine('ws', slug, id, { own: true })).rejects.toThrow('machine of the workspace here')
    offer = { isOn: false, max: 3, sizes: [SMALL], items: [] }
    await expect(make().setThreadMachine('ws', slug, id, { own: true })).rejects.toThrow('machine of the workspace here')
    offer = { isOn: true, max: 3, sizes: [SMALL], items: [] }
    const at = new Date().toISOString()
    for (const over of [{ sessionId: 's1' }, { resolvedAt: at }, { machine: { id: 'm1', since: at } as never, sessionId: 's1' }]) {
      const started = add(over)
      const service = make()
      await expect(service.setThreadMachine('ws', slug, started, { own: false })).rejects.toThrow('fixed once it has started')
      await expect(service.setThreadMachine('ws', slug, started, { own: true })).rejects.toThrow('fixed once it has started')
    }
    expect(thread(id).worksOn).toBeUndefined()
  })

  it('of one that waits for a machine: it works on the machine of the workspace after all, and gives its place in the line back', async () => {
    const id = add({ machine: { id: 'm1', askedAt: new Date().toISOString() } as never })
    const service = make()
    const changed = await service.setThreadMachine('ws', slug, id, { own: false })
    expect(changed).toMatchObject({ id, worksOn: { own: false } })
    expect(changed.machine).toBeUndefined()
    expect(thread(id).machine).toBeUndefined()
    // A second press finds the thread as the first one left it
    expect((await service.setThreadMachine('ws', slug, id, { own: false })).worksOn).toEqual({ own: false })
  })
})

describe('a note for the memory', () => {
  const note = (id: string, text: string) => ({ id, at: new Date().toISOString(), heading: '2026-12-31 · Voucher', text })
  const memory = () => (existsSync(getProjectMemoryPath(root, slug)) ? readFileSync(getProjectMemoryPath(root, slug), 'utf8') : '')

  it('goes into the memory of the workstream when a person keeps it, once, and nowhere when not', () => {
    const service = make()
    const id = add({ sessionId: 's1', wantsToRemember: [note('n1', 'The tests need port 3000.'), note('n2', 'Never mind.')] })
    expect(service.answerMemoryNote('ws', slug, id, 'n1', true).wantsToRemember?.map(({ id }) => id)).toEqual(['n2'])
    expect(memory()).toContain('## 2026-12-31 · Voucher\n\nThe tests need port 3000.')
    expect(() => service.answerMemoryNote('ws', slug, id, 'n1', true)).toThrow('decided this already')
    expect(memory().split('port 3000')).toHaveLength(2)
    expect(service.answerMemoryNote('ws', slug, id, 'n2', false).wantsToRemember).toBeUndefined()
    expect(memory()).not.toContain('Never mind')
  })
})

describe('what the machine of a thread may ask of the workspace', () => {
  /** A thread with a chat and a machine, another one beside it, and what the machine of the first one says. */
  const two = () => {
    const service = make()
    const { far } = service.runner as HomeThreadRunner
    far.projects = () => [{ workspaceId: 'ws', project: service.project('ws', slug) }]
    const at = new Date().toISOString()
    const [id, other] = ['m1', 'm2'].map(machine => add({ sessionId: `260101-chat-${machine}`, machine: { at, id: machine, since: at } })) as [string, string]
    const chatOf: Record<string, string> = { '260101-chat-m1': id, '260101-chat-m2': other }
    Object.assign((far as unknown as { host: { chats: object } }).host.chats, {
      waitForSessionsLoaded: async () => {}, sessionIdsOf: () => Object.keys(chatOf), farThreadOf: (chat: string) => chatOf[chat],
    })
    const pushed: unknown[] = []
    Object.assign((far as unknown as { host: object }).host, { push: (_workspace: string, { args }: { args: unknown[] }) => { pushed.push(args[0]) } })
    return { id, pushed, say: (message: object, machine = 'm1') => far.take(machine, id, message as never) }
  }
  const attachment = (path: string) => ({ kind: 'attachment', path, part: 0 })
  const file = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
    return path
  }

  it('a file that was sent to it, or pasted into the workstream; not one of another chat, a setting, or outside of the workspace', async () => {
    const { say } = two()
    const text = async (path: string) => Buffer.from((await say(attachment(path)) as { data: string }).data, 'base64').toString()
    expect(await text(file('sessions/260101-chat-m1/attachments/a.txt', 'mine'))).toBe('mine')
    expect(await text(file(`projects/${slug}/threads/pasted/b.txt`, 'pasted'))).toBe('pasted')
    for (const path of [
      file('sessions/260101-chat-m2/attachments/a.txt', 'of another thread'), file('sessions/260101-chat-m1/session.jsonl', 'its own chat'), file('config.json', '{}'),
      file(`projects/${slug}/threads/pasted-too/b.txt`, 'a folder beside it'), 'sessions/260101-chat-m1/attachments/../../260101-chat-m2/attachments/a.txt', '../outside.txt', '/etc/hostname',
    ]) await expect(say(attachment(path)), path).rejects.toThrow(/does not belong to the thread|not in its folder/)
  })

  it('to take the work of a repository of the thread, and no other', async () => {
    const { say } = two()
    const head = { place: 'work', folder: join(dir, 'another-repository'), branch: 'main', commit: 'a'.repeat(40) }
    const pack = await writePack(join(dir, 'pack'), [{ head, text: 'a bundle' }])
    await expect(say({ kind: 'files', id: 'p1', part: 0, parts: pack.parts, digest: pack.digest, data: partOf(pack.file, 0) })).rejects.toThrow('not one of the thread')
  })

  it('nothing as another machine than the one it has, and nothing of a run that is over', async () => {
    const { id, say } = two()
    const told = (run: string, branch: string) => ({ kind: 'told', run, done: 0, record: { ...thread(id), branch } })
    await say(told('first', 'nexgile/a'))
    expect(await say(told('second', 'nexgile/b'))).toEqual({ kind: 'not_known' })
    expect(await say(told('first', 'nexgile/c'), 'm2')).toEqual({ kind: 'not_known' })
    expect(await say(attachment(file('sessions/260101-chat-m1/attachments/a.txt', 'mine')), 'm2')).toEqual({ kind: 'not_known' })
    expect(thread(id).branch).toBe('nexgile/a')
  })

  it('that the pages read its chat again: once it is back, and after steps that it could not keep for them', async () => {
    const { pushed, say } = two()
    const again = { type: 'messages_restored', sessionId: '260101-chat-m1' }
    await say({ kind: 'told', run: 'first', done: 0 })
    expect(pushed).toEqual([again])
    await say({ kind: 'told', run: 'first', done: 0 })
    expect(pushed).toEqual([again])
    await say({ kind: 'told', run: 'first', done: 0, hasGap: true })
    expect(pushed).toEqual([again, again])
  })
})
