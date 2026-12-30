/**
 * A made-up SingleStore on the line of the database itself, which is the one of MySQL: https://dev.mysql.com/doc/dev/mysql-server/latest/PAGE_PROTOCOL.html,
 * with a sign-in by "mysql_native_password", questions as a text, and prepared ones. Its language: `singlestore-sql.ts`.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { type AddressInfo, createServer, type Socket } from 'node:net'
import { type Answer, type Databases, Statement } from './singlestore-sql.ts'
import { Day, Exactly, Json, Refused, Vector } from './singlestore-values.ts'

type Given = string | number | Uint8Array | null
type Fault = number | 'cut' | 'silent'

export interface SingleStoreFake {
  /** For `mysql2`, with the account in it. */
  url: string
  port: number
  /** Every text that it was asked. */
  questions: string[]
  /** For the next questions: they are refused with this number, the line breaks, or no answer comes. */
  fail(how: Fault, times?: number): void
  /** Every connection ends, and the next ones are refused, until it is `true` again. */
  answers(does: boolean): void
  close(): Promise<void>
}

// what it can: long passwords and flags, a database with the sign-in, the protocol 4.1, transactions, and this way to sign in
const CAN = 0x1 | 0x4 | 0x8 | 0x200 | 0x2000 | 0x8000 | 0x80000
const WAY = 'mysql_native_password'
const [DOUBLE, NULL, JSON_TEXT, TEXT] = [5, 6, 245, 253]
/** Only numbers and texts are sent as they are. Everything longer is a text with its length before it. */
const sha1 = (...parts: Uint8Array[]): Buffer => parts.reduce((hash, part) => hash.update(part), createHash('sha1')).digest()
const whole = (value: number, size: number): Buffer => {
  const bytes = Buffer.alloc(size)
  bytes.writeUIntLE(value, 0, size)
  return bytes
}
const long = (size: number): Buffer => (size < 251 ? whole(size, 1) : size < 65_536 ? Buffer.concat([whole(0xfc, 1), whole(size, 2)]) : size < 16_777_216 ? Buffer.concat([whole(0xfd, 1), whole(size, 3)]) : Buffer.concat([whole(0xfe, 1), whole(size, 6), whole(0, 2)]))
const words = (value: string | Uint8Array): Buffer => { const bytes = Buffer.from(value as string); return Buffer.concat([long(bytes.length), bytes]) }
const ended = (text: string): Buffer => Buffer.from(`${text}\0`)

const OK = Buffer.from([0, 0, 0, 2, 0, 0, 0])
const END = Buffer.from([0xfe, 0, 0, 2, 0])
const STATES: Readonly<Record<number, string>> = { 1045: '28000', 1044: '42000', 1049: '42000', 1054: '42S22', 1062: '23000', 1064: '42000', 1146: '42S02' }
const refusal = (number: number, message: string): Buffer => Buffer.concat([whole(0xff, 1), whole(number, 2), Buffer.from(`#${STATES[number] ?? 'HY000'}${message}`)])
const column = (name: string, type: number): Buffer => Buffer.concat([words('def'), words(''), words(''), words(''), words(name), words(name), whole(0x0c, 1), whole(type === JSON_TEXT || type === TEXT ? 45 : 63, 2), whole(0xffffff, 4), whole(type, 1), whole(0, 2), whole(31, 1), whole(0, 2)])

/** What the column of an answer is: a number, JSON, or a text. */
function kindOf(rows: readonly unknown[][], at: number): number {
  const value = rows.find((row) => row[at] !== null && row[at] !== undefined)?.[at]
  return typeof value === 'number' ? DOUBLE : value instanceof Json ? JSON_TEXT : TEXT
}
function said(value: unknown): string | Uint8Array {
  if (value instanceof Vector) return new Uint8Array(Float32Array.from(value.numbers).buffer)
  return value instanceof Json || value instanceof Day || value instanceof Exactly ? value.text : String(value)
}
function cells(row: readonly unknown[], types: readonly number[], isPrepared: boolean): Buffer {
  const isEmpty = (value: unknown): boolean => value === null || value === undefined
  if (!isPrepared) return Buffer.concat(row.map((value) => (isEmpty(value) ? whole(0xfb, 1) : words(said(value)))))
  // the ones without a value stand as signs before the others
  const empty = Buffer.alloc(Math.floor((row.length + 9) / 8))
  for (const [at, value] of row.entries()) if (isEmpty(value)) empty[(at + 2) >> 3]! |= 1 << ((at + 2) & 7)
  return Buffer.concat([whole(0, 1), empty, ...row.flatMap((value, at) => (isEmpty(value) ? [] : types[at] === DOUBLE ? [Buffer.from(Float64Array.of(value as number).buffer)] : [words(said(value))]))])
}

/** `user` and `password`: the one account that it knows. `version`: an empty one is of a MySQL. */
export async function startSingleStore({ port = 0, user = 'reader', password = 'made-up-word', version = '10.10.0' }: { port?: number; user?: string; password?: string; version?: string } = {}): Promise<SingleStoreFake> {
  const databases: Databases = new Map([['handbooks', new Map()]])
  const questions: string[] = []
  const faults: Fault[] = []
  const sockets = new Set<Socket>()
  let isThere = true

  const server = createServer((socket) => {
    if (!isThere) return void socket.destroy()
    sockets.add(socket)
    const session = { database: null as string | null }
    const prepared = new Map<number, { text: string; types: number[]; count: number }>()
    const salt = Buffer.from(randomBytes(20).map((one) => (one % 93) + 33))
    let isIn = false
    let waiting: Buffer = Buffer.alloc(0)
    /** Several messages as one answer. The number of each goes on from the one that was asked. */
    const send = (after: number, ...all: Buffer[]): void => void socket.write(Buffer.concat(all.flatMap((message, at) => [whole(message.length, 3), whole((after + 1 + at) & 0xff, 1), message])))
    const answered = (after: number, answer: Answer, isPrepared: boolean): void => {
      if (answer === null) return send(after, OK)
      const types = answer.names.map((_, at) => kindOf(answer.rows, at))
      send(after, long(answer.names.length), ...answer.names.map((name, at) => column(name, types[at]!)), END, ...answer.rows.map((row) => cells(row, types, isPrepared)), END)
    }

    function signIn(message: Buffer): Buffer {
      const flags = message.readUInt32LE(0)
      const end = message.indexOf(0, 32)
      const size = message[end + 1]!
      const proof = message.subarray(end + 2, end + 2 + size)
      const from = end + 2 + size
      const wanted = (flags & 0x8) === 0 ? null : message.toString('utf8', from, message.indexOf(0, from))
      const hash = sha1(Buffer.from(password))
      const right = sha1(salt, sha1(hash)).map((one, at) => one ^ hash[at]!)
      if (message.toString('utf8', 32, end) !== user || proof.length !== 20 || !timingSafeEqual(proof, right)) return refusal(1045, 'Access denied')
      if (wanted && !databases.has(wanted)) return refusal(1049, 'Unknown database')
      session.database = wanted || null
      isIn = true
      return OK
    }
    function ask(text: string, given: Given[]): Answer {
      questions.push(text)
      const fault = faults[0]
      if (typeof fault === 'number') throw new Refused(faults.shift() as number, 'ordered')
      return new Statement(text, given, databases, session, version).run()
    }
    /** The values of a prepared question: which of them are nothing, their kinds, and then each. */
    function valuesOf(message: Buffer, about: { types: number[]; count: number }): Given[] {
      let at = 10
      const empty = message.subarray(at, (at += Math.floor((about.count + 7) / 8)))
      // the kinds come only with the first of several calls
      if (message[at++] === 1) about.types = Array.from({ length: about.count }, () => message[(at += 2) - 2]!)
      return about.types.map((type, n) => {
        if (type === NULL || (empty[n >> 3]! >> (n & 7)) & 1) return null
        if (type === DOUBLE) return message.readDoubleLE((at += 8) - 8)
        const first = message[at++]!
        const size = first < 251 ? first : first === 0xfc ? message.readUInt16LE((at += 2) - 2) : message.readUIntLE((at += 3) - 3, 3)
        return Uint8Array.from(message.subarray(at, (at += size)))
      })
    }

    function take(message: Buffer, after: number): void {
      if (!isIn) {
        const answer = signIn(message)
        send(after, answer)
        if (!isIn) socket.end()
        return
      }
      const [kind, text] = [message[0], message.toString('utf8', 1)]
      if (kind === 1) return void socket.end()
      if (kind === 0x0e || kind === 0x1f) return send(after, OK)
      if (kind === 0x19) return void prepared.delete(message.readUInt32LE(1))
      if (faults[0] === 'cut' || faults[0] === 'silent') return void (faults.shift() === 'cut' && socket.destroy())
      try {
        if (kind === 2) answered(after, ask(`use \`${text.replaceAll('`', '``')}\``, []), false)
        else if (kind === 3) answered(after, ask(text, []), false)
        else if (kind === 0x16) {
          const count = (text.replaceAll(/'(?:[^'\\]|\\.|'')*'|`(?:[^`]|``)*`/gs, '').match(/\?/g) ?? []).length
          const id = prepared.size + 1
          prepared.set(id, { text, types: [], count })
          send(after, Buffer.concat([whole(0, 1), whole(id, 4), whole(0, 2), whole(count, 2), whole(0, 3)]), ...(count === 0 ? [] : [...Array.from({ length: count }, () => column('?', TEXT)), END]))
        } else if (kind === 0x17) {
          const about = prepared.get(message.readUInt32LE(1))!
          answered(after, ask(about.text, valuesOf(message, about)), true)
        } else throw new Refused(1047, 'Unknown command')
      } catch (error) {
        if (!(error instanceof Refused)) console.error('made-up SingleStore:', error)
        const { number, message: why } = error instanceof Refused ? error : { number: 1105, message: 'unknown error' }
        send(after, refusal(number, why))
      }
    }

    socket.on('close', () => sockets.delete(socket)).on('error', () => socket.destroy())
    socket.on('data', (piece: Buffer) => {
      waiting = Buffer.concat([waiting, piece])
      while (waiting.length >= 4 && waiting.length >= 4 + waiting.readUIntLE(0, 3)) {
        const size = 4 + waiting.readUIntLE(0, 3)
        const message = waiting.subarray(0, size)
        waiting = waiting.subarray(size)
        take(message.subarray(4), message[3]!)
      }
    })
    send(-1, Buffer.concat([whole(10, 1), ended('5.7.32'), whole(1, 4), salt.subarray(0, 8), whole(0, 1), whole(CAN & 0xffff, 2), whole(45, 1), whole(2, 2), whole(CAN >>> 16, 2), whole(21, 1), Buffer.alloc(10), salt.subarray(8), whole(0, 1), ended(WAY)]))
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  const at = (server.address() as AddressInfo).port
  const cut = (): void => { for (const socket of sockets) socket.destroy() }
  return {
    url: `mysql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@127.0.0.1:${at}/`, port: at, questions,
    fail: (how, times = 1) => void faults.push(...new Array<Fault>(times).fill(how)),
    answers(does) {
      isThere = does
      if (!does) cut()
    },
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      cut()
      await closed
    },
  }
}
