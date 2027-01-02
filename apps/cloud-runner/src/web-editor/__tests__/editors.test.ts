/** The runner's part of the editor in the browser, with `front.mjs` as it is, a stand-in for the editor's program, and no sandbox: that one is in infra/runner/breakout and the browser tests. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebEditorChange, WebEditorProfile } from '@nexgile/platform-client/internal'
import type { CommandLauncher, LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { freePort } from '../../__tests__/helpers/runner-process.ts'
import { LayerError, type Layers } from '../../layers/layer.ts'
import { MOST_EDITORS, pageOf, sandboxOf, WebEditors, type WebEditorsOptions } from '../editors.ts'
import { writeFakeEditor } from './fixtures/fake-editor.ts'

const EDDIE = '0b8f3f1e-1111-4111-8111-111111111111'
const MIA = '0b8f3f1e-2222-4222-8222-222222222222'
const dir = mkdtempSync(join(tmpdir(), 'nexgile-editors-'))
const program = writeFakeEditor(join(dir, 'program'))

beforeAll(() => {
  symlinkSync(Bun.which('node')!, join(program, 'lib', 'node'))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

interface Place {
  editors: WebEditors
  launched: LaunchRequest[]
  released: string[]
  kept: { person: string; change: WebEditorChange }[]
  workspaceRoot: string
  configDir: string
  options: WebEditorsOptions
}
const places = new Set<Place>()
afterEach(async () => {
  await Promise.all([...places].map(({ editors }) => editors.shutdown()))
  places.clear()
})

/** The front's port is one for all here, without a sandbox: each start gets another one, which is free at that moment. This is the last one. */
let port = 0
let round = 0
function place(more: Partial<WebEditorsOptions> = {}): Place {
  const root = join(dir, `volume-${++round}`)
  const [workspaceRoot, configDir, homeDir] = [join(root, 'workspace'), join(root, 'config'), join(root, 'home')]
  for (const path of [join(workspaceRoot, 'shop', '.git'), join(workspaceRoot, 'shop', 'src'), join(configDir, 'worktrees', 'shop', 't1'), homeDir]) mkdirSync(path, { recursive: true })
  writeFileSync(join(configDir, 'worktrees', 'shop', 't1', '.git'), 'gitdir: x')
  writeFileSync(join(workspaceRoot, 'shop', 'src', 'main.go'), 'package main\n')
  const launched: LaunchRequest[] = []
  const released: string[] = []
  const kept: Place['kept'] = []
  const launch: CommandLauncher = Object.assign(async (request: LaunchRequest) => {
    launched.push(request)
    const own = (port = await freePort())
    const env = Object.fromEntries(Object.entries({ ...process.env, ...request.env }).filter((one): one is [string, string] => one[1] !== undefined))
    // In place of the front's fixed port and folder, which are each sandbox's own
    const wrapper = `import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'
const child = spawn(process.execPath, [${JSON.stringify(request.args![0])}, 'run'], { stdio: ['pipe', 'inherit', 'inherit'] })
child.on('exit', (code) => process.exit(code ?? 1))
process.on('SIGTERM', () => child.kill('SIGTERM'))
const lines = createInterface({ input: process.stdin })
lines.on('line', (line) => { const order = JSON.parse(line); if (order.start) Object.assign(order.start, { port: ${own}, temp: ${JSON.stringify(join(root, `t${own}`))} }); child.stdin.write(JSON.stringify(order) + '\\n') })
lines.on('close', () => child.stdin.end())`
    const script = join(root, `wrap-${own}.mjs`)
    writeFileSync(script, wrapper)
    return { file: request.command, args: [script], env, inboundSocket: join(root, `in-${own}`, 'in.sock') }
  }, { release: ({ sessionId }: { sessionId?: string }) => { released.push(sessionId!) } })
  const options: WebEditorsOptions = {
    launch, layers: { placeOf: () => program, bytesOf: () => 223_948_752, get: async () => program } as unknown as Layers, dataDir: root, configDir, homeDir, workspaceRoot,
    env: () => ({ PATH: process.env.PATH }), isOn: () => true, keep: async (person, change) => { kept.push({ person, change }); return 'kept' },
    memory: () => ({ totalMb: 8_192, freeMb: 6_000 }), store: 'http://127.0.0.1:9', timeScale: 0.005, ...more,
  }
  const it = { editors: new WebEditors(options), launched, released, kept, workspaceRoot, configDir, options }
  places.add(it)
  return it
}
const until = async (isSo: () => boolean, what = 'it') => {
  const end = Date.now() + 25_000
  while (!isSo()) {
    if (Date.now() > end) throw new Error(`${what} did not happen`)
    await Bun.sleep(20)
  }
}
const ready = (it: Place, person = EDDIE) => until(() => it.editors.state(person).phase === 'ready', `the start of ${person}: ${JSON.stringify(it.editors.state(person))}`)
const NOTHING: WebEditorProfile = { files: {}, extensions: {} }

/** A workspace on a person's own machine with Windows or macOS has neither the editor in the browser nor SSH (docs/cloud/own-machines-windows-macos.md). */
describe.skipIf(process.platform !== 'linux')('the editors of a workspace', () => {
  test('one starts for the person who asks, in a sandbox and with folders of its own', async () => {
    const it = place()
    expect(it.editors.state(EDDIE)).toMatchObject({ phase: 'off', workspaceMemoryMb: 8_192, fetchMb: null, storeHost: '127.0.0.1:9' })
    const file = join(it.workspaceRoot, 'shop', 'src', 'main.go')
    const first = await it.editors.open({ person: EDDIE, file, line: 1, profile: NOTHING })
    expect(first).toMatchObject({ status: { phase: 'starting' }, page: null, isShown: false })
    expect(it.editors.wayTo(EDDIE)).toBeNull()
    await ready(it)
    const again = await it.editors.open({ person: EDDIE, file, line: 1, column: 9, profile: null })
    expect(again.isShown).toBe(false)
    const page = new URL(again.page!, 'http://x.test')
    expect(page.searchParams.get('folder')).toBe(join(it.workspaceRoot, 'shop'))
    expect(JSON.parse(page.searchParams.get('payload')!)).toEqual([['gotoLineMode', 'true'], ['openFile', `vscode-remote://remote${file}:1:9`]])
    const [request, ...more] = it.launched
    expect(more).toEqual([])
    const own = join(it.options.dataDir, '.nexgile-editor', 'people', EDDIE)
    expect(request).toMatchObject({ purpose: 'terminal', interactive: true, sessionId: sandboxOf(EDDIE), cwd: it.workspaceRoot, readable: [program], writable: [join(it.configDir, 'worktrees'), own] })
    for (const { source, target } of request!.mounts!) {
      // beside what the editor's terminal writes to, so that no command can put a link in their place
      expect(source.startsWith(`${own}.mounts/`)).toBe(true)
      expect(target.startsWith(`${it.options.homeDir}/`)).toBe(true)
    }
    expect(request!.env.HISTFILE!.startsWith(`${own}/`)).toBe(true)
    expect(it.editors.wayTo(EDDIE)!.key.length).toBeGreaterThan(30)
    expect(it.editors.personOf(sandboxOf(EDDIE))).toBe(EDDIE)
    expect(it.editors.personOf('some-chat')).toBeNull()
  }, 40_000)

  test('two people have one each, and nobody the way to the other', async () => {
    const it = place()
    await Promise.all([EDDIE, MIA].map(person => it.editors.open({ person, profile: NOTHING })))
    await Promise.all([ready(it), ready(it, MIA)])
    const [eddie, mia] = [it.editors.wayTo(EDDIE)!, it.editors.wayTo(MIA)!]
    expect(eddie.socket).not.toBe(mia.socket)
    expect(eddie.key).not.toBe(mia.key)
    expect(new Set(it.launched.map(({ sessionId }) => sessionId)).size).toBe(2)
    expect(it.launched[0]!.writable).not.toContain(it.launched[1]!.writable![1])
    expect(it.editors.count()).toBe(2)
    await it.editors.close(EDDIE)
    expect(it.editors.state(EDDIE).phase).toBe('off')
    expect(it.editors.wayTo(EDDIE)).toBeNull()
    expect(it.editors.state(MIA).phase).toBe('ready')
    expect(it.released).toEqual([sandboxOf(EDDIE)])
    // The port router reaches what a person starts in it, and not the editor itself
    expect(it.editors.inboundSockets()).toMatchObject([{ owner: `editor:${MIA}`, except: [8765] }])
  }, 40_000)

  test('its terminals find the secrets of its person, and nothing of them while there are none (CTL-8)', async () => {
    const heard: string[] = []
    const ownSecrets = { isOn: true, shellOpens: async (key: string, sandbox: string, person: string) => { heard.push(`opens ${key} ${sandbox} ${person}`) }, shellClosed: (key: string) => { heard.push(`closed ${key}`) } }
    const it = place({ ownSecrets })
    await it.editors.open({ person: EDDIE, profile: NOTHING })
    await ready(it)
    expect(heard).toEqual([`opens ${sandboxOf(EDDIE)} ${sandboxOf(EDDIE)} ${EDDIE}`])
    expect(it.launched[0]!.env.PROMPT_COMMAND).toContain('NEXGILE_OWN_SECRETS')
    await it.editors.close(EDDIE)
    expect(heard.slice(1)).toEqual([`closed ${sandboxOf(EDDIE)}`])
    const off = place({ ownSecrets: { ...ownSecrets, isOn: false } })
    await off.editors.open({ person: EDDIE, profile: NOTHING })
    await ready(off)
    expect(JSON.stringify(off.launched[0]!.env)).not.toContain('OWN_SECRETS')
  }, 40_000)

  test('it opens nothing outside of the workspace', async () => {
    const it = place()
    symlinkSync('/etc', join(it.workspaceRoot, 'shop', 'way-out'))
    await it.editors.open({ person: EDDIE, profile: null })
    await ready(it)
    const folderOf = async (what: { folder?: string; file?: string }) => {
      const url = new URL((await it.editors.open({ person: EDDIE, profile: null, ...what })).page!, 'http://x.test')
      return [url.searchParams.get('folder'), url.searchParams.has('payload')]
    }
    expect(await folderOf({})).toEqual([it.workspaceRoot, false])
    for (const file of ['/etc/passwd', `${it.workspaceRoot}/../config/x`, join(it.workspaceRoot, 'shop', 'way-out', 'passwd'), join(it.options.dataDir, '.nexgile-editor')]) expect(await folderOf({ file })).toEqual([it.workspaceRoot, false])
    // A thread's folder is its own; a file that is not there opens nothing
    const worktree = join(it.configDir, 'worktrees', 'shop', 't1')
    expect(await folderOf({ folder: worktree })).toEqual([worktree, false])
    expect(await folderOf({ file: join(worktree, 'none.go') })).toEqual([worktree, false])
    expect(await folderOf({ folder: join(it.workspaceRoot, 'shop', 'src') })).toEqual([join(it.workspaceRoot, 'shop', 'src'), false])
    expect(pageOf('/data/workspace/a b', { path: '/data/workspace/a b/ü#?.go' })).toBe(`/?folder=%2Fdata%2Fworkspace%2Fa+b&payload=${encodeURIComponent(JSON.stringify([['openFile', 'vscode-remote://remote/data/workspace/a%20b/%C3%BC%23%3F.go']])).replaceAll('%20', '+')}`)
  }, 40_000)

  test('it says why there is none', async () => {
    const problemOf = async (more: Partial<WebEditorsOptions>) => {
      const it = place(more)
      await it.editors.open({ person: EDDIE, profile: null })
      await until(() => it.editors.state(EDDIE).phase === 'failed')
      const { problem, detail } = it.editors.state(EDDIE)
      expect(it.editors.wayTo(EDDIE)).toBeNull()
      return [problem, detail] as const
    }
    const failing = (error: Error) => ({ layers: { placeOf: () => null, bytesOf: () => 223_948_752, get: async () => { throw error } } as unknown as Layers })
    expect(await problemOf({ isOn: () => false })).toEqual(['switched_off', null])
    expect(await problemOf({ memory: () => ({ totalMb: 2_048, freeMb: 300 }) })).toEqual(['memory', '300 MB are free'])
    expect(await problemOf(failing(new LayerError('wrong_sum', 'other bytes')))).toEqual(['damaged', 'other bytes'])
    expect(await problemOf(failing(new LayerError('disk_full', 'full')))).toEqual(['disk', 'full'])
    expect(await problemOf({ env: () => ({ FAKE_EDITOR_FAILS: '1' }) })).toEqual(['not_started', 'no such library'])
  }, 40_000)

  test('only so many are open at once', async () => {
    const it = place({ layers: { placeOf: () => null, bytesOf: () => 1, get: () => new Promise(() => undefined) } as unknown as Layers })
    const people = Array.from({ length: MOST_EDITORS + 1 }, (_, index) => `0b8f3f1e-3333-4333-8333-${String(index).padStart(12, '0')}`)
    for (const person of people) await it.editors.open({ person, profile: null })
    expect(people.map((person): string | null => (it.editors.state(person).phase === 'starting' ? 'starting' : it.editors.state(person).problem))).toEqual([...Array.from({ length: MOST_EDITORS }, () => 'starting'), 'busy'])
  })

  test('one that fell over says so, and starts again', async () => {
    const it = place()
    await it.editors.open({ person: EDDIE, profile: null })
    await ready(it)
    http.get({ host: '127.0.0.1', port, path: '/crash', headers: { 'x-nexgile-editor-key': it.editors.wayTo(EDDIE)!.key } }).on('error', () => undefined)
    await until(() => it.editors.state(EDDIE).phase === 'failed')
    expect(it.editors.state(EDDIE)).toMatchObject({ problem: 'ended', detail: 'it fell over' })
    await it.editors.open({ person: EDDIE, profile: null })
    await ready(it)
    expect(it.launched).toHaveLength(2)
  }, 40_000)

  test('it ends without a window after a while, and when it is switched off', async () => {
    let now = Date.now()
    let isOn = true
    const it = place({ now: () => now, isOn: () => isOn, timeScale: 1 / 300 })
    await it.editors.open({ person: EDDIE, profile: null })
    await ready(it)
    await Bun.sleep(500)
    expect(it.editors.state(EDDIE).phase).toBe('ready')
    now += 60_000
    await until(() => it.editors.state(EDDIE).phase === 'off', 'the end')
    await it.editors.open({ person: EDDIE, profile: null })
    await ready(it)
    isOn = false
    expect(await it.editors.applySwitch()).toBe(1)
    expect(it.editors.state(EDDIE)).toMatchObject({ phase: 'failed', problem: 'switched_off' })
  }, 40_000)

  test('what a person changes is given to the platform until it has it', async () => {
    let answer: 'away' | 'too_large' | 'kept' = 'away'
    const asked: WebEditorChange[] = []
    const it = place({ keep: async (person, change) => {
      expect(person).toBe(EDDIE)
      asked.push(change)
      if (answer === 'away') throw new Error('no answer')
      return answer
    } })
    await it.editors.open({ person: EDDIE, profile: { files: { 'settings.json': '{"a":1}' }, extensions: {} } })
    await ready(it)
    const file = join(it.options.dataDir, '.nexgile-editor', 'people', EDDIE, 'data', 'User', 'settings.json')
    expect(readFileSync(file, 'utf8')).toBe('{"a":1}')
    writeFileSync(file, '{"a":2}')
    await until(() => asked.length >= 3, 'the third try')
    expect(it.editors.state(EDDIE).settings).toBe('waiting')
    answer = 'too_large'
    await until(() => it.editors.state(EDDIE).settings === 'too_large')
    answer = 'kept'
    await until(() => it.editors.state(EDDIE).settings === 'kept')
    expect(new Set(asked.map(change => JSON.stringify(change)))).toEqual(new Set([JSON.stringify({ files: { 'settings.json': '{"a":2}' }, extensions: {} })]))
    // A change of the last moment still goes out
    writeFileSync(file, '{"a":3}')
    await it.editors.close(EDDIE)
    await until(() => asked.at(-1)!.files['settings.json'] === '{"a":3}')
  }, 40_000)
})
