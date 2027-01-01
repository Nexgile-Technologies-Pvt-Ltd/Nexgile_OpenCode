/**
 * The little of D-Bus that the key stores of Linux need: calls, their answers, and signals, over the socket of the person's session
 * (https://dbus.freedesktop.org/doc/dbus-specification.html). No library of the system is needed for it.
 */
import { connect, type Socket } from 'node:net'
import { existsSync } from 'node:fs'

export type Value = string | number | bigint | boolean | Buffer | Value[] | { [key: string]: Value } | Variant
export class Variant {
  constructor(readonly signature: string, readonly value: Value) {}
}

const CALL = 1
const RETURN = 2
const ERROR = 3
const SIGNAL = 4
const FIELDS = { path: 1, interface: 2, member: 3, error: 4, replyTo: 5, destination: 6, sender: 7, signature: 8 } as const
const FIELD_TYPES: Record<number, string> = { 1: 'o', 2: 's', 3: 's', 4: 's', 5: 'u', 6: 's', 7: 's', 8: 'g' }
const NAMES = Object.fromEntries(Object.entries(FIELDS).map(([name, id]) => [id, name])) as Record<number, keyof typeof FIELDS>
/** More than any key store sends */
const LARGEST = 16 * 1024 * 1024

export interface Message {
  type: number
  flags: number
  serial: number
  path?: string
  interface?: string
  member?: string
  error?: string
  replyTo?: number
  destination?: string
  sender?: string
  signature?: string
  body: Value[]
}

const SIZES: Record<string, number> = { y: 1, b: 4, n: 2, q: 2, i: 4, u: 4, x: 8, t: 8, d: 8, s: 4, o: 4, g: 1, v: 1, a: 4, '(': 8, '{': 8 }

/** The complete types of a signature: `sa{sv}` → `s`, `a{sv}` */
export function splitTypes(signature: string): string[] {
  const out: string[] = []
  const endOf = (from: number): number => {
    const sign = signature[from]
    if (sign === 'a') return endOf(from + 1)
    if (sign === '(' || sign === '{') {
      let at = from + 1
      while (at < signature.length && signature[at] !== (sign === '(' ? ')' : '}')) at = endOf(at)
      if (at >= signature.length) throw new Error(`Not a D-Bus signature: ${signature}`)
      return at + 1
    }
    if (sign === undefined || !(sign in SIZES)) throw new Error(`Not a D-Bus signature: ${signature}`)
    return from + 1
  }
  for (let at = 0; at < signature.length;) {
    const end = endOf(at)
    out.push(signature.slice(at, end))
    at = end
  }
  return out
}

class Writer {
  private readonly parts: Buffer[] = []
  private size = 0

  private push(part: Buffer): void {
    this.parts.push(part)
    this.size += part.length
  }

  align(to: number): void {
    const rest = this.size % to
    if (rest) this.push(Buffer.alloc(to - rest))
  }

  write(type: string, value: Value): void {
    const sign = type[0]!
    this.align(SIZES[sign]!)
    const number = (bytes: number, put: (into: Buffer) => void) => { const into = Buffer.alloc(bytes); put(into); this.push(into) }
    switch (sign) {
      case 'y': return number(1, (into) => into.writeUInt8(Number(value)))
      case 'b': return number(4, (into) => into.writeUInt32LE(value ? 1 : 0))
      case 'n': return number(2, (into) => into.writeInt16LE(Number(value)))
      case 'q': return number(2, (into) => into.writeUInt16LE(Number(value)))
      case 'i': return number(4, (into) => into.writeInt32LE(Number(value)))
      case 'u': return number(4, (into) => into.writeUInt32LE(Number(value)))
      case 'x': return number(8, (into) => into.writeBigInt64LE(BigInt(value as number)))
      case 't': return number(8, (into) => into.writeBigUInt64LE(BigInt(value as number)))
      case 'd': return number(8, (into) => into.writeDoubleLE(Number(value)))
      case 's': case 'o': {
        const text = Buffer.from(String(value), 'utf8')
        number(4, (into) => into.writeUInt32LE(text.length))
        this.push(Buffer.concat([text, Buffer.alloc(1)]))
        return
      }
      case 'g': {
        const text = Buffer.from(String(value), 'latin1')
        this.push(Buffer.concat([Buffer.from([text.length]), text, Buffer.alloc(1)]))
        return
      }
      case 'v': {
        const inside = value as Variant
        this.write('g', inside.signature)
        this.write(inside.signature, inside.value)
        return
      }
      case '(': {
        const types = splitTypes(type.slice(1, -1))
        types.forEach((one, n) => this.write(one, (value as Value[])[n]!))
        return
      }
      case 'a': {
        const of = type.slice(1)
        const length = Buffer.alloc(4)
        this.push(length)
        // The space before the first one does not count
        this.align(SIZES[of[0]!]!)
        const from = this.size
        if (of === 'y') this.push(Buffer.from(value as Buffer))
        else if (of[0] === '{') {
          const [key, inside] = splitTypes(of.slice(1, -1)) as [string, string]
          for (const [name, one] of Object.entries(value as Record<string, Value>)) {
            this.align(8)
            this.write(key, name)
            this.write(inside, one)
          }
        } else for (const one of value as Value[]) this.write(of, one)
        length.writeUInt32LE(this.size - from)
        return
      }
      default: throw new Error(`Not a D-Bus type: ${type}`)
    }
  }

  bytes(): Buffer { return Buffer.concat(this.parts) }
}

class Reader {
  constructor(private readonly bytes: Buffer, private at = 0) {}

  align(to: number): void { this.at = Math.ceil(this.at / to) * to }

  private take(size: number): Buffer {
    if (size < 0 || this.at + size > this.bytes.length) throw new Error('A D-Bus message ends too early')
    this.at += size
    return this.bytes.subarray(this.at - size, this.at)
  }

  read(type: string): Value {
    const sign = type[0]!
    this.align(SIZES[sign]!)
    switch (sign) {
      case 'y': return this.take(1).readUInt8()
      case 'b': return this.take(4).readUInt32LE() !== 0
      case 'n': return this.take(2).readInt16LE()
      case 'q': return this.take(2).readUInt16LE()
      case 'i': return this.take(4).readInt32LE()
      case 'u': return this.take(4).readUInt32LE()
      case 'x': return this.take(8).readBigInt64LE()
      case 't': return this.take(8).readBigUInt64LE()
      case 'd': return this.take(8).readDoubleLE()
      case 's': case 'o': {
        const text = this.take(this.take(4).readUInt32LE()).toString('utf8')
        this.take(1)
        return text
      }
      case 'g': {
        const text = this.take(this.take(1).readUInt8()).toString('latin1')
        this.take(1)
        return text
      }
      case 'v': {
        const [inside, more] = splitTypes(this.read('g') as string)
        if (!inside || more) throw new Error('A D-Bus variant holds one value')
        return this.read(inside)
      }
      case '(': return splitTypes(type.slice(1, -1)).map((one) => this.read(one))
      case 'a': {
        const of = type.slice(1)
        const length = this.take(4).readUInt32LE()
        this.align(SIZES[of[0]!]!)
        if (of === 'y') return Buffer.from(this.take(length))
        const end = this.at + length
        if (end > this.bytes.length) throw new Error('A D-Bus message ends too early')
        if (of[0] !== '{') {
          const out: Value[] = []
          while (this.at < end) out.push(this.read(of))
          return out
        }
        const [key, inside] = splitTypes(of.slice(1, -1)) as [string, string]
        const out = Object.create(null) as Record<string, Value>
        while (this.at < end) {
          this.align(8)
          const name = String(this.read(key))
          out[name] = this.read(inside)
        }
        return out
      }
      default: throw new Error(`Not a D-Bus type: ${type}`)
    }
  }
}

export function encode({ body, type, flags, serial, ...fields }: Message): Buffer {
  const inside = new Writer()
  splitTypes(fields.signature ?? '').forEach((one, n) => inside.write(one, body[n]!))
  const content = inside.bytes()
  const out = new Writer()
  for (const one of ['l'.charCodeAt(0), type, flags, 1]) out.write('y', one)
  out.write('u', content.length)
  out.write('u', serial)
  out.write('a(yv)', Object.entries(fields).flatMap(([name, value]) => {
    const id = FIELDS[name as keyof typeof FIELDS]
    return value === undefined ? [] : [[id, new Variant(FIELD_TYPES[id]!, value)]]
  }))
  out.align(8)
  return Buffer.concat([out.bytes(), content])
}

/** The first message in `bytes` and how long it is; null while a part of it is missing. */
export function decode(bytes: Buffer): { message: Message; size: number } | null {
  if (bytes.length < 16) return null
  if (bytes[0] !== 'l'.charCodeAt(0)) throw new Error('A D-Bus message in an order of bytes that is not ours')
  const bodySize = bytes.readUInt32LE(4)
  const headSize = Math.ceil((16 + bytes.readUInt32LE(12)) / 8) * 8
  const size = headSize + bodySize
  if (size > LARGEST) throw new Error('A D-Bus message that is too large')
  if (bytes.length < size) return null
  const message: Message = { type: bytes[1]!, flags: bytes[2]!, serial: bytes.readUInt32LE(8), body: [] }
  for (const [id, value] of new Reader(bytes.subarray(0, headSize), 12).read('a(yv)') as [number, Value][]) {
    const name = NAMES[id]
    if (name) Object.assign(message, { [name]: value })
  }
  const body = new Reader(bytes.subarray(headSize, size))
  message.body = splitTypes(message.signature ?? '').map((one) => body.read(one))
  return { message, size }
}

export class DBusError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'DBusError'
  }
}

/** Where the session's bus answers: also from a second way into the computer (SSH), which has no name for it in its environment. */
export function sessionBus(env: NodeJS.ProcessEnv, uid = process.getuid?.() ?? 0): string | null {
  if (env.DBUS_SESSION_BUS_ADDRESS) return env.DBUS_SESSION_BUS_ADDRESS
  const usual = `${env.XDG_RUNTIME_DIR || `/run/user/${uid}`}/bus`
  return existsSync(usual) ? `unix:path=${usual}` : null
}

/** The socket of an address: `unix:path=/run/user/1000/bus,guid=…;unix:abstract=…` */
export function socketsOf(address: string): string[] {
  return address.split(';').flatMap((one) => {
    if (!one.startsWith('unix:')) return []
    const parts = Object.fromEntries(one.slice(5).split(',').map((part) => part.split('=', 2) as [string, string]))
    const text = (value: string) => decodeURIComponent(value)
    return parts.path ? [text(parts.path)] : parts.abstract ? [`\0${text(parts.abstract)}`] : []
  })
}

export interface Call {
  to: string
  path: string
  interface: string
  member: string
  signature?: string
  body?: Value[]
  timeoutMs?: number
}

const USUAL_MS = 10_000

export class Bus {
  private serial = 0
  private rest: Buffer = Buffer.alloc(0)
  private readonly waiting = new Map<number, { done: (body: Value[]) => void; failed: (error: Error) => void }>()
  private readonly listeners = new Set<(message: Message) => void>()
  private closed: Error | null = null
  name = ''
  /** For the made-up services of the tests: answers the calls to this connection. */
  answer: ((message: Message) => { signature?: string; body?: Value[] } | Promise<{ signature?: string; body?: Value[] }>) | null = null

  private constructor(private readonly socket: Socket) {}

  static async open(address: string, timeoutMs = 3_000): Promise<Bus> {
    let last: unknown = new Error('No address of a D-Bus that this program can reach')
    for (const path of socketsOf(address)) {
      const socket = connect({ path })
      const bus = new Bus(socket)
      try {
        await bus.begin(timeoutMs)
        return bus
      } catch (error) {
        socket.destroy()
        last = error
      }
    }
    throw last
  }

  private async begin(timeoutMs: number): Promise<void> {
    await new Promise<void>((done, failed) => {
      const late = setTimeout(() => failed(new Error('The D-Bus does not answer')), timeoutMs)
      let said = ''
      const hear = (part: Buffer) => {
        said += part.toString('latin1')
        if (!said.includes('\r\n')) return
        clearTimeout(late)
        this.socket.off('data', hear)
        if (!said.startsWith('OK ')) return failed(new Error('The D-Bus does not let this program in'))
        this.socket.on('data', (more: Buffer) => this.take(more))
        this.socket.write('BEGIN\r\n')
        done()
      }
      this.socket.on('data', hear)
      this.socket.once('error', (error) => { clearTimeout(late); failed(error) })
      this.socket.once('close', () => { clearTimeout(late); failed(new Error('The D-Bus closed the connection')) })
      this.socket.once('connect', () => this.socket.write(`\0AUTH EXTERNAL ${Buffer.from(String(process.getuid?.() ?? 0)).toString('hex')}\r\n`))
    })
    this.socket.on('error', (error) => this.end(error))
    this.socket.on('close', () => this.end(new Error('The D-Bus closed the connection')))
    // The program does not stay for it
    this.socket.unref()
    ;[this.name] = await this.call({ to: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', interface: 'org.freedesktop.DBus', member: 'Hello', timeoutMs }) as [string]
  }

  private take(part: Buffer): void {
    this.rest = Buffer.concat([this.rest, part])
    try {
      for (let next = decode(this.rest); next; next = decode(this.rest)) {
        this.rest = this.rest.subarray(next.size)
        this.hear(next.message)
      }
    } catch (error) {
      this.end(error instanceof Error ? error : new Error(String(error)))
    }
  }

  private hear(message: Message): void {
    if (message.type === SIGNAL) {
      for (const listener of [...this.listeners]) listener(message)
      return
    }
    if (message.type === CALL) {
      void this.reply(message)
      return
    }
    const waits = this.waiting.get(message.replyTo ?? -1)
    if (!waits) return
    this.waiting.delete(message.replyTo!)
    if (message.type === RETURN) waits.done(message.body)
    else if (message.type === ERROR) waits.failed(new DBusError(message.error ?? '', typeof message.body[0] === 'string' ? message.body[0] : message.error ?? 'refused'))
  }

  private async reply(call: Message): Promise<void> {
    const head = { flags: 1, replyTo: call.serial, ...(call.sender ? { destination: call.sender } : {}) }
    try {
      if (!this.answer) throw new Error('Nothing answers here')
      const { signature, body = [] } = await this.answer(call)
      this.socket.write(encode({ type: RETURN, serial: ++this.serial, ...head, ...(signature ? { signature } : {}), body }))
    } catch (error) {
      this.socket.write(encode({ type: ERROR, serial: ++this.serial, ...head, error: 'org.freedesktop.DBus.Error.Failed', signature: 's', body: [String(error)] }))
    }
  }

  private end(error: Error): void {
    this.closed ??= error
    this.socket.destroy()
    for (const waits of this.waiting.values()) waits.failed(this.closed)
    this.waiting.clear()
  }

  async call({ to, path, member, signature, body = [], timeoutMs = USUAL_MS, interface: of }: Call): Promise<Value[]> {
    if (this.closed) throw this.closed
    const serial = ++this.serial
    // This program stays while it waits for an answer
    this.socket.ref()
    let late: ReturnType<typeof setTimeout> | undefined
    try {
      return await new Promise<Value[]>((done, failed) => {
        this.waiting.set(serial, { done, failed })
        late = setTimeout(() => { this.waiting.delete(serial); failed(new DBusError('timeout', `${to} did not answer in time`)) }, timeoutMs)
        this.socket.write(encode({ type: CALL, flags: 0, serial, destination: to, path, interface: of, member, ...(signature ? { signature } : {}), body }))
      })
    } finally {
      clearTimeout(late)
      if (this.waiting.size === 0) this.socket.unref()
    }
  }

  emit(signal: { path: string; interface: string; member: string; signature?: string; body?: Value[] }): void {
    this.socket.write(encode({ type: SIGNAL, flags: 1, serial: ++this.serial, body: [], ...signal }))
  }

  onSignal(listener: (message: Message) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  close(): void { this.end(new Error('The connection was closed')) }
}
