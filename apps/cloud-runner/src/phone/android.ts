/**
 * One Android phone (MCH-8), as the panel and the agents use it. Its picture, touches, keys, clipboard and place go through the emulator's own service
 * (`grpc.ts`), and the rest through the Android Debug Bridge (`adb.ts`).
 */
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import type { BrowserPanelInput, PhoneAction } from '@nexgile/shared/protocol'
import { openReal } from '@nexgile/shared/utils/open-real'
import type { ScreenPixels } from '../screen/picture.ts'
import type { SurfaceDriver } from '../screen/surface.ts'
import { AdbError, quoted, type Adb } from './adb.ts'
import type { EmulatorService } from './grpc.ts'
import type { InstalledApp, PhoneDevice } from './device.ts'
import type { Message } from './protobuf.ts'
import { screenOf, type PhoneScreen } from './tree.ts'
import { asHeld, onGlass } from './turned.ts'

/** The proxy of the sandbox as the phone sees it: `10.0.2.2` is the computer that a phone runs on. */
const WAY_OUT = '10.0.2.2:3128'
const TOUCH = { contact: 6, pressure: 1024 } as const
const SWIPE_STEPS = 12
const SWIPE_STEP_MS = 16
const TAP_MS = 60
const LONG_MS = 700
const TURN_LIMIT_MS = 3_000
const INSTALL_LIMIT_MS = 180_000
/** Lines of the phone's log that `log` looks through. */
const LOG_LINES = 2_000
/** Of what an app that crashed said: the error, and where it was. */
const CRASH_LINES = 14
/** A picture as large as the screen: a size that is asked for holds however the phone is held, so on its side 720 x 1280 would give one of 720 x 405. */
const RGBA = 1
/** How many times longer Android waits for itself on a slow computer. */
const PATIENCE = 50

const KEYS: Readonly<Record<string, number>> = {
  Enter: 66, Backspace: 67, Tab: 61, Escape: 111, Delete: 112, ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22, Home: 122, End: 123, PageUp: 92, PageDown: 93, ' ': 62, Search: 84, Menu: 82, Power: 26,
  VolumeUp: 24, VolumeDown: 25, Back: 4,
}
/** How long Android's services may take to start again. Without the help of the processor it is minutes. */
const RESTART_LIMIT_MS = 15 * 60_000
/** A real phone has its network some seconds later than it says that it has started, or that flight mode is off. */
const NETWORK_LIMIT_MS = 20_000
/**
 * Android joins the Wi-Fi inside an emulator by itself, when it has been told of it: a program of Google's does that once, as soon as a new phone has started.
 * When its Wi-Fi is not on at that moment yet, the phone knows the network and holds it for switched off, at every later start too (`dumpsys wifi` says
 * "NETWORK_SELECTION_DISABLED_BY_WIFI_MANAGER"), and when it ends right after it, the phone does not know it at all. To be told to join puts both right.
 */
const JOIN_WIFI = 'cmd wifi connect-network AndroidWifi open'
/** For one that is in it and has no way out all the same: on a busy machine Android asks for its ways before the Wi-Fi is there, and never again. */
const LEAVE_WIFI = 'cmd wifi set-wifi-enabled disabled; cmd wifi set-wifi-enabled enabled'
/** So long a phone may look by itself: whoever tells it while it is joining makes it begin again. */
const JOINS_ITSELF_MS = 5_000

const BUTTON = { back: 4, home: 3, recents: 187, paste: 279 } as const

/** A quarter turn of the phone, as its sensor for how it is held feels it. */
const HELD = { upright: [0, 0, 0], turned: [0, 0, 90] } as const
const PHYSICAL_ROTATION = 1

/** An app is not translated for the processor when it is installed: without the processor's help that takes longer than it saves. Older systems know another word. */
const INSTALL_AS_IT_IS = 'setprop pm.dexopt.install $([ "$(getprop ro.build.version.sdk)" -ge 34 ] && echo skip || echo extract)'

/**
 * Android ends its own services when one of them does not answer for a minute. Without the help of the processor they cannot, so Android would begin again and
 * again. It has a setting for slow computers, which counts for what starts after it. Answers whether the phone took it: one of a shop's images does not.
 */
export async function makePatient(adb: Pick<Adb, 'shell'>): Promise<boolean> {
  const words = `${INSTALL_AS_IT_IS}; setprop ro.hw_timeout_multiplier ${PATIENCE} && pidof zygote64 > /dev/null && setprop ctl.restart zygote; getprop ro.hw_timeout_multiplier`
  return (await adb.shell(`su 0 sh -c ${quoted(words)}`, { limitMs: 30_000 })).out.trim() === String(PATIENCE)
}

/** Whether Android has started, and its one user is let in: until then it opens no app, which on a slow computer is half a minute later. */
export async function hasStarted(adb: Pick<Adb, 'shell'>): Promise<boolean> {
  const { out } = await adb.shell('getprop sys.boot_completed; cmd activity get-started-user-state 0', { limitMs: 30_000 })
  return /^1\s+RUNNING_UNLOCKED$/.test(out.trim())
}

export class AndroidPhone implements PhoneDevice, SurfaceDriver {
  readonly installs = { ending: /\.apk$/i, hint: 'Only an .apk file is an app for this phone. Build one with ./gradlew assembleDebug, for example.' }
  private newest: (ScreenPixels & { seq: number }) | null = null
  private told = -1
  private pictures: { stop: () => void } | null = null
  private pressed: { x: number; y: number } | null = null
  /** How it is held: quarter turns to the left from upright, as Android and its emulator count them. */
  private quarters = 0
  private pictureCount = 0
  private installed = new Map<string, { at: string; folder: string }>()
  /** Of fields, by the app and their id. */
  private readonly hints = new Map<string, string>()

  constructor(
    private readonly adb: Adb,
    private readonly service: EmulatorService,
    readonly natural: { width: number; height: number },
    private readonly onTurned: () => void = () => undefined,
    /** How many times longer it may look for its network: more without the help of the processor, less in a test. */
    private readonly pace = 1,
  ) {}

  get size(): { width: number; height: number } {
    const { width, height } = this.natural
    return this.quarters % 2 === 0 ? { width, height } : { width: height, height: width }
  }

  /** Whether an app on it reaches anything; waits for that up to `limitMs`, and tells a phone to join that does not by itself. */
  async isConnected(limitMs = NETWORK_LIMIT_MS * Math.max(1, this.pace)): Promise<boolean> {
    let tellAt = performance.now() + JOINS_ITSELF_MS * this.pace
    for (const until = performance.now() + limitMs; ;) {
      if ((await this.adb.shell(`ip route get ${WAY_OUT.split(':')[0]}`, { limitMs: 30_000 })).code === 0) return true
      if (performance.now() >= until) return false
      if (performance.now() >= tellAt) {
        const isInIt = /^Wifi is connected to /m.test((await this.adb.shell('cmd wifi status', { limitMs: 30_000 })).out)
        await this.adb.shell(isInIt ? `${LEAVE_WIFI}; ${JOIN_WIFI}` : JOIN_WIFI, { limitMs: 30_000 })
        tellAt = performance.now() + JOINS_ITSELF_MS * 2 * this.pace
      }
      await pause(300)
    }
  }

  // -- Its start -----------------------------------------------------------------------

  /** Sets what a phone needs in a workspace, and what makes it calm for tests. */
  async prepare(): Promise<void> {
    await this.adb.run([
      // Everything goes out through the workspace's way, by name, so its list of hosts holds for every app
      `settings put global http_proxy ${WAY_OUT}`,
      // It would ask an address of Google's whether there is a network, and say that there is none
      'settings put global captive_portal_mode 0',
      'settings put global window_animation_scale 0', 'settings put global transition_animation_scale 0', 'settings put global animator_duration_scale 0',
      'settings put global stay_on_while_plugged_in 7', 'settings put system screen_off_timeout 2147483647', 'settings put system accelerometer_rotation 1',
      'settings put global verifier_verify_adb_installs 0', 'settings put global package_verifier_user_consent -1',
      'settings put secure immersive_mode_confirmations confirmed', 'locksettings set-disabled true >/dev/null 2>&1', 'wm dismiss-keyguard', 'true',
    ].join('; '), { limitMs: 60_000 })
  }

  /** What it is set to, for its state. Fails while Android's services are not there; a moment without an app in front is no failure. */
  async settings(): Promise<{ isDark: boolean; hasNetwork: boolean; language: string; app?: string }> {
    const said = await this.adb.run('cmd uimode night; settings get global airplane_mode_on; settings get system system_locales; getprop persist.sys.locale; getprop ro.product.locale; dumpsys activity activities | grep -m1 -E "(topResumedActivity|mResumedActivity|ResumedActivity)[:=]"; service check activity | grep -q ": found"')
    const [night = '', airplane = '', ...rest] = said.split('\n').map(line => line.trim())
    const language = rest.slice(0, 3).map(line => line.split(',')[0]!).find(line => /^[a-z]{2,3}(-|$)/.test(line)) ?? 'en-US'
    const app = / u\d+ ([\w.]+)\//.exec(said)?.[1]
    return { isDark: /: yes$/.test(night), hasNetwork: airplane !== '1', language, ...(app ? { app } : {}) }
  }

  // -- Its picture ----------------------------------------------------------------------

  /** One stream of pictures while anybody looks: the emulator sends one when something changed. */
  private async follow(): Promise<void> {
    if (this.pictures) return
    const mine = { stop: () => undefined as void }
    this.pictures = mine
    try {
      const stream = await this.service.stream('streamScreenshot', { 1: RGBA }, message => this.followed(message), () => { if (this.pictures === mine) this.pictures = null })
      if (this.pictures === mine) mine.stop = stream.stop
      else stream.stop()
    } catch {
      if (this.pictures === mine) this.pictures = null
    }
  }

  /**
   * It sends one when the screen changed, and a turn is no change for an app that does not turn: the picture from before a turn can come long after it. So one that
   * is held in another way than the newest only says that it is time to ask.
   */
  private followed(message: Message): void {
    if (message.message(1).message(2).number(1) === this.quarters) this.keep(message)
    else void this.picture().catch(() => undefined)
  }

  private keep(message: Message): ScreenPixels | null {
    const format = message.message(1)
    const rgba = message.data(4)
    const [width, height] = [format.number(3), format.number(4)]
    if (width * height === 0 || rgba.length !== width * height * 4) return null
    this.newest = { rgba, width, height, seq: ++this.pictureCount }
    const quarters = format.message(2).number(1)
    if (quarters !== this.quarters) {
      this.quarters = quarters
      this.onTurned()
    }
    return this.newest
  }

  watched(isWatched: boolean): void {
    if (isWatched) void this.follow()
    else {
      this.pictures?.stop()
      this.pictures = null
    }
  }

  take(onlyChanged: boolean): ScreenPixels | null {
    if (!this.pictures) void this.follow()
    const { newest } = this
    if (!newest || (onlyChanged && newest.seq === this.told)) return null
    if (onlyChanged) this.told = newest.seq
    return newest
  }

  forget(): void {
    this.told = -1
  }

  async picture(): Promise<ScreenPixels> {
    const pixels = this.keep(await this.service.call('getScreenshot', { 1: RGBA }))
    if (!pixels) throw new Error('The phone has no picture yet.')
    return pixels
  }

  // -- Touches and keys --------------------------------------------------------------------

  /** One finger, at a place of the picture as it is held; `isDown` false takes it away. The emulator asks for the place on the glass, which does not turn. */
  private async touch(x: number, y: number, isDown: boolean): Promise<void> {
    const at = onGlass({ x: Math.round(x), y: Math.round(y) }, this.quarters, this.natural)
    await this.service.call('sendTouch', { 1: { 1: at.x, 2: at.y, 4: isDown ? TOUCH.pressure : 0, 5: TOUCH.contact, 6: TOUCH.contact } })
  }

  async tap(x: number, y: number, how: { isLong?: boolean; times?: number } = {}): Promise<void> {
    for (let i = 0; i < (how.times ?? 1); i++) {
      if (i > 0) await pause(TAP_MS)
      await this.touch(x, y, true)
      await pause(how.isLong ? LONG_MS : TAP_MS)
      await this.touch(x, y, false)
    }
  }

  async drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void> {
    try {
      for (let i = 0; i <= SWIPE_STEPS; i++) {
        await this.touch(fromX + ((toX - fromX) * i) / SWIPE_STEPS, fromY + ((toY - fromY) * i) / SWIPE_STEPS, true)
        await pause(SWIPE_STEP_MS)
      }
      // Held for a moment, so a list stops where it was brought to
      await pause(SWIPE_STEP_MS * 6)
    } finally {
      await this.touch(toX, toY, false)
    }
  }

  async key(name: string): Promise<void> {
    const code = KEYS[name] ?? (/^[a-z0-9]$/i.test(name) ? (/\d/.test(name) ? 7 + Number(name) : 29 + name.toLowerCase().charCodeAt(0) - 97) : undefined)
    if (code === undefined) throw new Error(`The phone has no key "${name}". It has ${Object.keys(KEYS).filter(key => key !== ' ').join(', ')}, letters and digits.`)
    await this.adb.run(`input keyevent ${code}`)
  }

  /** Typed where the cursor is: what Android's own keyboard program cannot type goes through the clipboard. */
  async type(text: string): Promise<void> {
    for (const [i, line] of text.split('\n').entries()) {
      if (i > 0) await this.adb.run(`input keyevent ${KEYS.Enter}`)
      if (line === '') continue
      if (/^[\x20-\x7e]+$/.test(line)) await this.adb.run(`input text ${quoted(line.replaceAll('%s', '%\u200bs').replaceAll(' ', '%s'))}`)
      else {
        await this.service.call('setClipboard', { 1: line })
        await pause(100)
        await this.adb.run(`input keyevent ${BUTTON.paste}`)
      }
    }
  }

  /** What is in the field that has the cursor goes. */
  async clearField(chars: number): Promise<void> {
    if (chars > 0) await this.adb.run(`input keyevent ${KEYS.End}; input keyevent ${Array.from({ length: Math.min(chars, 2_000) }, () => KEYS.Backspace).join(' ')}`, { limitMs: 60_000 })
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
    if (event.action === 'down') this.pressed = { x: event.x, y: event.y }
    else if (event.action === 'up') this.pressed = null
    // A mouse that only moves touches nothing
    else if (!this.pressed) return
    else this.pressed = { x: event.x, y: event.y }
    await this.touch(event.x, event.y, event.action !== 'up')
  }

  private async personKey(key: string): Promise<void> {
    if (KEYS[key] !== undefined) await this.adb.run(`input keyevent ${KEYS[key]}`)
    else if ([...key].length === 1) await this.type(key)
  }

  async sync(): Promise<void> {}

  releaseAll(): void {
    const { pressed } = this
    this.pressed = null
    if (pressed) void this.touch(pressed.x, pressed.y, false).catch(() => undefined)
  }

  // -- What it can do beside ------------------------------------------------------------------

  async act(action: PhoneAction): Promise<string | void> {
    switch (action.do) {
      case 'back': case 'home': case 'recents':
        await this.adb.run(`input keyevent ${BUTTON[action.do]}`)
        return
      case 'turn':
        await this.turn()
        return
      case 'network':
        await this.adb.run(`cmd connectivity airplane-mode ${action.on ? 'disable' : 'enable'}`)
        if (action.on && !(await this.isConnected())) return 'Flight mode is off, and the phone still looks for its network. Give it a moment before an app needs it.'
        return
      case 'dark':
        await this.adb.run(`cmd uimode night ${action.on ? 'yes' : 'no'}`)
        return
      case 'language':
        await this.speak(action.language)
        return
      case 'place':
        await this.service.call('setGps', { 1: true, 2: { double: action.latitude }, 3: { double: action.longitude }, 7: 8 })
    }
  }

  private async turn(): Promise<void> {
    const next = this.quarters % 2 === 0 ? HELD.turned : HELD.upright
    const data = Buffer.alloc(12)
    next.forEach((value, i) => data.writeFloatLE(value, i * 4))
    const { quarters } = this
    await this.service.call('setPhysicalModel', { 1: PHYSICAL_ROTATION, 3: { 1: data } })
    // Its picture turns with it at once, and the app in front a moment later, unless it is one that stays upright
    for (const until = Date.now() + TURN_LIMIT_MS; this.quarters === quarters && Date.now() < until;) {
      await this.picture()
      if (this.quarters === quarters) await pause(100)
    }
  }

  /**
   * Another language for the whole phone. Android reads it while its services start, and only root may write it, so they start again as its documents say
   * (https://developer.android.com/guide/topics/resources/localization#changing-the-emulator-locale-from-the-adb-shell): what was open closes, and the app in front opens
   * again.
   */
  private async speak(language: string): Promise<void> {
    const { app, language: spoken } = await this.settings()
    if (spoken === language) return
    this.hints.clear()
    // Android writes that it has started once more, and does not take it back by itself when only its services end
    const words = `settings put system system_locales ${quoted(language)}; setprop persist.sys.locale ${quoted(language)} && setprop sys.boot_completed 0 && setprop ctl.restart zygote`
    await this.adb.run(`su 0 sh -c ${quoted(words)}`, { limitMs: 60_000 })
    for (const until = performance.now() + RESTART_LIMIT_MS; performance.now() < until;) {
      await pause(250)
      if (!(await hasStarted(this.adb).catch(() => false)) || !(await this.prepare().then(() => this.settings()).then(() => true, () => false))) continue
      if ((await this.settings()).hasNetwork) await this.isConnected()
      // Who changes the language wants to see the app in it
      if (app && (await this.packages()).has(app)) await this.open(app)
      return
    }
    throw new Error('The phone did not come back after its language was changed. Restart it.')
  }

  // -- What is on the screen --------------------------------------------------------------------

  async screen(): Promise<PhoneScreen> {
    let said = ''
    // It writes to a file alone: without a terminal Android has no /dev/tty
    const file = `/data/local/tmp/nexgile-screen-${randomUUID()}.xml`
    // It says no while something still moves
    for (let tries = 0; tries < 3; tries++) {
      const { out, error } = await this.adb.shell(`uiautomator dump ${file}; cat ${file}; rm -f ${file}; dumpsys input_method | grep -aE 'hintText=|packageName='`, { limitMs: 60_000 })
      said = `${error} ${out}`
      if (out.includes('<hierarchy')) {
        const [xml = '', keyboard] = out.split('</hierarchy>')
        const screen = screenOf(xml, keyboard, this.hints)
        if (screen.quarters !== this.quarters) await this.picture().catch(() => undefined)
        return asHeld(screen, this.quarters, this.natural)
      }
      await pause(500)
    }
    throw new Error(`The phone did not say what is on its screen: ${said.trim().slice(0, 200) || 'nothing'}. Take a screenshot instead, or wait until it is calm.`)
  }

  // -- Apps -----------------------------------------------------------------------------------------

  async install(path: string): Promise<InstalledApp> {
    // Open before anything is asked of the phone: a command hears that, and could put a link to another file in its place. What goes to a phone any command can read
    const file = await openReal(path)
    if (!file) throw new Error('This file went, or became another one, while it was looked at. Nothing was installed.')
    try {
      const before = await this.packages()
      this.hints.clear()
      const { size } = await file.stat()
      const said = await this.adb.feed(`cmd package install -r -t -S ${size}`, file.createReadStream({ autoClose: false }), INSTALL_LIMIT_MS)
      if (!/^Success/m.test(said)) throw new Error(whyNotInstalled(said))
      const now = await this.packages()
      const app = [...now].find(([name, at]) => before.get(name) !== at)?.[0]
      return app ? { app } : {}
    } finally {
      await file.close()
    }
  }

  /**
   * The apps that somebody installed, with when. Each installation has a folder of its own, which the list of the apps says at once. When it was is known by
   * the description of the app alone, which is long work for a phone, so that is asked for once for each installation.
   */
  async packages(): Promise<Map<string, string>> {
    const said = await this.adb.run('cmd package list packages -3 -f')
    const found = new Map<string, { at: string; folder: string }>()
    for (const line of said.split('\n')) {
      const [, folder, name] = /^package:(.+)=([\w.]+)\s*$/.exec(line) ?? []
      if (!folder || !name) continue
      const known = this.installed.get(name)
      const at = known?.folder === folder ? known.at : /lastUpdateTime=(.*)/.exec(await this.adb.run(`dumpsys package ${quoted(name)} | grep -m1 lastUpdateTime`))?.[1]?.trim() ?? ''
      found.set(name, { at, folder })
    }
    this.installed = found
    return new Map([...found].map(([name, { at }]) => [name, at]))
  }

  async open(app: string): Promise<void> {
    const start = (await this.adb.run(`cmd package resolve-activity --brief -c android.intent.category.LAUNCHER ${quoted(app)}`)).trim().split('\n').at(-1) ?? ''
    if (!start.includes('/')) throw new Error(`There is no app "${app}" on this phone that can be opened.`)
    const said = await this.adb.run(`am start -W -n ${quoted(start)}`, { limitMs: 60_000 })
    if (/^Error/m.test(said)) throw new Error(said.trim().slice(0, 500))
  }

  async openAddress(url: string): Promise<void> {
    const said = await this.adb.run(`am start -W -a android.intent.action.VIEW -d ${quoted(url)}`, { limitMs: 60_000 })
    if (/^Error/m.test(said)) throw new Error('No app on this phone opens this address.')
  }

  async close(app: string): Promise<void> {
    await this.adb.run(`am force-stop ${quoted(app)}`)
  }

  async clear(app: string): Promise<void> {
    const said = await this.adb.run(`pm clear ${quoted(app)}`)
    if (!said.includes('Success')) throw new Error(`There is no app "${app}" on this phone.`)
  }

  async uninstall(app: string): Promise<void> {
    const { out, error } = await this.adb.shell(`pm uninstall ${quoted(app)}`)
    if (!out.includes('Success')) throw new Error(`"${app}" was not removed: ${(error.trim() || out.trim()).slice(0, 300)}`)
  }

  async isRunning(app: string): Promise<boolean> {
    return (await this.adb.shell(`pidof ${quoted(app)}`)).out.trim() !== ''
  }

  /** What an app that crashed said last. */
  async crash(app: string): Promise<string | null> {
    const lines = (await this.adb.shell('logcat -b crash -d -v raw -t 200')).out.split('\n')
    const from = lines.findLastIndex(line => line.startsWith('Process: ') && line.includes(app))
    if (from === -1) return null
    return lines.slice(Math.max(0, from - 1), from + CRASH_LINES).join('\n').trim()
  }

  /** Whether the shell of the phone answers. */
  async answers(limitMs: number): Promise<boolean> {
    return this.adb.shell('echo here', { limitMs }).then(({ out }) => out.includes('here'), () => false)
  }

  async log({ lines, level, app }: { lines: number; level: 'debug' | 'info' | 'warn' | 'error'; app?: string }): Promise<string[]> {
    const pids = app ? (await this.adb.shell(`pidof ${quoted(app)}`)).out.trim().split(/\s+/).filter(Boolean) : []
    const letter = { debug: 'D', info: 'I', warn: 'W', error: 'E' }[level]
    const said = await this.adb.run(`logcat -d -v time -t ${LOG_LINES} '*:${letter}'`)
    const all = said.split('\n').filter(line => line && !line.startsWith('---------'))
    const of = app ? all.filter(line => pids.some(pid => line.includes(`(${pid.padStart(5)})`)) || line.includes(app)) : all
    return of.slice(-lines)
  }
}

/** Android's own words for why an app was not installed, in ours. */
export function whyNotInstalled(said: string): string {
  const code = /INSTALL_[A-Z_]+/.exec(said)?.[0] ?? ''
  const reasons: Record<string, string> = {
    INSTALL_FAILED_NO_MATCHING_ABIS: 'This app is built for another processor: it has libraries for ARM alone, and this phone has x86_64. Build it for x86_64 as well (abiFilters), or without libraries of its own.',
    INSTALL_FAILED_OLDER_SDK: 'This app needs a newer Android than this phone has. Lower its minSdk, or start the phone with the newer Android.',
    INSTALL_FAILED_INSUFFICIENT_STORAGE: 'The phone is full.',
    INSTALL_FAILED_UPDATE_INCOMPATIBLE: 'The app is on this phone already, signed with another key. Uninstall that one first.',
    INSTALL_FAILED_VERSION_DOWNGRADE: 'A newer version of the app is on this phone already. Uninstall that one first.',
    INSTALL_PARSE_FAILED_NO_CERTIFICATES: 'The app is not signed. Build it as debug, or sign it.',
    INSTALL_PARSE_FAILED_NOT_APK: 'This file is no Android app (.apk).',
  }
  const detail = said.trim().replace(/\s+/g, ' ').slice(0, 400)
  return reasons[code] ? `${reasons[code]} (${code})` : `The phone did not install it: ${detail || 'it said nothing'}`
}

export { AdbError }
