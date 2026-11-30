/**
 * One Chromium per runner (RUN-06 step 3): started on the first browser call, closed when no
 * browser has been used for a while, started again on the next call.
 *
 * Chromium's own sandbox stays on (`chromiumSandbox: true`; Playwright's default is off) and the
 * runner's shutdown closes it (`handleSIGTERM: false`, so Playwright does not kill it first). There
 * is no way to turn the sandbox off here: a test that cannot run it passes its own `launch`.
 *
 * When Chromium goes away without being asked to, every live browser ends with reason `lost` and
 * the next call starts a new one. More than `CRASH_LOOP.crashes` crashes within
 * `CRASH_LOOP.windowMs` refuse browser calls for `CRASH_LOOP.pauseMs`.
 */

import { createRequire } from 'node:module'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import type { BrowserHostLog } from './log'

/** Starts Chromium with these options. The default is Playwright's `chromium.launch`. */
export type ChromiumLauncher = (options: LaunchOptions) => Promise<Browser>

/** A crash loop: more than `crashes` within `windowMs` pauses browser calls for `pauseMs`. */
export const CRASH_LOOP = { crashes: 3, windowMs: 10 * 60_000, pauseMs: 5 * 60_000 } as const

/** Chromium closes when no browser was used for this long. */
export const CHROMIUM_IDLE_CLOSE_MS = 10 * 60_000

export interface ChromiumHostOptions {
  log: BrowserHostLog
  launch?: ChromiumLauncher
  /** The Chromium to run (the runner's `limit-run` wrapper); Playwright's own under PLAYWRIGHT_BROWSERS_PATH when unset. */
  executablePath?: string
  args?: string[]
  proxy?: LaunchOptions['proxy']
  now?: () => number
  crashLoop?: { crashes: number; windowMs: number; pauseMs: number }
  /** Chromium went away without being asked to; `detail` says how. */
  onLost?: (detail: string) => void
}

/** The answer of every browser call during a crash-loop pause. */
export function crashLoopMessage(crashes: number, windowMs: number, until: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((until - now) / 60_000))
  return `The browser crashed ${crashes} times in ${Math.round(windowMs / 60_000)} minutes, so browser calls are paused for ${minutes} more minute${minutes === 1 ? '' : 's'}. Try again then; if it keeps crashing, the page may be too heavy for this workspace.`
}

/** Bun's handle of each child started with extra pipes, kept for the life of the process (keepBunChildPipes). */
const keptChildHandles: object[] = []
let keepingChildPipes = false

/**
 * Under Bun, keeps every child process started with extra pipes reachable for the life of the process.
 * Playwright drives Chromium over two extra pipes (its file descriptors 3 and 4). Bun 1.3.10 closes those
 * numbers when the pipes end and again when it garbage-collects the child's handle, and by then a number may
 * belong to something else, which that second close takes away: the browser proxy's listening socket
 * (Chromium then fails every page with ERR_PROXY_CONNECTION_FAILED), a session's connection, or the pipe of
 * a newer Chromium, which then reads end-of-file and makes Playwright wait out its 3-minute launch timeout
 * (about the 23rd start in one process). A runner starts Chromium again after every idle close and every
 * crash, so a long-lived runner meets it. A handle that is never collected never closes anything: this
 * wraps `child_process.spawn` once and keeps the handle (its pipes are closed already; Bun's stdout and
 * stderr pipes are not affected). Node and Electron are left alone.
 */
export function keepBunChildPipes(): void {
  if (keepingChildPipes || !(globalThis as { Bun?: unknown }).Bun) return
  keepingChildPipes = true
  const childProcess = createRequire(import.meta.url)('node:child_process') as typeof import('node:child_process')
  const spawn = childProcess.spawn
  childProcess.spawn = function spawnKeepingPipes(this: unknown, ...args: unknown[]) {
    const child = (spawn as (...a: unknown[]) => import('node:child_process').ChildProcess).apply(this, args)
    const handle = bunChildHandle(child)
    if (handle && hasExtraPipes(handle)) keptChildHandles.push(handle)
    return child
  } as typeof spawn
}

/** How many children's handles keepBunChildPipes keeps (tests). */
export function keptChildHandleCount(): number {
  return keptChildHandles.length
}

/** Bun's own handle of a child_process child (its `kHandle`), or undefined outside Bun. */
function bunChildHandle(child: object): object | undefined {
  const key = Object.getOwnPropertySymbols(Object.getPrototypeOf(child)).find(symbol => symbol.description === 'kHandle')
  const handle = key ? (child as Record<symbol, unknown>)[key] : undefined
  return handle && typeof handle === 'object' ? handle : undefined
}

function hasExtraPipes(handle: object): boolean {
  const stdio = (handle as { stdio?: unknown }).stdio
  return Array.isArray(stdio) && stdio.slice(3).some(fd => typeof fd === 'number')
}

export class CrashLoopError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CrashLoopError'
  }
}

export class ChromiumHost {
  private browser: Browser | null = null
  private launching: Promise<Browser> | null = null
  /** Browsers being closed on purpose: their disconnect is no crash. */
  private readonly closingOnPurpose = new WeakSet<Browser>()
  private crashes: number[] = []
  private pausedUntil = 0
  private readonly now: () => number
  private readonly crashLoop: { crashes: number; windowMs: number; pauseMs: number }

  constructor(private readonly options: ChromiumHostOptions) {
    keepBunChildPipes()
    this.now = options.now ?? Date.now
    this.crashLoop = options.crashLoop ?? CRASH_LOOP
  }

  /** The options Chromium is started with: the sandbox on, the runner's shutdown in charge. */
  launchOptions(): LaunchOptions {
    return {
      headless: true,
      chromiumSandbox: true,
      handleSIGTERM: false,
      handleSIGINT: false,
      handleSIGHUP: false,
      ...(this.options.executablePath ? { executablePath: this.options.executablePath } : {}),
      args: [...(this.options.args ?? [])],
      ...(this.options.proxy ? { proxy: this.options.proxy } : {}),
    }
  }

  isRunning(): boolean {
    return !!this.browser?.isConnected()
  }

  /** Refuses while a crash loop pauses browser calls. */
  assertNotPaused(): void {
    const now = this.now()
    if (now < this.pausedUntil) {
      throw new CrashLoopError(crashLoopMessage(this.crashLoop.crashes + 1, this.crashLoop.windowMs, this.pausedUntil, now))
    }
  }

  /** The running Chromium, started if none runs. Two callers at once share one start. */
  async get(): Promise<Browser> {
    this.assertNotPaused()
    if (this.browser?.isConnected()) return this.browser
    if (this.launching) return this.launching
    this.launching = this.start().finally(() => { this.launching = null })
    return this.launching
  }

  private async start(): Promise<Browser> {
    const launch = this.options.launch ?? ((options: LaunchOptions) => chromium.launch(options))
    const started = this.now()
    const browser = await launch(this.launchOptions())
    this.browser = browser
    browser.once('disconnected', () => {
      if (this.browser === browser) this.browser = null
      if (this.closingOnPurpose.has(browser)) return
      this.noteCrash()
    })
    this.options.log.info(`[browser-host] chromium started version=${browser.version()} ms=${this.now() - started}`)
    return browser
  }

  private noteCrash(): void {
    const now = this.now()
    this.crashes = [...this.crashes.filter(at => now - at < this.crashLoop.windowMs), now]
    const paused = this.crashes.length > this.crashLoop.crashes
    if (paused) {
      this.pausedUntil = now + this.crashLoop.pauseMs
      this.crashes = []
    }
    this.options.log.warn(`[browser-host] chromium lost crashes=${paused ? this.crashLoop.crashes + 1 : this.crashes.length} paused=${paused}`)
    this.options.onLost?.(paused ? 'the browser crashed again and calls are paused' : 'the browser process ended')
  }

  /** Close Chromium on purpose (idle, shutdown): no browser ends as lost. */
  async close(reason: string): Promise<void> {
    const browser = this.browser ?? (this.launching ? await this.launching.catch(() => null) : null)
    this.browser = null
    if (!browser) return
    this.closingOnPurpose.add(browser)
    this.options.log.info(`[browser-host] chromium closing reason=${reason}`)
    await browser.close().catch(() => {})
  }
}
