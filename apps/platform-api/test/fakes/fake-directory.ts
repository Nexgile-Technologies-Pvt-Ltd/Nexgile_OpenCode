/**
 * An Active Directory for tests (SRC-10, #913), read over LDAP: people, groups in groups, accounts that are turned off, computers. It
 * answers a bind with a name and password, StartTLS, and searches below the base with the filters that a client sends (RFC 4511):
 * and, or, not, equality, presence, and the matching rule for one bit of a number. Results come in pages (RFC 2696).
 *
 * The bytes are read and written here and not by the library that the relay uses, so that a fault of one is seen. What a real one
 * answers was compared by hand with a domain controller of Samba.
 */
import { createServer, type Socket } from 'node:net'
import { createSecureContext, TLSSocket } from 'node:tls'

export interface DirectoryEntry {
  dn: string
  sid: string
  /** By its lower-case name; the SID is not in it. */
  attributes: Map<string, string[]>
}

export interface PersonOptions {
  mail?: string | null
  signIn?: string
  off?: boolean
  /** The number of its primary group (513, Domain Users). */
  primaryGroup?: number
  computer?: boolean
}

export interface FakeDirectory {
  readonly base: string
  readonly domainSid: string
  /** Who may sign in, by name. */
  readonly accounts: Map<string, string>
  readonly entries: DirectoryEntry[]
  /** Its number is the last part of its SID. */
  person(name: string, number: number, options?: PersonOptions): DirectoryEntry
  group(name: string, number: number, members?: readonly DirectoryEntry[]): DirectoryEntry
  members(group: DirectoryEntry, members: readonly DirectoryEntry[]): void
  remove(entry: DirectoryEntry): void
}

export function createFakeDirectory(options: { domain?: string; sid?: string } = {}): FakeDirectory {
  const domain = options.domain ?? 'corp.example.test'
  const base = domain.split('.').map((part) => `DC=${part}`).join(',')
  const domainSid = options.sid ?? 'S-1-5-21-1111111111-2222222222-3333333333'
  const entries: DirectoryEntry[] = []
  const add = (dn: string, number: number, attributes: Record<string, string[]>): DirectoryEntry => {
    const entry = { dn, sid: `${domainSid}-${number}`, attributes: new Map(Object.entries({ distinguishedname: [dn], ...attributes })) }
    entries.push(entry)
    return entry
  }
  /** RFC 4514: what has a meaning in a name. */
  const named = (name: string) => name.replace(/[,+"\\<>;=#]/g, (c) => `\\${c}`)
  const fake: FakeDirectory = {
    base,
    domainSid,
    accounts: new Map(),
    entries,
    person(name, number, { mail = `${name}@example.test`, signIn = `${name}@${domain}`, off = false, primaryGroup = 513, computer = false } = {}) {
      return add(`CN=${named(name)},OU=People,${base}`, number, {
        objectclass: ['top', 'person', 'organizationalPerson', 'user', ...(computer ? ['computer'] : [])],
        objectcategory: [computer ? 'computer' : 'person'], cn: [name], samaccountname: [name], userprincipalname: [signIn], useraccountcontrol: [String(off ? 514 : 512)], primarygroupid: [String(primaryGroup)], ...(mail === null ? {} : { mail: [mail] }),
      })
    },
    group(name, number, members = []) {
      const group = add(`CN=${named(name)},OU=Groups,${base}`, number, { objectclass: ['top', 'group'], objectcategory: ['group'], cn: [name], samaccountname: [name] })
      fake.members(group, members)
      return group
    },
    members(group, members) {
      for (const entry of entries) {
        const others = (entry.attributes.get('memberof') ?? []).filter((dn) => dn !== group.dn)
        entry.attributes.set('memberof', members.includes(entry) ? [...others, group.dn] : others)
      }
    },
    remove(entry) {
      fake.members(entry, [])
      entries.splice(entries.indexOf(entry), 1)
    },
  }
  return fake
}

// ── the bytes (X.690, the part that LDAP uses) ─────────────────────────────────

interface Part {
  tag: number
  body: Buffer
  size: number
}
/** The first whole element; null: more bytes are to come. */
function partOf(bytes: Buffer): Part | null {
  if (bytes.length < 2) return null
  let [at, length] = [2, bytes[1]!]
  if (length & 0x80) {
    const n = length & 0x7f
    if (bytes.length < 2 + n) return null
    length = bytes.readUIntBE(2, n)
    at += n
  }
  return bytes.length < at + length ? null : { tag: bytes[0]!, body: bytes.subarray(at, at + length), size: at + length }
}
function partsOf(bytes: Buffer): Part[] {
  const parts: Part[] = []
  for (let rest = bytes; rest.length > 0; ) {
    const part = partOf(rest)
    if (!part) throw new Error('not whole')
    parts.push(part)
    rest = rest.subarray(part.size)
  }
  return parts
}
const numberOf = (part: Part) => part.body.readIntBE(0, part.body.length)
function element(tag: number, ...bodies: Array<Uint8Array | string>): Buffer {
  const body = Buffer.concat(bodies.map((b) => (typeof b === 'string' ? Buffer.from(b) : b)))
  const length = body.length < 0x80 ? Buffer.from([body.length]) : Buffer.from([0x84, body.length >>> 24, (body.length >>> 16) & 0xff, (body.length >>> 8) & 0xff, body.length & 0xff])
  return Buffer.concat([Buffer.from([tag]), length, body])
}
/** In as few bytes as it needs, as clients expect it; a first bit that is set would make it negative. */
function integer(tag: number, value: number): Buffer {
  const hex = value.toString(16)
  const bytes = Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex')
  return element(tag, bytes[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes)
}
const resultOf = (tag: number, code: number, ...more: Buffer[]) => element(tag, integer(0x0a, code), element(0x04), element(0x04, code === 0 ? '' : 'refused'), ...more)

const sidBytes = (sid: string): Buffer => {
  const parts = sid.split('-').slice(3).map(Number)
  const bytes = Buffer.alloc(8 + parts.length * 4)
  bytes[0] = 1
  bytes[1] = parts.length
  bytes.writeUIntBE(Number(sid.split('-')[2]), 2, 6)
  parts.forEach((p, i) => bytes.writeUInt32LE(p, 8 + i * 4))
  return bytes
}

const BIT_AND = '1.2.840.113556.1.4.803'
const PAGED = '1.2.840.113556.1.4.319'

function matches(filter: Part, entry: DirectoryEntry): boolean {
  const valuesOf = (name: string) => entry.attributes.get(name.toLowerCase()) ?? []
  switch (filter.tag) {
    case 0xa0:
      return partsOf(filter.body).every((f) => matches(f, entry))
    case 0xa1:
      return partsOf(filter.body).some((f) => matches(f, entry))
    case 0xa2:
      return !matches(partsOf(filter.body)[0]!, entry)
    case 0xa3: {
      const [name, value] = partsOf(filter.body)
      if (name!.body.toString().toLowerCase() === 'objectsid') return value!.body.equals(sidBytes(entry.sid))
      return valuesOf(name!.body.toString()).some((v) => v.toLowerCase() === value!.body.toString().toLowerCase())
    }
    case 0x87:
      return valuesOf(filter.body.toString()).length > 0
    case 0xa9: {
      const by = new Map(partsOf(filter.body).map((p) => [p.tag, p.body.toString()]))
      if (by.get(0x81) !== BIT_AND) throw new Error('a matching rule that the fake does not have')
      return valuesOf(by.get(0x82)!).some((v) => (Number(v) & Number(by.get(0x83))) === Number(by.get(0x83)))
    }
    default:
      throw new Error(`a filter that the fake does not have (${filter.tag})`)
  }
}

export interface DirectoryServer {
  readonly port: number
  /** `ldaps://…` or `ldap://…`, by `localhost`. */
  readonly url: string
  /** Searches answered, and people who signed in, since the start. */
  searches: number
  signedIn: string[]
  /** Passwords that came over a connection that was not encrypted. */
  inClear: number
  /** Ends every connection, as a restart of the server does. */
  drop(): void
  stop(): Promise<void>
}

export interface DirectoryServerOptions {
  port?: number
  hostname?: string
  tls: { certificate: string; privateKey: string }
  /** `start`: `ldap://` with StartTLS. `always`: `ldaps://`. */
  way: 'always' | 'start'
}

/** Serves the directory on this computer. */
export async function serveDirectory(directory: FakeDirectory, options: DirectoryServerOptions): Promise<DirectoryServer> {
  const context = createSecureContext({ cert: options.tls.certificate, key: options.tls.privateKey })
  const open = new Set<Socket>()
  const encrypted = (raw: Socket) => new TLSSocket(raw, { isServer: true, secureContext: context })

  function serve(socket: Socket, safe: boolean): void {
    let left: Buffer = Buffer.alloc(0)
    let who: string | null = null
    const take = (chunk: Buffer) => {
      left = Buffer.concat([left, chunk])
      for (let part = partOf(left); part; part = partOf(left)) {
        left = left.subarray(part.size)
        const [id, operation, controls] = partsOf(part.body)
        const say = (body: Buffer, ...more: Buffer[]) => socket.write(element(0x30, integer(0x02, numberOf(id!)), body, ...more))
        if (operation!.tag === 0x60) {
          const [, name, password] = partsOf(operation!.body)
          if (!safe && password!.body.length > 0) server.inClear++
          who = password!.body.length > 0 && directory.accounts.get(name!.body.toString()) === password!.body.toString() ? name!.body.toString() : null
          if (who) server.signedIn.push(who)
          say(resultOf(0x61, who ? 0 : 49))
        } else if (operation!.tag === 0x42) socket.end()
        else if (operation!.tag === 0x77) {
          say(resultOf(0x78, 0))
          socket.off('data', take)
          serve(encrypted(socket), true)
          return
        } else if (operation!.tag === 0x63) {
          if (!who) {
            say(resultOf(0x65, 1))
            continue
          }
          server.searches++
          const [base, , , , , , filter, wanted] = partsOf(operation!.body)
          const names = partsOf(wanted!.body).map((p) => p.body.toString())
          const found = directory.entries.filter((e) => e.dn.toLowerCase().endsWith(base!.body.toString().toLowerCase()) && matches(filter!, e))
          const paged = controls ? partsOf(controls.body).map((c) => partsOf(c.body)).find(([type]) => type!.body.toString() === PAGED) : undefined
          const [size, cookie] = paged ? partsOf(partOf(paged.at(-1)!.body)!.body) : []
          const start = Number(cookie?.body.toString() || 0)
          const end = size ? start + numberOf(size) : found.length
          for (const entry of found.slice(start, end)) {
            const values = names.flatMap((name) => {
              const has = name.toLowerCase() === 'objectsid' ? [sidBytes(entry.sid)] : (entry.attributes.get(name.toLowerCase()) ?? [])
              return has.length > 0 ? [element(0x30, element(0x04, name), element(0x31, ...has.map((v) => element(0x04, v))))] : []
            })
            say(element(0x64, element(0x04, entry.dn), element(0x30, ...values)))
          }
          const next = paged ? [element(0xa0, element(0x30, element(0x04, PAGED), element(0x04, element(0x30, integer(0x02, 0), element(0x04, end < found.length ? String(end) : '')))))] : []
          say(resultOf(0x65, 0), ...next)
        } else say(resultOf(0x78, 2))
      }
    }
    socket.on('data', take)
    socket.on('error', () => socket.destroy())
  }

  const listening = createServer((raw) => {
    open.add(raw)
    raw.once('close', () => open.delete(raw))
    raw.on('error', () => raw.destroy())
    if (options.way === 'always') serve(encrypted(raw), true)
    else serve(raw, false)
  })
  await new Promise<void>((resolve, reject) => {
    listening.once('error', reject)
    listening.listen(options.port ?? 0, options.hostname ?? '127.0.0.1', () => resolve())
  })
  const { port } = listening.address() as { port: number }
  const server: DirectoryServer = {
    port,
    url: `${options.way === 'always' ? 'ldaps' : 'ldap'}://localhost:${port}`,
    searches: 0,
    signedIn: [],
    inClear: 0,
    drop() {
      for (const socket of open) socket.destroy()
    },
    async stop() {
      server.drop()
      await new Promise<void>((resolve) => listening.close(() => resolve()))
    },
  }
  return server
}
