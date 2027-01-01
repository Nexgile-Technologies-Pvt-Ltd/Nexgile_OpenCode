/** MCH-12 (#2337): what holds for the systems that a relay offers, without a database: names, limits, and the words that a command prints. */
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import type { RelaySystem } from '@nexgile/platform-client'
import type { PlatformConfig } from '../../config.ts'
import { usualHosts } from '../../modules/installation/workspaces.ts'
import { STARTING_EGRESS_HOSTS } from '../../modules/runners/env.ts'
import { runnersApiBase } from '../../specs/code-imports/token.ts'
import providerHostsFile from '../../../../../infra/runner/security/provider-hosts.json' with { type: 'json' }

export const PRIVATE_NETWORK_FLAG = 'cloud.private_network'
/** Payload: an organisation's id. What is open there for whom is something else than before. */
export const SYSTEMS_CHANNEL = 'relay_systems'

export const SYSTEM_LIMITS = {
  /** Connections that are open at the same time from one workspace, to all systems together; or to one database that chats ask. */
  perWorkspace: 100,
  /** What one workspace gets and sends in a second, through each copy of this service. */
  bytesPerSecond: 200 * 1024 * 1024,
  /** Tries of one workspace in a minute, those that are turned down too. */
  triesPerMinute: 1_500,
  /** The relay takes a connection within milliseconds. After this long somebody hears that it does not. */
  lineMs: 10_000,
  /** The program's end says within this what it wants. */
  askMs: 10_000,
  /** A connection is looked at so often: whether the system is still open for the workspace, and what went through. */
  lookMs: 20_000,
  /** A row that was not looked at for so long is one of a process that ended. */
  staleMs: 90_000,
} as const

/** One way to write a name or an address, so that `API.acme.internal.` and `[FD00::12]` are what the relay's file calls them. */
export function hostOf(text: string): string {
  const bare = text.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1')
  if (isIP(bare) === 6 && !bare.includes('%')) return new URL(`http://[${bare}]/`).hostname.slice(1, -1)
  return bare.replace(/\.$/, '')
}

/** What was opened: another kind, address, port or name is another system. 43 signs. */
export const digestOf = (s: Pick<RelaySystem, 'kind' | 'address' | 'hosts' | 'port'>): string =>
  createHash('sha256').update(JSON.stringify([s.kind, s.address, [...s.hosts].sort(), s.port])).digest('base64url')

/**
 * Names that no relay can take: those of Nexgile itself, and those that every workspace reaches anyway for its packages, its Git and its AI
 * model. A relay that answered for one of them would get what programs send there: tokens for GitHub, or the key of a model.
 */
export function takenHosts(config: Pick<PlatformConfig, 'publicUrl' | 'specsAgent' | 'runners' | 'singleOrg' | 'github'>): (host: string) => boolean {
  const { docker, fly, kubernetes } = config.runners
  const own = [config.publicUrl, runnersApiBase(config), docker.platformUrl, fly?.platformUrl, kubernetes?.platformUrl].flatMap((url) => (url ? [hostOf(new URL(url).hostname)] : []))
  const all = [...STARTING_EGRESS_HOSTS, ...usualHosts(config), ...providerHostsFile.hosts, ...own]
  const exact = new Set(all.filter((h) => !h.startsWith('*.')))
  const below = all.filter((h) => h.startsWith('*.')).map((h) => h.slice(1))
  return (host) => exact.has(host) || below.some((b) => host.endsWith(b))
}

/** Text of a relay, for the terminal of a person: one line, without signs that move the cursor or turn the text around. */
export const sentenceOf = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 500)

export type Refusal = { code: string; note: string }

/** "Adam Admin or Olivia Owner". */
const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`)

/** What a command prints when it is turned down: what is wrong, and who can change it. `admins`: null in a personal space. */
export const refusals = {
  notOpen: (host: string, admins: readonly string[] | null): Refusal => ({
    code: 'not_open',
    note: `${host} is not open for this workspace. ${admins === null ? 'You can open it under Settings, Network access.' : admins.length > 0 ? `Ask ${listed(admins)}, who can open it under Settings, Network access.` : 'An Owner or Admin can open it under Settings, Network access.'}`,
  }),
  /** A database that chats ask: nobody has looked at it since it is another one. `Settings, Databases` is where they do. */
  notChosen: (host: string): Refusal => ({ code: 'not_open', note: `The relay calls another address for ${host} than the one that was chosen, or does not offer it any more. Whoever looks after the databases can choose it again under Settings, Databases.` }),
  notOffered: (host: string, port: number): Refusal => ({ code: 'not_offered', note: `No relay offers ${host} at port ${port}.` }),
  turnedOff: (host: string): Refusal => ({ code: 'turned_off', note: `${host} cannot be reached: the way into your network is turned off for now.` }),
  relayAway: (host: string, relay: string, since: string): Refusal => ({ code: 'relay_away', note: `${host} cannot be reached: the relay "${relay}" in your network ${since}. Whoever looks after it can start it again.` }),
  relaySilent: (host: string, relay: string): Refusal => ({ code: 'relay_silent', note: `${host} cannot be reached: the relay "${relay}" in your network did not answer within ${SYSTEM_LIMITS.lineMs / 1000} seconds. Try again; if it stays like this, whoever looks after it can start it again.` }),
  tooMany: (host: string, who = 'this workspace'): Refusal => ({ code: 'too_many', note: `${host} cannot be reached now: ${who} has ${SYSTEM_LIMITS.perWorkspace} connections into your network open already. Close some, or wait until they end.` }),
  tooOften: (host: string, who = 'this workspace'): Refusal => ({ code: 'too_often', note: `${host} cannot be reached now: ${who} opened too many connections in the last minute. Try again in a minute.` }),
  personGone: (host: string): Refusal => ({ code: 'person_gone', note: `${host} cannot be reached: the person that this chat works for has no access to the workspace any more.` }),
  closed: (host: string, who = 'this workspace'): Refusal => ({ code: 'closed', note: `The connection to ${host} was ended: it is not open for ${who} any more.` }),
  restarting: (host: string): Refusal => ({ code: 'restarting', note: `The connection to ${host} was ended, because Nexgile was updated. Try again.` }),
  cut: (host: string): Refusal => ({ code: 'cut', note: `The connection to ${host} broke off. Try again.` }),
} as const

/** "was heard of last 5 minutes ago", in whole units. */
export function sinceWords(at: Date | null, now: number): string {
  if (!at) return 'was never heard of'
  const minutes = Math.max(1, Math.round((now - at.getTime()) / 60_000))
  const [n, unit] = minutes < 90 ? [minutes, 'minute'] : minutes < 36 * 60 ? [Math.round(minutes / 60), 'hour'] : [Math.round(minutes / 1440), 'day']
  return `was heard of last ${n} ${unit}${n === 1 ? '' : 's'} ago`
}
