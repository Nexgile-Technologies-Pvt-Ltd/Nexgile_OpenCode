/**
 * What the runner does on the workspace's screen (MCH-7), over its own connection to the X server (`x11.ts`): the windows,
 * the mouse, the keyboard and the clipboard. A person's events from the Screen panel and the agent's `computer_use` come
 * here alike; who may act is decided before (`screen.ts`).
 */
import { setTimeout as pause } from 'node:timers/promises'
import type { BrowserPanelInput } from '@nexgile/shared/protocol'
import { keyPress, modifierOf, modifiersOfMask, MODIFIER_SYMBOL, symbolOfCharacter, XK, type Modifier } from './keys.ts'
import { ATOM, EVENT, XConnection, type XEvent, type XRect } from './x11.ts'

/** A step of the wheel, in the pixels a browser's wheel event has for one. */
const WHEEL_STEP = 100
/** At most this many steps come of one event: a fling of a touchpad must not scroll for seconds. */
const WHEEL_STEPS_AT_ONCE = 10
/** The most a program's copied text may be. */
export const COPY_MAX_BYTES = 1024 * 1024
/** A program that gives no answer to a question for its text. */
const COPY_WAIT_MS = 2_000
/** After a key code got another character: the programs read the new keyboard first. */
const REMAP_PAUSE_MS = 25
/** After the keys to paste: a busy program asks for the text a while later, and must not get the next one instead. */
const PASTE_WAIT_MS = 1_500
/** Some programs ask for the text a second time. */
const PASTE_AGAIN_MS = 60
/** Typed text goes in parts, and the server confirms each: another window may take the keyboard in between. */
const TYPE_PART = 16

export interface ScreenWindow {
  id: number
  app: string
  title: string
  pid?: number
  bounds: XRect
  frame: XRect
  focused: boolean
  minimized: boolean
  /** The window this one is a dialog of. */
  ownerId?: number
  /** A menu or a tooltip: no window of its own, and it belongs to `app`. */
  popup: boolean
}

type Pointer = Awaited<ReturnType<XConnection['input']>>

/**
 * A dialog is its program's, whatever class it names itself (Tk's file dialog calls itself "TkFDialog"): one question before an agent uses
 * the program covers it. Only within one program, so that no other can take a name that somebody allowed.
 */
export function nameDialogs(windows: ScreenWindow[], programOf: (id: number) => number): void {
  const byId = new Map(windows.map(window => [window.id, window]))
  for (const window of windows) {
    let owner = window
    for (let steps = 0; steps < 8 && owner.ownerId; steps++) {
      const next = byId.get(owner.ownerId)
      if (!next || programOf(next.id) !== programOf(window.id)) break
      owner = next
    }
    window.app = owner.app
  }
}

export class ScreenDriver {
  private readonly held = new Set<Modifier>()
  /** The key codes a person holds, by the `code` of the event that pressed them. */
  private readonly pressed = new Map<string, number>()
  private readonly buttons = new Set<number>()
  private readonly wheel = { x: 0, y: 0 }
  /** Key code and Shift of each symbol of the keyboard. */
  private readonly keys = new Map<number, { code: number; shift: boolean }>()
  /** Key codes the keyboard does not use, the one used longest ago first; each has a character another keyboard has. */
  private readonly spare: Array<{ code: number; symbol: number }> = []
  private clipboard = ''
  private newestSelection: number = 0
  private readonly answers = new Set<(event: Buffer) => void>()
  private readonly changes = new Set<() => void>()
  /** Called when a program took the clipboard's text. */
  private taken: (() => void) | null = null

  private constructor(private readonly x: XConnection, private readonly input: Pointer, private readonly own: number) {}

  static async open(x: XConnection): Promise<ScreenDriver> {
    const driver = new ScreenDriver(x, await x.input(), x.hiddenWindow())
    await driver.readKeyboard()
    x.noAutoRepeat()
    const clipboard = await x.atom('CLIPBOARD')
    const changed = await x.listenToSelection(clipboard, driver.own)
    await x.listenToSelection(ATOM.PRIMARY, driver.own)
    x.onEvent((event) => {
      if (event.type === changed) driver.newestSelection = event.data.readUInt32LE(8) === driver.own ? driver.newestSelection : event.data.readUInt32LE(12)
      else driver.event(event)
    })
    x.listenTo(x.setup.root, { windows: true, properties: true })
    await x.sync()
    return driver
  }

  /** Called when a window opened, closed, moved, or another one came to the front. */
  onChange(listener: () => void): void {
    this.changes.add(listener)
  }

  private event(event: XEvent): void {
    switch (event.type) {
      case EVENT.SelectionRequest:
        void this.giveClipboard(event.data).catch(() => undefined)
        return
      case EVENT.SelectionNotify:
        for (const answer of this.answers) answer(event.data)
        return
      case EVENT.PropertyNotify:
        for (const answer of this.answers) answer(event.data)
        if (event.data.readUInt32LE(4) !== this.x.setup.root) return
        break
      case EVENT.MapNotify: case EVENT.UnmapNotify: case EVENT.DestroyNotify: case EVENT.ConfigureNotify:
        break
      default:
        return
    }
    for (const listener of this.changes) listener()
  }

  // -- Windows -----------------------------------------------------------------

  /** The child of the root that holds `window`: the window manager's frame, or the window itself. */
  private async frameOf(window: number): Promise<number> {
    for (let at = window, depth = 0; depth < 16; depth++) {
      const { parent } = await this.x.children(at)
      if (parent === this.x.setup.root || parent === 0) return at
      at = parent
    }
    return window
  }

  private async appOf(window: number): Promise<string> {
    const parts = (await this.x.text(window, ATOM.WM_CLASS))?.split('\0') ?? []
    return (parts[1] || parts[0] || '').trim()
  }

  private async window(id: number, active: number): Promise<{ window: ScreenWindow; top: number } | null> {
    const [app, name, oldName, pid, state, owner, at, size, top] = await Promise.all([
      this.appOf(id),
      this.x.text(id, '_NET_WM_NAME'),
      this.x.text(id, ATOM.WM_NAME),
      this.x.cardinals(id, '_NET_WM_PID'),
      this.x.cardinals(id, 'WM_STATE'),
      this.x.cardinals(id, 'WM_TRANSIENT_FOR'),
      this.x.position(id),
      this.x.geometry(id),
      this.frameOf(id),
    ])
    const frame = await this.x.geometry(top)
    const title = name ?? oldName ?? ''
    return {
      top,
      window: {
        id,
        app: app || title || 'Unnamed program',
        title,
        ...(pid?.[0] ? { pid: pid[0] } : {}),
        bounds: { ...at, width: size.width, height: size.height },
        frame: { x: frame.x, y: frame.y, width: frame.width + 2 * frame.border, height: frame.height + 2 * frame.border },
        focused: id === active,
        minimized: state?.[0] === 3,
        ...(owner?.[0] && owner[0] !== this.x.setup.root ? { ownerId: owner[0] } : {}),
        popup: false,
      },
    }
  }

  /** Every program's windows and menus, front to back. */
  async windows(): Promise<ScreenWindow[]> {
    const { root } = this.x.setup
    const [clients, active, stack] = await Promise.all([
      this.x.cardinals(root, '_NET_CLIENT_LIST'),
      this.x.cardinals(root, '_NET_ACTIVE_WINDOW'),
      this.x.children(root),
    ])
    const known = await Promise.all((clients ?? []).map(id => this.window(id, active?.[0] ?? 0).catch(() => null)))
    const byTop = new Map(known.flatMap(entry => (entry ? [[entry.top, entry.window] as const] : [])))
    // Windows of one program share the high bits of their ids, so a menu without a name is its program's
    const programOf = (id: number) => (id & ~this.x.setup.idMask) >>> 0
    nameDialogs([...byTop.values()], programOf)
    const appByProgram = new Map([...byTop.values()].map(window => [programOf(window.id), window.app]))
    const found = await Promise.all([...stack.children].reverse().map(async (id): Promise<ScreenWindow | null> => {
      const window = byTop.get(id)
      if (window) return window
      try {
        const attributes = await this.x.attributes(id)
        if (!attributes.viewable || attributes.inputOnly || !attributes.overrideRedirect) return null
        const app = appByProgram.get(programOf(id)) ?? await this.appOf(id)
        if (!app) return null // the window manager's own
        const { x, y, width, height, border } = await this.x.geometry(id)
        const bounds = { x, y, width: width + 2 * border, height: height + 2 * border }
        return { id, app, title: '', bounds, frame: bounds, focused: false, minimized: false, popup: true }
      } catch {
        return null // it went away while it was asked about
      }
    }))
    const minimized = [...byTop.values()].filter(window => !found.includes(window))
    return [...found.filter(window => window !== null), ...minimized]
  }

  async activate(id: number): Promise<void> {
    await this.x.tellManager(id, '_NET_ACTIVE_WINDOW', [2, 0, 0])
    for (let tries = 0; tries < 20; tries++) {
      await this.x.sync()
      if ((await this.x.cardinals(this.x.setup.root, '_NET_ACTIVE_WINDOW'))?.[0] === id) return
      await pause(10)
    }
  }

  /** Whether the window manager runs. */
  async managed(): Promise<boolean> {
    return (await this.x.cardinals(this.x.setup.root, '_NET_SUPPORTING_WM_CHECK')) !== null
  }

  async activeWindow(): Promise<number | null> {
    return (await this.x.cardinals(this.x.setup.root, '_NET_ACTIVE_WINDOW'))?.[0] || null
  }

  // -- Mouse -------------------------------------------------------------------

  pointer(): Promise<{ x: number; y: number }> {
    return this.x.pointer()
  }

  move(x: number, y: number): void {
    this.input.move(Math.round(x), Math.round(y))
  }

  button(button: 'left' | 'middle' | 'right', down: boolean): void {
    const number = { left: 1, middle: 2, right: 3 }[button]
    if (down) this.buttons.add(number)
    else this.buttons.delete(number)
    this.input.button(number, down)
  }

  /** Turns the wheel by whole steps, right and down when positive. */
  turnWheel(across: number, down: number): void {
    const turn = (steps: number, back: number, on: number) => {
      for (let i = Math.min(WHEEL_STEPS_AT_ONCE, Math.abs(steps)); i > 0; i--) {
        this.input.button(steps < 0 ? back : on, true)
        this.input.button(steps < 0 ? back : on, false)
      }
    }
    turn(down, 4, 5)
    turn(across, 6, 7)
  }

  // -- Keyboard ----------------------------------------------------------------

  private async readKeyboard(): Promise<void> {
    const { first, perKey, symbols } = await this.x.keyboard()
    for (let code = first, at = 0; at < symbols.length; code++, at += perKey) {
      const [plain, shifted] = [symbols[at]!, symbols[at + 1]!]
      if (plain === 0 && symbols.subarray(at, at + perKey).every(symbol => symbol === 0)) {
        // 8 is no key of any keyboard, and some programs drop it
        if (code > 8) this.spare.push({ code, symbol: 0 })
        continue
      }
      if (plain && !this.keys.has(plain)) this.keys.set(plain, { code, shift: false })
      if (shifted && !this.keys.has(shifted)) this.keys.set(shifted, { code, shift: true })
      // A letter's key may name its capital alone
      if (plain >= 0x61 && plain <= 0x7a && !this.keys.has(plain - 0x20)) this.keys.set(plain - 0x20, { code, shift: true })
    }
  }

  private knows(symbol: number): boolean {
    return this.keys.has(symbol)
  }

  /** The key of a symbol; a character this keyboard lacks gets a key code of its own first. */
  private async keyFor(symbol: number): Promise<{ code: number; shift: boolean } | null> {
    const key = this.keys.get(symbol)
    if (key) return key
    const at = this.spare.findIndex(spare => spare.symbol === symbol)
    const [spare] = this.spare.splice(at < 0 ? 0 : at, 1)
    if (!spare) return null
    this.spare.push(spare)
    if (at < 0) {
      spare.symbol = symbol
      this.x.mapKey(spare.code, symbol)
      await this.x.sync()
      await pause(REMAP_PAUSE_MS)
    }
    return { code: spare.code, shift: false }
  }

  private hold(modifiers: ReadonlySet<Modifier>): void {
    for (const modifier of ['ctrl', 'alt', 'meta', 'shift'] as const) {
      if (modifiers.has(modifier) === this.held.has(modifier)) continue
      const key = this.keys.get(MODIFIER_SYMBOL[modifier])
      if (!key) continue
      const down = modifiers.has(modifier)
      if (down) this.held.add(modifier)
      else this.held.delete(modifier)
      this.input.key(key.code, down)
    }
  }

  /** Presses and lets go of one key with `modifiers`. */
  async press(symbol: number, modifiers: ReadonlySet<Modifier> = new Set()): Promise<void> {
    const key = await this.keyFor(symbol)
    if (!key) return
    const before = new Set(this.held)
    this.hold(key.shift ? new Set([...modifiers, 'shift']) : modifiers)
    this.input.key(key.code, true)
    this.input.key(key.code, false)
    this.hold(before)
    await this.x.sync()
  }

  /**
   * Types `text` with the keyboard, and what the keyboard lacks by the clipboard. Stops when `goOn` says so after a part;
   * returns the characters that were typed.
   */
  async type(text: string, goOn: () => Promise<boolean> = () => Promise.resolve(true)): Promise<number> {
    const characters = [...text.replace(/\r\n?/g, '\n')]
    const foreign = characters.filter(character => !this.knows(symbolOfCharacter(character)))
    if (foreign.length > 1 || characters.length > 400) {
      await this.typeByClipboard(characters.join(''))
      return characters.length
    }
    for (let at = 0; at < characters.length; at += TYPE_PART) {
      if (at > 0 && !(await goOn())) return at
      for (const character of characters.slice(at, at + TYPE_PART)) await this.press(symbolOfCharacter(character))
    }
    return characters.length
  }

  // -- Copy and paste ------------------------------------------------------------

  /** Pastes a typed text, and puts back what a program had copied: a later paste in the program must not give the typed text. */
  private async typeByClipboard(text: string): Promise<void> {
    const clipboard = await this.x.atom('CLIPBOARD')
    const before = await this.textOf(clipboard)
    // Not taken in time: the program may still ask for it, and must not get another one
    if (!(await this.paste(text))) return
    await pause(PASTE_AGAIN_MS)
    this.clipboard = before ?? ''
    this.x.ownSelection(ATOM.PRIMARY, 0)
    if (before === null) this.x.ownSelection(clipboard, 0)
    await this.x.sync()
  }

  /** Puts `text` on the screen's clipboard and has the program with the keyboard paste it; whether it took the text. */
  private async paste(text: string): Promise<boolean> {
    await this.setClipboard(text)
    const taken = new Promise<true>((resolve) => { this.taken = () => resolve(true) })
    // Shift+Insert pastes in terminals as well, where Ctrl+V does something else; both clipboards hold the text
    await this.press(XK.Insert, new Set(['shift']))
    const isTaken = await Promise.race([taken, pause(PASTE_WAIT_MS, false)])
    this.taken = null
    await this.x.sync()
    return isTaken
  }

  async setClipboard(text: string): Promise<void> {
    this.clipboard = text
    this.newestSelection = 0
    const clipboard = await this.x.atom('CLIPBOARD')
    this.x.ownSelection(clipboard, this.own)
    this.x.ownSelection(ATOM.PRIMARY, this.own)
    await this.x.sync()
  }

  private async giveClipboard(event: Buffer): Promise<void> {
    const [time, requestor, selection, target, property] = [4, 12, 16, 20, 24].map(at => event.readUInt32LE(at)) as [number, number, number, number, number]
    const [targets, utf8, plain, plainUtf8] = await Promise.all(['TARGETS', 'UTF8_STRING', 'text/plain', 'text/plain;charset=utf-8'].map(name => this.x.atom(name))) as [number, number, number, number]
    const into = property || target
    let given = into
    if (target === targets) {
      const offered = Buffer.alloc(20)
      ;[targets, utf8, plainUtf8, plain, ATOM.STRING].forEach((atom, i) => offered.writeUInt32LE(atom, i * 4))
      this.x.setProperty(requestor, into, ATOM.ATOM, 32, offered)
    } else if (target === utf8 || target === plain || target === plainUtf8) {
      this.x.setProperty(requestor, into, target, 8, Buffer.from(this.clipboard, 'utf8'))
    } else if (target === ATOM.STRING) {
      this.x.setProperty(requestor, into, target, 8, Buffer.from(this.clipboard.replace(/[^\0-\xff]/g, '?'), 'latin1'))
    } else {
      given = 0
    }
    const notify = Buffer.alloc(32)
    notify[0] = EVENT.SelectionNotify
    ;[time, requestor, selection, target, given].forEach((value, i) => notify.writeUInt32LE(value, 4 + i * 4))
    this.x.sendEvent(requestor, notify)
    if (given && target !== targets) this.taken?.()
  }

  private answer(matches: (event: Buffer) => boolean): Promise<Buffer | null> {
    return new Promise((resolve) => {
      const done = (event: Buffer | null) => {
        clearTimeout(timer)
        this.answers.delete(listener)
        resolve(event)
      }
      const listener = (event: Buffer) => { if (matches(event)) done(event) }
      const timer = setTimeout(() => done(null), COPY_WAIT_MS)
      this.answers.add(listener)
    })
  }

  /** The text a program copied or marked last, or null without one. */
  async copied(): Promise<string | null> {
    const clipboard = await this.x.atom('CLIPBOARD')
    const first = this.newestSelection === clipboard ? clipboard : ATOM.PRIMARY
    return await this.textOf(first) ?? this.textOf(first === clipboard ? ATOM.PRIMARY : clipboard)
  }

  /** The text that `selection` has, or null without one. */
  private async textOf(selection: number): Promise<string | null> {
    const [utf8, incremental, into] = await Promise.all(['UTF8_STRING', 'INCR', 'NEXGILE_COPIED'].map(name => this.x.atom(name))) as [number, number, number]
    const owner = await this.x.selectionOwner(selection)
    if (owner === 0) return null
    if (owner === this.own) return this.clipboard || null
    const answer = this.answer(event => (event[0]! & 0x7f) === EVENT.SelectionNotify && event.readUInt32LE(12) === selection)
    this.x.deleteProperty(this.own, into)
    this.x.convertSelection(selection, utf8, into, this.own)
    const event = await answer
    if (!event || event.readUInt32LE(20) === 0) return null
    const parts: Buffer[] = []
    let part = this.nextPart(into)
    const first = await this.x.property(this.own, into, 0, { remove: true, maxBytes: COPY_MAX_BYTES })
    if (first?.type === incremental) {
      // The program sends a long text in parts, each when the one before was taken
      for (let size = 0; size < COPY_MAX_BYTES;) {
        if (!(await part)) break
        part = this.nextPart(into)
        const next = await this.x.property(this.own, into, 0, { remove: true, maxBytes: COPY_MAX_BYTES })
        if (!next || next.data.length === 0) break
        parts.push(next.data)
        size += next.data.length
      }
    } else if (first) {
      parts.push(first.data)
    }
    return Buffer.concat(parts).subarray(0, COPY_MAX_BYTES).toString('utf8').replace(/\uFFFD$/, '') || null
  }

  private nextPart(property: number): Promise<Buffer | null> {
    return this.answer(event => (event[0]! & 0x7f) === EVENT.PropertyNotify && event.readUInt32LE(4) === this.own && event.readUInt32LE(8) === property && event[16] === 0)
  }

  // -- A person's events -----------------------------------------------------------

  /** One event of the Screen panel, whose places are in the screen's own pixels already. */
  async person(event: BrowserPanelInput): Promise<void> {
    switch (event.kind) {
      case 'mouse': {
        this.hold(modifiersOfMask(event.modifiers))
        this.move(event.x, event.y)
        if (event.action !== 'move') this.button(event.button ?? 'left', event.action === 'down')
        return
      }
      case 'wheel': {
        this.move(event.x, event.y)
        this.wheel.x += event.deltaX
        this.wheel.y += event.deltaY
        const [across, down] = [Math.trunc(this.wheel.x / WHEEL_STEP), Math.trunc(this.wheel.y / WHEEL_STEP)]
        this.wheel.x -= across * WHEEL_STEP
        this.wheel.y -= down * WHEEL_STEP
        this.turnWheel(across, down)
        return
      }
      case 'text':
        this.hold(new Set())
        await this.type(event.text)
        return
      case 'key': {
        const modifier = modifierOf(event.key)
        if (modifier) {
          const held = modifiersOfMask(event.modifiers)
          if (event.action === 'down') held.add(modifier)
          else held.delete(modifier)
          this.hold(held)
          return
        }
        const down = this.pressed.get(event.code)
        if (event.action === 'up') {
          if (down !== undefined) this.input.key(down, false)
          this.pressed.delete(event.code)
          return
        }
        const press = keyPress(event.key, event.code, modifiersOfMask(event.modifiers))
        const key = press && await this.keyFor(press.symbol)
        if (!press || !key) return
        this.hold(key.shift ? new Set([...press.modifiers, 'shift']) : press.modifiers)
        // A key that is held comes again as the person's own keyboard repeats it
        if (down !== undefined) this.input.key(down, false)
        this.input.key(key.code, true)
        this.pressed.set(event.code, key.code)
      }
    }
  }

  /** Lets go of every key and button: who drove the screen no longer does. */
  releaseAll(): void {
    for (const code of this.pressed.values()) this.input.key(code, false)
    this.pressed.clear()
    this.hold(new Set())
    for (const button of this.buttons) this.input.button(button, false)
    this.buttons.clear()
    this.wheel.x = 0
    this.wheel.y = 0
  }

  sync(): Promise<void> {
    return this.x.sync()
  }

  setSize(width: number, height: number): Promise<boolean> {
    return this.x.setSize(width, height)
  }

  /** Windows that were minimised come back: there is no bar here to bring them back from. */
  async restoreMinimized(): Promise<void> {
    for (const window of await this.windows()) if (window.minimized) await this.activate(window.id)
  }

  /** After the size changed: the windows that lie outside it now come back in. */
  async bringBack(): Promise<void> {
    const { width, height } = this.x.setup
    for (const window of await this.windows()) {
      if (window.popup || window.minimized) continue
      const { x, y } = window.frame
      const [left, top] = [Math.max(0, Math.min(x, width - window.frame.width)), Math.max(0, Math.min(y, height - window.frame.height))]
      // Gravity 10 (static): the place is the window's own, not its frame's
      if (left !== x || top !== y) await this.x.tellManager(window.id, '_NET_MOVERESIZE_WINDOW', [10 | (3 << 8) | (2 << 12), left + window.bounds.x - x, top + window.bounds.y - y, 0, 0])
    }
  }
}
