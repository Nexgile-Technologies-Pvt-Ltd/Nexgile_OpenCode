/**
 * Reads and writes the messages of the gRPC interface with the table that `scripts/proto.ts` has made. A message is here what it is in REST: JSON with
 * the names of the routes. So one table says what both interfaces have, and nothing has to be copied from one shape into another.
 *
 * What a newer client sends that is not in the table is refused, as REST refuses a field that it does not know: the caller would think that it counts.
 */
import { KNOWN } from './known.ts'
import table from './table.json' with { type: 'json' }

/** `flags`: l a list, m a map, o it can be seen that it was left out, n REST wants it also when it is null, r REST wants it, w a list inside of a message. */
export type TableField = [number: number, name: string, type: string, flags: string]
export interface Table {
  messages: Record<string, TableField[]>
  calls: Record<string, [request: string, answer: string]>
}

export class CodecError extends Error {}

type Json = Record<string, unknown>
interface Shape {
  name: string
  fields: Slot[]
  byNumber: Map<number, Slot>
}
interface Slot {
  number: number
  name: string
  type: string
  isList: boolean
  isMap: boolean
  isOptional: boolean
  isNullable: boolean
  isNeeded: boolean
  isWrapped: boolean
  shape: Shape | null
}

const shapes = new Map<string, Shape>()
function shapeOf(name: string): Shape {
  const known = shapes.get(name)
  if (known) return known
  const rows = (table as unknown as Table).messages[name] ?? KNOWN[name]
  if (!rows) throw new Error(`There is no message ${name}.`)
  const shape: Shape = { name, fields: [], byNumber: new Map() }
  // before its fields, because a message can stand in itself
  shapes.set(name, shape)
  for (const [number, field, type, flags] of rows) {
    const slot: Slot = {
      number, name: field, type, isList: flags.includes('l'), isMap: flags.includes('m'), isOptional: flags.includes('o'), isNullable: flags.includes('n'),
      isNeeded: flags.includes('r'), isWrapped: flags.includes('w'), shape: type.startsWith('.') ? shapeOf(type.slice(1)) : null,
    }
    shape.fields.push(slot)
    shape.byNumber.set(number, slot)
  }
  return shape
}

const enum Wire { varint = 0, fixed64 = 1, bytes = 2, fixed32 = 5 }

/** Writes from the end to the beginning, so that the length of a part is known when it goes in front of it. */
export class Writer {
  private bytes = Buffer.allocUnsafe(512)
  private at = 512

  /** How much there is behind this moment. */
  get length(): number {
    return this.bytes.length - this.at
  }

  private room(size: number): void {
    if (this.at >= size) return
    const next = Buffer.allocUnsafe(Math.max(this.bytes.length * 2, this.length + size + 512))
    const at = next.length - this.length
    this.bytes.copy(next, at, this.at)
    this.bytes = next
    this.at = at
  }

  varint(value: number): void {
    if (value < 0) {
      // two's complement in 64 bits
      let left = BigInt.asUintN(64, BigInt(value))
      const digits: number[] = []
      for (; left > 127n; left >>= 7n) digits.push(Number(left & 127n) | 128)
      digits.push(Number(left))
      this.room(digits.length)
      for (const digit of digits.reverse()) this.bytes[--this.at] = digit
      return
    }
    let size = 1
    for (let rest = value; rest > 127; rest = Math.floor(rest / 128)) size++
    this.room(size)
    this.at -= size
    let rest = value
    for (let i = 0; i < size; i++, rest = Math.floor(rest / 128)) this.bytes[this.at + i] = (rest % 128) | (i < size - 1 ? 128 : 0)
  }

  tag(number: number, wire: Wire): void {
    this.varint(number * 8 + wire)
  }

  double(value: number): void {
    this.room(8)
    this.bytes.writeDoubleLE(value, (this.at -= 8))
  }

  raw(value: Uint8Array): void {
    this.room(value.length)
    this.bytes.set(value, (this.at -= value.length))
  }

  text(value: string): void {
    const size = Buffer.byteLength(value)
    this.room(size)
    this.bytes.write(value, (this.at -= size), 'utf8')
  }

  /** What was written since there were `before` bytes, as a field of its own. */
  part(number: number, before: number): void {
    this.varint(this.length - before)
    this.tag(number, Wire.bytes)
  }

  done(): Buffer {
    return this.bytes.subarray(this.at)
  }
}

function writeStruct(out: Writer, value: Json): void {
  for (const [key, one] of Object.entries(value).reverse()) {
    if (one === undefined) continue
    const before = out.length
    const inner = out.length
    writeValue(out, one)
    out.part(2, inner)
    const name = out.length
    out.text(key)
    out.part(1, name)
    out.part(1, before)
  }
}

function writeValue(out: Writer, value: unknown): void {
  const before = out.length
  if (value === null || value === undefined) {
    out.varint(0)
    out.tag(1, Wire.varint)
  } else if (typeof value === 'number') {
    out.double(value)
    out.tag(2, Wire.fixed64)
  } else if (typeof value === 'string') {
    out.text(value)
    out.part(3, before)
  } else if (typeof value === 'boolean') {
    out.varint(value ? 1 : 0)
    out.tag(4, Wire.varint)
  } else if (Array.isArray(value)) {
    for (let index = value.length - 1; index >= 0; index--) {
      const one = out.length
      writeValue(out, value[index])
      out.part(1, one)
    }
    out.part(6, before)
  } else {
    writeStruct(out, value as Json)
    out.part(5, before)
  }
}

/** One value with its number in front. `isAlways`: also when it is what a reader takes for one that is not there. */
function writeOne(out: Writer, slot: Slot, number: number, value: unknown, isAlways: boolean): void {
  const { type, shape } = slot
  const before = out.length
  if (shape) {
    writeMessage(out, shape, value as Json)
    return out.part(number, before)
  }
  switch (type) {
    case 'string':
      if (!isAlways && value === '') return
      out.text(String(value))
      return out.part(number, before)
    case 'bool':
      if (!isAlways && value === false) return
      out.varint(value ? 1 : 0)
      return out.tag(number, Wire.varint)
    case 'int64':
      if (!isAlways && value === 0) return
      out.varint(value as number)
      return out.tag(number, Wire.varint)
    case 'double':
      if (!isAlways && value === 0) return
      out.double(value as number)
      return out.tag(number, Wire.fixed64)
    case 'bytes':
      if (!isAlways && (value as Uint8Array).length === 0) return
      out.raw(value as Uint8Array)
      return out.part(number, before)
    case 'Struct':
      writeStruct(out, value as Json)
      return out.part(number, before)
    default:
      writeValue(out, value)
      return out.part(number, before)
  }
}

function writeMessage(out: Writer, shape: Shape, json: Json): void {
  for (let index = shape.fields.length - 1; index >= 0; index--) {
    const slot = shape.fields[index]!
    const value = json[slot.name]
    if (value === undefined || (value === null && slot.type !== 'Value')) continue
    if (slot.isWrapped) writeOne(out, slot, slot.number, { items: value }, true)
    else if (slot.isList) for (let one = (value as unknown[]).length - 1; one >= 0; one--) writeOne(out, slot, slot.number, (value as unknown[])[one], true)
    else if (slot.isMap) {
      for (const [key, one] of Object.entries(value as Json).reverse()) {
        const before = out.length
        writeOne(out, slot, 2, one, true)
        const name = out.length
        out.text(key)
        out.part(1, name)
        out.part(slot.number, before)
      }
    } else writeOne(out, slot, slot.number, value, slot.isOptional)
  }
}

/** `json` as the message `name`. What the table does not have is left out. */
export function encode(name: string, json: object): Buffer {
  const out = new Writer()
  writeMessage(out, shapeOf(name), json as Json)
  return out.done()
}

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
/** As deep as the libraries of the other side go. */
const DEEPEST = 100

class Reader {
  at = 0
  constructor(readonly bytes: Uint8Array) {}

  get isOver(): boolean {
    return this.at >= this.bytes.length
  }

  /** At most 64 bits. */
  varint(): bigint {
    let value = 0n
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const digit = this.bytes[this.at++]
      if (digit === undefined) throw new CodecError('ends in the middle of a number')
      value |= BigInt(digit & 127) << shift
      if (digit < 128) return BigInt.asUintN(64, value)
    }
    throw new CodecError('has a number that is longer than 64 bits')
  }

  tag(): { number: number; wire: number } {
    const value = Number(this.varint())
    const number = Math.floor(value / 8)
    if (number === 0 || number > 536_870_911) throw new CodecError('has a field without a number')
    return { number, wire: value % 8 }
  }

  raw(): Uint8Array {
    const size = Number(this.varint())
    if (this.at + size > this.bytes.length) throw new CodecError('ends in the middle of a field')
    return this.bytes.subarray(this.at, (this.at += size))
  }

  double(): number {
    if (this.at + 8 > this.bytes.length) throw new CodecError('ends in the middle of a field')
    const { buffer, byteOffset } = this.bytes
    this.at += 8
    return new DataView(buffer, byteOffset + this.at - 8, 8).getFloat64(0, true)
  }

  skip(wire: number): void {
    if (wire === Wire.varint) this.varint()
    else if (wire === Wire.fixed64) this.at += 8
    else if (wire === Wire.bytes) this.raw()
    else if (wire === Wire.fixed32) this.at += 4
    else throw new CodecError('has a field of a kind that does not exist any more')
    if (this.at > this.bytes.length) throw new CodecError('ends in the middle of a field')
  }
}

const textOf = (bytes: Uint8Array): string => {
  try {
    return UTF8.decode(bytes)
  } catch {
    throw new CodecError('is not text in UTF-8')
  }
}
const numberOf = (value: number): number => {
  if (!Number.isFinite(value)) throw new CodecError('is not a number that JSON has')
  return value
}
const wholeOf = (value: bigint): number => {
  const signed = BigInt.asIntN(64, value)
  if (signed > BigInt(Number.MAX_SAFE_INTEGER) || signed < BigInt(Number.MIN_SAFE_INTEGER)) throw new CodecError('is a number with more than 15 digits')
  return Number(signed)
}

/** The parts of a message that comes in several pieces are one: a field that stands there twice counts with its last value, and a message with both. */
function fieldsOf(bytes: Uint8Array, wanted: Record<number, number>, take: (number: number, value: Reader) => void): void {
  const from = new Reader(bytes)
  while (!from.isOver) {
    const { number, wire } = from.tag()
    if (wanted[number] === wire) take(number, from)
    else if (wanted[number] !== undefined) throw new CodecError('has another type than the .proto file says')
    else throw new CodecError(`has the field number ${number}, which is not known here`)
  }
}

function readStruct(bytes: Uint8Array, depth: number): Json {
  if (depth > DEEPEST) throw new CodecError(`goes deeper than ${DEEPEST} steps`)
  const all: Array<[string, unknown]> = []
  fieldsOf(bytes, { 1: Wire.bytes }, (_, from) => {
    let [key, value] = ['', null as unknown]
    fieldsOf(from.raw(), { 1: Wire.bytes, 2: Wire.bytes }, (number, of) => {
      if (number === 1) key = textOf(of.raw())
      else value = readValue(of.raw(), depth + 1)
    })
    all.push([key, value])
  })
  return Object.fromEntries(all)
}

function readValue(bytes: Uint8Array, depth: number): unknown {
  let value: unknown = null
  fieldsOf(bytes, { 1: Wire.varint, 2: Wire.fixed64, 3: Wire.bytes, 4: Wire.varint, 5: Wire.bytes, 6: Wire.bytes }, (number, from) => {
    if (number === 1) from.varint()
    if (number === 1) value = null
    else if (number === 2) value = numberOf(from.double())
    else if (number === 3) value = textOf(from.raw())
    else if (number === 4) value = from.varint() !== 0n
    else if (number === 5) value = readStruct(from.raw(), depth + 1)
    else {
      if (depth > DEEPEST) throw new CodecError(`goes deeper than ${DEEPEST} steps`)
      const items: unknown[] = []
      fieldsOf(from.raw(), { 1: Wire.bytes }, (_, of) => void items.push(readValue(of.raw(), depth + 1)))
      value = items
    }
  })
  return value
}

const WIRE: Record<string, Wire> = { string: Wire.bytes, bytes: Wire.bytes, bool: Wire.varint, int64: Wire.varint, double: Wire.fixed64 }
const wireOf = (slot: Slot): Wire => WIRE[slot.type] ?? Wire.bytes

/** `isRequest`: what REST wants and nobody has sent is left out, so that the route says that it is missing. Else null stands in its place, as in an answer of REST. */
interface Reading { isRequest: boolean; depth: number }

function readOne(slot: Slot, from: Reader, reading: Reading): unknown {
  const { type, shape } = slot
  if (shape) return readMessage(shape, from.raw(), { ...reading, depth: reading.depth + 1 })
  if (type === 'string') return textOf(from.raw())
  if (type === 'bool') return from.varint() !== 0n
  if (type === 'int64') return wholeOf(from.varint())
  if (type === 'double') return numberOf(from.double())
  if (type === 'bytes') return from.raw()
  return type === 'Struct' ? readStruct(from.raw(), reading.depth + 1) : readValue(from.raw(), reading.depth + 1)
}

/** With the place of what is wrong in front of what is wrong. */
function inside<T>(name: string, work: () => T): T {
  try {
    return work()
  } catch (error) {
    if (!(error instanceof CodecError)) throw error
    throw new CodecError(`.${name}${error.message.startsWith('.') ? '' : ' '}${error.message}`)
  }
}

function readMessage(shape: Shape, bytes: Uint8Array, reading: Reading): Json {
  if (reading.depth > DEEPEST) throw new CodecError(`goes deeper than ${DEEPEST} steps`)
  const json: Json = {}
  const from = new Reader(bytes)
  const pieces = new Map<Slot, Uint8Array[]>()
  while (!from.isOver) {
    const { number, wire } = from.tag()
    const slot = shape.byNumber.get(number)
    if (!slot) {
      if (reading.isRequest) throw new CodecError(`has the field number ${number}, which this Runtime does not know. The program was made with a newer .proto file: update the Runtime, or leave the field out`)
      from.skip(wire)
      continue
    }
    inside(slot.name, () => {
      const wanted = wireOf(slot)
      if (slot.isMap) {
        if (wire !== Wire.bytes) throw new CodecError('has another type than the .proto file says')
        let key = ''
        let value: unknown = slot.shape ? readMessage(slot.shape, new Uint8Array(), { ...reading, depth: reading.depth + 1 }) : slot.type === 'string' ? '' : slot.type === 'bool' ? false : slot.type === 'Struct' ? {} : 0
        fieldsOf(from.raw(), { 1: Wire.bytes, 2: wanted }, (part, of) => {
          if (part === 1) key = textOf(of.raw())
          else value = readOne(slot, of, reading)
        })
        const map = (json[slot.name] ??= {}) as Json
        Object.defineProperty(map, key, { value, enumerable: true, configurable: true, writable: true })
      } else if (slot.isList) {
        const list = (json[slot.name] ??= []) as unknown[]
        if (wire === wanted) list.push(readOne(slot, from, reading))
        else if (wire === Wire.bytes) {
          // several numbers in one piece
          const packed = new Reader(from.raw())
          while (!packed.isOver) list.push(readOne(slot, packed, reading))
        } else throw new CodecError('has another type than the .proto file says')
      } else if (wire !== wanted) throw new CodecError('has another type than the .proto file says')
      else if (slot.shape || slot.type === 'Struct') pieces.set(slot, [...(pieces.get(slot) ?? []), from.raw()])
      else json[slot.name] = readOne(slot, from, reading)
    })
  }
  for (const [slot, parts] of pieces) {
    const whole = parts.length === 1 ? parts[0]! : Buffer.concat(parts)
    json[slot.name] = inside(slot.name, () => (slot.shape ? readMessage(slot.shape, whole, { ...reading, depth: reading.depth + 1 }) : readStruct(whole, reading.depth + 1)))
    if (slot.isWrapped) json[slot.name] = (json[slot.name] as { items: unknown[] }).items
  }
  for (const slot of shape.fields) {
    if (json[slot.name] !== undefined) continue
    if (slot.isList && (slot.isNeeded || !reading.isRequest)) json[slot.name] = []
    else if (slot.isMap && slot.isNeeded) json[slot.name] = {}
    else if (slot.isNullable && !reading.isRequest) json[slot.name] = null
    else if (!slot.isOptional) {
      const usual = slot.isList || slot.isMap ? undefined : { string: '', bool: false, int64: 0, double: 0, bytes: new Uint8Array() }[slot.type]
      if (usual !== undefined) json[slot.name] = usual
    }
  }
  return json
}

/** The JSON of a message. Throws `CodecError` with words for whoever sent it. */
export function decode(name: string, bytes: Uint8Array, { isRequest }: { isRequest: boolean }): Json {
  try {
    return readMessage(shapeOf(name), bytes, { isRequest, depth: 0 })
  } catch (error) {
    throw error instanceof CodecError ? new CodecError(`${name}${error.message.startsWith('.') ? '' : ' '}${error.message}.`) : error
  }
}

export const namesOf = (call: string): [request: string, answer: string] => (table as unknown as Table).calls[call]!
/** Each message with its fields, for whoever has to know them all: reflection, and the page of the Console. */
export const MESSAGES: Readonly<Record<string, readonly TableField[]>> = (table as unknown as Table).messages
