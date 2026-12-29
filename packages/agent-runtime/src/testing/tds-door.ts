/**
 * A SQL Server that takes tokens of Microsoft Entra and proofs of Kerberos: a door before a real one that has neither. It looks at the token or the
 * proof, signs in at the real one with the account that belongs to it, and passes on what both say. It is as strict as Azure SQL:
 * - a token only on an encrypted connection, for its own audience, and only while it holds: https://learn.microsoft.com/azure/azure-sql/database/authentication-aad-overview
 * - LOGIN7, the option FEDAUTHREQUIRED, the feature FEDAUTH and its answer, SSPI: https://learn.microsoft.com/openspecs/windows_protocols/ms-tds/
 *
 * Azure looks at a token when somebody signs in, and lets a connection go on for a while. The door ends it with the token. (Read on 28 December 2026)
 */
import { connect, createServer, type Socket } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'
import Login7Payload from 'tedious/lib/login7-payload.js'
import PreloginPayload from 'tedious/lib/prelogin-payload.js'
import type { MadeUpAzure } from './azure-identity.ts'

export interface TdsDoorOptions {
  server: { host: string; port: number }
  /** PEM, for the name under which it is asked. */
  certificate: { cert: string; key: string }
  /** Its token has to have a role on the resource. */
  azure?: MadeUpAzure
  /** Looks at a proof as the server does: whose it is, and the proof of the server. */
  kerberos?: (proof: Buffer) => Promise<{ who: string; answer: Buffer } | null>
}
export interface TdsDoor {
  port: number
  /** The accounts of the real server, by the client id of an identity or by the name of a Windows account. */
  accounts: Map<string, { user: string; password: string }>
  /** Who came in, the oldest first. */
  cameIn: string[]
  /** What the next ones hear before anybody looks at them: the number and the words of an error. */
  refuses: Array<{ number: number; message: string }>
  /** Every byte that came in the open. */
  heard(): string
  close(): Promise<void>
}

const [ANSWER, LOGIN7, PRELOGIN] = [0x04, 0x10, 0x12]
const LAST = 1
/** The proof of the server, and "your token is taken". */
const [SSPI, FEATUREEXTACK, ERROR, DONE] = [0xed, 0xae, 0xaa, 0xfd]
const FEDAUTH = 0x02
const NOT_LET_IN = 18456

export async function openTdsDoor({ server, certificate, azure, kerberos }: TdsDoorOptions): Promise<TdsDoor> {
  const sockets = new Set<Socket>()
  const inTheOpen: Buffer[] = []
  /** The two ends go together. */
  const pair = (near: Socket, far: Socket) => {
    for (const one of [near, far]) {
      sockets.add(one)
      one.on('error', () => { near.destroy(); far.destroy() })
      one.on('close', () => { sockets.delete(one); near.destroy(); far.destroy() })
    }
  }

  // what is inside the encryption. The front below takes it out of the packets that carry it, or not
  const inside = createTlsServer({ ...certificate, maxVersion: 'TLSv1.2' }, (near) => void serve(near).catch(() => near.destroy()))
  await new Promise<void>((resolve) => inside.listen(0, '127.0.0.1', resolve))

  const front = createServer((near) => {
    const far = connect({ host: '127.0.0.1', port: (inside.address() as { port: number }).port, noDelay: true })
    pair(near, far)
    /** The first packets, and those that carry the beginning of the encryption, stand in packets of TDS. After that the encryption is around everything. */
    let isWrapped = true
    let isGreeted = false
    let rest: Buffer = Buffer.alloc(0)
    near.on('data', (data: Buffer) => {
      rest = Buffer.concat([rest, data])
      while (isWrapped && rest.length >= 8) {
        if (rest[0] !== PRELOGIN) { isWrapped = false; break }
        const length = rest.readUInt16BE(2)
        if (rest.length < length) return
        const body = Buffer.from(rest.subarray(8, length))
        rest = rest.subarray(length)
        if (isGreeted) { far.write(body); continue }
        isGreeted = true
        inTheOpen.push(body)
        // 3: it has to encrypt
        if (optionIn(body, 1)?.[0] === 2) return void near.end(packets(ANSWER, refusal(20, 'Encryption not supported on the client.')))
        near.write(packets(ANSWER, prelogin([[0, [16, 0, 0x10, 0, 0, 0]], [1, [3]], [2, [0]], [3, []], [4, [0]], ...(optionIn(body, 6) ? [[6, [1]] as [number, number[]]] : [])])))
      }
      if (isWrapped || rest.length === 0) return
      far.write(rest)
      rest = Buffer.alloc(0)
    })
    far.on('data', (data: Buffer) => near.write(isWrapped ? packets(PRELOGIN, data) : data))
  })
  await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', resolve))

  async function serve(near: Socket): Promise<void> {
    const login = partsOf(await messageFrom(near, LOGIN7))
    const no = (number: number, message: string) => void near.end(packets(ANSWER, refusal(number, message)))
    const fault = door.refuses.shift()
    if (fault) return no(fault.number, fault.message)
    let who: string | null = null
    let more = Buffer.alloc(0)
    let holds = () => true
    if (login.token !== null && azure) {
      const token = login.token
      holds = () => azure.refuses(`Bearer ${token}`, false) === null
      if (holds()) who = (JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as { appid: string }).appid
      more = Buffer.from([FEATUREEXTACK, FEDAUTH, 0, 0, 0, 0, 0xff])
    } else if (login.proof !== null && kerberos) {
      const said = await kerberos(login.proof)
      if (said) {
        who = said.who
        const head = Buffer.from([SSPI, 0, 0])
        head.writeUInt16LE(said.answer.length, 1)
        more = Buffer.concat([head, said.answer])
      }
    }
    if (who === null) return no(NOT_LET_IN, "Login failed for user '<token-identified principal>'.")
    const account = door.accounts.get(who)
    if (!account) return no(NOT_LET_IN, "Login failed for user '<token-identified principal>'.")

    const far = connect({ host: server.host, port: server.port, noDelay: true })
    pair(near, far)
    await new Promise<void>((resolve) => far.once('connect', resolve))
    // 2: this side cannot encrypt. The two are on one machine
    far.write(packets(PRELOGIN, new PreloginPayload({ encrypt: false, version: { major: 16, minor: 0, build: 0, subbuild: 0 } }).data))
    await messageFrom(far, ANSWER)
    const own = new Login7Payload({ tdsVersion: 0x74000004, packetSize: login.packetSize, clientProgVer: 0, clientPid: process.pid, connectionId: 0, clientTimeZone: 0, clientLcid: 0x409 })
    Object.assign(own, { userName: account.user, password: account.password, database: login.database, hostname: 'door', serverName: 'door', appName: login.appName, libraryName: 'door', language: '', clientId: Buffer.alloc(6), initDbFatal: true })
    far.write(packets(LOGIN7, own.toBuffer()))
    near.write(packets(ANSWER, Buffer.concat([more, await messageFrom(far, ANSWER)])))
    door.cameIn.push(who)
    near.on('data', (data: Buffer) => { if (holds()) far.write(data); else near.destroy() })
    far.on('data', (data: Buffer) => near.write(data))
    near.resume()
    far.resume()
  }

  const door: TdsDoor = {
    port: (front.address() as { port: number }).port,
    accounts: new Map(),
    cameIn: [],
    refuses: [],
    heard: () => { const all = Buffer.concat(inTheOpen); return `${all.toString('latin1')}\n${all.toString('utf16le')}` },
    async close() {
      for (const one of sockets) one.destroy()
      for (const one of [front, inside]) await new Promise((resolve) => one.close(resolve))
    },
  }
  return door
}

/** A message in packets of 4 KB, the usual size. The last one says that it is the last. */
function packets(type: number, body: Uint8Array): Buffer {
  const all: Uint8Array[] = []
  for (let at = 0; at === 0 || at < body.length; at += 4088) {
    const part = body.subarray(at, at + 4088)
    const head = Buffer.from([type, at + 4088 >= body.length ? LAST : 0, 0, 0, 0, 0, all.length % 256, 0])
    head.writeUInt16BE(part.length + 8, 2)
    all.push(head, part)
  }
  return Buffer.concat(all)
}

/** The next whole message. What came after it stays in the socket. */
function messageFrom(socket: Socket, type: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let rest: Buffer = Buffer.alloc(0)
    const bodies: Buffer[] = []
    const end = () => { socket.off('data', hear); socket.off('close', gone); socket.pause() }
    const gone = () => { end(); reject(new Error('the connection is gone')) }
    const hear = (data: Buffer) => {
      rest = Buffer.concat([rest, data])
      while (rest.length >= 8 && rest.length >= rest.readUInt16BE(2)) {
        const length = rest.readUInt16BE(2)
        if (rest[0] !== type) { end(); return reject(new Error(`a packet of the kind ${rest[0]}, and not ${type}`)) }
        bodies.push(Buffer.from(rest.subarray(8, length)))
        const isLast = (rest[1]! & LAST) === LAST
        rest = rest.subarray(length)
        if (!isLast) continue
        end()
        if (rest.length > 0) socket.unshift(rest)
        return resolve(Buffer.concat(bodies))
      }
    }
    socket.on('data', hear)
    socket.on('close', gone)
    socket.resume()
  })
}

/** Each option has its number, and where its bytes are. 0xff ends the list. */
function prelogin(options: Array<[number, number[]]>): Buffer {
  const heads = Buffer.alloc(options.length * 5 + 1, 0xff)
  let at = heads.length
  options.forEach(([option, bytes], index) => {
    heads.writeUInt8(option, index * 5)
    heads.writeUInt16BE(at, index * 5 + 1)
    heads.writeUInt16BE(bytes.length, index * 5 + 3)
    at += bytes.length
  })
  return Buffer.concat([heads, Buffer.from(options.flatMap(([, bytes]) => bytes))])
}
function optionIn(body: Buffer, wanted: number): Buffer | null {
  for (let at = 0; body[at] !== 0xff && at + 5 <= body.length; at += 5) {
    if (body[at] === wanted) return body.subarray(body.readUInt16BE(at + 1), body.readUInt16BE(at + 1) + body.readUInt16BE(at + 3))
  }
  return null
}

/** What stands in the message of a sign-in, by the places that its head names. */
function partsOf(login: Buffer): { appName: string; database: string; packetSize: number; proof: Buffer | null; token: string | null } {
  const text = (place: number) => login.subarray(login.readUInt16LE(place), login.readUInt16LE(place) + 2 * login.readUInt16LE(place + 2)).toString('utf16le')
  const [short, long] = [login.readUInt16LE(80), login.readUInt32LE(90)]
  const size = short === 0xffff ? long : short
  const isOfWindows = (login[25]! & 0x80) !== 0
  let token: string | null = null
  if ((login[27]! & 0x10) !== 0) {
    let at = login.readUInt32LE(login.readUInt16LE(56))
    while (login[at] !== 0xff) {
      const length = login.readUInt32LE(at + 1)
      const data = login.subarray(at + 5, at + 5 + length)
      // the library "security token", and the echo of what the server has said before
      if (login[at] === FEDAUTH) {
        if (data[0] !== ((1 << 1) | 1)) throw new Error('not a sign-in with a token')
        token = data.subarray(5, 5 + data.readUInt32LE(1)).toString('utf16le')
      }
      at += 5 + length
    }
  }
  if ((token !== null || isOfWindows) && (text(40) !== '' || text(44) !== '')) throw new Error('a name or a password beside it')
  return { appName: text(48), database: text(68), packetSize: login.readUInt32LE(8), token, proof: isOfWindows && size > 0 ? Buffer.from(login.subarray(login.readUInt16LE(78), login.readUInt16LE(78) + size)) : null }
}

function refusal(number: number, message: string): Buffer {
  const words = Buffer.from(message, 'utf16le')
  const body = Buffer.concat([Buffer.alloc(8), words, Buffer.from([4]), Buffer.from('door', 'utf16le'), Buffer.from([0]), Buffer.from([1, 0, 0, 0])])
  body.writeInt32LE(number, 0)
  body.writeUInt8(1, 4)
  body.writeUInt8(14, 5)
  body.writeUInt16LE(message.length, 6)
  const head = Buffer.from([ERROR, 0, 0])
  head.writeUInt16LE(body.length, 1)
  return Buffer.concat([head, body, Buffer.from([DONE, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])])
}
