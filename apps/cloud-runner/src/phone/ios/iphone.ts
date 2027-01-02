/**
 * MCH-11: one iPhone in Xcode's simulator on a Mac of the organisation, as the panel and the agents use it (`../device.ts`). What `simctl` can do goes through it:
 * the picture, the apps, the log, the colours, the place. It has no word for a finger or a key, so those go to the window of the simulator, as a person's would, and
 * what is on the screen comes from the accessibility service of macOS (`../../screen/own/`). Every phone of a workspace shares the one mouse of that Mac, so what
 * they do with it goes one after the other.
 */
import { readdir, readFile, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import type { BrowserPanelInput, PhoneAction } from '@nexgile/shared/protocol'
import sharp from 'sharp'
import { symbolOfCharacter, symbolOfNamedKey } from '../../screen/keys.ts'
import type { Hands } from '../../screen/own/hands.ts'
import { keyOf, modifierKeyOf } from '../../screen/own/keys.ts'
import type { SaidPart } from '../../screen/own/parts.ts'
import type { ScreenPixels } from '../../screen/picture.ts'
import type { InstalledApp, LogLevel, PhoneDevice } from '../device.ts'
import type { PhoneScreen } from '../tree.ts'
import { screenOfParts } from './parts.ts'
import type { Simctl } from './simctl.ts'

const TAP_MS = 60
const LONG_MS = 800
const SWIPE_STEPS = 14
const SWIPE_STEP_MS = 16
const INSTALL_LIMIT_MS = 180_000
const TURN_LIMIT_MS = 3_000
/** While an app starts, the simulator may be too busy for a while to say where anything is. */
const SAYS_WITHIN_MS = 30_000
const SAYS_AGAIN_MS = 250
const LOG_MINUTES = 10
const CRASH_LINES = 14
/** A picture comes at most this often while somebody watches: each one is made by a program of its own. */
const PICTURE_MS = 250
/** A phone that has just started does not take anything into its clipboard for a while. */
const CLIPBOARD_WITHIN_MS = 90_000
const CLIPBOARD_AGAIN_MS = 1_000

export const KEYS: ReadonlySet<string> = new Set(['Enter', 'Backspace', 'Tab', 'Escape', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'])
/** The shortcuts of the simulator's own menu "Device". */
const HOME = ['shift', 'meta'] as const
const LEFT = symbolOfNamedKey('ArrowLeft')!
const RIGHT = symbolOfNamedKey('ArrowRight')!

export interface IphoneOptions {
  udid: string
  /** Its name, which is that of its window too. */
  name: string
  simctl: Simctl
  /** The program that sees and uses the screen of the Mac, and the simulator's process. */
  hands: () => Promise<Hands>
  simulator: () => number
  /** One after the other, with every other phone. */
  alone: <T>(work: () => Promise<T>) => Promise<T>
  /** Where its pictures lie for a moment. */
  folder: string
  /** In points: what its picture is made to, times two. */
  shape: { width: number; height: number }
  /** An Info.plist, or the list of the apps, as JSON. */
  json: (plist: { file: string } | { text: string }) => Promise<unknown>
  onTurned?: () => void
  /** The test time scale shortens the waits (1 in production). */
  scale?: number
  reports?: string
}

interface App { CFBundleIdentifier?: string; CFBundleExecutable?: string; ApplicationType?: string; Path?: string; Bundle?: string }

export class Iphone implements PhoneDevice {
  readonly installs = { ending: /\.app$/i, hint: 'Only a folder that ends in .app, built for the simulator, is an app for this phone. Build one with xcodebuild -sdk iphonesimulator, for example.' }
  private isWide = false
  private newest: (ScreenPixels & { seq: number }) | null = null
  private seq = 0
  private told = -1
  private isWatched = false
  private coming: Promise<ScreenPixels> | null = null
  private pressed = false
  private front: string | undefined
  /** How many apps were opened so far. */
  private opened = 0
  private frame: SaidPart['box'] | null = null

  constructor(private readonly o: IphoneOptions) {}

  private get scale(): number {
    return this.o.scale ?? 1
  }

  get size(): { width: number; height: number } {
    const { width, height } = this.o.shape
    return this.isWide ? { width: height * 2, height: width * 2 } : { width: width * 2, height: height * 2 }
  }

  private ctl(...args: string[]): Promise<string> {
    return this.o.simctl([args[0]!, this.o.udid, ...args.slice(1)])
  }

  async settings(): Promise<{ isDark: boolean; hasNetwork: boolean; language: string; app?: string }> {
    const { front, opened } = this
    const [colours, languages, running] = await Promise.all([this.ctl('ui', 'appearance'), this.ctl('spawn', 'defaults', 'read', '-g', 'AppleLanguages').catch(() => ''), this.running()])
    const language = /"?([a-z]{2,3}(?:-[\w-]+)?)"?/.exec(languages.replace(/^\s*\(/, ''))?.[1] ?? 'en-US'
    // one that was opened while the phone was asked may not be in the list yet
    if (front && this.opened === opened && !running.has(front)) this.front = undefined
    return { isDark: colours.trim() === 'dark', hasNetwork: true, language, ...(this.front ? { app: this.front } : {}) }
  }

  // -- Its picture ----------------------------------------------------------------------

  /** Once at a time: whoever asks meanwhile gets the same one. */
  private look(): Promise<ScreenPixels> {
    this.coming ??= this.shoot().finally(() => { this.coming = null })
    return this.coming
  }

  private async shoot(): Promise<ScreenPixels> {
    const file = join(this.o.folder, `${this.o.udid}.png`)
    await this.ctl('io', 'screenshot', '--type=png', file)
    const image = sharp(await readFile(file))
    await rm(file, { force: true })
    const { width = 0, height = 0 } = await image.metadata()
    // the simulator gives some phones' pictures as the phone is built, also when it lies on its side
    const turned = this.frame !== null && this.frame.width > this.frame.height && width < height ? image.rotate(270) : image
    const isWide = this.frame ? this.frame.width > this.frame.height : width > height
    if (isWide !== this.isWide) {
      this.isWide = isWide
      this.o.onTurned?.()
    }
    const { size } = this
    const rgba = await turned.resize(size.width, size.height, { fit: 'fill' }).ensureAlpha().raw().toBuffer()
    if (!this.newest || this.newest.width !== size.width || !rgba.equals(this.newest.rgba)) this.newest = { rgba, ...size, seq: ++this.seq }
    return this.newest
  }

  watched(isWatched: boolean): void {
    if (this.isWatched === isWatched) return
    this.isWatched = isWatched
    if (isWatched) void this.follow()
  }

  private async follow(): Promise<void> {
    while (this.isWatched) {
      await this.look().catch(() => undefined)
      await pause(PICTURE_MS * this.scale)
    }
  }

  take(onlyChanged: boolean): ScreenPixels | null {
    if (!this.isWatched) void this.look().catch(() => undefined)
    const { newest } = this
    if (!newest || (onlyChanged && newest.seq === this.told)) return null
    if (onlyChanged) this.told = newest.seq
    return newest
  }

  forget(): void {
    this.told = -1
  }

  async picture(): Promise<ScreenPixels> {
    await this.coming?.catch(() => undefined)
    return this.look()
  }

  // -- Fingers and keys -------------------------------------------------------------------

  /** Its window in front, and where its screen is there. */
  private async window(isWhole = false): Promise<{ hands: Hands; frame: SaidPart['box']; parts: SaidPart[] }> {
    const { hands, frame, parts } = await this.said(isWhole)
    const before = this.frame
    this.frame = frame
    if (before && before.width > before.height !== frame.width > frame.height) await this.look().catch(() => undefined)
    return { hands, frame, parts }
  }

  private async said(isWhole: boolean): Promise<{ hands: Hands; frame: SaidPart['box']; parts: SaidPart[] }> {
    for (const until = Date.now() + SAYS_WITHIN_MS * this.scale; ;) {
      const hands = await this.o.hands()
      let why = 'the simulator does not say where the screen of this phone is'
      try {
        const { frame, parts = [] } = await hands.ask('phone', this.o.simulator(), Buffer.from(this.o.name).toString('base64'), isWhole ? 'all' : 'place')
        if (frame && frame.width > 0 && frame.height > 0) return { hands, frame, parts }
      } catch (error) {
        why = error instanceof Error ? error.message : String(error)
      }
      // without a window, or without the simulator, waiting does not help
      if (!/does not (say|answer)/.test(why) || Date.now() > until) throw new Error(`${why[0]!.toUpperCase()}${why.slice(1).replace(/\.$/, '')}.`)
      await pause(SAYS_AGAIN_MS * this.scale)
    }
  }

  /** From a place in its picture to one on the screen of the Mac. */
  private place(frame: SaidPart['box'], x: number, y: number): [number, number] {
    const { width, height } = this.size
    return [Math.round(frame.x + (x * frame.width) / width), Math.round(frame.y + (y * frame.height) / height)]
  }

  tap(x: number, y: number, how: { isLong?: boolean; times?: number } = {}): Promise<void> {
    return this.o.alone(async () => {
      const { hands, frame } = await this.window()
      await hands.ask('move', ...this.place(frame, x, y))
      for (let i = 0; i < (how.times ?? 1); i++) {
        if (i > 0) await pause(TAP_MS * this.scale)
        await hands.ask('button', 'left', 'down')
        await pause((how.isLong ? LONG_MS : TAP_MS) * this.scale)
        await hands.ask('button', 'left', 'up')
      }
    })
  }

  drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
    return this.o.alone(async () => {
      const { hands, frame } = await this.window()
      await hands.ask('move', ...this.place(frame, fromX, fromY))
      await hands.ask('button', 'left', 'down')
      try {
        for (let i = 1; i <= SWIPE_STEPS; i++) {
          await hands.ask('move', ...this.place(frame, fromX + ((toX - fromX) * i) / SWIPE_STEPS, fromY + ((toY - fromY) * i) / SWIPE_STEPS))
          await pause(SWIPE_STEP_MS * this.scale)
        }
        // held for a moment, so a list stops where it was brought to
        await pause(SWIPE_STEP_MS * 6 * this.scale)
      } finally {
        await hands.ask('button', 'left', 'up')
      }
    })
  }

  /** A key of the keyboard that is connected with the phone, with others held: the simulator takes its own shortcuts that way too. */
  private press(symbol: number, held: ReadonlyArray<'shift' | 'ctrl' | 'alt' | 'meta'> = [], times = 1): Promise<void> {
    const found = keyOf('macos', symbol)
    if (!found) throw new Error('The phone has no such key.')
    return this.o.alone(async () => {
      const { hands } = await this.window()
      const modifiers = [...new Set([...held, ...(found.shift ? ['shift' as const] : [])])].map((one) => modifierKeyOf('macos', one))
      for (const one of modifiers) await hands.ask('key', one, 'down')
      try {
        for (let i = 0; i < times; i++) {
          await hands.ask('key', found.key, 'down')
          await hands.ask('key', found.key, 'up')
        }
      } finally {
        for (const one of modifiers.reverse()) await hands.ask('key', one, 'up')
      }
    })
  }

  async key(name: string): Promise<void> {
    const symbol = KEYS.has(name) ? symbolOfNamedKey(name) : /^[a-z0-9 ]$/i.test(name) ? symbolOfCharacter(name) : null
    if (symbol === null) throw new Error(`The phone has no key "${name}". It has ${[...KEYS].join(', ')}, letters and digits.`)
    await this.press(symbol)
  }

  /** Through the clipboard of the phone: so every letter arrives as it is, whatever language its keyboard has, and nothing is put right by it. */
  async type(text: string): Promise<void> {
    if (text === '') return
    await this.keep(text)
    await this.press(symbolOfCharacter('v'), ['meta'])
  }

  /** Into the clipboard of the phone. */
  private async keep(text: string): Promise<void> {
    for (const until = Date.now() + CLIPBOARD_WITHIN_MS * this.scale; ;) {
      try {
        await this.o.simctl(['pbcopy', this.o.udid], { input: text })
        return
      } catch (error) {
        if (!/timed out|in time/i.test(String(error))) throw error
        if (Date.now() > until) throw new Error('The clipboard of the phone does not answer, so nothing was typed. Try again in a minute, or start the phone again.')
      }
      await pause(CLIPBOARD_AGAIN_MS * this.scale)
    }
  }

  async clearField(chars: number): Promise<void> {
    if (chars <= 0) return
    await this.press(symbolOfCharacter('a'), ['meta'])
    await this.press(symbolOfNamedKey('Backspace')!)
  }

  async person(event: BrowserPanelInput): Promise<void> {
    if (event.kind === 'text') return this.type(event.text)
    if (event.kind === 'key') return event.action === 'down' ? this.personKey(event.key) : undefined
    if (event.kind === 'wheel') {
      const { width, height } = this.size
      const by = (delta: number, most: number) => Math.max(-most, Math.min(most, delta))
      const [x, y] = [by(-event.deltaX, width / 3), by(-event.deltaY, height / 3)]
      return this.drag(event.x, event.y, Math.min(width - 2, Math.max(1, event.x + x)), Math.min(height - 2, Math.max(1, event.y + y)))
    }
    if (event.button === 'right' || event.button === 'middle') return
    // a mouse that only moves touches nothing
    if (event.action === 'move' && !this.pressed) return
    await this.o.alone(async () => {
      const hands = await this.o.hands()
      // the window stays in front from the finger's first touch until it leaves
      const frame = event.action === 'down' || !this.frame ? (await this.window()).frame : this.frame
      await hands.ask('move', ...this.place(frame, event.x, event.y))
      if (event.action === 'move') return
      this.pressed = event.action === 'down'
      await hands.ask('button', 'left', event.action)
    })
  }

  private async personKey(key: string): Promise<void> {
    if (KEYS.has(key)) return this.key(key)
    if ([...key].length !== 1) return
    const symbol = symbolOfCharacter(key)
    if (keyOf('macos', symbol)) await this.press(symbol)
    else await this.type(key)
  }

  async sync(): Promise<void> {}

  releaseAll(): void {
    if (!this.pressed) return
    this.pressed = false
    void this.o.alone(async () => { await (await this.o.hands()).ask('button', 'left', 'up') }).catch(() => undefined)
  }

  // -- What it can do beside ------------------------------------------------------------------

  async act(action: PhoneAction): Promise<void> {
    switch (action.do) {
      case 'home': return this.press(symbolOfCharacter('h'), HOME)
      case 'recents': return this.press(symbolOfCharacter('h'), ['ctrl', ...HOME])
      case 'turn': return this.turn()
      case 'dark':
        await this.ctl('ui', 'appearance', action.on ? 'dark' : 'light')
        return
      case 'language': return this.speak(action.language)
      case 'place':
        await this.ctl('location', 'set', `${action.latitude},${action.longitude}`)
        return
      case 'back': throw new Error('An iPhone has no key to go back: touch the arrow at the top of the app, or drag from the left edge to the right.')
      case 'network': throw new Error('The simulator of an iPhone has no flight mode: it uses the network of its Mac. Let the app itself answer as without a network, for example in a test.')
    }
  }

  private async turn(): Promise<void> {
    const wasWide = this.isWide
    await this.press(wasWide ? RIGHT : LEFT, ['meta'])
    // some apps stay upright: then it is only held on its side
    for (const until = Date.now() + TURN_LIMIT_MS * this.scale; this.isWide === wasWide && Date.now() < until;) {
      await this.o.alone(() => this.window())
      await this.picture()
      if (this.isWide === wasWide) await pause(200 * this.scale)
    }
  }

  /** An app reads its language when it starts, so the one in front starts again. */
  private async speak(language: string): Promise<void> {
    await this.ctl('spawn', 'defaults', 'write', '-g', 'AppleLanguages', '-array', language)
    await this.ctl('spawn', 'defaults', 'write', '-g', 'AppleLocale', '-string', language.replaceAll('-', '_'))
    const { front } = this
    if (front && (await this.isRunning(front))) {
      await this.close(front)
      await this.open(front)
    }
  }

  screen(): Promise<PhoneScreen> {
    return this.o.alone(async () => {
      const { frame, parts } = await this.window(true)
      return screenOfParts({ frame, parts }, this.size, this.front ?? '')
    })
  }

  // -- Apps -----------------------------------------------------------------------------------------

  private async apps(): Promise<App[]> {
    const all = (await this.o.json({ text: await this.ctl('listapps') })) as Record<string, App>
    return Object.entries(all).map(([id, app]) => ({ CFBundleIdentifier: id, ...app }))
  }

  /** The apps that somebody installed. Each installation has a folder of its own. */
  async packages(): Promise<Map<string, string>> {
    return new Map((await this.apps()).filter(({ ApplicationType }) => ApplicationType === 'User').map((app) => [app.CFBundleIdentifier!, app.Path ?? app.Bundle ?? '']))
  }

  async install(path: string): Promise<InstalledApp> {
    const about = await stat(path)
    const info = about.isDirectory() ? ((await this.o.json({ file: join(path, 'Info.plist') }).catch(() => null)) as (App & { DTPlatformName?: string }) | null) : null
    if (!info?.CFBundleIdentifier) throw new Error('This folder is no app: it has no Info.plist with a CFBundleIdentifier.')
    if (info.DTPlatformName === 'iphoneos') throw new Error('This app is built for a real iPhone, and the simulator does not run it. Build it with -sdk iphonesimulator.')
    const before = (await this.packages()).get(info.CFBundleIdentifier)
    await this.o.simctl(['install', this.o.udid, path], { limitMs: INSTALL_LIMIT_MS })
    return (await this.packages()).get(info.CFBundleIdentifier) === before ? {} : { app: info.CFBundleIdentifier }
  }

  async open(app: string): Promise<void> {
    if (!(await this.apps()).some(({ CFBundleIdentifier }) => CFBundleIdentifier === app)) throw new Error(`There is no app "${app}" on this phone that can be opened.`)
    this.front = undefined
    await this.o.simctl(['launch', '--terminate-running-process', this.o.udid, app], { limitMs: 60_000 })
    this.front = app
    this.opened++
  }

  async openAddress(url: string): Promise<void> {
    await this.ctl('openurl', url).catch(() => { throw new Error('No app on this phone opens this address.') })
  }

  async close(app: string): Promise<void> {
    if (await this.isRunning(app)) await this.ctl('terminate', app)
    if (this.front === app) this.front = undefined
  }

  async clear(app: string): Promise<void> {
    const folder = (await this.ctl('get_app_container', app, 'data').catch(() => '')).trim()
    if (!folder) throw new Error(`There is no app "${app}" on this phone.`)
    await this.close(app)
    for (const part of ['Documents', 'Library', 'tmp']) for (const name of await readdir(join(folder, part)).catch(() => [])) await rm(join(folder, part, name), { recursive: true, force: true })
  }

  async uninstall(app: string): Promise<void> {
    if (!(await this.packages()).has(app)) throw new Error(`"${app}" was not removed: nobody installed it on this phone.`)
    await this.ctl('uninstall', app)
    if (this.front === app) this.front = undefined
  }

  private async running(): Promise<Map<string, number>> {
    const said = await this.ctl('spawn', 'launchctl', 'list').catch(() => '')
    return new Map([...said.matchAll(/^(\d+)\s+\S+\s+UIKitApplication:([\w.-]+)/gm)].map(([, pid, app]) => [app!, Number(pid)]))
  }

  async isRunning(app: string): Promise<boolean> {
    return (await this.running()).has(app)
  }

  /** What macOS wrote down when it crashed. */
  async crash(app: string): Promise<string | null> {
    const folder = this.o.reports ?? join(homedir(), 'Library', 'Logs', 'DiagnosticReports')
    const since = Date.now() - 60_000
    const reports = (await readdir(folder).catch(() => [])).filter((name) => name.endsWith('.ips'))
    const dated = (await Promise.all(reports.map(async (name) => ({ name, at: (await stat(join(folder, name)).catch(() => null))?.mtimeMs ?? 0 })))).filter(({ at }) => at > since).sort((a, b) => b.at - a.at)
    for (const { name } of dated) {
      const found = crashOf(await readFile(join(folder, name), 'utf8').catch(() => ''), app, this.o.udid)
      if (found) return found
    }
    return null
  }

  async log({ lines, level, app }: { lines: number; level: LogLevel; app?: string }): Promise<string[]> {
    const program = app ? (await this.apps()).find(({ CFBundleIdentifier }) => CFBundleIdentifier === app)?.CFBundleExecutable : undefined
    if (app && !program) throw new Error(`There is no app "${app}" on this phone.`)
    const which = [...(program ? [`process == ${JSON.stringify(program)}`] : []), ...(level === 'warn' || level === 'error' ? ['(messageType == error OR messageType == fault)'] : [])]
    const more = level === 'debug' ? ['--info', '--debug'] : level === 'info' ? ['--info'] : []
    const said = await this.o.simctl(['spawn', this.o.udid, 'log', 'show', '--style', 'compact', '--last', `${LOG_MINUTES}m`, ...more, ...(which.length > 0 ? ['--predicate', which.join(' AND ')] : [])], { limitMs: 60_000 })
    return said.split('\n').filter((line) => /^\d{4}-/.test(line)).slice(-lines)
  }

  answers(limitMs: number): Promise<boolean> {
    return this.o.simctl(['getenv', this.o.udid, 'HOME'], { limitMs }).then(() => true, () => false)
  }
}

interface Report { exception?: { type?: string; signal?: string }; termination?: { indicator?: string }; asi?: Record<string, string[]>; faultingThread?: number; threads?: Array<{ frames?: Array<{ symbol?: string; imageIndex?: number; sourceFile?: string; sourceLine?: number }> }>; usedImages?: Array<{ name?: string }> }

/** Such a report has two parts: a line that says whose it is, and then everything else. */
export function crashOf(report: string, app: string, udid: string): string | null {
  const end = report.indexOf('\n')
  if (end < 0) return null
  try {
    const head = JSON.parse(report.slice(0, end)) as { bundleID?: string; app_name?: string; incident_id?: string }
    // the same app may run in the simulator of another workspace
    if (head.bundleID !== app || !report.includes(udid)) return null
    const said = JSON.parse(report.slice(end)) as Report
    const frames = said.threads?.[said.faultingThread ?? 0]?.frames ?? []
    return [
      `${head.app_name ?? app}: ${[said.exception?.type, said.exception?.signal, said.termination?.indicator].filter(Boolean).join(', ')}`,
      ...Object.values(said.asi ?? {}).flat(),
      ...frames.map((frame) => `  at ${frame.symbol ?? '?'} (${frame.sourceFile ? `${frame.sourceFile}:${frame.sourceLine ?? 0}` : said.usedImages?.[frame.imageIndex ?? -1]?.name ?? '?'})`),
    ].slice(0, CRASH_LINES).join('\n')
  } catch {
    return null
  }
}
