/**
 * The X server and the window manager of the workspace's screen (MCH-7).
 *
 * Both run in the sandbox of the runner's own scripts (`sandbox-launcher.ts`, purpose `script`): no network, no secrets,
 * the runner's files hidden, and nothing to write but the socket's folder, the picture's and the caches that every command
 * may write (break-out check 41). The socket is there while the screen is offered, and the server starts at its first
 * connection (`bin/screen`), so a workspace nobody uses it in pays nothing. A command reaches the socket through a folder
 * it can only read (`SANDBOX_SCREEN_ENV` in `@nexgile/shared/sandbox`); the picture's folder is hidden from it.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as pause } from 'node:timers/promises'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import type { ScreenSize } from '@nexgile/shared/protocol'
import { logEvent } from '../log.ts'
import { ScreenDriver, type ScreenWindow } from './driver.ts'
import { ScreenPicture } from './picture.ts'
import { XConnection } from './x11.ts'

/** Where X programs look for the socket of display `:0`. */
export const SCREEN_SOCKET_DIR = '/tmp/.X11-unix'
/** The server's picture, for the runner alone. */
export const SCREEN_PICTURE_DIR = '/tmp/nexgile-screen'
const PICTURE_FILE = 'Xvfb_screen0'
const SCREEN_PROGRAM = '/opt/nexgile/libexec/screen'
const WINDOW_MANAGER = '/usr/bin/blackbox'
const WINDOW_MANAGER_CONFIG = '/opt/nexgile/etc/screen/blackboxrc'
/** The sandbox of its own that the server and the window manager share. */
const SANDBOX_NAME = 'screen'
const START_LIMIT_MS = 15_000
/** The programs wait at most this long for the window manager's process, and then a moment for its first requests. */
const HOLD_LIMIT_MS = 500
const HOLD_AFTER_MS = 10
/** A server that failed this often in a row is not offered again until a person starts it. */
const FAILURES_IN_A_ROW = 3

/** What acts on a screen: on the display of a container (`driver.ts`), or on the screen of a company's Windows or Mac (`own/driver.ts`, MCH-11). */
export type ScreenHands = Pick<ScreenDriver,
  'onChange' | 'windows' | 'activate' | 'activeWindow' | 'pointer' | 'move' | 'button' | 'turnWheel' | 'press' | 'type' | 'copied' | 'person' | 'releaseAll' | 'sync' | 'setSize' | 'restoreMinimized' | 'bringBack'>
export type { ScreenWindow }
/** What reads its picture. */
export interface ScreenLook extends Pick<ScreenPicture, 'take' | 'forget' | 'close'> {
  /** Resolves when `take` gives the picture of now; without it, it always does. */
  fresh?(): Promise<void>
}

export interface RunningScreen {
  driver: ScreenHands
  picture: ScreenLook
}

/** What `screen.ts` needs of whatever runs the screen. */
export interface ServesScreen extends Pick<ScreenServer, 'offer' | 'withdraw' | 'start' | 'stop' | 'memoryBytes'> {
  /** Why there is none now, in words. */
  readonly reason?: string | null
}

export type ScreenEnd = 'stopped' | 'failed'

export interface ScreenServerOptions {
  launch: CommandLauncher
  size: () => ScreenSize
  onStarting(): void
  onRunning(screen: RunningScreen): void
  onEnded(end: ScreenEnd): void
  socketDir?: string
  pictureDir?: string
  program?: string
  windowManager?: string
  /** The display's number (default 0, the one of `DISPLAY` in every command); tests have their own. */
  display?: number
}

function pidsBelow(pid: number): number[] {
  try {
    const children = readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number)
    return [pid, ...children.flatMap(pidsBelow)]
  } catch {
    return []
  }
}

function memoryOf(pid: number): number {
  try {
    return Number(/^Pss:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0) * 1024
  } catch {
    return 0
  }
}

function runsBelow(pid: number, name: string): boolean {
  return pidsBelow(pid).some((one) => {
    try {
      return readFileSync(`/proc/${one}/comm`, 'utf8').trim() === name
    } catch {
      return false
    }
  })
}

export class ScreenServer implements ServesScreen {
  private server: ChildProcess | null = null
  private manager: ChildProcess | null = null
  private running: (RunningScreen & { x: XConnection; driver: ScreenDriver }) | null = null
  /** The socket is on its way, or there. */
  private holding: Promise<void> | null = null
  private starting: Promise<void> | null = null
  private offered = false
  private stopping = false
  private failures = 0
  private readonly socketDir: string
  private readonly pictureDir: string
  private readonly program: string
  private readonly windowManager: string
  private readonly display: number

  constructor(private readonly options: ScreenServerOptions) {
    this.socketDir = options.socketDir ?? SCREEN_SOCKET_DIR
    this.pictureDir = options.pictureDir ?? SCREEN_PICTURE_DIR
    this.program = options.program ?? SCREEN_PROGRAM
    this.windowManager = options.windowManager ?? WINDOW_MANAGER
    this.display = options.display ?? 0
  }

  /** Whether this image has the programs a screen needs. */
  static installed(program = SCREEN_PROGRAM): boolean {
    return [program, WINDOW_MANAGER, '/usr/bin/Xvfb'].every(path => existsSync(path))
  }

  private get socket(): string {
    return join(this.socketDir, `X${this.display}`)
  }

  /** Puts the socket there: from now on a program that opens a window starts the screen. */
  async offer(): Promise<void> {
    if (this.offered) return
    this.offered = true
    this.failures = 0
    await this.hold()
  }

  /** Takes the screen away, with the programs on it. */
  async withdraw(): Promise<void> {
    this.offered = false
    await this.stop()
    // The folder stays: the sandboxes that run have it, and a new one in its place would not be in them
    rmSync(this.socket, { force: true })
    rmSync(this.pictureDir, { recursive: true, force: true })
  }

  private async launch(command: string, args: string[]): Promise<ChildProcess> {
    const plan = await this.options.launch({
      command, args, purpose: 'script', sessionId: SANDBOX_NAME, cwd: '/', cwdReadOnly: true, network: 'blocked',
      writable: [this.socketDir, this.pictureDir],
      env: { PATH: '/usr/bin:/bin', HOME: '/tmp', LANG: 'C.UTF-8', DISPLAY: `:${this.display}` },
    })
    return spawn(plan.file, plan.args, { env: plan.env, stdio: ['ignore', 'pipe', 'pipe'] })
  }

  private hold(): Promise<void> {
    this.holding ??= this.launchServer().catch((error: unknown) => {
      this.holding = null
      throw error
    })
    return this.holding
  }

  /** Starts the process that holds the socket and becomes the server at the first connection. */
  private async launchServer(): Promise<void> {
    mkdirSync(this.socketDir, { recursive: true, mode: 0o755 })
    mkdirSync(this.pictureDir, { recursive: true, mode: 0o700 })
    const server = await this.launch(this.program, [this.socket, this.pictureDir])
    if (!this.offered) {
      server.kill('SIGKILL')
      return
    }
    this.server = server
    const said: string[] = []
    createInterface({ input: server.stderr! }).on('line', (line) => { if (said.push(line) > 20) said.shift() })
    const waiting = new Promise<void>((resolve) => {
      createInterface({ input: server.stdout! }).on('line', (line) => {
        if (line === 'waiting') resolve()
        if (line === 'starting') void this.start().catch(() => undefined)
      })
      server.once('exit', () => resolve())
      server.once('error', () => resolve())
    })
    const ended = (how: string) => {
      if (this.server !== server) return
      this.server = null
      this.holding = null
      const wasStopped = this.stopping || !this.offered
      if (!wasStopped) {
        this.failures++
        logEvent('screen.ended', { result: 'failed', how, said: said.slice(-3).join(' | ').slice(0, 500) }, 'error')
      }
      this.over(wasStopped ? 'stopped' : 'failed')
      if (this.offered && this.failures < FAILURES_IN_A_ROW) void this.hold().catch(error => this.notOffered(error))
    }
    server.once('exit', (code, signal) => ended(`exit ${code ?? signal}`))
    server.once('error', error => ended(error.message))
    await waiting
  }

  private notOffered(error: unknown): void {
    logEvent('screen.ended', { result: 'not_offered', reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'error')
  }

  private over(end: ScreenEnd): void {
    const was = this.running
    this.running = null
    this.starting = null
    was?.x.close()
    was?.picture.close()
    this.manager?.kill('SIGKILL')
    this.manager = null
    this.options.onEnded(end)
  }

  /** Starts the screen, unless it runs or starts already; resolves once windows can open on it. */
  start(): Promise<void> {
    if (this.running) return Promise.resolve()
    this.starting ??= this.connect().catch((error: unknown) => {
      this.starting = null
      logEvent('screen.ended', { result: 'not_started', reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'error')
      this.server?.kill('SIGKILL')
      throw error
    })
    return this.starting
  }

  private async connect(): Promise<void> {
    const at = performance.now()
    this.options.onStarting()
    await this.hold()
    const x = await XConnection.open(this.socket, START_LIMIT_MS)
    // The program that started the screen waits until the window manager is on its way: Java lays its first window out wrong without one
    x.holdOthers()
    const { width, height } = this.options.size()
    // Before anything else: the program that started the screen asks for its size next
    await x.setSize(width, height)
    const driver = await ScreenDriver.open(x)
    const picture = new ScreenPicture(join(this.pictureDir, PICTURE_FILE))
    this.running = { x, driver, picture }
    await this.startManager(0, () => x.letOthersGoOn())
    this.failures = 0
    logEvent('screen.started', { ms: Math.round(performance.now() - at), width, height })
    this.options.onRunning(this.running)
  }

  private async startManager(restarts = 0, onItsWay: () => void = () => undefined): Promise<void> {
    const running = this.running
    let manager: ChildProcess
    try {
      manager = await this.launch(this.windowManager, ['-rc', WINDOW_MANAGER_CONFIG])
    } catch (error) {
      onItsWay()
      throw error
    }
    if (this.running !== running) {
      manager.kill('SIGKILL')
      return
    }
    this.manager = manager
    manager.stdout?.resume()
    manager.stderr?.resume()
    let gone = false
    const ended = () => {
      gone = true
      if (this.manager !== manager || this.running !== running) return
      logEvent('screen.window_manager', { result: 'ended', restarts }, 'warn')
      if (restarts < FAILURES_IN_A_ROW) void this.startManager(restarts + 1).catch(() => undefined)
    }
    manager.once('exit', ended)
    manager.once('error', ended)
    const name = basename(this.windowManager)
    for (let waited = 0; waited < HOLD_LIMIT_MS && !gone && !(manager.pid && runsBelow(manager.pid, name)); waited += 5) await pause(5)
    if (!gone) await pause(HOLD_AFTER_MS)
    onItsWay()
    for (let waited = 0; waited < 2_000 && !gone && running && !(await running.driver.managed()); waited += 20) await pause(20)
    if (running && !gone) void this.giveKeyboard(running.driver).catch(() => undefined)
  }

  /**
   * The program that started the screen has its window there before the manager, which gives the keyboard to new windows only: without
   * this its keys go nowhere until somebody clicks in it.
   */
  private async giveKeyboard(driver: ScreenDriver): Promise<void> {
    for (let tries = 0; tries < 10; tries++) {
      if (await driver.activeWindow()) return
      const window = (await driver.windows()).find(one => !one.popup && !one.minimized)
      if (window) return driver.activate(window.id)
      await pause(100)
    }
  }

  /** Ends the screen and the programs on it; it stays offered. */
  async stop(): Promise<void> {
    const server = this.server
    if (!server) return
    this.stopping = true
    try {
      const gone = new Promise<void>(resolve => server.once('exit', () => resolve()))
      server.kill('SIGKILL')
      await gone
      // The next program finds the socket again
      await this.holding?.catch(() => undefined)
    } finally {
      this.stopping = false
    }
  }

  /** The memory the server and the window manager take, in bytes. */
  memoryBytes(): number {
    return [this.server, this.manager].flatMap(child => (child?.pid ? pidsBelow(child.pid) : [])).reduce((sum, pid) => sum + memoryOf(pid), 0)
  }
}
