/**
 * Browsers in a Browserbase account (APP-4, #2149), for the computers on which agents work. The program that drives one is the same as in our own box
 * (infra/agent-runtime/browser/computer.ts), with the same rules for what is asked, held back and hidden. Here it is a process beside the Runtime that knows
 * nothing but the line to the wall (`wall.ts`): no key, no address of the browser, no setting.
 */
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { type HeldBox } from '../../box/keeper.ts'
import type { BoxCall, BoxEnd, BoxTrial } from '../../contracts/index.ts'
import { isOf } from '../../box/sites.ts'
import { writeTo } from '../../own-process/write.ts'
import { PlaceProblem, whyOf } from '../ask.ts'
import type { SessionsOfPlace } from '../sessions.ts'
import type { BrowserbaseSettings } from '../settings.ts'
import { BROWSER_SECONDS, type BrowserbaseApi, type CameFile } from './api.ts'
import { EXAMPLE_SITE, mustHold, NoWall, openWall, type Wall, type WallOptions } from './wall.ts'

/** The program, and what it is started with. */
export const DRIVER = join(import.meta.dir, '../../../../../infra/agent-runtime/browser/computer.ts')
/** Beside the time in which somebody has to come: for an act that has begun. */
const AROUND_SECONDS = 180
/** The largest file that anybody can use here, as in our own computer. */
const MOST_FILE = 20 * 1024 * 1024
/** They bring a file from the browser to where it can be fetched. */
const FILE_COMES_MS = 20_000
const LOOK_MS = 300

type Refusal = Extract<BoxEnd, { kind: 'refused' }>

export interface RemoteBrowsersOptions {
  api: Pick<BrowserbaseApi, 'check' | 'make' | 'files' | 'file' | 'forget'>
  settings: Pick<BrowserbaseSettings, 'atOnce' | 'region' | 'project'>
  sessions: SessionsOfPlace
  /** Opens a line through the network of the Runtime. */
  socket(address: string): WebSocket
  log: { warn(event: string, details: Record<string, string | number | boolean | null>): void }
  /** For tests. */
  times?: WallOptions['times']
}

/** How the browsers over there are, as far as this copy of the Runtime knows it. */
export interface BrowsersState {
  works: boolean
  why: string | null
  trials: BoxTrial[]
  triedAt: string | null
  atWork: number
}

export class RemoteBrowsers {
  private open = 0
  private known: Omit<BrowsersState, 'atWork'> | null = null

  constructor(private readonly options: RemoteBrowsersOptions) {}

  /** Null: nobody has asked for one yet. */
  get state(): BrowsersState | null {
    return this.known && { ...this.known, atWork: this.open }
  }

  private note(why: string | null, trials: BoxTrial[] = []): void {
    this.known = { works: why === null, why, trials, triedAt: new Date().toISOString() }
  }

  /** A browser that stays open, as `BoxKeeper.hold` gives one: what goes in are the acts, and what comes out are the answers. */
  async hold({ program, sites, never = [] }: Pick<BoxCall, 'program' | 'sites' | 'never'>, { output, ended, keepSeconds }: { output(piece: Uint8Array): void; ended(): void; keepSeconds: number }): Promise<HeldBox | Refusal> {
    const { settings: { atOnce } } = this.options
    if (this.open >= atOnce) return { kind: 'refused', code: 'busy', message: `This area may have ${atOnce === 1 ? 'one browser' : `${atOnce} browsers`} at Browserbase at the same time, and all of them are in use.` }
    this.open++
    let browser: Awaited<ReturnType<RemoteBrowsers['begin']>>
    try {
      browser = await this.begin(sites, never, keepSeconds)
      this.note(null, browser.wall.trials)
    } catch (error) {
      this.open--
      if (!(error instanceof PlaceProblem || error instanceof NoWall)) throw error
      if (error instanceof PlaceProblem && error.code === 'busy') return { kind: 'refused', code: 'busy', message: error.message }
      // that is one of this list, and says nothing of the browsers there
      if (error instanceof NoWall && error.code === 'too_weak') return { kind: 'refused', code: 'too_weak', message: error.message }
      this.note(error.message)
      return { kind: 'refused', code: 'no_box', message: error.message }
    }
    const { wall } = browser
    // the program makes it and takes it away, so that nothing stays when this one is killed at any moment
    const home = join(tmpdir(), `nexgile-browser-${crypto.randomUUID()}`)
    // nothing of the Runtime is in its environment
    const child = Bun.spawn([process.execPath, DRIVER], {
      cwd: dirname(DRIVER), stdin: 'pipe', stdout: 'pipe', stderr: 'ignore',
      env: { PATH: process.env.PATH, HOME: home, TMPDIR: home, LANG: 'C.UTF-8', TZ: 'UTC', BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0', ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }), NEXGILE_BROWSER_LINE: wall.line, NEXGILE_BROWSER_FOLDER: home },
    })
    void wall.over.then(() => child.kill(9))
    // whether it is gone is seen by `over`
    void writeTo(child.stdin, `${program}\n`).catch(() => {})
    const over = (async () => {
      try {
        for await (const piece of child.stdout as unknown as AsyncIterable<Uint8Array>) output(piece)
        await child.exited
      } finally {
        child.kill(9)
        await browser.end()
        this.open--
        ended()
        await rm(home, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
      }
    })()
    return {
      input: (bytes) => {
        void writeTo(child.stdin, bytes).catch(() => {})
      },
      end: async () => {
        child.kill(9)
        await over.catch(() => {})
      },
    }
  }

  /** One browser that is begun, tried and ended: what a person sees before the place is used. Its state is not that of the others. */
  async try(): Promise<Pick<BrowsersState, 'works' | 'why' | 'trials'>> {
    try {
      const { wall, end } = await this.begin([EXAMPLE_SITE], [], 0, EXAMPLE_SITE)
      await end()
      return { works: true, why: null, trials: wall.trials }
    } catch (error) {
      if (error instanceof PlaceProblem || error instanceof NoWall) return { works: false, why: error.message, trials: [] }
      throw error
    }
  }

  private async begin(sites: readonly string[], never: readonly string[], keepSeconds: number, opens?: string): Promise<{ wall: Wall; end(): Promise<void> }> {
    const { api, sessions, settings, socket, log, times } = this.options
    // before a browser is made for it, and paid
    mustHold(sites, never)
    const seconds = Math.min(BROWSER_SECONDS.most, Math.max(BROWSER_SECONDS.least, keepSeconds + AROUND_SECONDS))
    const held = await sessions.begin(seconds)
    let id: string
    let line: string
    try {
      ;({ id, line } = await api.make({ seconds, mine: held.id, region: settings.region, ...(settings.project !== undefined && { project: settings.project }), sites: isOf('any.invalid', sites) ? null : sites }))
    } catch (error) {
      await held.end(error instanceof PlaceProblem && error.code !== 'away')
      throw error
    }
    await held.isMade(id)
    const taken = new Set<string>()
    try {
      const wall = await openWall({ open: () => socket(line), sites, never, file: (name) => fileOf(api, id, name, taken), ...(opens !== undefined && { opens }), ...(times && { times }) })
      return {
        wall,
        end: async () => {
          wall.end()
          await held.end()
          // also those that nobody has fetched
          if (wall.came.length > 0) await api.files(id).then((files) => Promise.all(files.map((file) => api.forget(file.id)))).catch((error: unknown) => log.warn('outside_file_not_deleted', { why: whyOf(error) }))
        },
      }
    } catch (error) {
      await held.end()
      throw error
    }
  }
}

/** The newest file of this name, or null when it does not come in this time. They write the time behind it, and the browser a number when it came once before: `list (1)-1719265797164.csv`. */
export async function fileOf(api: Pick<BrowserbaseApi, 'files' | 'file'>, session: string, name: string, taken: Set<string>, comesMs = FILE_COMES_MS): Promise<{ bytes: Uint8Array } | { tooLarge: number } | null> {
  const [, stem = '', end = ''] = /^(.*?)(\.[^.]*)?$/s.exec(name)!
  const isIt = ({ id, name: there }: CameFile): boolean =>
    !taken.has(id) && (there === name || (there.startsWith(stem) && there.endsWith(end) && /^(?: \(\d+\))?(?:-\d+)?$/.test(there.slice(stem.length, there.length - end.length))))
  for (const until = performance.now() + comesMs; ; await Bun.sleep(LOOK_MS)) {
    const file = (await api.files(session)).find(isIt)
    if (file) {
      taken.add(file.id)
      return file.bytes > MOST_FILE ? { tooLarge: file.bytes } : { bytes: await api.file(file.id, MOST_FILE) }
    }
    if (performance.now() > until) return null
  }
}
