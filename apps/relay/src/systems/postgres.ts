/**
 * MCH-12 (#2337): the beginning of a connection to PostgreSQL that the relay signs in to (protocol 3.0 and 3.2). The program is let in
 * without a password: that it may be here was decided before. The relay signs in at the database with the user of its file, and from
 * then on both ends speak to each other and nothing is read here.
 *
 * The program may ask for encryption, and gets it with the relay's own certificate for the name. What the database asks for is what
 * the file says (`encryption`). A password in clear, or as MD5, is never sent over a way that is not encrypted.
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto'
import { type Duplex, PassThrough } from 'node:stream'
import type { Leaf } from './authority.ts'
import { pipeBoth, within } from './http.ts'
import { Reader, write } from './reader.ts'
import { SecuredStream } from './secured.ts'
import { SystemFailed } from './connect.ts'

const SSL_REQUEST = 80_877_103
const GSS_REQUEST = 80_877_104
const CANCEL_REQUEST = 80_877_102
const PROTOCOL_3 = 3
const START_BYTES = 10_000
const MESSAGE_BYTES = 64 * 1024
const START_MS = 30_000
const CANCEL_MS = 5_000
/** SCRAM asks for this many rounds; a server that asks for millions would keep the relay busy. */
const ROUNDS_MAX = 1_000_000

export interface PostgresDeps {
  /** As the program calls it. */
  title: string
  leaf(): Leaf | null
  /** A connection to the database, not encrypted yet. */
  connect(): Promise<Duplex>
  /** The same with TLS, once the database agreed. */
  secure(socket: Duplex): Promise<Duplex>
  encryption: 'verified' | 'any'
  user: string
  password(): string
}

const int32 = (n: number) => {
  const bytes = Buffer.alloc(4)
  bytes.writeInt32BE(n)
  return bytes
}
const text = (value: string) => Buffer.from(`${value}\0`)
export const message = (type: string, ...parts: Uint8Array[]): Buffer => {
  const body = Buffer.concat(parts)
  return Buffer.concat([Buffer.from(type, 'latin1'), int32(body.length + 4), body])
}
/** What a program shows as `FATAL: …`. */
export const refusalMessage = (sentence: string): Buffer => message('E', text('SFATAL'), text('VFATAL'), text('C08006'), text(`M${sentence}`), Buffer.from([0]))

/** What a program says first. */
interface Start {
  version: number
  options: [name: string, value: string][]
}

async function startOf(program: Duplex, deps: PostgresDeps): Promise<{ stream: Duplex; reader: Reader; start: Start } | { cancel: Buffer } | null> {
  let stream = program
  let reader = new Reader(stream)
  const secured = () => {
    const leaf = deps.leaf()
    if (!leaf) return false
    stream = new SecuredStream(reader.release(), leaf, ['postgresql'])
    reader = new Reader(stream)
    return true
  }
  for (let asked = 0; asked < 4; asked++) {
    const first = await reader.peek(1)
    if (!first) return null
    // TLS at once, without asking (`sslnegotiation=direct`)
    if (first[0] === 0x16 && stream === program) {
      if (!secured()) return null
      continue
    }
    const head = await reader.exactly(8)
    if (!head) return null
    const [length, code] = [head.readInt32BE(0), head.readInt32BE(4)]
    if (length < 8 || length > START_BYTES) return null
    const rest = length === 8 ? Buffer.alloc(0) : await reader.exactly(length - 8)
    if (!rest) return null
    if (code === SSL_REQUEST) {
      // what came before the answer was not encrypted, and must not count as if it had been
      if (reader.waiting > 0) return null
      const can = stream === program && deps.leaf() !== null
      await write(stream, can ? 'S' : 'N')
      if (can) secured()
    } else if (code === GSS_REQUEST) await write(stream, 'N')
    else if (code === CANCEL_REQUEST) return { cancel: Buffer.concat([head, rest]) }
    else if (code >> 16 === PROTOCOL_3) {
      const words = rest.toString('utf8').split('\0')
      const options: Start['options'] = []
      for (let i = 0; i + 1 < words.length && words[i] !== ''; i += 2) options.push([words[i]!, words[i + 1]!])
      return { stream, reader, start: { version: code, options } }
    } else return null
  }
  return null
}

export async function servePostgres(program: Duplex, deps: PostgresDeps): Promise<void> {
  const began = await within(startOf(program, deps), START_MS)
  if (!began) return void program.destroy()
  if ('cancel' in began) {
    const database = await deps.connect().catch(() => null)
    if (database) {
      const way = (await secureFirst(database, deps).catch(() => null))?.stream
      // the database hangs up once it did it, and the program waits for that
      if (way) {
        const over = new Promise<void>((resolve) => way.once('end', resolve).once('close', resolve))
        way.resume()
        await write(way, began.cancel).catch(() => undefined)
        await within(over, CANCEL_MS).catch(() => undefined)
      }
      database.destroy()
    }
    return void program.end()
  }
  const { stream, reader, start } = began
  try {
    const way = await within(signIn(start, stream, deps), START_MS)
    await write(stream, message('R', int32(0)))
    await pipeBoth(reader.release(), way.release())
  } catch (err) {
    // the program hears it as an answer of the database
    await write(stream, refusalMessage(err instanceof SystemFailed ? err.message : `${deps.title} does not answer the relay.`)).catch(() => undefined)
    stream.end()
    throw err
  }
}

async function secureFirst(database: Duplex, deps: PostgresDeps): Promise<{ stream: Duplex; isEncrypted: boolean }> {
  const reader = new Reader(database)
  await write(database, Buffer.concat([int32(8), int32(SSL_REQUEST)]))
  const answer = (await reader.exactly(1))?.toString('latin1')
  if (answer !== 'S' && answer !== 'N') throw new SystemFailed('wrong_answer', `${deps.title} does not answer as a PostgreSQL.`)
  if (reader.waiting > 0) throw new SystemFailed('wrong_answer', `${deps.title} does not answer as a PostgreSQL.`)
  reader.release()
  if (answer === 'S') return { stream: await deps.secure(database), isEncrypted: true }
  if (deps.encryption === 'verified') throw new SystemFailed('certificate_unknown', `${deps.title} cannot encrypt the connection, and the relay's file asks for it.`)
  return { stream: database, isEncrypted: false }
}

/** Signs in with the user of the file, for what the program asked for besides the user. */
async function signIn(start: Start, program: Duplex, deps: PostgresDeps): Promise<Reader> {
  const database = await deps.connect()
  try {
    const { stream, isEncrypted } = await secureFirst(database, deps)
    const reader = new Reader(stream)
    // without a database PostgreSQL takes the one that is called as the user: the program's, not the file's
    const asked = start.options.find(([n]) => n === 'user')?.[1] ?? ''
    const options: Start['options'] = [['user', deps.user], ...(start.options.some(([n]) => n === 'database') || asked === '' ? [] : [['database', asked] as [string, string]]), ...start.options.filter(([n]) => n !== 'user')]
    const body = Buffer.concat([int32(start.version), ...options.flatMap(([n, v]) => [text(n), text(v)]), Buffer.from([0])])
    await write(stream, Buffer.concat([int32(body.length + 4), body]))
    let scram: Scram | null = null
    const password = () => {
      try {
        return deps.password()
      } catch {
        throw new SystemFailed('credential_refused', `The relay could not read what it signs in to ${deps.title} with.`)
      }
    }
    const needsEncryption = () => {
      if (!isEncrypted) throw new SystemFailed('certificate_unknown', `${deps.title} asks for the password over a connection that is not encrypted.`)
    }
    for (;;) {
      const head = await reader.exactly(5)
      const length = head?.readInt32BE(1) ?? 0
      if (!head || length < 4 || length > MESSAGE_BYTES) throw new SystemFailed('wrong_answer', `${deps.title} does not answer as a PostgreSQL.`)
      const content = (await reader.exactly(length - 4)) ?? Buffer.alloc(0)
      const type = String.fromCharCode(head[0]!)
      if (type === 'v') {
        await write(program, Buffer.concat([head, content]))
        continue
      }
      if (type === 'E') throw refusedBy(content, deps.title)
      if (type !== 'R' || content.length < 4) throw new SystemFailed('wrong_answer', `${deps.title} does not answer as a PostgreSQL.`)
      const kind = content.readInt32BE(0)
      if (kind === 0) {
        if (scram && !scram.isVerified) throw new SystemFailed('wrong_answer', 'The database could not prove that it knows the user.')
        return reader
      }
      if (kind === 3) {
        needsEncryption()
        await write(stream, message('p', text(password())))
      } else if (kind === 5) {
        needsEncryption()
        const md5 = (value: string | Buffer) => createHash('md5').update(value).digest('hex')
        await write(stream, message('p', text(`md5${md5(Buffer.concat([Buffer.from(md5(`${password()}${deps.user}`)), content.subarray(4, 8)]))}`)))
      } else if (kind === 10 && content.toString('latin1', 4).split('\0').includes('SCRAM-SHA-256')) {
        scram = new Scram(password())
        const first = Buffer.from(scram.first)
        await write(stream, message('p', text('SCRAM-SHA-256'), int32(first.length), first))
      } else if (kind === 11 && scram) await write(stream, message('p', Buffer.from(scram.final(content.toString('utf8', 4)))))
      else if (kind === 12 && scram) scram.verify(content.toString('utf8', 4))
      else throw new SystemFailed('credential_refused', `${deps.title} asks to sign in in a way that the relay does not know.`)
    }
  } catch (err) {
    database.destroy()
    throw err
  }
}

/** What says nothing of the user: that they may not open this database, that there is no such one, or that it is full. */
class NotThisDatabase extends SystemFailed {}

/** Throws a `SystemFailed` unless the relay's user is let in. Which databases it may open is not looked at. */
export async function checkSignIn(deps: PostgresDeps): Promise<void> {
  try {
    const reader = await signIn({ version: PROTOCOL_3 << 16, options: [['user', deps.user], ['database', 'postgres']] }, new PassThrough().resume(), deps)
    reader.release().destroy()
  } catch (err) {
    if (!(err instanceof NotThisDatabase)) throw err
  }
}

/** Why the database refused, without the name of the relay's user in it. */
function refusedBy(content: Buffer, title: string): SystemFailed {
  const fields = new Map(content.toString('utf8').split('\0').filter(Boolean).map((f) => [f[0]!, f.slice(1)]))
  const code = fields.get('C') ?? ''
  // before it asks for a password: its rules (pg_hba.conf) name the databases that a user may open, and this is none of them
  if (code === '28000') return new NotThisDatabase('credential_refused', `${title} does not let the user of the relay's file into this database.`)
  if (code.startsWith('28')) return new SystemFailed('credential_refused', `${title} refused the user of the relay's file.`)
  // such as a database that is not there, or too many connections: PostgreSQL's own sentence names what the program asked for
  return new NotThisDatabase('wrong_answer', `${title}: ${code === '42501' ? 'the user of the relay\'s file may not open this database' : (fields.get('M') ?? 'refused the connection')}`)
}

/** SCRAM-SHA-256 (RFC 5802, RFC 7677), without channel binding. */
export class Scram {
  private readonly bare: string
  private wanted: Buffer | null = null
  readonly first: string
  isVerified = false

  constructor(
    private readonly password: string,
    private readonly nonce = randomBytes(18).toString('base64'),
  ) {
    this.bare = `n=,r=${this.nonce}`
    this.first = `n,,${this.bare}`
  }

  final(challenge: string): string {
    const fields = new Map(challenge.split(',').map((f) => [f.slice(0, 1), f.slice(2)]))
    const [nonce, salt, rounds] = [fields.get('r') ?? '', fields.get('s') ?? '', Number(fields.get('i'))]
    if (!nonce.startsWith(this.nonce) || nonce === this.nonce || salt === '' || !Number.isInteger(rounds) || rounds < 1 || rounds > ROUNDS_MAX) throw new SystemFailed('wrong_answer', 'The database does not sign in as the protocol says.')
    const hmac = (key: Buffer, value: string) => createHmac('sha256', key).update(value).digest()
    const salted = pbkdf2Sync(this.password.normalize('NFKC'), Buffer.from(salt, 'base64'), rounds, 32, 'sha256')
    const clientKey = hmac(salted, 'Client Key')
    const without = `c=biws,r=${nonce}`
    const over = `${this.bare},${challenge},${without}`
    const signature = hmac(createHash('sha256').update(clientKey).digest(), over)
    this.wanted = hmac(hmac(salted, 'Server Key'), over)
    return `${without},p=${Buffer.from(clientKey.map((byte, i) => byte ^ signature[i]!)).toString('base64')}`
  }

  /** The database knows the password too: else something else answered in its place. */
  verify(told: string): void {
    const given = Buffer.from(/^v=([A-Za-z0-9+/=]+)/.exec(told)?.[1] ?? '', 'base64')
    if (!this.wanted || given.length !== this.wanted.length || !timingSafeEqual(given, this.wanted)) throw new SystemFailed('wrong_answer', 'The database could not prove that it knows the user.')
    this.isVerified = true
  }
}
