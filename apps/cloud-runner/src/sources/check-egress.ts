/**
 * WEB-16 step 7: `cloud-workspace:check-egress` `{ hosts }` → `{ allowed, refused, never }`, answered from the same
 * allow-list and matcher as RUN-09's gateway (`gatewayAllowList()`: its starting list, the provider hosts and
 * `NEXGILE_EGRESS_ALLOWED_DOMAINS`; `allowListAnswer`), so the shared screens can say before a source is saved
 * which of its hosts the gateway will refuse.
 *
 * Each entry is a host name or `host:port` (443 when no port is given). An IP address, an address with a scheme or
 * a path, or anything that is not a host name is refused, as the gateway refuses it. Each entry comes back as it was
 * given (trimmed), once. At most `CHECK_EGRESS_MAX_HOSTS` (20) entries a call. `never` holds the refused
 * ones that no organisation can allow either, with the reason: another port than 80 and 443, an IP address,
 * or the workspace itself (`localhost`).
 *
 * A host the list allows can still be refused at connect time when it resolves only to private addresses (RUN-09);
 * this check does not resolve names.
 */
import { isIP } from 'node:net'
import { CHECK_EGRESS_MAX_HOSTS } from '@nexgile/platform-client/internal'
import { CodedError } from '@nexgile/shared/protocol'
import { hostRefusal, normalizeHostName, type AllowEntry, type HostRefusal } from '../egress-allow-list.ts'

export const CHECK_EGRESS_BAD_ARGS = `cloud-workspace:check-egress takes { hosts: string[] } with 1 to ${CHECK_EGRESS_MAX_HOSTS} host names`

export interface EgressCheckAnswer {
  allowed: string[]
  refused: string[]
  never: { host: string; why: Exclude<SourceHostRefusal, 'host'> }[]
}

/** `workspace`: the address is the workspace's own machine, which Settings > Network access does not take. */
export type SourceHostRefusal = HostRefusal | 'workspace'

/** `localhost`, a name that ends in it, and the loopback addresses. */
const OWN_MACHINE = /^(?:(?:[^:]+\.)?localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0)\.?(?::\d+)?$|^\[::1?\](?::\d+)?$/i

/** `host` or `host:port` (port 1 to 65535): the normalized name and port, or null. */
export function parseCheckedHost(text: string): { host: string; port: number } | null {
  const match = /^([^:/?#@\s[\]]+)(?::(\d{1,5}))?$/.exec(text)
  if (!match) return null
  const host = normalizeHostName(match[1]!)
  const port = match[2] === undefined ? 443 : Number(match[2])
  if (!host || port < 1 || port > 65535) return null
  return { host, port }
}

/** Why the gateway refuses `text` (`host` or `host:port`), or null when it lets it through. */
export function checkedHostRefusal(allow: readonly AllowEntry[], text: string): SourceHostRefusal | null {
  const parsed = parseCheckedHost(text)
  const why = parsed ? hostRefusal(allow, parsed.host, parsed.port) : 'address'
  if (why === null) return null
  if (OWN_MACHINE.test(text)) return 'workspace'
  if (parsed) return why
  const address = /^\[(.+)\](?::\d+)?$/.exec(text)?.[1] ?? text.replace(/^([\d.]+):\d+$/, '$1')
  return isIP(address) ? 'address' : 'host'
}

export function checkEgress(allow: readonly AllowEntry[], args: unknown): EgressCheckAnswer {
  const hosts = (args && typeof args === 'object' ? (args as { hosts?: unknown }).hosts : undefined)
  if (!Array.isArray(hosts) || hosts.length === 0 || hosts.length > CHECK_EGRESS_MAX_HOSTS || !hosts.every(h => typeof h === 'string' && h.length <= 300)) {
    throw new CodedError('HANDLER_ERROR', CHECK_EGRESS_BAD_ARGS)
  }
  const answer: EgressCheckAnswer = { allowed: [], refused: [], never: [] }
  const seen = new Set<string>()
  for (const raw of hosts as string[]) {
    const text = raw.trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    const why = checkedHostRefusal(allow, text)
    if (why === null) answer.allowed.push(text)
    else answer.refused.push(text)
    if (why !== null && why !== 'host') answer.never.push({ host: text, why })
  }
  return answer
}
