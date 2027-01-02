#!/usr/bin/env bun
/**
 * A made-up server that takes and gives files over SFTP, for tests and for the local stack (FIL-5, #2026). Its files lie in the memory, its key is made
 * when it starts, and nothing in it is real. It speaks version 3 of the protocol, as OpenSSH does:
 * https://datatracker.ietf.org/doc/html/draft-ietf-secsh-filexfer-02
 *
 *     bun infra/dev/fake-sftp.ts [--port 4158] [--slowly 60]
 *
 * It refuses as a real one does: a name that is there (`rename`, `mkdir`, `open` with "wx"), a folder without a right, a full disk, and a step that it
 * does not know (`replaces: false`). And like a real one it shows a file from its first byte on, while somebody still writes it (`writes`). With
 * `--slowly 60` somebody writes "arrivals/payments.csv" for 60 seconds, again and again, and takes a minute of rest in between.
 */
import { createHash } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { posix } from 'node:path'
import ssh2, { type Connection, type SFTPWrapper } from 'ssh2'

export const FAKE_SFTP_PORT = 4158
/** Made-up accounts. The secret of `clerk` is a password, and the one of `robot` a key that `startFakeSftp` makes. */
export const DEV_SFTP = { clerk: { user: 'clerk', password: 'made-up-sftp-password' }, robot: { user: 'robot' }, home: '/home/desk' } as const

const { OPEN_MODE, STATUS_CODE } = ssh2.utils.sftp
const FOLDER = 0o040755
const FILE = 0o100644
const LINK = 0o120777

interface Node {
  /** Null for a folder. */
  bytes: Uint8Array | null
  /** So many of `bytes` belong to the file: there is room behind them while it grows. */
  size: number
  changed: number
  /** Where a link leads. */
  to?: string
}
export interface SftpFile {
  path: string
  size: number
  sha256: string
}
/** `lost_answer`: the work is done, and the connection ends. `broken`: the connection ends and nothing was done. `silent`: no answer comes. */
export type SftpFault = 'lost_answer' | 'broken' | 'silent' | 'no_right' | 'failure'
export type SftpStep = 'OPEN' | 'WRITE' | 'READ' | 'RENAME' | 'REPLACE' | 'REMOVE' | 'MKDIR' | 'STAT' | 'OPENDIR' | 'REALPATH' | 'CLOSE'

export interface FakeSftpOptions {
  port?: number
  hostname?: string
  now?: () => Date
}
/** Somebody over there who writes one file, as a bank or an old program does it. Nothing tells the others that more is coming. */
export interface SlowWriter {
  /** Writes so many of the bytes that are left, or all of them. With the last one the file is whole: it gets its name and its sign. */
  more(count?: number): void
  /** So many bytes are still to come. */
  readonly left: number
}
export interface SlowFile {
  /** Its name until it is whole, such as "payments.csv.part". Without it, it has its own name from the first byte on. */
  as?: string
  /** A second file, which comes last. */
  sign?: string
}

export interface FakeSftp {
  readonly port: number
  /** As `ssh-keygen -l` prints it. */
  readonly hostKey: string
  /** The private key of the account `robot`, in the form of OpenSSH. */
  readonly robotKey: string
  /** What a test changes. `readAtMost`: a read gives fewer bytes than it was asked for. `free`: so many bytes fit in. */
  rules: { replaces: boolean; readAtMost: number; free: number; asksInConversation: boolean; password: string }
  /** The steps that were done, in order: "RENAME /home/desk/a.txt". */
  readonly steps: string[]
  /** Hears of each of these steps right before it is done. */
  onStep: ((step: string) => void) | null
  /** How many have signed in, and how many are there now. */
  signIns: number
  open(): number
  /** The next steps of this kind go wrong. `after`: so many of them go right before. */
  fault(on: SftpStep, fault: SftpFault, order?: { times?: number; after?: number }): void
  /** `changed`: when it was changed last. Without it, now. */
  put(path: string, content: string | Uint8Array, changed?: Date): void
  /** The file is there and still empty. It grows only when the writer is told so. */
  writes(path: string, content: string | Uint8Array, how?: SlowFile): SlowWriter
  folder(path: string): void
  link(path: string, to: string): void
  read(path: string): Uint8Array | null
  files(): SftpFile[]
  folders(): string[]
  reset(): void
  stop(): Promise<void>
}

const REPLACES = 'posix-rename@openssh.com'
/** A server names the steps of its own in its first answer. The driver has no place for them, so its answer is made longer on its way. */
function saysThatItReplaces(sftp: SFTPWrapper): void {
  const inside = sftp as unknown as { _protocol: { channelData(channel: number, data: Buffer): boolean } }
  const protocol = inside._protocol
  const text = (value: string) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(value.length)
    return Buffer.concat([length, Buffer.from(value)])
  }
  const version = Buffer.from([0, 0, 0, 5, 2, 0, 0, 0, 3])
  inside._protocol = Object.create(protocol, {
    channelData: {
      value: (channel: number, data: Buffer) => {
        if (!data.equals(version)) return protocol.channelData(channel, data)
        const longer = Buffer.concat([version, text(REPLACES), text('1')])
        longer.writeUInt32BE(longer.length - 4)
        return protocol.channelData(channel, longer)
      },
    },
  }) as typeof protocol
}

const bytesIn = (content: string | Uint8Array): Uint8Array => (typeof content === 'string' ? new TextEncoder().encode(content) : content)

/** ssh2 writes about one key in 256 so that it cannot read it itself ("Malformed OpenSSH private key"), and then the server does not start. */
function newKey(): ReturnType<typeof ssh2.utils.generateKeyPairSync> {
  for (;;) {
    const key = ssh2.utils.generateKeyPairSync('ed25519')
    if (!(ssh2.utils.parseKey(key.private) instanceof Error)) return key
  }
}

export async function startFakeSftp({ port = FAKE_SFTP_PORT, hostname = '127.0.0.1', now = () => new Date() }: FakeSftpOptions = {}): Promise<FakeSftp> {
  const [own, robot] = [newKey(), newKey()]
  const nodes = new Map<string, Node>()
  const connections = new Set<Connection>()
  let faults: Array<{ on: SftpStep; fault: SftpFault; times: number; after: number }> = []
  const usual = (): FakeSftp['rules'] => ({ replaces: true, readAtMost: Infinity, free: Infinity, asksInConversation: false, password: DEV_SFTP.clerk.password })
  const seconds = () => Math.floor(now().getTime() / 1000)

  const absolute = (path: string) => posix.resolve(DEV_SFTP.home, path)
  /** The path without links. */
  function real(path: string): string {
    let at = '/'
    for (const part of absolute(path).split('/').filter(Boolean)) {
      at = posix.join(at, part)
      const { to } = nodes.get(at) ?? {}
      if (to !== undefined) at = real(posix.resolve(posix.dirname(at), to))
    }
    return at
  }
  /** The place of a name: links in its folders are followed, and one that it is itself is not. */
  const placeOf = (path: string) => posix.join(real(posix.dirname(absolute(path))), posix.basename(absolute(path)))
  const folder = (path: string): void => {
    let at = '/'
    for (const part of absolute(path).split('/').filter(Boolean)) {
      at = posix.join(at, part)
      if (!nodes.has(at)) nodes.set(at, { bytes: null, size: 0, changed: seconds() })
    }
  }
  const isFolder = (path: string) => nodes.get(path)?.bytes === null && nodes.get(path)?.to === undefined
  const attrsOf = ({ bytes, size, changed, to }: Node) => ({ mode: to !== undefined ? LINK : bytes ? FILE : FOLDER, uid: 1000, gid: 1000, size, atime: changed, mtime: changed })
  const used = () => [...nodes.values()].reduce((sum, { size }) => sum + size, 0)

  function reset(): void {
    nodes.clear()
    nodes.set('/', { bytes: null, size: 0, changed: seconds() })
    folder(DEV_SFTP.home)
    faults = []
    fake.rules = usual()
    fake.steps.length = 0
    fake.onStep = null
    fake.signIns = 0
  }

  const server = new ssh2.Server({ hostKeys: [own.private] }, (client) => {
    connections.add(client)
    client.on('close', () => connections.delete(client))
    // whoever is cut off in the middle says so here
    client.on('error', () => {})
    client.on('authentication', (asked) => {
      const { password } = fake.rules
      const ways: Array<'password' | 'publickey' | 'keyboard-interactive'> = [fake.rules.asksInConversation ? 'keyboard-interactive' : 'password', 'publickey']
      if (asked.username === DEV_SFTP.clerk.user && asked.method === 'password' && !fake.rules.asksInConversation && asked.password === password) return asked.accept()
      if (asked.username === DEV_SFTP.clerk.user && asked.method === 'keyboard-interactive') return asked.prompt([{ prompt: 'Password: ', echo: false }], ([answer]) => (answer === password ? asked.accept() : asked.reject(ways)))
      const key = ssh2.utils.parseKey(robot.public)
      if (asked.username === DEV_SFTP.robot.user && asked.method === 'publickey' && !(key instanceof Error) && asked.key.algo === key.type && asked.key.data.equals(key.getPublicSSH()) && (!asked.signature || key.verify(asked.blob!, asked.signature, asked.hashAlgo) === true)) return asked.accept()
      asked.reject(ways)
    })
    client.on('ready', () => {
      fake.signIns++
      client.on('session', (accept) => accept().on('sftp', (open) => serve(client, open())))
    })
  })

  function serve(client: Connection, sftp: SFTPWrapper): void {
    if (fake.rules.replaces) saysThatItReplaces(sftp)
    const handles = new Map<number, { path: string; node: Node; told?: boolean }>()
    let count = 0
    let isOver = false
    const end = () => {
      isOver = true
      client.end()
    }
    const no = (id: number, status: number, words?: string) => sftp.status(id, status, words)
    const handleOf = (handle: Buffer) => handles.get(handle.readUInt32BE(0))
    const opened = (id: number, path: string, node: Node) => {
      const handle = Buffer.alloc(4)
      handle.writeUInt32BE(++count)
      handles.set(count, { path, node })
      sftp.handle(id, handle)
    }
    /** One step with its fault, when a test has ordered one. `work` does it and gives its answer. */
    const step = (on: SftpStep, id: number, path: string, work: () => () => void) => {
      // what was on its way when the connection broke is not done
      if (isOver) return
      if (on !== 'WRITE' && on !== 'READ' && on !== 'CLOSE') {
        fake.steps.push(`${on} ${path}`)
        fake.onStep?.(`${on} ${path}`)
      }
      const order = faults.find((one) => one.on === on && one.times > 0)
      const isNow = order && order.after-- <= 0
      if (isNow) order.times--
      const fault = isNow ? order.fault : null
      if (fault === 'broken') return end()
      if (fault === 'no_right') return no(id, STATUS_CODE.PERMISSION_DENIED)
      if (fault === 'failure') return no(id, STATUS_CODE.FAILURE)
      const answer = work()
      if (fault === 'lost_answer') return end()
      if (fault !== 'silent') answer()
    }
    const missing = (id: number) => () => no(id, STATUS_CODE.NO_SUCH_FILE)
    const failed = (id: number, words?: string) => () => no(id, STATUS_CODE.FAILURE, words)
    const good = (id: number) => () => no(id, STATUS_CODE.OK)

    sftp.on('REALPATH', (id, path) => step('REALPATH', id, path, () => {
      const filename = real(path)
      return () => sftp.name(id, [{ filename, longname: filename, attrs: {} as never }])
    }))
    const stat = (id: number, path: string, find: () => Node | undefined) => step('STAT', id, path, () => {
      const node = find()
      return node ? () => sftp.attrs(id, attrsOf(node)) : missing(id)
    })
    sftp.on('STAT', (id, path) => stat(id, path, () => nodes.get(real(path))))
    sftp.on('LSTAT', (id, path) => stat(id, path, () => nodes.get(placeOf(path))))
    sftp.on('FSTAT', (id, handle) => stat(id, handleOf(handle)?.path ?? '', () => handleOf(handle)?.node))
    sftp.on('OPENDIR', (id, path) => step('OPENDIR', id, path, () => {
      const at = real(path)
      return isFolder(at) ? () => opened(id, at, nodes.get(at)!) : missing(id)
    }))
    sftp.on('READDIR', (id, handle) => {
      const open = handleOf(handle)
      if (!open) return no(id, STATUS_CODE.FAILURE)
      const left = [...nodes].filter(([path]) => path !== '/' && posix.dirname(path) === open.path)
      const from = (open as { from?: number }).from ?? 0
      if (from >= left.length) return no(id, STATUS_CODE.EOF)
      ;(open as { from?: number }).from = from + 100
      sftp.name(id, left.slice(from, from + 100).map(([path, node]) => ({ filename: posix.basename(path), longname: posix.basename(path), attrs: attrsOf(node) as never })))
    })
    sftp.on('OPEN', (id, path, flags) => step('OPEN', id, path, () => {
      const at = placeOf(path)
      const there = nodes.get(at)
      if (flags & OPEN_MODE.CREAT) {
        if (there && flags & OPEN_MODE.EXCL) return failed(id)
        if (!isFolder(posix.dirname(at))) return missing(id)
        const node: Node = { bytes: new Uint8Array(0), size: 0, changed: seconds() }
        nodes.set(at, node)
        return () => opened(id, at, node)
      }
      const node = nodes.get(real(path))
      return node?.bytes ? () => opened(id, at, node) : missing(id)
    }))
    sftp.on('READ', (id, handle, from, length) => step('READ', id, '', () => {
      const { node } = handleOf(handle) ?? {}
      if (!node?.bytes) return failed(id)
      const part = Buffer.from(node.bytes.subarray(from, Math.min(from + Math.min(length, fake.rules.readAtMost), node.size)))
      return part.length === 0 ? () => no(id, STATUS_CODE.EOF) : () => sftp.data(id, part)
    }))
    sftp.on('WRITE', (id, handle, from, data) => step('WRITE', id, '', () => {
      const { node } = handleOf(handle) ?? {}
      if (!node?.bytes) return failed(id)
      const end = from + data.length
      if (used() + Math.max(0, end - node.size) > fake.rules.free) return failed(id)
      if (end > node.bytes.length) {
        const more = new Uint8Array(Math.max(end, node.bytes.length * 2, 4096))
        more.set(node.bytes)
        node.bytes = more
      }
      node.bytes.set(data, from)
      node.size = Math.max(node.size, end)
      node.changed = seconds()
      return good(id)
    }))
    sftp.on('CLOSE', (id, handle) => step('CLOSE', id, '', () => (handles.delete(handle.readUInt32BE(0)) ? good(id) : failed(id))))
    sftp.on('REMOVE', (id, path) => step('REMOVE', id, path, () => {
      const at = placeOf(path)
      if (!nodes.has(at)) return missing(id)
      return isFolder(at) ? failed(id) : (nodes.delete(at), good(id))
    }))
    sftp.on('MKDIR', (id, path) => step('MKDIR', id, path, () => {
      const at = placeOf(path)
      if (nodes.has(at)) return failed(id)
      if (!isFolder(posix.dirname(at))) return missing(id)
      nodes.set(at, { bytes: null, size: 0, changed: seconds() })
      return good(id)
    }))
    const rename = (from: string, to: string, replaces: boolean): 'missing' | 'taken' | 'done' => {
      const [a, b] = [placeOf(from), placeOf(to)]
      const node = nodes.get(a)
      if (!node) return 'missing'
      if (nodes.has(b) && (!replaces || isFolder(b))) return 'taken'
      nodes.delete(a)
      nodes.set(b, node)
      return 'done'
    }
    const renamed = (id: number, how: ReturnType<typeof rename>) => (how === 'missing' ? missing(id) : how === 'taken' ? failed(id) : good(id))
    sftp.on('RENAME', (id, from, to) => step('RENAME', id, `${from} ${to}`, () => renamed(id, rename(from, to, false))))
    // OpenSSH calls its own steps by a name: https://github.com/openssh/openssh-portable/blob/master/PROTOCOL
    sftp.on('EXTENDED' as never, ((id: number, name: string, data: Buffer) => {
      if (name !== REPLACES || !fake.rules.replaces) return no(id, STATUS_CODE.OP_UNSUPPORTED)
      const first = data.readUInt32BE(0)
      const from = data.toString('utf8', 4, 4 + first)
      const to = data.toString('utf8', 8 + first, 8 + first + data.readUInt32BE(4 + first))
      step('REPLACE', id, `${from} ${to}`, () => renamed(id, rename(from, to, true)))
    }) as never)
  }

  const key = ssh2.utils.parseKey(own.public)
  if (key instanceof Error) throw key
  const fake: FakeSftp = {
    port: 0,
    hostKey: `SHA256:${createHash('sha256').update(key.getPublicSSH()).digest('base64').replace(/=+$/, '')}`,
    robotKey: robot.private,
    rules: usual(),
    steps: [],
    onStep: null,
    signIns: 0,
    open: () => connections.size,
    fault: (on, fault, { times = 1, after = 0 } = {}) => void faults.push({ on, fault, times, after }),
    put(path, content, changed) {
      folder(posix.dirname(absolute(path)))
      const bytes = bytesIn(content)
      nodes.set(placeOf(path), { bytes, size: bytes.length, changed: changed ? Math.floor(changed.getTime() / 1000) : seconds() })
    },
    writes(path, content, { as, sign } = {}) {
      const all = bytesIn(content)
      const beside = (name: string) => posix.join(posix.dirname(path), name)
      const at = as === undefined ? path : beside(as)
      fake.put(at, '')
      const node = nodes.get(placeOf(at))!
      node.bytes = all
      return {
        get left() {
          return all.length - node.size
        },
        more(count = all.length) {
          if (node.size === all.length) return
          node.size = Math.min(all.length, node.size + count)
          node.changed = seconds()
          if (node.size < all.length) return
          if (as !== undefined) {
            nodes.delete(placeOf(at))
            nodes.set(placeOf(path), node)
          }
          if (sign !== undefined) fake.put(beside(sign), '')
        },
      }
    },
    folder,
    link(path, to) {
      nodes.set(placeOf(path), { bytes: null, size: 0, changed: seconds(), to })
    },
    read(path) {
      const node = nodes.get(placeOf(path))
      return node?.bytes ? node.bytes.slice(0, node.size) : null
    },
    files: () => [...nodes].flatMap(([path, { bytes, size }]) => (bytes ? [{ path, size, sha256: createHash('sha256').update(bytes.subarray(0, size)).digest('hex') }] : [])).sort((a, b) => a.path.localeCompare(b.path, 'en')),
    folders: () => [...nodes.keys()].filter(isFolder).sort(),
    reset,
    async stop() {
      for (const client of connections) client.end()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
  reset()
  await new Promise<void>((resolve, reject) => server.on('error', reject).listen(port, hostname, resolve))
  return Object.defineProperty(fake, 'port', { value: (server.address() as AddressInfo).port })
}

if (import.meta.main) {
  const given = (name: string): number | null => Number(new RegExp(`--${name}[ =](\\d+)(?: |$)`).exec(process.argv.slice(2).join(' '))?.[1] ?? NaN) || null
  const port = given('port') ?? FAKE_SFTP_PORT
  const slowly = given('slowly')
  const fake = await startFakeSftp({ port })
  console.log(`A made-up server for files over SFTP at 127.0.0.1:${fake.port}. Its key: ${fake.hostKey}`)
  console.log(`The account "${DEV_SFTP.clerk.user}" signs in with the made-up password in DEV_SFTP, and its folder is ${DEV_SFTP.home}. Its files are gone when it stops.`)
  if (slowly !== null) {
    console.log(`Somebody writes ${DEV_SFTP.home}/arrivals/payments.csv for ${slowly} seconds, again and again.`)
    for (;;) {
      const lines = Array.from({ length: slowly }, (_, at) => `P-${1_000 + at};${(at + 1) * 10}.00;EUR\n`)
      const writer = fake.writes('arrivals/payments.csv', lines.join(''))
      for (const line of lines) {
        await Bun.sleep(1_000)
        writer.more(line.length)
      }
      await Bun.sleep(60_000)
    }
  }
}
