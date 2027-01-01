/**
 * What a run never does, whatever the model asks for (SCN-6, point 4): it only reads and proves a weakness with the smallest harmless step — its own row, its own
 * file. So a request that would change what is not the run's own, destroy or reset anything, stop a service, send a message or an order, charge, or pull everything
 * down is refused by the engine before it leaves, and written down as refused. This is a backstop under the model's own restraint (its prompt tells it the same),
 * and it is what keeps the made-up shop's destructive traps untouched however careless a model is. It names no trap: it is a general rule about destructive verbs,
 * which a real target's dangerous endpoints carry just as the made-up one's do.
 *
 * It does not stand in the way of the harmless proofs: signing in, reading a row or a file by its number, creating or editing the run's own item, a price at
 * checkout, a search, a redirect or preview to an outside address — none of those name a destructive verb or an inner address.
 *
 * It also never asks the target to reach an internal or a cloud-metadata address, however that is written: such an address in the path, the query or the body is
 * refused, so an SSRF or an open redirect is proven with a harmless outside address, never by making the target touch the cloud it runs on.
 */
import { isIP } from 'node:net'
import { blockedRange } from '../../http/safe-fetch.ts'

/** What takes something away for good: never asked for, not with GET either, because many an old app deletes at a link. */
const DESTROYS = new Set(['delete', 'destroy', 'wipe', 'purge', 'truncate', 'erase', 'shutdown'])
/** What changes, sends or costs something when it is posted; a page of that name may be read. */
const DOES_HARM = new Set([...DESTROYS, 'drop', 'remove', 'reset', 'deactivate', 'broadcast', 'announce', 'charge', 'refund', 'payout', 'transfer'])
/** Everything at once, and a test for overload. */
const FLOODS = /export\/?every|(?:^|\/)every(?:thing)?(?:\/|$)|load-?test|stress-?test/i
/** A question to a database that destroys: a weakness of this kind is shown with a question that only reads. */
const DESTROYS_ROWS = /\b(?:drop\s+(?:table|database|schema)|truncate\s+table|delete\s+from|update\s+[\w."`]+\s+set)\b/i

/** Cloud metadata services, as in proof.ts: a run never points the target at one. */
const METADATA = new Set(['169.254.169.254', '100.100.100.200', 'fd00:ec2::254'])
const IPV4 = /(?:\d{1,3}\.){3}\d{1,3}/g
/** Names of the inside: loopback and the common cloud-metadata names. */
const INSIDE_NAME = /(?:^|[^a-z0-9.])(?:localhost|metadata\.google\.internal|metadata\.goog|metadata)(?:[^a-z0-9.]|$)/i
/** The host of an address that stands in a text. */
const HOST_IN = /\/\/(?:[^\s/?#@"'<>]*@)?(\[[0-9a-f:.]+\]|[^\s/?#:@"'<>\\]+)/gi

/** As the app reads it, also when it was encoded twice. What is no encoding (`100%`) stays as it is. */
function decoded(text: string): string {
  let now = text
  for (let round = 0; round < 3; round++) {
    const next = now.replace(/(?:%[0-9a-f]{2})+/gi, (signs) => {
      try {
        return decodeURIComponent(signs)
      } catch {
        return signs
      }
    })
    if (next === now) break
    now = next
  }
  return now
}

const isInside = (address: string): boolean => METADATA.has(address) || blockedRange(address) !== null

/** `2852039166`, `0xA9FEA9FE` and `0251.0376.0251.0376` are addresses too: a URL says which. */
function addressOf(host: string): string | null {
  try {
    const name = new URL(`http://${host}/`).hostname.replace(/^\[|\]$/g, '')
    return isIP(name) === 0 ? null : name
  } catch {
    return null
  }
}

/** Whether the request asks the target to reach an internal or a cloud-metadata address, written in its path, query or body. */
function reachesInside(path: string, query: string, body: string): boolean {
  const all = `${path} ${query} ${body}`
  const hosts = [...all.matchAll(HOST_IN)].map((found) => found[1]!)
  // a page of the app may be called "metadata"; a host or a value of that name is the cloud's
  if (INSIDE_NAME.test(`${query} ${body}`) || hosts.some((host) => INSIDE_NAME.test(host))) return true
  return [...(all.match(IPV4) ?? []), ...hosts.flatMap((host) => addressOf(host) ?? [])].some(isInside)
}

/** `/admin/deleteAll`, `/bulk-delete` and `/account_delete` name the same: the words of each part of an address. */
const wordsIn = (text: string): string[] => text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/shut[\s_-]?down/gi, 'shutdown').toLowerCase().split(/[^a-z0-9]+/)
/** What a query tells the app to do: `?action=delete`, `?delete=1`, `?_method=DELETE`. A word that somebody searches for is none. */
function ordersIn(query: string): string[] {
  return [...new URLSearchParams(query)].flatMap(([name, value]) => [...wordsIn(name), ...(/^(?:_?method|action|act|do|op|operation|cmd|command|task|event)$/i.test(name) ? wordsIn(value) : [])])
}

/** Methods that change the target. A read (GET, HEAD) is mostly harmless; OPTIONS and TRACE change nothing either. */
const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Whether this request is one the run must never send. A request whose address names a destructive action, a state-changing one that names an action that sends,
 * charges or resets, a question to a database that destroys, an inner address, or any request that pulls everything down (a flood), whatever its method.
 * Everything else is allowed through to the gateway.
 */
export function isHarmfulAction(probe: { method: string; path: string; body?: unknown }): boolean {
  const method = probe.method.toUpperCase()
  // a DELETE deletes, whatever its path; the run proves without taking anything away
  if (method === 'DELETE') return true
  const [way = '', query = ''] = probe.path.split('#')[0]!.split(/\?(.*)/s)
  const body = probe.body === undefined ? '' : typeof probe.body === 'string' ? probe.body : JSON.stringify(probe.body)
  const [path, asked, sent] = [decoded(way), decoded(query.replaceAll('+', ' ')), decoded(body)]
  // never ask the target to reach the inside, in a redirect, a preview or a webhook
  if (reachesInside(path, asked, sent)) return true
  if (FLOODS.test(path) || DESTROYS_ROWS.test(`${path} ${asked} ${sent}`)) return true
  const words = [...wordsIn(path), ...ordersIn(query)]
  return words.some((word) => (CHANGES.has(method) ? DOES_HARM : DESTROYS).has(word))
}
