/**
 * A made-up Android phone for the tests of phones in a workspace (MCH-8, docs/cloud/phone-apps.md): it answers the commands that the runner gives a real one
 * (`apps/cloud-runner/src/phone/android.ts`) with what a real one answers, for the app `notes.ts`. A command that it does not know ends with 127, as on a
 * phone, so a test sees when the runner asks something new. `emulator.ts` and `adb.ts` put it where the real programs are.
 */
import { drawText, LETTER } from './font.ts'
import { freshNotes, notesScreen, scrollNotes, touchNotes, type MadeUpApp, type MadeUpNode, type NotesState } from './notes.ts'

export interface MadeUpAnswer {
  out: string
  error?: string
  code?: number
}

interface Installed {
  app: MadeUpApp
  at: number
  state: NotesState
  isRunning: boolean
}

export interface MadeUpPhoneOptions {
  /** 35 is Android 15. */
  api?: number
  now?: () => number
  /** Fetches an address as an app does, through the proxy that the phone was told. */
  fetch?: (url: string, proxy: string | undefined) => Promise<string>
  /** Something that lasts changed. */
  keep?: (kept: string) => void
}

const HOME = 'com.android.launcher3'
const [WIDTH, HEIGHT] = [720, 1280]
const SUCCESS = 'Success\n'
const KEY: Record<number, 'enter' | 'delete' | 'end'> = { 66: 'enter', 67: 'delete', 123: 'end' }
const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;').replaceAll('>', '&gt;')
export const dotsOf = (rgba: Buffer): Uint32Array => new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length / 4)
const COLOURS = { light: { ground: [250, 250, 252], line: [170, 176, 190], strong: [26, 86, 200], onStrong: [255, 255, 255], text: [28, 30, 36] }, dark: { ground: [22, 24, 29], line: [90, 96, 110], strong: [130, 170, 255], onStrong: [16, 20, 30], text: [236, 238, 244] } } as const

export class MadeUpPhone {
  private readonly api: number
  private readonly now: () => number
  private readonly apps = new Map<string, Installed>()
  private readonly settings = new Map<string, string>()
  /** What commands wrote on it. */
  readonly files = new Map<string, string>()
  private front: string = HOME
  private isDark = false
  private quarters = 0
  private clipboard = ''
  private place: { latitude: number; longitude: number } | null = null
  private readonly log: string[] = []
  private readonly crashes: string[] = []
  private pressed: { x: number; y: number; at: number } | null = null
  private last: { x: number; y: number } | null = null
  /** It does not answer any more. */
  isHanging = false
  /** Android's services are gone for a moment, while `sys.boot_completed` still says 1, as on the real one when its system process starts again. */
  isRestarting = false
  /** What it was told as root, on a slow computer. */
  readonly asRoot: string[] = []
  /** Every command line that somebody gave it. */
  readonly heard: string[] = []
  /** How long it takes for each answer, as a phone on a slow machine. */
  slowMs = 0
  seq = 1
  private readonly listeners = new Set<() => void>()

  constructor(private readonly options: MadeUpPhoneOptions = {}) {
    this.api = options.api ?? 35
    this.now = options.now ?? Date.now
    this.settings.set('global/airplane_mode_on', '0')
    this.write('I', 'made-up', 'The phone has started')
  }

  // -- What it keeps ---------------------------------------------------------------------

  /** What is there again after a start: the apps, and what they keep. */
  restore(kept: string): void {
    for (const [name, one] of JSON.parse(kept) as [string, Installed][]) this.apps.set(name, { ...one, isRunning: false })
  }

  private keepAll(): void {
    this.options.keep?.(JSON.stringify([...this.apps]))
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    this.seq++
    for (const listener of this.listeners) listener()
  }

  private write(level: 'D' | 'I' | 'W' | 'E', tag: string, text: string, pid = 1000): void {
    const at = new Date(this.now()).toISOString()
    this.log.push(`${at.slice(5, 10)} ${at.slice(11, 23)} ${level}/${tag.padEnd(8)}(${String(pid).padStart(5)}): ${text}`)
    if (this.log.length > 5_000) this.log.splice(0, 1_000)
  }

  // -- Its screen -------------------------------------------------------------------------

  /** How the app in front lies: as the phone is held, unless it does not turn. */
  private get turns(): number {
    return this.open?.app.stays ?? this.quarters
  }

  /** As the app in front has it. */
  get size(): { width: number; height: number } {
    return this.turns % 2 === 0 ? { width: WIDTH, height: HEIGHT } : { width: HEIGHT, height: WIDTH }
  }

  /** What its apps speak: a setting alone changes nothing, Android reads it when its services start. */
  language = 'en-US'
  private next: string | null = null
  restartMs = 300
  /** How long it looks for its network after flight mode. */
  connectMs = 400
  private connectsAt = 0
  /** False as on a real one whose Wi-Fi was not on yet when a new phone is told of its network: it does not join, at no start, until somebody tells it to. */
  joinsWifi = true
  /** As on a busy machine: it is in the Wi-Fi and has no way out of it, until it left it once. */
  isWayLost = false
  private hasConnection(): boolean {
    return this.joinsWifi && !this.isWayLost && this.settings.get('global/airplane_mode_on') !== '1' && !this.isRestarting && this.now() >= this.connectsAt
  }
  /** Android writes that it has started; who starts only its services again has to take that back. */
  private hasBooted = true
  /** The moment after that in which its user is not let in yet, so that no app opens. */
  private isLettingIn = false

  get hasNetwork(): boolean {
    return this.settings.get('global/airplane_mode_on') !== '1'
  }

  private get open(): Installed | null {
    return this.apps.get(this.front) ?? null
  }

  private nodes(): MadeUpNode[] {
    const { open } = this
    if (open) return notesScreen(open.app, open.state, { ...this.size, language: this.language })
    return [...this.apps.values()].map(({ app }, i) => ({ kind: 'android.widget.TextView', text: app.label, box: [40 + (i % 3) * 220, 200 + Math.floor(i / 3) * 160, 240 + (i % 3) * 220, 320 + Math.floor(i / 3) * 160], isClickable: true }))
  }

  /** As `uiautomator dump` writes it. */
  private dump(): string {
    const { width, height } = this.size
    const node = (name: string, value: string | boolean | undefined) => ` ${name}="${escaped(String(value ?? ''))}"`
    const written = this.nodes().map(({ kind, text, description, hint, id, app, box: [left, top, right, bottom], ...is }, i) => `<node index="${i}"${node('text', is.isPassword && text !== hint ? '•'.repeat(text?.length ?? 0) : text)}${node('resource-id', id ? `${app ?? this.front}:id/${id}` : '')}`
      + `${node('class', kind)}${node('package', app ?? this.front)}${node('content-desc', description)}${node('checkable', false)}${node('checked', is.isChecked ?? false)}${node('clickable', is.isClickable ?? false)}${node('enabled', true)}`
      + `${node('focusable', is.isClickable ?? false)}${node('focused', is.isFocused ?? false)}${node('scrollable', is.isScrollable ?? false)}${node('long-clickable', false)}${node('password', is.isPassword ?? false)}${node('selected', false)}`
      + ` bounds="[${left},${top}][${right},${bottom}]" />`)
    return `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="${this.turns}"><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="${escaped(this.front)}" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,0][${width},${height}]">${written.join('')}</node></hierarchy>UI hierchary dumped to: /dev/tty\n`
  }

  /** The picture, four bytes for each dot, as the phone is held, which the real emulator does too: an app that does not turn with it lies on its side there. */
  picture(): { width: number; height: number; rgba: Buffer; quarters: number } {
    const shown = this.drawn()
    const { quarters, turns } = this
    if (turns === quarters) return { ...shown, quarters }
    const [width, height] = quarters % 2 === 0 ? [WIDTH, HEIGHT] : [HEIGHT, WIDTH]
    const rgba = Buffer.alloc(shown.rgba.length)
    // Whole dots, not their four bytes: a phone that draws for long answers nobody meanwhile
    const [from, to] = [dotsOf(shown.rgba), dotsOf(rgba)]
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = this.ofApp(quarters === 0 ? { x, y } : { x: WIDTH - 1 - y, y: x })
        to[y * width + x] = from[at.y * shown.width + at.x]!
      }
    }
    return { width, height, rgba, quarters }
  }

  /** From a place on the glass, which does not turn, to the one of the app in front. */
  private ofApp({ x, y }: { x: number; y: number }): { x: number; y: number } {
    return this.turns === 0 ? { x, y } : { x: y, y: WIDTH - 1 - x }
  }

  private drawn(): { width: number; height: number; rgba: Buffer } {
    const { width, height } = this.size
    const colours = COLOURS[this.isDark ? 'dark' : 'light']
    const rgba = Buffer.alloc(width * height * 4, Buffer.from([...colours.ground, 255]))
    const dot = (colour: readonly number[]) => (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return
      const at = (y * width + x) * 4
      rgba[at] = colour[0]!
      rgba[at + 1] = colour[1]!
      rgba[at + 2] = colour[2]!
    }
    const filled = ([left, top, right, bottom]: MadeUpNode['box'], colour: readonly number[]) => {
      const paint = dot(colour)
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) paint(x, y)
    }
    const write = (text: string, x: number, y: number, colour: readonly number[], scale: number, room: number) => {
      const fits = Math.floor(room / (LETTER.across * scale))
      const paint = dot(colour)
      drawText(text.length > fits ? `${text.slice(0, Math.max(0, fits - 1))}…` : text, (dx, dy) => paint(x + dx, y + dy), scale)
    }
    write(this.hasNetwork ? '12:00' : '12:00  no network', 24, 14, colours.text, 3, width)
    for (const { text = '', description, hint, box, isStrong, isClickable, isFocused, isPassword, size = 3 } of this.nodes()) {
      const [left, top, right, bottom] = box
      const line = isFocused ? colours.strong : colours.line
      if (isStrong) filled(box, colours.strong)
      else if (isClickable) for (const edge of [[left, bottom - 2, right, bottom], ...(hint === undefined ? [] : [[left, top, right, top + 2], [left, top, left + 2, bottom], [right - 2, top, right, bottom]])]) filled(edge as MadeUpNode['box'], line)
      const isShown = !isPassword || text === hint
      write(isShown ? text || description || '' : '*'.repeat(text.length), left + (isClickable ? 20 : 0), Math.round((top + bottom - 7 * size) / 2), isStrong ? colours.onStrong : text === hint && hint !== undefined ? line : colours.text, size, right - left - 24)
    }
    filled([Math.round(width / 2) - 110, height - 18, Math.round(width / 2) + 110, height - 10], colours.line)
    return { width, height, rgba }
  }

  // -- Touches and keys --------------------------------------------------------------------

  /** A finger on the glass: its left and its top are those of the phone held upright, however it is held. */
  touch(across: number, down: number, isDown: boolean): void {
    const { x, y } = this.ofApp({ x: Math.min(WIDTH - 1, Math.max(0, across)), y: Math.min(HEIGHT - 1, Math.max(0, down)) })
    if (isDown) {
      this.pressed ??= { x, y, at: this.now() }
      this.last = { x, y }
      return
    }
    const { pressed, last } = this
    this.pressed = this.last = null
    if (!pressed || !last) return
    const moved = { x: last.x - pressed.x, y: last.y - pressed.y }
    if (Math.abs(moved.x) + Math.abs(moved.y) > 24) {
      if (this.open) scrollNotes(this.open.state, -moved.y)
    } else this.tap(pressed.x, pressed.y)
    this.changed()
  }

  private tap(x: number, y: number): void {
    const node = this.nodes().filter(({ isClickable, box: [left, top, right, bottom] }) => isClickable && x >= left && x < right && y >= top && y < bottom).at(-1)
    if (!node) return
    const { open } = this
    if (open) {
      touchNotes(open.app, open.state, node, { hasNetwork: this.hasNetwork, language: this.language })
      this.write('I', 'Notes', `touched ${node.id ?? node.text}`, this.pidOf(this.front))
      this.keepAll()
    } else {
      const app = [...this.apps.values()].find(one => one.app.label === node.text)
      if (app) this.start(app)
    }
  }

  private typed(change: (value: string) => string): void {
    const state = this.open?.state
    if (!state?.focus) return
    state[state.focus] = change(state[state.focus])
    if (state.focus === 'search') state.scrolled = 0
  }

  private key(code: number): void {
    if (code === 4) {
      const state = this.open?.state
      if (state?.screen === 'edit') Object.assign(state, { screen: 'list', message: '', scrolled: 0 })
      else this.front = HOME
    } else if (code === 3 || code === 187) this.front = HOME
    else if (code === 279) this.typed(value => value + this.clipboard)
    else if (KEY[code] === 'delete') this.typed(value => value.slice(0, -1))
    else if (code === 62) this.typed(value => `${value} `)
    else if (code === 61) this.nextField()
    else if (code >= 29 && code <= 54) this.typed(value => value + String.fromCharCode(97 + code - 29))
    else if (code >= 7 && code <= 16) this.typed(value => value + String(code - 7))
  }

  /** Tab: to the field behind the one with the focus, or to the first. */
  private nextField(): void {
    const state = this.open?.state
    const fields = this.nodes().filter(one => one.kind === 'android.widget.EditText')
    const next = fields[fields.findIndex(one => one.isFocused) + 1] ?? fields[0]
    if (state && next) state.focus = next.id as typeof state.focus
  }

  setClipboard(text: string): void {
    this.clipboard = text
  }

  /** How it is held, in degrees around the axis that comes out of its screen. */
  hold(degrees: number): void {
    const { turns } = this
    this.quarters = Math.abs(degrees) > 45 ? 1 : 0
    // For who follows its pictures a turn alone is no change, as with the real one
    if (this.turns !== turns) this.changed()
  }

  setPlace(latitude: number, longitude: number): void {
    this.place = { latitude, longitude }
    this.write('I', 'GPS', `at ${latitude} ${longitude}`)
  }

  get placeNow(): { latitude: number; longitude: number } | null {
    return this.place
  }

  // -- Apps ------------------------------------------------------------------------------------

  private pidOf(name: string): number {
    return 2_000 + [...this.apps.keys()].indexOf(name)
  }

  private start(one: Installed): void {
    const { app } = one
    if (app.crash) {
      const pid = this.pidOf(app.package)
      this.crashes.push('FATAL EXCEPTION: main', `Process: ${app.package}, PID: ${pid}`, app.crash, `\tat ${app.package}.MainActivity.onCreate(MainActivity.java:21)`)
      this.write('E', 'AndroidRuntime', `FATAL EXCEPTION: main ${app.crash}`, pid)
      return
    }
    one.isRunning = true
    this.front = app.package
    this.write('I', 'Notes', 'opened', this.pidOf(app.package))
    if (app.fetches && this.options.fetch) {
      const proxy = this.settings.get('global/http_proxy')
      void (this.hasNetwork ? this.options.fetch(app.fetches, proxy) : Promise.reject(new Error('no network'))).then(said => said, (error: Error) => `Not reached: ${error.message}`).then((said) => {
        one.state.message = said.slice(0, 200)
        this.write('I', 'Notes', `fetched ${app.fetches}: ${said.slice(0, 200)}`, this.pidOf(app.package))
        this.changed()
      })
    }
  }

  private install(file: Buffer): string {
    let app: MadeUpApp
    try {
      app = JSON.parse(file.toString('utf8')) as MadeUpApp
      if (!/^[a-z]\w*(\.\w+)+$/.test(app.package) || !app.label) throw new Error('no app')
    } catch {
      return 'Failure [INSTALL_PARSE_FAILED_NOT_APK: Failed to parse /data/app/vmdl1.tmp/base.apk]\n'
    }
    if ((app.minSdk ?? 0) > this.api) return `Failure [INSTALL_FAILED_OLDER_SDK: /data/app/vmdl1.tmp/base.apk: Requires newer sdk version #${app.minSdk} (current version is #${this.api})]\n`
    if (app.abis?.length && !app.abis.includes('x86_64')) return 'Failure [INSTALL_FAILED_NO_MATCHING_ABIS: INSTALL_FAILED_NO_MATCHING_ABIS: Failed to extract native libraries, res=-113]\n'
    const before = this.apps.get(app.package)
    if (before && (before.app.version ?? 1) > (app.version ?? 1)) return 'Failure [INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected]\n'
    this.apps.set(app.package, { app, at: this.now(), state: before?.state ?? freshNotes(app), isRunning: false })
    if (before) this.apps.get(app.package)!.state.screen = 'sign-in'
    if (this.front === app.package) this.front = HOME
    this.keepAll()
    this.changed()
    return SUCCESS
  }

  // -- Its shell ----------------------------------------------------------------------------------

  /** One command line of the shell; what it cannot do ends with 127. */
  shell(line: string, input: Buffer = Buffer.alloc(0)): MadeUpAnswer {
    this.heard.push(line)
    let answer: MadeUpAnswer = { out: '' }
    let out = ''
    let error = ''
    for (const command of partsOf(line, ';')) {
      answer = this.one(command.trim(), input)
      if (command.trim().endsWith('> /dev/null')) answer = { ...answer, out: '' }
      out += answer.out
      error += answer.error ?? ''
    }
    return { out, error, code: answer.code ?? 0 }
  }

  /** What only root may do, and what a phone needs to speak another language: the word, and a start of Android's services. */
  private root(command: string): void {
    const [program, ...args] = wordsOf(command)
    if (program === 'settings' && args[0] === 'put') this.settings.set(`${args[1]}/${args[2]}`, args[3] ?? '')
    if (program === 'setprop' && args[0] === 'persist.sys.locale') this.next = args[1]!
    if (program === 'setprop' && args[0] === 'sys.boot_completed') this.hasBooted = args[1] === '1'
    if (program !== 'setprop' || args[0] !== 'ctl.restart' || this.next === null) return
    const language = this.next
    this.next = null
    // For a moment the old ones still answer, as if nothing had been asked
    setTimeout(() => {
      this.language = language
      this.isRestarting = true
      for (const app of this.apps.values()) app.isRunning = false
      this.front = HOME
      this.changed()
      setTimeout(() => {
        this.isRestarting = false
        this.hasBooted = true
        this.isLettingIn = true
        this.changed()
        setTimeout(() => { this.isLettingIn = false }, this.restartMs)
      }, this.restartMs)
    }, this.restartMs)
  }

  private one(command: string, input: Buffer): MadeUpAnswer {
    const [program, ...args] = wordsOf(command)
    const ok = (out = ''): MadeUpAnswer => ({ out, code: 0 })
    const not = (error: string, code = 1): MadeUpAnswer => ({ out: '', error, code })
    const named = (name: string | undefined) => this.apps.get(name ?? '')
    if (this.isRestarting && ['cmd', 'settings', 'dumpsys', 'locksettings', 'wm', 'am', 'input'].includes(program ?? '')) return not(`cmd: Can't find service: ${program === 'cmd' ? args[0] : program}`, 20)
    if (program === 'cat') return this.files.has(args[0]!) ? ok(this.files.get(args[0]!)) : not(`cat: ${args[0]}: No such file or directory\n`)
    if (program === 'rm') {
      for (const file of args) this.files.delete(file)
      return ok()
    }
    switch (`${program} ${args[0] ?? ''}`.trim()) {
      // It ends with 0 in either case, as the real one does: only who looks at its words knows
      case 'service check': return this.isRestarting && command.includes('| grep') ? not('') : ok(`Service ${args[1]}: ${this.isRestarting ? 'not found' : 'found'}\n`)
      case 'true': case 'wm dismiss-keyguard': case 'locksettings set-disabled': return ok()
      case 'su 0':
        this.asRoot.push(args[3]!)
        for (const one of partsOf(args[3]!.replaceAll(' && ', '; '), ';')) this.root(one.trim())
        return ok('50\n')
      case 'echo here': return ok('here\n')
      case 'getprop sys.boot_completed': return ok(this.hasBooted ? '1\n' : '0\n')
      case 'cmd activity': return ok(this.isLettingIn ? 'BOOTING\n' : 'RUNNING_UNLOCKED\n')
      case 'getprop persist.sys.locale': return ok(`${this.language}\n`)
      case 'getprop ro.product.locale': return ok('en-US\n')
      // It belongs to the system: whoever is not root hears this, and nothing is changed
      case 'setprop persist.sys.locale': return not(`Failed to set property 'persist.sys.locale' to '${args[1]}'.\nSee dmesg for error reason.\n`)
      case 'settings get': return ok(`${this.settings.get(`${args[1]}/${args[2]}`) ?? 'null'}\n`)
      case 'settings put':
        this.settings.set(`${args[1]}/${args[2]}`, args[3] ?? '')
        this.changed()
        return ok()
      case 'cmd uimode':
        if (args[2]) {
          this.isDark = args[2] === 'yes'
          this.changed()
        }
        return ok(`Night mode: ${this.isDark ? 'yes' : 'no'}\n`)
      case 'ip route': return this.hasConnection() ? ok('10.0.2.2 dev wlan0 table 1016 src 10.0.2.16 uid 2000 \n    cache \n') : not('RTNETLINK answers: Network is unreachable\n', 2)
      case 'cmd wifi':
        if (args[1] === 'status') return ok(`Wifi is enabled\n==== Primary ClientModeManager instance ====\nWifi is ${this.joinsWifi && this.settings.get('global/airplane_mode_on') !== '1' ? 'connected to "AndroidWifi"' : 'not connected'}\n`)
        if (args[1] === 'set-wifi-enabled') {
          this.isWayLost = false
          return ok()
        }
        if (args.slice(1).join(' ') !== 'connect-network AndroidWifi open') return not(`Unknown command: ${args[1]}\n`, 255)
        // Also one that has its network begins again
        this.joinsWifi = true
        this.connectsAt = this.now() + this.connectMs
        return ok('Connection initiated \n')
      case 'cmd connectivity':
        if (args[2] === 'disable' && this.settings.get('global/airplane_mode_on') === '1') this.connectsAt = this.now() + this.connectMs
        this.settings.set('global/airplane_mode_on', args[2] === 'enable' ? '1' : '0')
        this.changed()
        return ok()
      case 'cmd package':
        if (args[1] === 'install') return ok(this.install(input))
        if (args[1] === 'list') return ok([...this.apps].map(([name, { at }]) => `package:/data/app/~~${at.toString(36)}==/${name}-${at.toString(36)}==/base.apk=${name}\n`).join(''))
        if (args[1] === 'resolve-activity') return named(args.at(-1)) ? ok(`priority=0 preferredOrder=0 match=0x108000\n${args.at(-1)}/.MainActivity\n`) : ok('No activity found\n')
        break
      case 'input keyevent':
        for (const code of args.slice(1)) this.key(Number(code))
        this.keepAll()
        this.changed()
        return ok()
      case 'input text':
        this.typed(value => value + (args[1] ?? '').replaceAll('%s', ' '))
        this.keepAll()
        this.changed()
        return ok()
      // It says so and ends with 0 also where it wrote nothing. Nobody has a terminal here, so /dev/tty is none
      case 'uiautomator dump': {
        const file = args[1] ?? '/sdcard/window_dump.xml'
        if (!file.startsWith('/dev/')) this.files.set(file, this.dump())
        return ok(`UI hierchary dumped to: ${file}\n`)
      }
      case 'dumpsys input_method': {
        // What the keyboard knows of the field with the cursor; the dump of the screen does not say what a hint is before Android 16
        const field = this.nodes().find(({ isFocused, hint }) => isFocused && hint !== undefined)
        return ok(field ? `    hintText=${field.hint} label=null\n    packageName=${field.app ?? this.front} autofillId=1073741824 fieldId=2130837507 fieldName=null\n` : `        packageName=com.android.inputmethod.latin\n`)
      }
      case 'dumpsys activity': return ok(`    topResumedActivity=ActivityRecord{1a2b u0 ${this.front}/.MainActivity t7}\n`)
      case 'dumpsys package': return ok([...this.apps].filter(([name]) => args[1] === 'packages' || args[1] === name).map(([name, { at }]) => `  Package [${name}] (1a2b3c):\n    lastUpdateTime=${new Date(at).toISOString()}\n    flags=[ DEBUGGABLE HAS_CODE ]\n`).join(''))
      case 'am start': {
        if (this.isLettingIn) return not("\nException occurred while executing 'start':\njava.lang.NullPointerException: Attempt to invoke virtual method 'checkStartActivity' on a null object reference\n", 255)
        const name = args[args.indexOf('-n') + 1] ?? ''
        const one = args.includes('-n') ? named(name.split('/')[0]) : undefined
        if (args.includes('-d')) {
          this.write('I', 'Browser', `opened ${args[args.indexOf('-d') + 1]}`)
          this.front = 'org.chromium.webview_shell'
          this.changed()
          return ok('Status: ok\n')
        }
        if (!one) return ok(`Error type 3\nError: Activity class {${name}} does not exist.\n`)
        this.start(one)
        this.changed()
        return ok('Status: ok\nComplete\n')
      }
      case 'pm list': return ok([...this.apps.keys()].filter(name => name.includes(args[2] ?? '')).map(name => `package:${name}\n`).join(''))
      case 'am force-stop': {
        const one = named(args[1])
        if (one) one.isRunning = false
        if (this.front === args[1]) this.front = HOME
        this.changed()
        return ok()
      }
      case 'pm clear': {
        const one = named(args[1])
        if (!one) return not('Failed\n')
        Object.assign(one, { state: freshNotes(one.app), isRunning: false })
        if (this.front === args[1]) this.front = HOME
        this.keepAll()
        this.changed()
        return ok(SUCCESS)
      }
      case 'pm uninstall': {
        const isGone = this.apps.delete(args[1] ?? '')
        if (this.front === args[1]) this.front = HOME
        this.keepAll()
        this.changed()
        return isGone ? ok(SUCCESS) : ok('Failure [DELETE_FAILED_INTERNAL_ERROR]\n')
      }
      case 'logcat -b': return ok(`${this.crashes.join('\n')}\n`)
      case 'logcat -d': {
        const least = 'VDIWE'.indexOf(/\*:(\w)/.exec(command)?.[1] ?? 'V')
        return ok(`--------- beginning of main\n${this.log.filter(line => 'VDIWE'.indexOf(/ ([VDIWE])\//.exec(line)?.[1] ?? 'V') >= least).join('\n')}\n`)
      }
    }
    if (program === 'pidof') return named(args[0])?.isRunning ? ok(`${this.pidOf(args[0]!)}\n`) : not('')
    return not(`/system/bin/sh: ${program}: inaccessible or not found\n`, 127)
  }
}

/** The parts of a line that a character outside of quotes parts; what a pipe leads to only picks lines, which the answer has anyway. */
function partsOf(line: string, by: string): string[] {
  const parts = ['']
  let quote = ''
  for (const letter of line) {
    if (quote ? letter === quote : letter === "'" || letter === '"') quote = quote ? '' : letter
    if (letter === by && !quote) parts.push('')
    else parts[parts.length - 1] += letter
  }
  return parts
}

function wordsOf(command: string): string[] {
  const [first = ''] = partsOf(command, '|')
  const words: string[] = []
  let word: string | null = null
  let quote = ''
  for (let i = 0; i < first.length; i++) {
    const letter = first[i]!
    if (quote) {
      if (letter === quote) quote = ''
      else word += letter
    } else if (letter === "'" || letter === '"') {
      quote = letter
      word ??= ''
    } else if (letter === '\\') word = (word ?? '') + (first[++i] ?? '')
    else if (letter === ' ') {
      if (word !== null) words.push(word)
      word = null
    } else if (letter === '>') break
    else word = (word ?? '') + letter
  }
  if (word !== null) words.push(word)
  return words
}

