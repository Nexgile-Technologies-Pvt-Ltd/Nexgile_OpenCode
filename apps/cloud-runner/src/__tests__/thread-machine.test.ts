/** MCH-2: the platform's answers as the engine understands them, and who may call what on the machine of a thread. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { RESOURCE_CLASS_NAMES } from '@nexgile/platform-client'
import { THREAD_MACHINE_SIZES } from '@nexgile/shared/threads/machines'
import { registerThreadLineHandlers, bringGuest, createHome, machineLine, workspaceLine } from '../thread-machine.ts'
import { setLogWriters } from '../log.ts'

let restoreLog: () => void
let platform: ReturnType<typeof Bun.serve>
let answer: { status: number; body: unknown }
let asked: { method: string; path: string; auth: string | null; body: unknown }[]
let dir: string
const api = { get baseUrl() { return `http://127.0.0.1:${platform.port}` }, token: () => 'nrs_test' }
const machine = { id: crypto.randomUUID(), threadId: 'thr_1', state: 'running' as const, problem: null }
/** What the platform says of a machine is more than the engine has to know. */
const asPlatformSays = {
  ...machine, retryAt: null, resourceClass: 'large', cpus: 4, memoryMiB: 8192, diskGiB: 20, line: null, readySeconds: 9, ranSeconds: 60, costMicroUsd: null, startedBy: null,
  createdAt: '2026-12-31T00:00:00.000Z', overAt: null, deleteAt: null, isKept: false, canChange: true,
}

beforeAll(() => {
  const quiet = () => {}
  restoreLog = setLogWriters({ info: quiet, warn: quiet, error: quiet })
  dir = mkdtempSync(join(tmpdir(), 'thread-machine-'))
  platform = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const text = await request.text()
      asked.push({ method: request.method, path: new URL(request.url).pathname, auth: request.headers.get('authorization'), body: text ? JSON.parse(text) as unknown : undefined })
      return Response.json(answer.body, { status: answer.status })
    },
  })
})
afterAll(async () => {
  restoreLog()
  await platform.stop(true)
  rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => { asked = [] })
const refuses = (status: number, reason?: string, code = 'conflict', detail?: string) => {
  answer = { status, body: { error: { code, message: 'Words for a person.', details: { ...(reason ? { reason } : {}), ...(detail ? { code: detail } : {}) } } } }
}
const saidBy = (work: Promise<unknown>) => work.then(() => 'went well', (error: { reason?: string; code?: string }) => [error.reason, error.code])

describe('the workspace asks the platform', () => {
  const line = workspaceLine(api)
  const person = crypto.randomUUID()

  it('for a machine, for its rest and for an answer of it', async () => {
    answer = { status: 200, body: { machine: asPlatformSays } }
    expect(await line.start({ threadId: 'thr_1', size: 'large', userId: person })).toEqual({ ...machine, size: 'large' })
    await line.rest(machine.id, 'over', person)
    answer = { status: 200, body: { answer: { ok: true } } }
    expect(await line.call(machine.id, { kind: 'state' } as never, { userId: null, timeoutMs: 1_000 })).toEqual({ ok: true })
    expect(asked.map(({ path, auth, body }) => [path, auth, body])).toEqual([
      ['/internal/v1/runner/thread-machines/start', 'Bearer nrs_test', { threadId: 'thr_1', resourceClass: 'large', userId: person }],
      ['/internal/v1/runner/thread-machines/rest', 'Bearer nrs_test', { machineId: machine.id, how: 'over', userId: person }],
      ['/internal/v1/runner/thread-machines/call', 'Bearer nrs_test', { machineId: machine.id, userId: null, timeoutMs: 1_000, message: { kind: 'state' } }],
    ])
  })

  it('for the machines there are, the sizes to choose from, and the place of one that waits', async () => {
    const place = { id: crypto.randomUUID(), place: 2, waiting: 2, aboutSeconds: 60, running: 3, max: 3 }
    answer = { status: 200, body: { isOn: true, max: 3, sizes: ['small', 'medium'], ownSize: 'medium', items: [{ ...asPlatformSays, state: 'waiting', line: place }] } }
    expect(await line.machines()).toEqual({
      isOn: true, max: 3, ownSize: 'medium', sizes: [{ size: 'small', cpus: 1, memoryMiB: 2048 }, { size: 'medium', cpus: 2, memoryMiB: 4096 }],
      items: [{ ...machine, state: 'waiting', size: 'large', line: { place: 2, running: 3, max: 3 } }],
    })
    // A platform from before the sizes were said
    answer = { status: 200, body: { isOn: false, max: null, items: [] } }
    expect(await line.machines()).toMatchObject({ isOn: false, max: null, items: [], sizes: THREAD_MACHINE_SIZES.map(size => ({ size })) })
  })

  it('a machine that is not offered is not waited for, one that has no place yet is', async () => {
    const start = () => saidBy(line.start({ threadId: 'thr_1', userId: null }))
    for (const [status, reason, means] of [
      [409, 'thread_machine_deleting', 'away'], [409, 'too_many_thread_machines', 'away'], [429, undefined, 'away'], [503, undefined, 'away'],
      [403, 'forbidden_role', 'not_offered'], [409, 'thread_machines_off', 'not_offered'], [404, 'not_found', 'not_offered'],
    ] as const) {
      refuses(status, reason)
      expect([status, reason, (await start())[0]]).toEqual([status, reason, means])
    }
  })

  it('a call says why it did not come back', async () => {
    const call = () => saidBy(line.call(machine.id, { kind: 'state' } as never, { userId: null, timeoutMs: 1_000 }))
    refuses(409, 'asleep')
    expect(await call()).toEqual(['asleep', undefined])
    refuses(409, 'away')
    expect(await call()).toEqual(['away', undefined])
    refuses(404, 'not_found', 'not_found')
    expect((await call())[0]).toBe('asleep')
    refuses(409, 'refused', 'conflict', 'FORBIDDEN_ROLE')
    expect(await call()).toEqual(['refused', 'FORBIDDEN_ROLE'])
    refuses(502)
    expect((await call())[0]).toBe('away')
    answer = { status: 200, body: { answer_of_a_later_version: 1 } }
    expect((await call())[0]).toBe('away')
    // Asked once: whoever asks decides whether to ask again
    expect(asked).toHaveLength(6)
  })

  it('a machine that is gone already needs no rest', async () => {
    refuses(404)
    await line.rest(machine.id, 'now', null)
    refuses(409)
    expect((await saidBy(line.rest(machine.id, 'now', null)))[0]).toBe('refused')
  })
})

describe('the machine of a thread asks its workspace', () => {
  it('a workspace that is deleted, or runs an older version, knows no thread for it', async () => {
    const home = () => machineLine(api).home({ kind: 'state' } as never, { wake: true, timeoutMs: 1_000 })
    refuses(404)
    expect(await home()).toEqual({ kind: 'not_known' })
    refuses(409, 'refused', 'conflict', 'CHANNEL_NOT_FOUND')
    expect(await home()).toEqual({ kind: 'not_known' })
    refuses(409, 'refused', 'conflict', 'HANDLER_ERROR')
    expect(await saidBy(home())).toEqual(['refused', 'HANDLER_ERROR'])
    refuses(409, 'asleep')
    expect(await saidBy(home())).toEqual(['asleep', undefined])
  })

  it('without a thread, nothing runs: no sign-in is asked for, and a message is not known', async () => {
    answer = { status: 200, body: { answer: { kind: 'not_known' } } }
    // The disk is a copy of the workspace's: what people typed there with SSH does not stay on this machine
    const typed = join(dir, '.nexgile-ssh', 'people', crypto.randomUUID(), 'own', 'bash_history')
    mkdirSync(dirname(typed), { recursive: true })
    writeFileSync(typed, 'export PASSWORD=of-the-shop')
    const guest = await bringGuest({ api, cfg: { dataDir: dir, configDir: join(dir, 'config'), homeDir: join(dir, 'home'), timeScale: 1 }, run: 'run-1', isOver: () => false })
    expect(guest.thread).toBeNull()
    expect(existsSync(join(dir, '.nexgile-ssh'))).toBe(false)
    await guest.takeSignIns({} as never)
    expect(guest.create({} as never)).toBeUndefined()
    expect(await guest.take({ as: null, message: { kind: 'state' } } as never)).toEqual({ kind: 'not_known' })
    expect(asked).toHaveLength(1)
  })
})

it('the sizes that a workstream may choose are those of the platform, but for the one with a graphics card, which only a workspace has', () => {
  expect<readonly string[]>(THREAD_MACHINE_SIZES).toEqual(RESOURCE_CLASS_NAMES.filter((size) => size !== 'gpu'))
})

describe('the two channels', () => {
  const handlers = new Map<string, HandlerFn>()
  const server = { handle: (channel: string, fn: HandlerFn) => { handlers.set(channel, fn) } } as unknown as RpcServer
  const call = async (channel: string) => await handlers.get(channel)!({} as RequestContext, { message: {} }) as unknown

  it('a workspace has no thread of its own to talk to, and a machine is nobody\'s workspace', async () => {
    registerThreadLineHandlers(server, { home: async () => 'home', guest: null })
    expect(await call('machine:home')).toBe('home')
    await expect(call('machine:thread')).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' })
    registerThreadLineHandlers(server, { home: null, guest: { take: async () => 'thread' } })
    expect(await call('machine:home')).toEqual({ kind: 'not_known' })
    expect(await call('machine:thread')).toBe('thread')
  })
})

describe('the screen of a thread\'s machine, on its way to the pages', () => {
  it('comes with the chats of its thread, its picture with the thread, and no page is told that it is the workspace\'s', () => {
    const pushed: unknown[][] = []
    const home = createHome({
      api, cfg: { dataDir: dir, configDir: join(dir, 'config'), timeScale: 1 }, workspaces: {} as never, credentials: {} as never,
      farThreads: () => ({ placeOf: (id: string) => (id === 'thr_1' ? { workspaceId: 'ws', thread: { id, machine: { id: machine.id } } } : undefined) }) as never,
      server: () => ({ push: (...args: unknown[]) => { pushed.push(args) } }) as never,
    })
    const chats = { sessionIdsOf: () => ['s1', 's2', 's3'], farThreadOf: (id: string) => ({ s1: 'thr_1', s2: 'thr_2', s3: 'thr_1' })[id] }
    const far = home.far(chats as never)
    const state = { status: 'ready', size: { width: 1440, height: 900 }, programs: [] }
    far.push('ws', { channel: 'screen:thread-state-changed', args: [state] }, 'thr_1')
    far.push('ws', { channel: 'screen:frame', to: 'page-1', args: ['frame'] }, 'thr_1')
    far.gone!('thr_1')
    expect(pushed).toEqual([
      ['screen:thread-state-changed', { to: 'all' }, { ...state, threadId: 'thr_1' }, ['s1', 's3']],
      ['screen:frame', { to: 'client', clientId: 'page-1' }, 'frame', 'thr_1'],
      ['screen:thread-state-changed', { to: 'all' }, { ...state, status: 'asleep', threadId: 'thr_1' }, ['s1', 's3']],
    ])
  })
})
