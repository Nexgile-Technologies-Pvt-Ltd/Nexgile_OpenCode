/**
 * SRC-10 (#913): the relay's own file (JSON), which the customer writes and which never leaves their network. It says which
 * systems the relay reads, with their addresses and credentials, and which hosts it may call at all. docs/specs/connect-relay.md
 * explains each part to an administrator.
 *
 * - A **source** is one place: a space of Confluence, a library of SharePoint Server, or a folder of a file share. Its `ref` and its
 *   `name` are all that is told to Nexgile of it.
 * - **`hosts`** is checked before every connection to a system in the network, redirects included. It is a list of its own beside
 *   the addresses, so that a change of one line does not lead the relay to another system.
 * - A **secret** is `{ "env": "NAME" }`, `{ "file": "/path" }`, or the text itself. It is read when it is needed, so a new
 *   password works without a restart.
 *
 * What is wrong with the file is said with the place in it, and never with a value.
 */
import { readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { RELAY_LIMITS, RelaySourceRef } from '@nexgile/platform-client/schemas/relay'
import { z } from 'zod'
import { hostEntryOf, type HostEntry } from './hosts.ts'

const Secret = z.union([z.string().min(1).max(10_000), z.strictObject({ env: z.string().min(1).max(200) }), z.strictObject({ file: z.string().min(1).max(1000) })])
export type Secret = z.infer<typeof Secret>

const isWeb = (value: string): boolean => {
  const url = URL.parse(value)
  return url !== null && (url.protocol === 'https:' || url.protocol === 'http:') && url.username === '' && url.password === '' && url.search === '' && url.hash === ''
}
const Address = z.string().max(500).refine(isWeb, 'is not an address that begins with https:// (or http://), without a name or password in it')
const Name = z.string().min(1).max(RELAY_LIMITS.nameChars)
const common = { ref: RelaySourceRef, name: Name }

const ConfluenceSource = z.strictObject({ ...common, kind: z.literal('confluence'), address: Address, /** The key of the space. */ space: z.string().min(1).max(255), /** A personal access token. */ token: Secret })
const SharePointSource = z.strictObject({
  ...common,
  kind: z.literal('sharepoint'),
  /** The address of the site, not of the farm. */
  address: Address,
  /** The title of the library. */
  library: z.string().min(1).max(255),
  account: z.string().min(1).max(320),
  password: Secret,
  /** Of `directories`: tells who is in the groups of Active Directory. */
  directory: z.string().max(40).optional(),
})
const FilesSource = z.strictObject({
  ...common,
  kind: z.literal('files'),
  /** A folder of this computer, a mounted one, or `\\server\share\folder` on Windows. */
  path: z.string().min(1).max(4000),
  /** `windows`: the access list of each file says who may read it. `none`: nothing is told of who may. */
  permissions: z.enum(['windows', 'none']),
  /**
   * With `windows`: who may open the share at all, which its own permissions say and a file does not. `everyone`: the share lets
   * everybody in, and the files decide; or the groups and people it lets in, as `DOMAIN\name`.
   */
  shareReaders: z.union([z.literal('everyone'), z.array(z.string().min(1).max(320)).min(1).max(100)]).optional(),
  directory: z.string().max(40).optional(),
  /** Folders below `path` that are not read. */
  leaveOut: z.array(z.string().min(1).max(2000)).max(1000).default([]),
})
export const SourceConfig = z.discriminatedUnion('kind', [ConfluenceSource, SharePointSource, FilesSource])
export type SourceConfig = z.infer<typeof SourceConfig>
export type SourceOf<K extends SourceConfig['kind']> = Extract<SourceConfig, { kind: K }>

const DirectoryConfig = z.strictObject({
  /** `ldaps://dc.example.test`, or `ldap://…`, which is then encrypted before the password is sent. */
  address: z.string().max(500).refine((v) => /^ldaps?:\/\/[^/@?#]+\/?$/i.test(v), 'is not an address that begins with ldaps:// or ldap://'),
  /** Where people and groups are, `DC=example,DC=test`. */
  base: z.string().min(1).max(1000),
  account: z.string().min(1).max(1000),
  password: Secret,
})
export type DirectoryConfig = z.infer<typeof DirectoryConfig>

const ConfigFile = z
  .strictObject({
    /** Where Nexgile is. */
    server: Address,
    /** The proxy for the way to Nexgile, `http://proxy.example.test:8080`; else `HTTPS_PROXY`. Your own systems are never called through it. */
    proxy: z.string().max(1000).refine((v) => /^https?:$/.test(URL.parse(v)?.protocol ?? ''), 'is not an address such as http://proxy.example.test:8080').optional(),
    hosts: z.array(z.string().min(1).max(300)).max(200),
    sources: z.array(SourceConfig).max(RELAY_LIMITS.sources),
    directories: z.record(z.string().regex(/^[a-z0-9-]{1,40}$/), DirectoryConfig).default({}),
    /** Whether Nexgile gets the addresses of pages, so that people can open the original from there. They hold the names of your servers. */
    links: z.boolean().default(false),
    /** Certificates to trust besides the well-known ones, as a PEM file: your own certificate authority. */
    certificates: z.string().min(1).max(1000).optional(),
    /** The folder of the relay's key and of its list of files; else `NEXGILE_RELAY_STATE`, which the image sets, or `state` beside this file. */
    state: z.string().min(1).max(1000).optional(),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>()
    file.sources.forEach((source, i) => {
      const say = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: ['sources', i, path], message })
      if (seen.has(source.ref)) say('ref', 'is the ref of another source')
      seen.add(source.ref)
      if ('directory' in source && source.directory && !(source.directory in file.directories)) say('directory', 'is not one of "directories"')
      if (source.kind !== 'files') return
      if (source.permissions === 'windows' && !source.shareReaders) say('shareReaders', 'is missing: "everyone", or the groups that the share itself lets in')
      if (source.permissions === 'windows' && !source.directory) say('directory', 'is missing: without it nobody can be told by their address')
    })
    file.hosts.forEach((entry, i) => {
      if (!hostEntryOf(entry)) ctx.addIssue({ code: 'custom', path: ['hosts', i], message: 'is not a host, such as wiki.example.test or wiki.example.test:8443' })
    })
  })

export interface RelayConfig extends Omit<z.infer<typeof ConfigFile>, 'hosts' | 'state' | 'certificates'> {
  hosts: HostEntry[]
  state: string
  certificates?: string
}

/** What is wrong with the file, one line for each place. */
export class ConfigProblem extends Error {
  override readonly name = 'ConfigProblem'
}

export const DEFAULT_CONFIG = process.platform === 'win32' ? join(process.env.ProgramData ?? 'C:\\ProgramData', 'Nexgile Relay', 'relay.json') : '/etc/nexgile-relay/relay.json'

export function parseConfig(text: string, folder: string): RelayConfig {
  let value: unknown
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new ConfigProblem('The file is not JSON.')
  }
  const read = ConfigFile.safeParse(value)
  if (!read.success) throw new ConfigProblem(read.error.issues.slice(0, 20).map((i) => `${i.path.map(String).join('.') || 'the file'}: ${i.message}`).join('\n'))
  const at = (path: string) => (isAbsolute(path) ? path : resolve(folder, path))
  const { hosts, state, certificates, ...rest } = read.data
  return { ...rest, hosts: hosts.map((h) => hostEntryOf(h)!), state: at(state ?? (process.env.NEXGILE_RELAY_STATE || 'state')), ...(certificates ? { certificates: at(certificates) } : {}) }
}

export function readConfig(path: string): RelayConfig {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    throw new ConfigProblem(`${path} cannot be read (${(err as NodeJS.ErrnoException).code ?? 'unknown'}).`)
  }
  return parseConfig(text, dirname(resolve(path)))
}

/** The secret's text; throws when it is not where the file says. */
export function secretOf(secret: Secret): string {
  if (typeof secret === 'string') return secret
  const text = 'env' in secret ? process.env[secret.env] : readFileSync(secret.file, 'utf8').replace(/\r?\n$/, '')
  if (!text) throw new ConfigProblem('A secret is empty.')
  return text
}
