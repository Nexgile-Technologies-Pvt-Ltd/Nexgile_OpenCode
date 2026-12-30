/**
 * SRC-10 (#913): the relay's own file (JSON), which the customer writes and which never leaves their network. It says which
 * systems the relay reads, with their addresses and credentials, and which hosts it may call at all. docs/specs/connect-relay.md
 * explains each part to an administrator.
 *
 * - A **source** is one place: a space of Confluence, a library of SharePoint Server, or a folder of a file share. Its `ref` and its
 *   `name` are all that is told to Nexgile of it.
 * - A **Git server** (RPO-9) is one of `git`: its repositories that the relay passes requests to, and which of them may be pushed to.
 *   Its address is told to Nexgile, because Git in a workspace knows the repositories by it.
 * - A **Jira** is one of `jira`: its projects whose tickets Nexgile may read through the relay, and in which of them it may change
 *   something. Its address is told, because the tickets are opened with it.
 * - One of **`publish`** is a space of a Confluence that approved specs are published to. Its address and its key are told, because the
 *   pages are opened with them.
 * - One of **`systems`** (MCH-12) is what programs in a workspace may reach: a package server, an API or a database (systems/config.ts).
 * - **`hosts`** is checked before every connection to a system in the network, redirects included. It is a list of its own beside
 *   the addresses, so that a change of one line does not lead the relay to another system.
 * - A **secret** is `{ "env": "NAME" }`, `{ "file": "/path" }`, or the text itself. It is read when it is needed, so a new
 *   password works without a restart.
 *
 * What is wrong with the file is said with the place in it, and never with a value.
 */
import { readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { RELAY_GIT_KINDS, RELAY_LIMITS, RelaySourceRef } from '@nexgile/platform-client/schemas/relay'
import { z } from 'zod'
import { SPACE_KEY } from '../../platform-api/src/relay/confluence-requests.ts'
import { hostEntryOf, type HostEntry } from './hosts.ts'
import { SystemConfig, systemOf, type System } from './systems/config.ts'

const Secret = z.union([z.string().min(1).max(10_000), z.strictObject({ env: z.string().min(1).max(200) }), z.strictObject({ file: z.string().min(1).max(1000) })])
export type Secret = z.infer<typeof Secret>

const isWeb = (value: string): boolean => {
  const url = URL.parse(value)
  return url !== null && (url.protocol === 'https:' || url.protocol === 'http:') && url.username === '' && url.password === '' && url.search === '' && url.hash === ''
}
const Address = z.string().max(500).refine(isWeb, 'is not an address that begins with https:// (or http://), without a name or password in it')
/** One that Nexgile is told, as people in the network open it: `https://jira.example.test`, with the path if it has one. */
const Opened = Address.refine((v) => v.startsWith('https://'), 'is not an address that begins with https://')
const Name = z.string().min(1).max(RELAY_LIMITS.nameChars)
const SHORT_WORD = 'is not a short word of small letters, digits and "-", such as handbook or plant-files'
const Ref = z.string().refine((v) => RelaySourceRef.safeParse(v).success, SHORT_WORD)
const common = { ref: Ref, name: Name }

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

/** `group/project`, or `group/*` for all below a group. A server of another kind has no list of its repositories, so each is named. */
const REPOSITORY = /^[^\s/\\?#%*]+(?:\/[^\s/\\?#%*]+)*(?:\/\*)?$/
const isPath = (value: string) => REPOSITORY.test(value) && value.split('/').every((part) => part !== '.' && part !== '..')

const GitServerConfig = z.strictObject({
  ...common,
  kind: z.enum(RELAY_GIT_KINDS),
  address: Opened,
  /** The user name that belongs to the token. A token of a GitLab, or of a repository or project of Bitbucket, needs none. */
  account: z.string().min(1).max(200).regex(/^[^:\s]+$/, 'is not a user name').optional(),
  token: Secret,
  repositories: z
    .array(z.strictObject({ path: z.string().max(500).refine(isPath, 'is not a repository, such as group/project, or group/* for all of a group'), /** Whether it may be pushed to, and merge requests be made in it. */ push: z.boolean().default(false) }))
    .min(1)
    .max(RELAY_LIMITS.gitRepositories),
  /** What the server's webhook proves with that it is the server. */
  webhook: z.strictObject({ secret: Secret }).optional(),
})
export type GitServerConfig = z.infer<typeof GitServerConfig>

const JiraConfig = z.strictObject({
  ...common,
  address: Opened,
  /** A personal access token of an account that reads the projects. */
  token: Secret,
  /** One of an account that may change tickets too, used for that alone. Without it `token` does both. */
  writeToken: Secret.optional(),
  projects: z
    .array(z.strictObject({ key: z.string().regex(/^(?:\*|[A-Za-z][A-Za-z0-9_]{0,254})$/, 'is not the key of a project, such as SHOP, or * for each that the account sees'), /** Whether tickets may be made and changed in it. */ write: z.boolean().default(false) }))
    .min(1)
    .max(RELAY_LIMITS.trackerProjects),
})
export type JiraConfig = z.infer<typeof JiraConfig>

const PublishConfig = z.strictObject({
  ...common,
  address: Opened,
  /** The key of the one space. */
  space: z.string().regex(SPACE_KEY, 'is not the key of a space, such as SPECS'),
  /** A personal access token of an account that may add pages and attachments in the space. */
  token: Secret,
})
export type PublishConfig = z.infer<typeof PublishConfig>

/** `:8443`, `10.1.2.3:8443` or `[::1]:8443`. */
const LISTEN = /^(\[[0-9a-f:.]+\]|[a-z0-9][a-z0-9.-]*)?:(\d{1,5})$/i
const isOwn = (listen: string) => /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]):/i.test(listen)
const WebhooksConfig = z.strictObject({
  listen: z.string().max(300).refine((v) => Number(LISTEN.exec(v)?.[2] ?? 0) >= 1 && Number(LISTEN.exec(v)![2]) <= 65_535, 'is not an address with a port, such as :8443'),
  /** PEM files. Both can be missing only when nothing but a program of this computer can call. */
  certificate: z.string().min(1).max(1000).optional(),
  key: z.string().min(1).max(1000).optional(),
})
export interface WebhooksConfig {
  host: string | null
  port: number
  tls: { certificate: string; key: string } | null
}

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
    sources: z.array(SourceConfig).max(RELAY_LIMITS.sources).default([]),
    /** RPO-9: the Git servers that workspaces and Specs reach through this relay. */
    git: z.array(GitServerConfig).max(RELAY_LIMITS.gitHosts).default([]),
    /** The Jiras whose tickets are copied, and kept in step with work items, through this relay. */
    jira: z.array(JiraConfig).max(RELAY_LIMITS.trackers).default([]),
    /** The spaces of Confluence that approved specs are published to through this relay. */
    publish: z.array(PublishConfig).max(RELAY_LIMITS.trackers).default([]),
    /** RPO-9: where the webhooks of these servers are taken. Without it the relay opens no port. */
    webhooks: WebhooksConfig.optional(),
    /** MCH-12: what the commands of a workspace reach through this relay, once an Owner or Admin opened it in Nexgile. */
    systems: z.array(SystemConfig).max(RELAY_LIMITS.systems).default([]),
    directories: z.record(z.string(), DirectoryConfig).default({}),
    /** Whether Nexgile gets the addresses of pages, so that people can open the original from there. They hold the names of your servers. */
    links: z.boolean().default(false),
    /** Certificates to trust besides the well-known ones, as a PEM file: your own certificate authority. */
    certificates: z.string().min(1).max(1000).optional(),
    /** The folder of the relay's key and of its list of files; else `NEXGILE_RELAY_STATE`, which the image sets, or `state` beside this file. */
    state: z.string().min(1).max(1000).optional(),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>()
    for (const name of Object.keys(file.directories)) if (!/^[a-z0-9-]{1,40}$/.test(name)) ctx.addIssue({ code: 'custom', path: ['directories', name], message: SHORT_WORD })
    file.sources.forEach((source, i) => {
      const say = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: ['sources', i, path], message })
      if (seen.has(source.ref)) say('ref', 'is the ref of another source')
      seen.add(source.ref)
      if ('directory' in source && source.directory && !(source.directory in file.directories)) say('directory', 'is not one of "directories"')
      if (source.kind !== 'files') return
      if (source.permissions === 'windows' && !source.shareReaders) say('shareReaders', 'is missing: "everyone", or the groups that the share itself lets in')
      if (source.permissions === 'windows' && !source.directory) say('directory', 'is missing: without it nobody can be told by their address')
    })
    file.git.forEach((server, i) => {
      const say = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path: ['git', i, ...path], message })
      if (seen.has(server.ref)) say(['ref'], 'is the ref of another source or Git server')
      seen.add(server.ref)
      if (server.webhook && server.kind === 'generic') say(['webhook'], 'is for a GitLab or a Bitbucket: nothing is known of the webhooks of another server')
      if (server.webhook && !file.webhooks) say(['webhook'], 'needs "webhooks", which says where the server can call this relay')
      const paths = new Set<string>()
      server.repositories.forEach(({ path }, at) => {
        const group = path.endsWith('/*')
        const wrong = (message: string) => say(['repositories', at, 'path'], message)
        if (server.kind === 'generic' && group) wrong('names no repository: this server cannot say which there are')
        if (server.kind === 'gitlab' && !path.includes('/')) wrong('has no group: a repository of GitLab is group/project')
        if (server.kind === 'bitbucket' && path.split('/').length !== 2) wrong('is not PROJECT/repository, or PROJECT/* for all of a project')
        const same = server.kind === 'generic' ? path.replace(/\.git$/, '') : path.toLowerCase()
        if (paths.has(same)) wrong('is there twice')
        paths.add(same)
      })
    })
    file.jira.forEach((jira, i) => {
      const say = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path: ['jira', i, ...path], message })
      if (seen.has(jira.ref)) say(['ref'], 'is the ref of another source, Git server or Jira')
      seen.add(jira.ref)
      const keys = new Set<string>()
      jira.projects.forEach(({ key }, at) => {
        if (keys.has(key.toUpperCase())) say(['projects', at, 'key'], 'is there twice')
        keys.add(key.toUpperCase())
      })
      if (jira.writeToken && !jira.projects.some((p) => p.write)) say(['writeToken'], 'is of no use: "write" is true for no project')
    })
    file.publish.forEach(({ ref }, i) => {
      if (seen.has(ref)) ctx.addIssue({ code: 'custom', path: ['publish', i, 'ref'], message: 'is the ref of another source, Git server, Jira or space' })
      seen.add(ref)
    })
    if (file.jira.length + file.publish.length > RELAY_LIMITS.trackers) ctx.addIssue({ code: 'custom', path: ['publish'], message: `has too many: "jira" and "publish" have at most ${RELAY_LIMITS.trackers} together` })
    const reached = new Map<string, string>()
    file.systems.forEach((one, i) => {
      const say = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: ['systems', i, path], message })
      if (seen.has(one.ref)) say('ref', 'is the ref of another part of the file')
      seen.add(one.ref)
      const { hosts, port } = systemOf(one)
      for (const host of hosts) {
        const other = reached.get(`${host} ${port}`)
        if (other !== undefined && other !== one.ref) say('address', `is reached by a name and port that "${other}" has already`)
        reached.set(`${host} ${port}`, one.ref)
      }
    })
    if (file.webhooks) {
      const { listen, certificate, key } = file.webhooks
      const say = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: ['webhooks', path], message })
      if ((certificate === undefined) !== (key === undefined)) say(certificate === undefined ? 'certificate' : 'key', 'is missing: a certificate and its key belong together')
      else if (certificate === undefined && !isOwn(listen)) say('certificate', 'is missing: only a program of this computer (127.0.0.1) may call without one')
    }
    file.hosts.forEach((entry, i) => {
      if (!hostEntryOf(entry)) ctx.addIssue({ code: 'custom', path: ['hosts', i], message: 'is not a host, such as wiki.example.test or wiki.example.test:8443' })
    })
  })

export interface RelayConfig extends Omit<z.infer<typeof ConfigFile>, 'hosts' | 'state' | 'certificates' | 'webhooks' | 'systems'> {
  hosts: HostEntry[]
  systems: System[]
  webhooks: WebhooksConfig | null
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
  const { hosts, state, certificates, webhooks, systems, ...rest } = read.data
  const [, host, port] = LISTEN.exec(webhooks?.listen ?? '') ?? []
  const tls = webhooks?.certificate && webhooks.key ? { certificate: at(webhooks.certificate), key: at(webhooks.key) } : null
  return { ...rest, systems: systems.map(systemOf), webhooks: webhooks ? { host: host?.replace(/^\[|\]$/g, '') ?? null, port: Number(port), tls } : null, hosts: hosts.map((h) => hostEntryOf(h)!), state: at(state ?? (process.env.NEXGILE_RELAY_STATE || 'state')), ...(certificates ? { certificates: at(certificates) } : {}) }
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
