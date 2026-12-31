/**
 * A small client of the X11 protocol (version 11, https://www.x.org/releases/current/doc/xproto/x11protocol.html) for the
 * workspace's screen (MCH-7): the runner lists the windows, moves the pointer, presses keys, reads and sets the clipboard
 * and changes the size with it. Only what the screen needs: no drawing. One connection stays open while the screen runs,
 * so an input event costs one write to a socket, not a program started for it.
 *
 * Extensions: XTEST 2.2 (input), RANDR 1.2 (the size) and XFIXES 2 (to hear when a selection changes), as their protocol
 * documents under https://gitlab.freedesktop.org/xorg/proto/xorgproto say. Everything is little-endian: the server swaps
 * for whoever says so at the start.
 */
import { createConnection, type Socket } from 'node:net'

/** Predefined atoms (Appendix B of the protocol). */
export const ATOM = { PRIMARY: 1, ATOM: 4, CARDINAL: 6, STRING: 31, WINDOW: 33, WM_CLASS: 67, WM_NAME: 39, WM_TRANSIENT_FOR: 68 } as const

export const EVENT = { SelectionClear: 29, SelectionRequest: 30, SelectionNotify: 31, PropertyNotify: 28, CreateNotify: 16, DestroyNotify: 17, UnmapNotify: 18, MapNotify: 19, ConfigureNotify: 22, MappingNotify: 34 } as const

const OP = {
  CreateWindow: 1, ChangeWindowAttributes: 2, GetWindowAttributes: 3, KillClient: 113, ConfigureWindow: 12, GetGeometry: 14, QueryTree: 15, InternAtom: 16,
  ChangeProperty: 18, DeleteProperty: 19, GetProperty: 20, SetSelectionOwner: 22, GetSelectionOwner: 23, ConvertSelection: 24,
  SendEvent: 25, GrabServer: 36, UngrabServer: 37, QueryPointer: 38, TranslateCoordinates: 40, SetInputFocus: 42, GetInputFocus: 43, QueryExtension: 98,
  ChangeKeyboardMapping: 100, GetKeyboardMapping: 101, ChangeKeyboardControl: 102,
} as const

/** The type STRING is Latin-1, but Tk and xterm put their names there in UTF-8. */
export function textOfString(data: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return data.toString('latin1')
  }
}

const PROPERTY_REPLACE = 0
const PROPERTY_APPEND = 2
const PROPERTY_PART_BYTES = 200_000
const SUBSTRUCTURE_NOTIFY = 0x80000
const SUBSTRUCTURE_REDIRECT = 0x100000
const PROPERTY_CHANGE = 0x400000

export interface XRect { x: number; y: number; width: number; height: number }

export interface XEvent {
  /** The event's number without the "sent by a client" bit. */
  type: number
  data: Buffer
}

export class XProtocolError extends Error {
  constructor(readonly code: number, readonly opcode: number, readonly value: number) {
    super(`The screen's server refused request ${opcode} (error ${code}).`)
    this.name = 'XProtocolError'
  }
}

interface Waiting {
  sequence: number
  resolve(reply: Buffer): void
  reject(error: Error): void
}

const pad = (length: number): number => (4 - (length % 4)) % 4

/** One request: opcode, the byte beside it, and its body (padded to four bytes). */
function requestBytes(opcode: number, detail: number, body: Buffer): Buffer {
  const length = 4 + body.length + pad(body.length)
  const out = Buffer.alloc(length)
  out[0] = opcode
  out[1] = detail & 0xff
  out.writeUInt16LE(length / 4, 2)
  body.copy(out, 4)
  return out
}

/** A body of numbers: `[value, size]`, size 1, 2 or 4 bytes; negative numbers wrap. */
function pack(...fields: Array<[value: number, bytes: 1 | 2 | 4]>): Buffer {
  const out = Buffer.alloc(fields.reduce((sum, [, bytes]) => sum + bytes, 0))
  let at = 0
  for (const [value, bytes] of fields) {
    if (bytes === 1) out.writeUInt8(value & 0xff, at)
    else if (bytes === 2) out.writeUInt16LE(value & 0xffff, at)
    else out.writeUInt32LE(value >>> 0, at)
    at += bytes
  }
  return out
}

export interface XExtension { opcode: number; firstEvent: number }

export class XConnection {
  private readonly waiting: Waiting[] = []
  private chunks: Buffer[] = []
  private buffered = 0
  private sequence = 0
  private nextId = 0
  private closedError: Error | null = null
  private readonly eventListeners = new Set<(event: XEvent) => void>()
  private readonly closeListeners = new Set<() => void>()
  private readonly atoms = new Map<string, Promise<number>>()
  private readonly extensions = new Map<string, Promise<XExtension | null>>()

  private constructor(private readonly socket: Socket, readonly setup: { root: number; idBase: number; idMask: number; minKeycode: number; maxKeycode: number; width: number; height: number; maxRequestBytes: number }) {}

  /** Connects to the server's socket. Rejects when it does not answer within `timeoutMs`. */
  static open(path: string, timeoutMs = 10_000): Promise<XConnection> {
    return new Promise((resolve, reject) => {
      const socket = createConnection({ path })
      let connection: XConnection | null = null
      let head: Buffer = Buffer.alloc(0)
      const fail = (error: Error) => {
        clearTimeout(timer)
        socket.destroy()
        if (connection) connection.ended(error)
        else reject(error)
      }
      const timer = setTimeout(() => fail(new Error('The screen\'s server did not answer in time.')), timeoutMs)
      // In the middle of an action this is what its agent reads
      const over = () => new Error('The screen ended, and the programs on it with it.')
      socket.on('error', error => fail(connection ? over() : error))
      socket.on('close', () => fail(over()))
      socket.on('connect', () => {
        // 'l': little-endian; protocol 11.0; no authorization (the socket is reached from this workspace only)
        socket.write(pack([0x6c, 1], [0, 1], [11, 2], [0, 2], [0, 2], [0, 2], [0, 2]))
      })
      socket.on('data', (chunk: Buffer) => {
        if (connection) return connection.received(chunk)
        head = Buffer.concat([head, chunk])
        if (head.length < 8) return
        const length = 8 + head.readUInt16LE(6) * 4
        if (head.length < length) return
        clearTimeout(timer)
        if (head[0] !== 1) return fail(new Error(`The screen's server refused the connection: ${head.subarray(8, 8 + (head[1] ?? 0)).toString('latin1')}`))
        const vendorLength = head.readUInt16LE(24)
        const formats = head[29]!
        const screen = 40 + vendorLength + pad(vendorLength) + formats * 8
        connection = new XConnection(socket, {
          idBase: head.readUInt32LE(12),
          idMask: head.readUInt32LE(16),
          maxRequestBytes: head.readUInt16LE(26) * 4,
          minKeycode: head[34]!,
          maxKeycode: head[35]!,
          root: head.readUInt32LE(screen),
          width: head.readUInt16LE(screen + 20),
          height: head.readUInt16LE(screen + 22),
        })
        const rest = head.subarray(length)
        resolve(connection)
        if (rest.length) connection.received(rest)
      })
    })
  }

  get closed(): boolean { return this.closedError !== null }

  onEvent(listener: (event: XEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => { this.eventListeners.delete(listener) }
  }

  onClose(listener: () => void): void {
    if (this.closedError) listener()
    else this.closeListeners.add(listener)
  }

  close(): void {
    this.socket.destroy()
    this.ended(new Error('The connection to the screen\'s server was closed.'))
  }

  // -- Requests ----------------------------------------------------------------

  private send(opcode: number, detail: number, body: Buffer): number {
    if (this.closedError) throw this.closedError
    this.sequence = (this.sequence + 1) & 0xffff
    this.socket.write(requestBytes(opcode, detail, body))
    return this.sequence
  }

  /** A request that has no answer; a refusal is dropped (the window may be gone). */
  private tell(opcode: number, detail: number, body: Buffer = Buffer.alloc(0)): void {
    if (!this.closedError) this.send(opcode, detail, body)
  }

  private ask(opcode: number, detail: number, body: Buffer = Buffer.alloc(0)): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      try {
        this.waiting.push({ sequence: this.send(opcode, detail, body), resolve, reject })
      } catch (error) {
        reject(error as Error)
      }
    })
  }

  /** Resolves once the server has done everything asked of it until now. */
  /** From now on the server answers this connection alone; the others wait until `letOthersGoOn`, or until this one ends. */
  holdOthers(): void {
    this.tell(OP.GrabServer, 0)
  }

  letOthersGoOn(): void {
    this.tell(OP.UngrabServer, 0)
  }

  async sync(): Promise<void> {
    await this.ask(OP.GetInputFocus, 0)
  }

  private ended(error: Error): void {
    if (this.closedError) return
    this.closedError = error
    for (const { reject } of this.waiting.splice(0)) reject(error)
    for (const listener of this.closeListeners) listener()
    this.closeListeners.clear()
    this.eventListeners.clear()
  }

  private received(chunk: Buffer): void {
    this.chunks.push(chunk)
    this.buffered += chunk.length
    while (this.buffered >= 32) {
      if (this.chunks[0]!.length < 32) this.chunks = [Buffer.concat(this.chunks)]
      const first = this.chunks[0]!
      const type = first[0]!
      // A reply, and a generic event of an extension, say how much follows their 32 bytes
      const length = 32 + (type === 1 || (type & 0x7f) === 35 ? first.readUInt32LE(4) * 4 : 0)
      if (this.buffered < length) return
      const all = this.chunks.length === 1 ? first : Buffer.concat(this.chunks)
      const message = all.subarray(0, length)
      this.chunks = all.length > length ? [all.subarray(length)] : []
      this.buffered -= length
      this.message(message)
    }
  }

  private message(message: Buffer): void {
    const type = message[0]!
    if (type > 1) {
      for (const listener of this.eventListeners) listener({ type: type & 0x7f, data: message })
      return
    }
    const sequence = message.readUInt16LE(2)
    const at = this.waiting.findIndex(waiting => waiting.sequence === sequence)
    if (at < 0) return // the refusal of a request nobody waits for
    const [waiting] = this.waiting.splice(at, 1)
    if (type === 1) waiting!.resolve(message)
    else waiting!.reject(new XProtocolError(message[1]!, message[10]!, message.readUInt32LE(4)))
  }

  // -- Names -------------------------------------------------------------------

  atom(name: string): Promise<number> {
    let atom = this.atoms.get(name)
    if (!atom) {
      const text = Buffer.from(name, 'latin1')
      atom = this.ask(OP.InternAtom, 0, Buffer.concat([pack([text.length, 2], [0, 2]), text])).then(reply => reply.readUInt32LE(8))
      this.atoms.set(name, atom)
    }
    return atom
  }

  extension(name: string): Promise<XExtension | null> {
    let extension = this.extensions.get(name)
    if (!extension) {
      const text = Buffer.from(name, 'latin1')
      extension = this.ask(OP.QueryExtension, 0, Buffer.concat([pack([text.length, 2], [0, 2]), text]))
        .then(reply => (reply[8] === 1 ? { opcode: reply[9]!, firstEvent: reply[10]! } : null))
      this.extensions.set(name, extension)
    }
    return extension
  }

  private async extensionNeeded(name: string): Promise<XExtension> {
    const extension = await this.extension(name)
    if (!extension) throw new Error(`The screen's server has no ${name}.`)
    return extension
  }

  // -- Windows -----------------------------------------------------------------

  /** A window's children, the lowest first. */
  async children(window: number): Promise<{ parent: number; children: number[] }> {
    const reply = await this.ask(OP.QueryTree, 0, pack([window, 4]))
    const count = reply.readUInt16LE(16)
    return { parent: reply.readUInt32LE(12), children: Array.from({ length: count }, (_, i) => reply.readUInt32LE(32 + i * 4)) }
  }

  async attributes(window: number): Promise<{ viewable: boolean; overrideRedirect: boolean; inputOnly: boolean }> {
    const reply = await this.ask(OP.GetWindowAttributes, 0, pack([window, 4]))
    return { inputOnly: reply.readUInt16LE(12) === 2, viewable: reply[26] === 2, overrideRedirect: reply[27] === 1 }
  }

  /** Where a window is, from its parent's corner, with its border. */
  async geometry(window: number): Promise<XRect & { border: number }> {
    const reply = await this.ask(OP.GetGeometry, 0, pack([window, 4]))
    return { x: reply.readInt16LE(12), y: reply.readInt16LE(14), width: reply.readUInt16LE(16), height: reply.readUInt16LE(18), border: reply.readUInt16LE(20) }
  }

  /** Where a window's upper left corner is on the screen. */
  async position(window: number): Promise<{ x: number; y: number }> {
    const reply = await this.ask(OP.TranslateCoordinates, 0, pack([window, 4], [this.setup.root, 4], [0, 2], [0, 2]))
    return { x: reply.readInt16LE(12), y: reply.readInt16LE(14) }
  }

  /** A property's bytes and what they are (its type and unit), or null without one. At most `maxBytes`. */
  async property(window: number, name: number, type = 0, options: { remove?: boolean; maxBytes?: number } = {}): Promise<{ type: number; format: number; data: Buffer; left: number } | null> {
    const reply = await this.ask(OP.GetProperty, options.remove ? 1 : 0, pack([window, 4], [name, 4], [type, 4], [0, 4], [Math.ceil((options.maxBytes ?? 256 * 1024) / 4), 4]))
    const format = reply[1]!
    const found = reply.readUInt32LE(8)
    if (found === 0) return null
    const length = reply.readUInt32LE(16) * (format / 8)
    return { type: found, format, data: Buffer.from(reply.subarray(32, 32 + length)), left: reply.readUInt32LE(12) }
  }

  async cardinals(window: number, name: string): Promise<number[] | null> {
    const found = await this.property(window, await this.atom(name))
    if (!found || found.format !== 32) return null
    return Array.from({ length: found.data.length / 4 }, (_, i) => found.data.readUInt32LE(i * 4))
  }

  async text(window: number, name: string | number): Promise<string | null> {
    const found = await this.property(window, typeof name === 'number' ? name : await this.atom(name))
    if (!found || found.format !== 8) return null
    return (found.type === ATOM.STRING ? textOfString(found.data) : found.data.toString('utf8')).replace(/\0+$/, '')
  }

  setProperty(window: number, name: number, type: number, format: 8 | 32, data: Buffer): void {
    // A request has room for 256 KB: a longer value goes in parts
    let at = 0
    do {
      const part = data.subarray(at, at + PROPERTY_PART_BYTES)
      this.tell(OP.ChangeProperty, at === 0 ? PROPERTY_REPLACE : PROPERTY_APPEND, Buffer.concat([pack([window, 4], [name, 4], [type, 4], [format, 1], [0, 1], [0, 2], [part.length / (format / 8), 4]), part]))
      at += PROPERTY_PART_BYTES
    } while (at < data.length)
  }

  deleteProperty(window: number, name: number): void {
    this.tell(OP.DeleteProperty, 0, pack([window, 4], [name, 4]))
  }

  /** Asks to hear of windows that come, go and move below `window`, and of its properties. */
  listenTo(window: number, what: { windows?: boolean; properties?: boolean }): void {
    const mask = (what.windows ? SUBSTRUCTURE_NOTIFY : 0) | (what.properties ? PROPERTY_CHANGE : 0)
    this.tell(OP.ChangeWindowAttributes, 0, pack([window, 4], [0x800, 4], [mask, 4]))
  }

  /** A message to the window manager about `window` (EWMH). */
  async tellManager(window: number, message: string, values: number[]): Promise<void> {
    const event = Buffer.alloc(32)
    event[0] = 33
    event[1] = 32
    event.writeUInt32LE(window, 4)
    event.writeUInt32LE(await this.atom(message), 8)
    values.slice(0, 5).forEach((value, i) => event.writeUInt32LE(value >>> 0, 12 + i * 4))
    this.tell(OP.SendEvent, 0, Buffer.concat([pack([this.setup.root, 4], [SUBSTRUCTURE_NOTIFY | SUBSTRUCTURE_REDIRECT, 4]), event]))
  }

  sendEvent(window: number, event: Buffer): void {
    this.tell(OP.SendEvent, 0, Buffer.concat([pack([window, 4], [0, 4]), event]))
  }

  raise(window: number): void {
    this.tell(OP.ConfigureWindow, 0, pack([window, 4], [0x40, 2], [0, 2], [0, 4]))
  }

  focus(window: number): void {
    this.tell(OP.SetInputFocus, 1, pack([window, 4], [0, 4]))
  }

  async focused(): Promise<number> {
    return (await this.ask(OP.GetInputFocus, 0)).readUInt32LE(8)
  }

  /** A window of our own that is never shown: it owns the clipboard and takes the answers. */
  hiddenWindow(): number {
    const id = (this.setup.idBase | (this.nextId++ & this.setup.idMask)) >>> 0
    this.tell(OP.CreateWindow, 0, pack([id, 4], [this.setup.root, 4], [0, 2], [0, 2], [1, 2], [1, 2], [0, 2], [2, 2], [0, 4], [0x800, 4], [PROPERTY_CHANGE, 4]))
    return id
  }

  // -- Selections (copy and paste) -----------------------------------------------

  ownSelection(selection: number, window: number): void {
    this.tell(OP.SetSelectionOwner, 0, pack([window, 4], [selection, 4], [0, 4]))
  }

  async selectionOwner(selection: number): Promise<number> {
    return (await this.ask(OP.GetSelectionOwner, 0, pack([selection, 4]))).readUInt32LE(8)
  }

  convertSelection(selection: number, target: number, property: number, window: number): void {
    this.tell(OP.ConvertSelection, 0, pack([window, 4], [selection, 4], [target, 4], [property, 4], [0, 4]))
  }

  /** Asks to hear when `selection` has a new owner (XFIXES SelectSelectionInput); the number of that event. */
  async listenToSelection(selection: number, window: number): Promise<number> {
    const xfixes = await this.extensionNeeded('XFIXES')
    await this.ask(xfixes.opcode, 0, pack([5, 4], [0, 4]))
    this.tell(xfixes.opcode, 2, pack([window, 4], [selection, 4], [1, 4]))
    return xfixes.firstEvent
  }

  // -- Input -------------------------------------------------------------------

  async pointer(): Promise<{ x: number; y: number; mask: number }> {
    const reply = await this.ask(OP.QueryPointer, 0, pack([this.setup.root, 4]))
    return { x: reply.readInt16LE(16), y: reply.readInt16LE(18), mask: reply.readUInt16LE(24) }
  }

  /** One made-up event of the mouse or the keyboard (XTEST FakeInput). */
  private fake(xtest: XExtension, type: number, detail: number, x = 0, y = 0): void {
    this.tell(xtest.opcode, 2, pack([type, 1], [detail, 1], [0, 2], [0, 4], [0, 4], [0, 4], [0, 4], [x, 2], [y, 2], [0, 4], [0, 4]))
  }

  async input(): Promise<{ key(keycode: number, down: boolean): void; button(button: number, down: boolean): void; move(x: number, y: number): void }> {
    const xtest = await this.extensionNeeded('XTEST')
    return {
      key: (keycode, down) => this.fake(xtest, down ? 2 : 3, keycode),
      button: (button, down) => this.fake(xtest, down ? 4 : 5, button),
      move: (x, y) => this.fake(xtest, 6, 0, x, y),
    }
  }

  /** The key symbols of every key code, `perKey` a code. */
  async keyboard(): Promise<{ first: number; perKey: number; symbols: Uint32Array }> {
    const { minKeycode, maxKeycode } = this.setup
    const reply = await this.ask(OP.GetKeyboardMapping, 0, pack([minKeycode, 1], [maxKeycode - minKeycode + 1, 1]))
    const perKey = reply[1]!
    const symbols = new Uint32Array((reply.length - 32) / 4)
    for (let i = 0; i < symbols.length; i++) symbols[i] = reply.readUInt32LE(32 + i * 4)
    return { first: minKeycode, perKey, symbols }
  }

  /** Gives one key code the symbol `keysym`, with and without Shift. */
  mapKey(keycode: number, keysym: number): void {
    this.tell(OP.ChangeKeyboardMapping, 1, pack([keycode, 1], [2, 1], [0, 2], [keysym, 4], [keysym, 4]))
  }

  /** Off: a key that is held repeats only as often as the person's own keyboard says. */
  noAutoRepeat(): void {
    this.tell(OP.ChangeKeyboardControl, 0, pack([0x80, 4], [0, 4]))
  }

  // -- The size ------------------------------------------------------------------

  /**
   * Gives the screen the size `width` x `height`, at most the size it was started with. The server has one output, whose
   * modes are made when they are first needed. False when the server did not take it.
   */
  async setSize(width: number, height: number): Promise<boolean> {
    const { opcode } = await this.extensionNeeded('RANDR')
    const { root } = this.setup
    await this.ask(opcode, 0, pack([1, 4], [2, 4]))
    const found = await this.ask(opcode, 8, pack([root, 4]))
    const crtcs = found.readUInt16LE(16)
    const outputs = found.readUInt16LE(18)
    if (!crtcs || !outputs) return false
    const crtc = found.readUInt32LE(32)
    const output = found.readUInt32LE(32 + crtcs * 4)
    const modesAt = 32 + (crtcs + outputs) * 4
    const modes = Array.from({ length: found.readUInt16LE(20) }, (_, i) => modesAt + i * 32)
    const known = modes.find(at => found.readUInt16LE(at + 4) === width && found.readUInt16LE(at + 6) === height)
    let mode = known === undefined ? 0 : found.readUInt32LE(known)
    if (!mode) {
      const name = Buffer.from(`${width}x${height}`)
      const reply = await this.ask(opcode, 16, Buffer.concat([
        pack([root, 4], [0, 4], [width, 2], [height, 2], [width * height * 60, 4], [width, 2], [width, 2], [width, 2], [0, 2], [height, 2], [height, 2], [height, 2], [name.length, 2], [0, 4]),
        name,
      ]))
      mode = reply.readUInt32LE(8)
      this.tell(opcode, 18, pack([output, 4], [mode, 4]))
    }
    const timestamp = found.readUInt32LE(8)
    const configuration = found.readUInt32LE(12)
    const set = async (next: number, driven: number[]) =>
      (await this.ask(opcode, 21, pack([crtc, 4], [timestamp, 4], [configuration, 4], [0, 2], [0, 2], [next, 4], [1, 2], [0, 2], ...driven.map(id => [id, 4] as [number, 4]))))[1] === 0
    // As xrandr does it: off, the new size, on again. A server that is busy must not show half of it.
    if (!(await set(0, []))) return false
    // 96 dots an inch
    this.tell(opcode, 7, pack([root, 4], [width, 2], [height, 2], [Math.round(width * 25.4 / 96), 4], [Math.round(height * 25.4 / 96), 4]))
    if (!(await set(mode, [output]))) return false
    this.setup.width = width
    this.setup.height = height
    return true
  }
}
