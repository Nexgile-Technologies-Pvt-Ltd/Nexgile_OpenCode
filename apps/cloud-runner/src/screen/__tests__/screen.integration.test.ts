/**
 * The workspace's screen on a real X server (MCH-7), without its sandbox and window manager, which only the image has
 * (`infra/runner/screen-smoke.ts` runs both there, with real programs). Skipped where Xvfb is not installed.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import sharp from 'sharp'
import type { BrowserPanelCaller } from '@nexgile/server-core/handlers'
import type { BrowserPanelFrame, ScreenState } from '@nexgile/shared/protocol'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { ScreenDriver } from '../driver.ts'
import { WorkspaceScreen, type WorkspaceScreenOptions } from '../screen.ts'
import { ScreenServer } from '../server.ts'
import { XConnection } from '../x11.ts'

const PROGRAM = join(import.meta.dir, '../../../bin/screen')
const caller = (sub: string, role: BrowserPanelCaller['role'] = 'editor'): BrowserPanelCaller => ({ clientId: `client-${sub}`, sub, name: sub, role })
const [eddie, mia, victor] = [caller('Eddie'), caller('Mia'), caller('Victor', 'viewer')]

/** The runner's launcher without its sandbox: the command itself, with only what it was given. */
const plain: CommandLauncher = request => Promise.resolve({ file: request.command, args: request.args, env: request.env as Record<string, string> } as Awaited<ReturnType<CommandLauncher>>)

let display = 700 + Math.floor(Math.random() * 200)
const made: Array<{ screen: WorkspaceScreen; folder: string }> = []

function workspace(options: Partial<WorkspaceScreenOptions> = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'nx-screen-'))
  display++
  const screen = new WorkspaceScreen({
    launch: plain, installed: true, memoryMb: 4096,
    server: { socketDir: join(folder, 'sockets'), pictureDir: join(folder, 'pictures'), program: PROGRAM, windowManager: '/nexgile/no-window-manager', display },
    ...options,
  })
  made.push({ screen, folder })
  const states: ScreenState[] = []
  screen.onState(state => states.push(state))
  const socket = join(folder, 'sockets', `X${display}`)
  return { screen, states, socket }
}

async function until<T>(look: () => T | null | undefined | false, what: string, limitMs = 8_000): Promise<T> {
  for (const end = Date.now() + limitMs; Date.now() < end; await pause(10)) {
    const found = look()
    if (found) return found
  }
  throw new Error(`not within ${limitMs} ms: ${what}`)
}

/** A client that draws nothing until the frame it has is there, as the panel does. */
async function watcher(screen: WorkspaceScreen, who: BrowserPanelCaller) {
  const frames: BrowserPanelFrame[] = []
  screen.onFrame((clientId, frame) => {
    if (clientId !== who.clientId) return
    frames.push(frame)
    screen.frameAck(frame.seq, who)
  })
  const size = await screen.watch({}, who)
  return { frames, size }
}

afterEach(async () => {
  for (const { screen, folder } of made.splice(0)) {
    await screen.shutdown()
    rmSync(folder, { recursive: true, force: true })
  }
})

describe('whether there is a screen', () => {
  it('is off without the switch or the image\'s programs, and too small below 3 GB, and says so in words', async () => {
    const { screen, socket } = workspace()
    expect(screen.state()).toEqual({ status: 'off', size: { width: 1440, height: 900 }, programs: [] })
    await expect(screen.start(eddie)).rejects.toThrow('The screen is switched off for this workspace right now.')
    expect(existsSync(socket)).toBe(false)

    const missing = workspace({ installed: false })
    await missing.screen.setOn(true)
    expect(missing.screen.state().status).toBe('off')

    const small = workspace({ memoryMb: 2048 })
    await small.screen.setOn(true)
    expect(small.screen.state().status).toBe('too-small')
    await expect(small.screen.start(eddie)).rejects.toThrow('A screen needs a workspace of size medium or larger.')
    await expect(small.screen.forAgent('chat', () => true)).rejects.toThrow('A screen needs a workspace of size medium or larger.')
    expect(existsSync(small.socket)).toBe(false)
  })
})

describe.skipIf(!Bun.which('Xvfb') || !Bun.which('perl'))('a workspace\'s screen', () => {
  it('starts when the first program asks for it, in the size that was chosen, and ends with the switch', async () => {
    const { screen, states, socket } = workspace()
    await screen.setOn(true)
    expect(screen.state().status).toBe('ready')
    expect(existsSync(socket)).toBe(true)
    await screen.setSize({ width: 1280, height: 800 }, eddie)
    expect(screen.state()).toMatchObject({ status: 'ready', size: { width: 1280, height: 800 } })

    const program = await XConnection.open(socket, 5_000)
    await until(() => screen.state().status === 'running', 'the screen runs')
    expect(states.map(state => state.status)).toEqual(expect.arrayContaining(['ready', 'starting', 'running']))
    const second = await XConnection.open(socket, 5_000)
    expect([second.setup.width, second.setup.height]).toEqual([1280, 800])
    expect(screen.state().memoryBytes).toBeLessThan(200 * 1024 * 1024)

    const gone = new Promise<void>(resolve => program.onClose(() => resolve()))
    await screen.setOn(false)
    await gone
    expect(screen.state().status).toBe('off')
    expect(existsSync(socket)).toBe(false)
  })

  it('is there again after it was ended, and says why it ended', async () => {
    const { screen, socket } = workspace()
    await screen.setOn(true)
    await screen.start(eddie)
    expect(screen.state().status).toBe('running')
    await expect(screen.stop(victor)).rejects.toThrow('A viewer can watch the screen but not end it.')
    await screen.stop(eddie)
    await until(() => screen.state().status === 'ready' && existsSync(socket), 'it is offered again')
    expect(screen.state().ended).toBe('stopped')
    const again = await screen.start(eddie)
    expect(again).toMatchObject({ status: 'running' })
    expect(again.ended).toBeUndefined()
  })

  it('shows everybody the picture, and takes input from its driver alone, in the frame\'s places', async () => {
    const { screen } = workspace()
    await screen.setOn(true)
    await expect(async () => { await screen.watch({}, victor) }).toThrow('The screen is not running.')
    await screen.start(eddie)
    const { frames, size } = await watcher(screen, victor)
    const other = await watcher(screen, mia)
    // 1440 x 900 fits a frame of 1280 x 800
    expect(size).toEqual({ ok: true, width: 1280, height: 800 })
    await until(() => frames.length > 0 && other.frames.length > 0, 'both see it')
    const picture = await sharp(Buffer.from(frames[0]!.data, 'base64')).metadata()
    expect([picture.format, picture.width, picture.height]).toEqual(['jpeg', 1280, 800])

    const move = (x: number, y: number) => ({ kind: 'mouse' as const, action: 'move' as const, x, y })
    expect(await screen.input(move(5, 5), eddie)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    screen.takeover('take-over', eddie)
    expect(screen.state().holder).toEqual({ sub: 'Eddie', name: 'Eddie' })
    expect(await screen.input(move(640, 400), mia)).toEqual({ accepted: false, applied: 0, reason: 'not-holder' })
    expect(await screen.input({ kind: 'mouse', action: 'nowhere' }, eddie)).toMatchObject({ accepted: false, reason: 'invalid' })
    expect(await screen.input([move(10, 10), move(640, 400)], eddie)).toEqual({ accepted: true, applied: 2 })
    screen.takeover('give-back', eddie)
    const { driver } = await screen.forAgent('chat', () => true)
    // The frame's place, on a screen of 1440 x 900
    expect(await driver.pointer()).toMatchObject({ x: 720, y: 450 })
  }, 20_000)

  it('holds an agent up while a person drives, tells it so afterwards, and lets it stop waiting', async () => {
    const { screen } = workspace()
    await screen.setOn(true)
    expect((await screen.forAgent('chat', () => true)).handedBack).toBe(false)
    expect(screen.state().agentSessionId).toBe('chat')
    screen.takeover('take-over', eddie)
    let stopped = false
    const given = screen.forAgent('chat', () => true)
    const gaveUp = screen.forAgent('other', () => !stopped)
    expect(await Promise.race([given.then(() => 'went on'), pause(400).then(() => 'waits')])).toBe('waits')
    stopped = true
    await expect(gaveUp).rejects.toThrow('The turn was stopped while a person had the screen')
    screen.messageFrom('another chat', 'Eddie')
    expect(screen.state().holder).toBeDefined()
    screen.messageFrom('chat', 'Eddie')
    expect(screen.state().holder).toBeUndefined()
    expect((await given).handedBack).toBe(true)
    expect((await screen.forAgent('chat', () => true)).handedBack).toBe(false)
    screen.agentLeft('chat')
    expect(screen.state().agentSessionId).toBeUndefined()
  })

  it('changes its size while it runs, and refuses other sizes and other members while somebody has it', async () => {
    const { screen, socket } = workspace()
    await screen.setOn(true)
    await screen.start(eddie)
    const { frames } = await watcher(screen, mia)
    await until(() => frames.length > 0, 'a first frame')
    screen.takeover('take-over', eddie)
    await expect(screen.setSize({ width: 1920, height: 1080 }, mia)).rejects.toThrow('Eddie has the screen: only they can change its size now.')
    await expect(screen.setSize({ width: 5000, height: 5000 }, eddie)).rejects.toThrow('This is not one of the screen\'s sizes.')
    expect((await screen.setSize({ width: 1920, height: 1080 }, eddie)).size).toEqual({ width: 1920, height: 1080 })
    const x = await XConnection.open(socket, 5_000)
    expect([x.setup.width, x.setup.height]).toEqual([1920, 1080])
    x.close()
    // 1920 x 1080 in a frame of at most 1280 x 800
    await until(() => frames.at(-1)!.height === 720, 'a frame in the new form')
  }, 20_000)

  it('gives a person the text that a program copied last', async () => {
    const { screen, socket } = workspace()
    await screen.setOn(true)
    await screen.start(eddie)
    expect(await screen.copy(eddie)).toBeNull()
    const program = await XConnection.open(socket, 5_000)
    const inIt = await ScreenDriver.open(program)
    await inIt.setClipboard('2 × Tea, £3 日本')
    expect(await screen.copy(eddie)).toBe('2 × Tea, £3 日本')
    // More than one request to the X server has room for
    const long = 'Tee für £3 '.repeat(40_000)
    await inIt.setClipboard(long)
    expect(await screen.copy(eddie)).toBe(long)
    // Its owner went away, and the text with it
    program.close()
    await until(async () => (await screen.copy(eddie)) === null, 'no text')
    await expect(screen.copy(victor)).rejects.toThrow('A viewer can watch the screen but not copy from it.')
  }, 20_000)

  it('ends after its time without use, but not while somebody looks at it', async () => {
    // 10 minutes become 1.2 s
    const { screen } = workspace({ timeScale: 0.002 })
    await screen.setOn(true)
    await screen.start(eddie)
    await watcher(screen, mia)
    await pause(2_000)
    expect(screen.state().status).toBe('running')
    screen.releaseClient(mia.clientId)
    // The last watcher's picture lingers 5 s
    await until(() => screen.state().ended === 'unused', 'it ends', 12_000)
    expect(screen.state().status).toBe('ready')
  }, 25_000)

  it('is offered again after its server broke, but not for ever', async () => {
    const { screen, socket } = workspace()
    await screen.setOn(true)
    await screen.start(eddie)
    const { frames } = await watcher(screen, mia)
    await until(() => frames.length > 0, 'a first frame')
    Bun.spawnSync(['pkill', '-KILL', '-f', `Xvfb :${display} `])
    await until(() => screen.state().ended === 'failed', 'it says so')
    await until(() => existsSync(socket) && screen.state().status === 'ready', 'it is offered again')
    await screen.start(eddie)
    expect(screen.state().status).toBe('running')
  }, 20_000)

  it('is not started for a program that is not there', async () => {
    const { screen } = workspace({ server: { program: '/nexgile/no-screen', display: 699, socketDir: join(tmpdir(), `nx-none-${display}`), pictureDir: join(tmpdir(), `nx-none-${display}-p`) } })
    await screen.setOn(true)
    await expect(screen.start(eddie)).rejects.toThrow('The screen could not be started.')
  }, 25_000)
})

describe('the image\'s programs', () => {
  it('are all needed', () => {
    expect(ScreenServer.installed('/nexgile/no-screen')).toBe(false)
  })
})
