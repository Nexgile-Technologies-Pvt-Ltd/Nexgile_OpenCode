/**
 * What an alarm says, as it may be kept and shown (BTN-4). Labels and links of a monitoring tool name servers and carry tokens, so
 * before anything is stored: credentials go by the rules every feedback text goes through (`maskSecretLines`, also
 * for `password: …`), addresses of web pages lose what stands behind `?` and `#`, email addresses are hidden, and so are
 * addresses of servers: IP addresses, names inside a network (`db-1.prod.internal`), a host with its port, and whatever a label
 * such as `instance` or `host` holds when it is an address. A server's short name (`web-01`) stays: it says where to look.
 */
import { isIPv6 } from 'node:net'
import { cutTo } from '@nexgile/platform-client'
import { maskSecretLines } from '@nexgile/shared/artifacts/secret-check'
import { maskPersonalData } from '@nexgile/shared/personal-data'
import { withoutQueries } from '../send.ts'

export const SERVER_HIDDEN = '[server hidden]'

const INSIDE = 'internal|local|localdomain|lan|corp|intranet|svc|home\\.arpa|consul|amazonaws\\.com|cloudapp\\.azure\\.com|windows\\.net|googleusercontent\\.com'
const V4 = String.raw`(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\w]|\.\d)(?:\/\d{1,2})?(?::\d{1,5}\b)?`
/** What may be an IPv6 address: `isIPv6` says whether it is one (`10:15:30` is a time). */
const V6 = /\[?(?<![\w:.])([0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7})(?:%\w+)?(?![\w:])\]?(?::\d{1,5}\b)?/gi
const MAC = String.raw`(?<![\w:-])(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}(?![\w:-])`
const NAME = String.raw`(?<![\w.@-])(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?\.)+(?:${INSIDE})(?![\w-]|\.[a-z])\.?(?::\d{1,5}\b)?`
const SERVERS = new RegExp(`${V4}|${MAC}|${NAME}`, 'gi')
/** An address of any kind: a web page keeps its name when it is one everybody can open. */
const ADDRESS = /\b([a-z][a-z0-9+.-]{0,30}):\/\/(?:[^\s/@]*@)?(\[[^\]\s]{0,60}\]|[^\s/:?#'"<>)\]]+)(:\d{1,5})?/gi
const isPublicName = (host: string): boolean => /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(host) && !new RegExp(`(?:^|\\.)(?:${INSIDE})$`, 'i').test(host)

function withoutServers(text: string): string {
  return text
    .replace(ADDRESS, (_all, scheme: string, host: string, port: string | undefined) => (/^https?$/i.test(scheme) && isPublicName(host) && !port ? `${scheme}://${host}` : `${scheme}://${SERVER_HIDDEN}`))
    .replace(V6, (found, address: string) => (/[0-9a-f]/i.test(address) && isIPv6(address) ? SERVER_HIDDEN : found))
    .replace(SERVERS, SERVER_HIDDEN)
}

/** Words of an alarm without credentials, servers and addresses of people. */
export function hideIn(text: string): string {
  const masked = maskSecretLines(withoutQueries(text), undefined, { named: true }).text
  return maskPersonalData(withoutServers(masked), { kinds: ['email'] }).text
}

const SERVER_KEY = /(?:^|[._-])(?:instance|host|hostname|host_?name|node|node_?name|server|server_?name|target|endpoint|addr|address|ip|ip_?address|machine|fqdn|peer|upstream|broker|bootstrap_servers)$/i
/** A label that is a credential by its name, whatever it holds: `token`, `x-api-key`, `Authorization`. */
export const SECRET_KEY = /(?:^|[^a-z])(?:token|secret|password|passwd|pwd|passphrase|api[_-]?key|access[_-]?key|private[_-]?key|authorization|credentials?|cookie|session(?:[_-]?id)?)$/i
export const SECRET_HIDDEN = '[hidden]'
/** `web-01` is a name; `web-01.shop.example`, `web-01:9100` and `localhost` with a port are where it can be reached. */
const REACHES = /^(?!https?:\/\/)[^\s/]*(?:\.[a-z0-9-]*[a-z][a-z0-9-]*|:\d{1,5})(?:[,\s/].*)?$/i

/** One label as `key: value`, hidden by its key too; at most `max` characters of the value. */
export function labelLine(key: string, value: string, max: number): { key: string; value: string } {
  const oneLine = value.replace(/\s+/g, ' ').trim()
  // the pair in one line, because `password: hunter2` is a credential by its name only
  const hiddenKey = hideIn(key)
  const shownKey = cutTo(hiddenKey.replace(/\s+/g, ' '), 100)
  if (SECRET_KEY.test(key)) return { key: shownKey, value: SECRET_HIDDEN }
  if (SERVER_KEY.test(key) && REACHES.test(oneLine)) return { key: shownKey, value: SERVER_HIDDEN }
  const pair = hideIn(`${key}: ${oneLine}`)
  return { key: shownKey, value: cutTo(pair.startsWith(`${hiddenKey}: `) ? pair.slice(hiddenKey.length + 2) : pair, max) }
}

/** Where a person can open the alarm in their tool: a public `https` address without a user name, a query or a port; else null. */
export function safeLink(link: string | null): string | null {
  if (!link || link.length > 4000) return null
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const kept = `https://${url.hostname}${url.pathname}`
  // a name inside a network is a server, and a path can carry a token
  return kept.length <= 1000 && hideIn(kept) === kept ? kept : null
}
