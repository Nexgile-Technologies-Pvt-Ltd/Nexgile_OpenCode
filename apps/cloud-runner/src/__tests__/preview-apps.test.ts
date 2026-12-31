/** Shared apps that do not run are started as they were started before, once, and never against the will of somebody of the workspace (SHW-2). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DevServerInfo } from '@nexgile/shared/dev-servers'
import { PreviewApps, PREVIEW_APPS_FILE, REST_MS, SILENT_MS, type AppStarter, type PreviewAppsOptions } from '../preview-apps.ts'

const CHAT = '261231-neat-dolphin'
const THREAD = 'thread-app-thr_1'

let dir = ''
let now = 1_000_000
let servers: DevServerInfo[] = []
let answering = new Set<string>()
let output = 'Listening\n'
let started: Array<{ owner: string; command: string | undefined }> = []
let stopped: string[] = []
let next: { port?: number; running?: boolean; exitCode?: number; error?: string; slowMs?: number } = {}
let made = 0

const server = (owner: string, command: string, more: Partial<DevServerInfo> = {}): DevServerInfo => {
  const one = { id: `t-${++made}`, sessionId: owner, name: `Nexgile: ${command}`, command, cwd: '/workspace/shop', running: true, exitCode: null, pid: 1, startedAt: now, sandboxed: true, ...more }
  servers.push(one)
  return one
}
const starterFor = (owner: string): AppStarter => ({
  async start(recipe) {
    if (next.slowMs) await Bun.sleep(next.slowMs)
    started.push({ owner, command: recipe?.command })
    if (next.error) throw new Error(next.error)
    const old = servers.find(one => one.sessionId === owner && one.command === (recipe?.command ?? 'npm start'))
    if (old) servers.splice(servers.indexOf(old), 1)
    server(owner, recipe?.command ?? 'npm start', { running: next.running ?? true, exitCode: next.exitCode ?? null })
    return next.port === undefined ? {} : { port: next.port }
  },
})
const apps = (more: Partial<PreviewAppsOptions> = {}): PreviewApps => new PreviewApps({
  host: {
    list: async owner => servers.filter(one => one.sessionId === owner),
    output: async (_owner, id) => ({ server: servers.find(one => one.id === id)!, text: output, lineCount: 1, truncated: false }),
    stop: async (_owner, id) => {
      stopped.push(id)
      const one = servers.find(s => s.id === id)
      if (one) Object.assign(one, { running: false, exitCode: 143 })
      return one ?? null
    },
  } as PreviewAppsOptions['host'],
  starterOf: starterFor,
  answers: async (owner, port) => answering.has(`${owner}:${port}`),
  redact: text => text.replaceAll('hunter2', '***'),
  file: join(dir, PREVIEW_APPS_FILE),
  now: () => now,
  ...more,
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'preview-apps-'))
  ;[servers, answering, output, started, stopped, next, now] = [[], new Set(), 'Listening\n', [], [], {}, 1_000_000]
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** An app of a chat that was shared while it ran, and then a runner that knows only its file. */
async function sharedThenAsleep(command = 'bun run dev'): Promise<PreviewApps> {
  const one = server(CHAT, command)
  await apps().keep(CHAT, 5173, one.id)
  servers = []
  return apps()
}

describe('an app that does not run', () => {
  it('starts with the command and in the folder that it was shared with, and says so until it answers', async () => {
    const a = await sharedThenAsleep()
    expect(await a.start(CHAT, 5173, false)).toEqual({ state: 'starting', command: 'bun run dev', startedAt: now, output: 'Listening' })
    now += 240_000
    expect(await a.start(CHAT, 5173, false)).toMatchObject({ state: 'starting', startedAt: now - 240_000 })
    expect(started).toEqual([{ owner: CHAT, command: 'bun run dev' }])
    answering.add(`${CHAT}:5173`)
    expect(await a.start(CHAT, 5173, false)).toEqual({ state: 'running' })
    expect(await a.folderOf(CHAT, 5173)).toBe('/workspace/shop')
  })

  it('of several commands of a chat, the one that listened there', async () => {
    server(CHAT, 'bun run api', { startedAt: now + 5 })
    const web = server(CHAT, 'bun run web')
    await apps().keep(CHAT, 5173, web.id)
    servers = []
    server(CHAT, 'bun run api')
    expect(await apps().start(CHAT, 5173, false)).toMatchObject({ state: 'starting', command: 'bun run web' })
    expect(started).toEqual([{ owner: CHAT, command: 'bun run web' }])
  })

  it('starts once for everybody who waits', async () => {
    const a = await sharedThenAsleep()
    next.slowMs = 30
    const said = await Promise.all(Array.from({ length: 50 }, () => a.start(CHAT, 5173, false)))
    expect(new Set(said.map(({ state }) => state))).toEqual(new Set(['starting']))
    expect(started).toHaveLength(1)
  })

  it('and ends by itself is not tried again until somebody asks for it', async () => {
    const a = await sharedThenAsleep()
    ;[next, output] = [{ running: false, exitCode: 1 }, 'password hunter2 is wrong\n']
    const failed = { state: 'failed', why: 'exited', exitCode: 1, output: 'password *** is wrong', command: 'bun run dev' }
    expect(await a.start(CHAT, 5173, false)).toMatchObject(failed)
    for (let i = 0; i < 3; i++) expect(await a.start(CHAT, 5173, false)).toMatchObject(failed)
    expect(started).toHaveLength(1)
    next = {}
    expect(await a.start(CHAT, 5173, true)).toMatchObject({ state: 'starting' })
    expect(started).toHaveLength(2)
  })

  it('and cannot be started says why, without what is secret', async () => {
    const a = await sharedThenAsleep()
    next.error = 'No room for hunter2'
    for (let i = 0; i < 2; i++) expect(await a.start(CHAT, 5173, false)).toEqual({ state: 'failed', command: 'bun run dev', startedAt: now, output: 'No room for ***', why: 'not_started', exitCode: null })
    expect(started).toHaveLength(1)
  })

  it('runs and never answers: told after a quarter of an hour, and started anew when somebody asks', async () => {
    const a = await sharedThenAsleep()
    await a.start(CHAT, 5173, false)
    now += SILENT_MS
    expect(await a.start(CHAT, 5173, false)).toMatchObject({ state: 'failed', why: 'silent' })
    expect(stopped).toEqual([])
    expect(await a.start(CHAT, 5173, true)).toMatchObject({ state: 'starting', startedAt: now })
    expect([stopped.length, started.length]).toEqual([1, 2])
    // Nobody stops one that still has time
    expect(await a.start(CHAT, 5173, true)).toMatchObject({ state: 'starting' })
    expect(stopped).toHaveLength(1)
  })

  it('stopped by a person a moment ago stays so for a minute', async () => {
    const a = await sharedThenAsleep()
    const at = now
    const b = apps({ stoppedAt: () => at })
    expect(await b.start(CHAT, 5173, false)).toEqual({ state: 'unknown', command: 'bun run dev' })
    expect(started).toEqual([])
    now += REST_MS
    expect(await b.start(CHAT, 5173, false)).toMatchObject({ state: 'starting' })
    expect(a).toBeDefined()
  })

  it('whose start nobody saw is not guessed, and one whose chat is gone is over', async () => {
    server(CHAT, 'bun run api', { running: false, exitCode: 0 })
    expect(await apps().start(CHAT, 5173, false)).toEqual({ state: 'unknown', command: null })
    expect(await apps({ starterOf: () => 'gone' }).start(CHAT, 5173, true)).toEqual({ state: 'gone' })
    expect(started).toEqual([])
    // Typed into a terminal: the terminal is no command that is known
    await apps().keep(CHAT, 5173, 'a-terminal')
    expect(await apps().start(CHAT, 5173, false)).toEqual({ state: 'unknown', command: null })
  })

  it('of a thread needs nothing that was kept, and is found on the port that it got this time', async () => {
    const a = apps()
    next.port = 3107
    expect(await a.start(THREAD, 3101, false)).toMatchObject({ state: 'starting' })
    expect([a.portOf(THREAD, 3101), a.portOf(THREAD, 3107), a.portOf(CHAT, 3101)]).toEqual([3107, 3107, 3101])
    answering.add(`${THREAD}:3107`)
    expect(await a.start(THREAD, 3101, false)).toEqual({ state: 'running' })
    expect(await a.folderOf(THREAD, 3101)).toBe('/workspace/shop')
  })
})

describe('what is kept', () => {
  it('is the command as it was typed, no variable, the newest for each app, and nothing of a chat that was deleted', async () => {
    const [one, two] = [server(CHAT, 'bun run dev'), server(CHAT, 'bun run dev --host')]
    const a = apps()
    await a.keep(CHAT, 5173, one.id)
    await a.keep(CHAT, 5173, two.id)
    await a.keep(THREAD, 3101, server(THREAD, 'npm start').id)
    const file = () => JSON.parse(readFileSync(join(dir, PREVIEW_APPS_FILE), 'utf8')) as unknown
    expect(file()).toEqual([{ owner: CHAT, port: 5173, command: 'bun run dev --host', cwd: '/workspace/shop' }, { owner: THREAD, port: 3101, command: 'npm start', cwd: '/workspace/shop' }])
    a.forget(CHAT)
    expect(file()).toEqual([{ owner: THREAD, port: 3101, command: 'npm start', cwd: '/workspace/shop' }])
  })

  it('a file that is broken is as good as none', async () => {
    await Bun.write(join(dir, PREVIEW_APPS_FILE), '{"a":')
    expect(await apps().start(CHAT, 5173, false)).toEqual({ state: 'unknown', command: null })
    await Bun.write(join(dir, PREVIEW_APPS_FILE), JSON.stringify([{ owner: CHAT }, null, 7, { owner: CHAT, port: 5173, command: 'x', cwd: '/w' }]))
    expect(await apps().folderOf(CHAT, 5173)).toBe('/w')
  })
})
