/** The messages of the gRPC interface: what we write, the library of others reads, and the other way round. */
import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import protobuf from 'protobufjs'
import { CodecError, decode, encode, MESSAGES } from '../codec.ts'

const PROTO = resolve(import.meta.dir, '../../../../../sdks/proto')
const root = new protobuf.Root()
root.resolvePath = (_, target) => (target.startsWith('google/') ? target : resolve(PROTO, target))
root.loadSync('nexgile/runtime/v1/runtime.proto', { keepCase: true })
const others = (name: string): protobuf.Type => root.lookupType(`nexgile.runtime.v1.${name}`)

/** The same numbers at each run. */
function dice(seed: number): (below: number) => number {
  let state = seed
  return (below) => {
    state = (state * 48_271) % 2_147_483_647
    return state % below
  }
}
const TEXTS = ['', 'a', 'Grüße an Zoë', '«الفاتورة»', '👩‍🔧 ok', 'x'.repeat(300), 'line\nbreak\t"quoted"', '\u0000 zero']
const free = (roll: (below: number) => number, depth: number): unknown => {
  const kind = roll(depth > 3 ? 4 : 6)
  if (kind === 0) return null
  if (kind === 1) return [0, -1.5, 1e21, 12_345, 0.1][roll(5)]
  if (kind === 2) return TEXTS[roll(TEXTS.length)]
  if (kind === 3) return roll(2) === 0
  if (kind === 4) return Array.from({ length: roll(4) }, () => free(roll, depth + 1))
  return Object.fromEntries(Array.from({ length: roll(4) }, (_, n) => [`${n}_${TEXTS[roll(4)]}`, free(roll, depth + 1)]))
}
/** JSON as the route gives it: what may be left out is there in every second one. */
function madeUp(message: string, roll: (below: number) => number, depth = 0): Record<string, unknown> {
  const one = (type: string): unknown => {
    if (type.startsWith('.')) return madeUp(type.slice(1), roll, depth + 1)
    if (type === 'string') return TEXTS[roll(TEXTS.length)]
    if (type === 'bool') return roll(2) === 0
    if (type === 'int64') return [0, 1, -1, 127, 128, 300, 2_147_483_648, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER][roll(9)]
    if (type === 'double') return [0, 0.5, -3.25, 1e300][roll(4)]
    if (type === 'bytes') return Buffer.from(TEXTS[roll(TEXTS.length)]!)
    return type === 'Struct' ? { a: free(roll, 0), [TEXTS[roll(4)]!]: free(roll, 0) } : free(roll, 0)
  }
  const json: Record<string, unknown> = {}
  for (const [, name, type, flags] of MESSAGES[message]!) {
    // a plain value of ours that was left out counts as nothing, and cannot be told from it
    const isNeeded = flags.includes('r') || flags === ''
    if ((!isNeeded || flags.includes('n')) && roll(2) === 0) {
      if (flags.includes('n')) json[name] = null
      continue
    }
    if (flags.includes('w')) json[name] = Array.from({ length: roll(3) }, () => one(MESSAGES[type.slice(1)]![0]![2]))
    // what is not needed and empty is as good as left out
    else if (flags.includes('l')) json[name] = Array.from({ length: roll(3) + (isNeeded ? 0 : 1) }, () => one(type))
    else if (flags.includes('m')) json[name] = Object.fromEntries(Array.from({ length: roll(3) + (isNeeded ? 0 : 1) }, (_, n) => [`k${n}${TEXTS[roll(3)]}`, one(type)]))
    else json[name] = one(type)
  }
  return json
}
/** In an answer, a list that is not there is empty. */
function asRead(message: string, json: Record<string, unknown>): Record<string, unknown> {
  const read = structuredClone(json)
  for (const [, name, type, flags] of MESSAGES[message]!) {
    if (flags.includes('l') && read[name] === undefined) read[name] = []
    const inner = type.startsWith('.') && !flags.includes('w') ? type.slice(1) : null
    if (!inner || read[name] === undefined || read[name] === null) continue
    if (flags.includes('l')) read[name] = (read[name] as Array<Record<string, unknown>>).map((one) => asRead(inner, one))
    else if (flags.includes('m')) read[name] = Object.fromEntries(Object.entries(read[name] as Record<string, Record<string, unknown>>).map(([key, one]) => [key, asRead(inner, one)]))
    else read[name] = asRead(inner, read[name] as Record<string, unknown>)
  }
  for (const [, name, type, flags] of MESSAGES[message]!) if (flags.includes('w') && read[name] && MESSAGES[type.slice(1)]![0]![2].startsWith('.')) read[name] = (read[name] as Array<Record<string, unknown>>).map((one) => asRead(MESSAGES[type.slice(1)]![0]![2].slice(1), one))
  return read
}

test('every message comes back as it was, and the library of others reads and writes the same', () => {
  const roll = dice(2210)
  const tops = Object.keys(MESSAGES)
  expect(tops.length).toBeGreaterThan(100)
  for (const name of tops) {
    const type = others(name)
    for (let round = 0; round < 12; round++) {
      const json = madeUp(name, roll)
      const ours = encode(name, json)
      const read = asRead(name, json)
      expect(decode(name, ours, { isRequest: false }), name).toEqual(read)
      // theirs: read, checked and written again
      const theirs = type.decode(ours)
      expect(type.verify(theirs), name).toBeNull()
      expect(decode(name, type.encode(theirs).finish(), { isRequest: false }), `${name}, written by another library`).toEqual(read)
    }
  }
})

test('the field numbers and types of the file are those of the table', () => {
  for (const [name, fields] of Object.entries(MESSAGES)) {
    const theirs = others(name)
    expect(Object.values(theirs.fields).map(({ id }) => id).sort((a, b) => a - b), name).toEqual(fields.map(([number]) => number))
  }
})

describe('what a program sends', () => {
  const start = (json: Record<string, unknown>) => decode('StartRequest', others('StartRequest').encode(others('StartRequest').fromObject(json)).finish(), { isRequest: true })

  test('what it leaves out is not there, so that the route says what is missing', () => {
    expect(start({ area: 'finance' })).toEqual({ area: 'finance', workflow: '' })
    expect(start({ area: 'finance', workflow: 'refund', input: { fields: {} }, webhook: { address: 'https://erp.example.test' }, in_my_name: false })).toEqual({ area: 'finance', workflow: 'refund', input: {}, webhook: { address: 'https://erp.example.test' }, inMyName: false })
  })

  const refused = (bytes: Uint8Array, name = 'StartRequest'): string => {
    try {
      decode(name, bytes, { isRequest: true })
    } catch (error) {
      if (error instanceof CodecError) return error.message
      throw error
    }
    return 'taken'
  }
  const raw = (write: (out: protobuf.Writer) => protobuf.Writer): Uint8Array => write(protobuf.Writer.create()).finish()

  test('a field of a newer client is refused with its place and its number', () => {
    expect(refused(raw((out) => out.uint32(8 * 99 + 0).uint32(1)))).toBe('StartRequest has the field number 99, which this Runtime does not know. The program was made with a newer .proto file: update the Runtime, or leave the field out.')
    expect(refused(raw((out) => out.uint32(8 * 8 + 2).fork().uint32(8 * 77 + 2).string('x').ldelim()))).toStartWith('StartRequest.webhook has the field number 77, which this Runtime does not know.')
    // in an answer it is left out: a program goes on when the Runtime is newer
    expect(decode('Strings', raw((out) => out.uint32(8 * 99 + 2).string('x').uint32(8 + 2).string('a')), { isRequest: false })).toEqual({ items: ['a'] })
  })

  test('broken bytes are refused with words, and nothing else happens', () => {
    expect(refused(Buffer.from([0x0a, 0x7f]))).toBe('StartRequest.area ends in the middle of a field.')
    expect(refused(Buffer.from([0x0a, 0x02, 0xc3, 0x28]))).toBe('StartRequest.area is not text in UTF-8.')
    expect(refused(Buffer.from([0x08, 0x01]))).toBe('StartRequest.area has another type than the .proto file says.')
    expect(refused(Buffer.from([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01]))).toBe('StartRequest has a number that is longer than 64 bits.')
    expect(refused(raw((out) => out.uint32(8 * 9 + 2).fork().uint32(8 + 0).int64(protobuf.util.LongBits.from(2 ** 60).toNumber()).ldelim()))).toBe('StartRequest.tryAgain.times is a number with more than 15 digits.')
    let deep: unknown = 1
    for (let step = 0; step < 200; step++) deep = [deep]
    expect(refused(encode('StartRequest', { area: 'finance', input: { deep } }))).toBe('StartRequest.input goes deeper than 100 steps.')
    const nan = encode('StartRequest', { input: { n: Number.NaN } })
    expect(refused(nan)).toBe('StartRequest.input is not a number that JSON has.')
    for (let length = 0; length < 60; length++) refused(crypto.getRandomValues(new Uint8Array(length)))
  })

  test('a message in two pieces is one, and of a value that comes twice the last one counts', () => {
    const twice = Buffer.concat([encode('StartRequest', { area: 'a', webhook: { address: 'x' } }), encode('StartRequest', { area: 'finance', webhook: { events: ['run.done'] } })])
    expect(decode('StartRequest', twice, { isRequest: true })).toEqual({ area: 'finance', workflow: '', webhook: { address: 'x', events: ['run.done'] } })
  })

  test('a name that means something to the program is a name like any other', () => {
    const input = JSON.parse('{"__proto__":{"isAdmin":true},"constructor":1}') as Record<string, unknown>
    const read = decode('StartRequest', encode('StartRequest', { area: 'finance', input }), { isRequest: true })
    expect(JSON.stringify(read.input)).toBe('{"__proto__":{"isAdmin":true},"constructor":1}')
    expect(({} as { isAdmin?: true }).isAdmin).toBeUndefined()
  })
})
