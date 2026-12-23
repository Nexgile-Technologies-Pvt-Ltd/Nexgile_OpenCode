/**
 * SRC-10 (#913): the company's Active Directory, read over LDAP: who a security identifier (SID) is, who is in a group, and
 * everybody of the company. SharePoint Server and Windows name people and groups by their SID, and Nexgile knows people by their
 * address, which is here.
 *
 * - The password is sent only over TLS: `ldaps://`, or `ldap://` after StartTLS.
 * - An account that is turned off, and one without an address, is nobody. A computer is nobody.
 * - A group's own members are asked for (`memberOf`), and the groups in it are named: platform-api asks for them in turn. The
 *   primary group of an account is no `memberOf` of it, so that is asked for, too.
 * - Referrals to another domain are not followed: their hosts are not in the relay's list. For several domains the address of a
 *   global catalogue is given (`ldaps://…:3269`).
 *
 * No text of a filter comes from Nexgile unescaped: a SID is checked, and a name is escaped.
 */
import { Client, type Entry } from 'ldapts'
import { GROUP_PEOPLE_MAX } from '../../platform-api/src/knowledge/connectors/reader-rules.ts'
import { COMPANY, type GroupRead, type SourceGroup, type SourcePerson, type SourcePrincipal } from '../../platform-api/src/knowledge/connectors/readers.ts'
import { ConnectorError } from '../../platform-api/src/knowledge/connectors/connector.ts'
import { secretOf, type DirectoryConfig } from './config.ts'
import { HostNotListed, isListed, type HostEntry } from './hosts.ts'

const ANSWER_MS = 30_000
const PAGE = 500
/** `userAccountControl`: the account is turned off. */
const TURNED_OFF = 2
/** Of a person, and not turned off. */
const EVERY_ACCOUNT = `(&(objectCategory=person)(objectClass=user)(!(userAccountControl:1.2.840.113556.1.4.803:=${TURNED_OFF})))`
const ATTRIBUTES = ['objectClass', 'objectSid', 'distinguishedName', 'sAMAccountName', 'cn', 'mail', 'userPrincipalName', 'userAccountControl']

/** `S-1-5-21-…`: the text of a SID. */
export const SID = /^S-1-\d{1,14}(?:-\d{1,10}){1,15}$/

/** The text of a SID from its bytes; null when they are none. */
export function sidOf(bytes: Uint8Array): string | null {
  if (bytes.length < 8 || bytes[0] !== 1 || bytes.length < 8 + bytes[1]! * 4) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const authority = view.getUint16(2) * 2 ** 32 + view.getUint32(4)
  const parts = Array.from({ length: bytes[1]! }, (_, i) => view.getUint32(8 + i * 4, true))
  return ['S', 1, authority, ...parts].join('-')
}

export function sidBytes(sid: string): Uint8Array {
  const [, , authority, ...parts] = sid.split('-').map(Number)
  const bytes = new Uint8Array(8 + parts.length * 4)
  const view = new DataView(bytes.buffer)
  view.setUint8(0, 1)
  view.setUint8(1, parts.length)
  view.setUint16(2, Math.floor(authority! / 2 ** 32))
  view.setUint32(4, authority! % 2 ** 32)
  parts.forEach((part, i) => view.setUint32(8 + i * 4, part, true))
  return bytes
}

const escaped = (bytes: Uint8Array): string => Array.from(bytes, (b) => `\\${b.toString(16).padStart(2, '0')}`).join('')
/** RFC 4515: what has a meaning in a filter, and what is no letter. */
const escapedText = (text: string): string => Array.from(new TextEncoder().encode(text), (b) => (/[A-Za-z0-9 ._@=,-]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `\\${b.toString(16).padStart(2, '0')}`)).join('')

export const idOfSid = (sid: string): string => `sid:${sid}`
export const sidOfId = (id: string): string | null => (id.startsWith('sid:') && SID.test(id.slice(4)) ? id.slice(4) : null)

const texts = (value: Entry[string] | undefined): string[] => (value === undefined ? [] : Array.isArray(value) ? value.map(String) : [String(value)])
const textIn = (entry: Entry, name: string): string | null => texts(entry[name])[0] || null

type Found = SourcePerson | (SourceGroup & { dn: string })

export interface Directory {
  /** Throws when it cannot be asked. */
  check(): Promise<void>
  /** Whom a SID names; null: nobody that the directory knows. */
  find(sid: string): Promise<SourcePrincipal | null>
  /** `DOMAIN\name`, the name alone, or an address of a person. Null also when several have it: in several domains two can have the same name. */
  named(name: string): Promise<SourcePrincipal | null>
  /** The people and groups in a group, or everybody for `COMPANY`. */
  members(group: SourceGroup): Promise<GroupRead>
  close(): Promise<void>
}

export function directoryOf(config: DirectoryConfig, hosts: readonly HostEntry[], opts: { ca?: string[] | undefined; now(): number }): Directory {
  const url = config.address.replace(/\/$/, '')
  let client: Client | null = null
  let signingIn: Promise<Client> | null = null

  async function signedIn(): Promise<Client> {
    if (client?.isConnected && client.isBound) return client
    signingIn ??= signIn().finally(() => (signingIn = null))
    return signingIn
  }

  async function signIn(): Promise<Client> {
    if (!isListed(hosts, url)) throw new HostNotListed()
    const tls = opts.ca ? { ca: opts.ca } : {}
    const next = new Client({ url, timeout: ANSWER_MS, connectTimeout: 10_000, strictDN: false, ...(url.toLowerCase().startsWith('ldaps:') ? { tlsOptions: tls } : {}) })
    try {
      if (url.toLowerCase().startsWith('ldap:')) await next.startTLS({ ...tls, host: new URL(url).hostname, servername: new URL(url).hostname })
      await next.bind(config.account, secretOf(config.password))
    } catch (err) {
      await next.unbind().catch(() => undefined)
      throw err
    }
    client = next
    return next
  }

  /** What the filter finds, and no more than `most`. */
  async function search(filter: string, most: number): Promise<Entry[]> {
    const found: Entry[] = []
    try {
      const from = await signedIn()
      for await (const page of from.searchPaginated(config.base, { scope: 'sub', filter, attributes: ATTRIBUTES, explicitBufferAttributes: ['objectSid'], paged: { pageSize: PAGE } })) {
        found.push(...page.searchEntries)
        if (found.length > most) break
      }
    } catch (err) {
      if (err instanceof HostNotListed) throw err
      // a directory that does not answer is no empty group
      throw new ConnectorError('unavailable')
    }
    return found
  }

  function foundOf(entry: Entry): Found | null {
    const bytes = entry.objectSid
    const sid = bytes instanceof Uint8Array ? sidOf(bytes) : Array.isArray(bytes) && bytes[0] instanceof Uint8Array ? sidOf(bytes[0]) : null
    if (!sid) return null
    const classes = texts(entry.objectClass).map((c) => c.toLowerCase())
    const externalId = idOfSid(sid)
    if (classes.includes('group')) return { kind: 'group', externalId, name: textIn(entry, 'cn') ?? textIn(entry, 'sAMAccountName'), dn: entry.dn }
    if (!classes.includes('user')) return null
    const nobody = classes.includes('computer') || (Number(textIn(entry, 'userAccountControl') ?? 0) & TURNED_OFF) !== 0
    return { kind: 'person', externalId, address: nobody ? null : textIn(entry, 'mail'), signIn: nobody ? null : textIn(entry, 'userPrincipalName') }
  }
  const principal = (found: Found | null): SourcePrincipal | null => (found?.kind === 'group' ? { kind: 'group', externalId: found.externalId, name: found.name } : found)

  const bySid = async (sid: string): Promise<Found | null> => {
    if (!SID.test(sid)) return null
    const [entry] = await search(`(objectSid=${escaped(sidBytes(sid))})`, 1)
    return entry ? foundOf(entry) : null
  }

  /** Its members, and the accounts whose primary group it is: the number of a group is one of its own domain only. */
  async function inGroup(group: { dn: string }, sid: string): Promise<Entry[]> {
    const [domain, number] = [sid.slice(0, sid.lastIndexOf('-') + 1), sid.slice(sid.lastIndexOf('-') + 1)]
    const members = await search(`(memberOf=${escapedText(group.dn)})`, GROUP_PEOPLE_MAX)
    const primary = await search(`(primaryGroupID=${number})`, GROUP_PEOPLE_MAX)
    return [...members, ...primary.filter((e) => foundOf(e)?.externalId.startsWith(idOfSid(domain)))]
  }

  return {
    async check() {
      await search('(&(objectClass=user)(objectSid=\\01))', 1)
    },
    find: async (sid) => principal(await bySid(sid)),
    async named(name) {
      const account = escapedText(name.slice(name.indexOf('\\') + 1))
      const found = await search(name.includes('@') ? `(&(objectClass=user)(|(userPrincipalName=${account})(mail=${account})))` : `(sAMAccountName=${account})`, 1)
      return found.length === 1 ? principal(foundOf(found[0]!)) : null
    },
    async members(group) {
      const at = { name: group.name, readAt: new Date(opts.now()) }
      const company = group.externalId === COMPANY.externalId
      const sid = sidOfId(group.externalId)
      const self = company ? null : sid ? await bySid(sid) : null
      if (!company && self?.kind !== 'group') return { ...at, members: [], problem: 'unread' }
      const entries = self?.kind === 'group' ? await inGroup(self, sid!) : await search(EVERY_ACCOUNT, GROUP_PEOPLE_MAX)
      if (entries.length > GROUP_PEOPLE_MAX) return { ...at, members: [], problem: 'group_too_large' }
      const members = entries.map((e) => principal(foundOf(e))).filter((m) => m !== null)
      return { name: self?.kind === 'group' ? self.name : group.name, readAt: at.readAt, members }
    },
    async close() {
      await client?.unbind().catch(() => undefined)
      client = null
    },
  }
}
