/** MCH-11: what `../driver.ts` and `../picture.ts` do on the display of a container, on the screen of a company's Windows or Mac, through the program of ./hands.ts. */
import type { BrowserPanelInput, ScreenSize } from '@nexgile/shared/protocol'
import type { OwnSystem } from '@nexgile/shared/sandbox/own-system'
import { keyPress, modifierOf, modifiersOfMask, type Modifier } from '../keys.ts'
import type { ScreenPixels } from '../picture.ts'
import type { ScreenHands, ScreenLook, ScreenWindow } from '../server.ts'
import type { Hands, Said } from './hands.ts'
import { characterOf, keyOf, modifierKeyOf } from './keys.ts'

/** A step of a mouse's wheel, as Windows counts; a browser says about 100 for it. */
const WHEEL_STEP = 120
const WHEEL_OF_BROWSER = WHEEL_STEP / 100
const COPY_MAX_CHARACTERS = 1_000_000

interface WindowHere { id: string; app: string; title: string; pid?: number; bounds: ScreenWindow['bounds']; focused?: boolean; minimized?: boolean; ownerId?: string; popup?: boolean }

export class OwnDriver implements ScreenHands {
  private readonly held = new Set<Modifier>()
  /** The keys that a person holds, by the `code` of the event that pressed them. */
  private readonly pressed = new Map<string, number>()
  private readonly buttons = new Set<'left' | 'middle' | 'right'>()
  /** What was sent and not answered yet: the program works it off in its order. */
  private last: Promise<unknown> = Promise.resolve()
  private failed: Error | null = null
  private readonly changes = new Set<() => void>()

  constructor(private readonly system: OwnSystem, private readonly hands: Hands) {}

  private send(op: string, ...words: Array<string | number>): void {
    this.last = this.hands.ask(op, ...words).catch((error: unknown) => { this.failed ??= error instanceof Error ? error : new Error(String(error)) })
  }

  onChange(listener: () => void): void {
    this.changes.add(listener)
  }
  /** Nobody tells this program of a new window: it looks. */
  look(): void {
    for (const listener of this.changes) listener()
  }

  async windows(): Promise<ScreenWindow[]> {
    const { windows = [] } = await this.hands.ask('windows')
    return (windows as unknown as WindowHere[]).map((one) => ({
      id: Number(one.id), app: one.app, title: one.title, bounds: one.bounds, frame: one.bounds, focused: one.focused === true, minimized: one.minimized === true, popup: one.popup === true,
      ...(one.pid !== undefined && { pid: one.pid }), ...(one.ownerId !== undefined && { ownerId: Number(one.ownerId) }),
    }))
  }
  async activate(id: number): Promise<void> {
    await this.hands.ask('activate', id)
  }
  async activeWindow(): Promise<number | null> {
    return (await this.windows()).find((window) => window.focused)?.id ?? null
  }
  async pointer(): Promise<{ x: number; y: number }> {
    return (await this.hands.ask('pointer')).pointer ?? { x: 0, y: 0 }
  }

  move(x: number, y: number): void {
    this.send('move', Math.round(x), Math.round(y))
  }
  button(button: 'left' | 'middle' | 'right', down: boolean): void {
    if (down) this.buttons.add(button)
    else if (!this.buttons.delete(button)) return
    this.send('button', button, down ? 'down' : 'up')
  }
  turnWheel(across: number, down: number): void {
    this.send('wheel', across * WHEEL_STEP, down * WHEEL_STEP)
  }
  private key(key: number, down: boolean): void {
    this.send('key', key, down ? 'down' : 'up')
  }
  private hold(modifiers: ReadonlySet<Modifier>): void {
    for (const one of this.held) if (!modifiers.has(one)) this.key(modifierKeyOf(this.system, one), false)
    for (const one of modifiers) if (!this.held.has(one)) this.key(modifierKeyOf(this.system, one), true)
    this.held.clear()
    for (const one of modifiers) this.held.add(one)
  }

  async press(symbol: number, modifiers: ReadonlySet<Modifier> = new Set()): Promise<void> {
    const found = keyOf(this.system, symbol)
    const before = new Set(this.held)
    if (!found) {
      const character = characterOf(symbol)
      if (character !== null) await this.type(character)
      return
    }
    this.hold(found.shift ? new Set([...modifiers, 'shift']) : modifiers)
    this.key(found.key, true)
    this.key(found.key, false)
    this.hold(before)
    await this.sync()
  }

  /** In characters, as `../driver.ts` counts. `goOn` is asked before each line, and every now and then in a long one. */
  async type(text: string, goOn: () => Promise<boolean> = () => Promise.resolve(true)): Promise<number> {
    let typed = 0
    const characters = [...text]
    while (typed < characters.length) {
      if (!(await goOn())) return typed
      const line = characters.indexOf('\n', typed)
      const end = Math.min(characters.length, typed + 40, line < 0 ? Infinity : line + 1)
      this.send('text', Buffer.from(characters.slice(typed, end).join(''), 'utf8').toString('base64'))
      await this.sync()
      typed = end
    }
    return typed
  }

  async copied(): Promise<string | null> {
    const { text = '' } = await this.hands.ask('copied')
    return Buffer.from(text, 'base64').toString('utf8').slice(0, COPY_MAX_CHARACTERS) || null
  }

  async person(event: BrowserPanelInput): Promise<void> {
    switch (event.kind) {
      case 'mouse':
        this.hold(modifiersOfMask(event.modifiers))
        this.move(event.x, event.y)
        if (event.action !== 'move') this.button(event.button ?? 'left', event.action === 'down')
        return
      case 'wheel':
        this.move(event.x, event.y)
        this.send('wheel', Math.round(event.deltaX * WHEEL_OF_BROWSER), Math.round(event.deltaY * WHEEL_OF_BROWSER))
        return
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
        if (event.action === 'up') {
          const down = this.pressed.get(event.code)
          this.pressed.delete(event.code)
          if (down !== undefined) this.key(down, false)
          return
        }
        const press = keyPress(event.key, event.code, modifiersOfMask(event.modifiers))
        if (!press) return
        // what somebody writes goes as the character, whatever keyboard this computer has; a shortcut goes as its keys
        const character = characterOf(press.symbol)
        if (press.character && character !== null && (press.modifiers.size === 0 || (press.modifiers.size === 1 && press.modifiers.has('shift'))) && character !== ' ') {
          this.hold(new Set())
          this.send('text', Buffer.from(press.modifiers.has('shift') ? character.toUpperCase() : character, 'utf8').toString('base64'))
          return
        }
        const found = keyOf(this.system, press.symbol)
        if (!found) return
        this.hold(found.shift ? new Set([...press.modifiers, 'shift']) : press.modifiers)
        this.key(found.key, true)
        this.pressed.set(event.code, found.key)
      }
    }
  }

  releaseAll(): void {
    for (const key of this.pressed.values()) this.key(key, false)
    this.pressed.clear()
    this.hold(new Set())
    for (const button of [...this.buttons]) this.button(button, false)
  }

  async sync(): Promise<void> {
    await this.last
    const failed = this.failed
    this.failed = null
    if (failed) throw failed
  }

  // its size and its windows are this computer's
  setSize = (): Promise<boolean> => Promise.resolve(false)
  restoreMinimized = (): Promise<void> => Promise.resolve()
  bringBack = (): Promise<void> => Promise.resolve()
}

/** The picture that came last. Each look at it asks for the next one. */
export class OwnPicture implements ScreenLook {
  private pixels: ScreenPixels | null = null
  private version = 0
  private seen = 0
  private coming: Promise<void> | null = null

  constructor(private readonly hands: Hands, private readonly onSize: (size: ScreenSize) => void) {}

  /** Asks for the picture of now. */
  fresh(): Promise<void> {
    this.coming ??= this.hands.ask('picture', this.pixels ? 'changed' : 'all').then((said) => this.came(said)).finally(() => { this.coming = null })
    return this.coming
  }

  private came({ bytes, width = 0, height = 0 }: Said): void {
    if (!bytes) return
    const isNew = this.pixels?.width !== width || this.pixels.height !== height
    // blue, green, red and a byte that says nothing
    const pixels = new Uint32Array(bytes.byteOffset % 4 === 0 ? bytes.buffer : new Uint8Array(bytes).buffer, bytes.byteOffset % 4 === 0 ? bytes.byteOffset : 0, width * height)
    for (let i = 0; i < pixels.length; i++) {
      const pixel = pixels[i]!
      pixels[i] = 0xff000000 | (pixel & 0xff00) | ((pixel >>> 16) & 0xff) | ((pixel & 0xff) << 16)
    }
    this.pixels = { rgba: Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength), width, height }
    this.version++
    if (isNew) this.onSize({ width, height })
  }

  take(_size: ScreenSize, onlyChanged = false): ScreenPixels | null {
    void this.fresh().catch(() => {})
    if (onlyChanged && this.seen === this.version) return null
    if (onlyChanged) this.seen = this.version
    return this.pixels
  }

  forget(): void {
    this.seen = -1
  }

  close(): void {
    this.pixels = null
  }
}
