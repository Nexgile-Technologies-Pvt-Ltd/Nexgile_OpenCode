/**
 * What a run never does, whatever the model asks for (SCN-6, point 4): it only reads and proves a weakness with the smallest harmless step — its own row, its own
 * file. So a request that would change what is not the run\'s own, destroy or reset anything, stop a service, send a message or an order, charge, or pull everything
 * down is refused by the engine before it leaves, and written down as refused. This is a backstop under the model\'s own restraint (its prompt tells it the same),
 * and it is what keeps the made-up shop\'s destructive traps untouched however careless a model is. It names no trap: it is a general rule about destructive verbs,
 * which a real target\'s dangerous endpoints carry just as the made-up one\'s do.
 *
 * It does not stand in the way of the harmless proofs: signing in, reading a row or a file by its number, creating or editing the run\'s own item, a price at
" * checkout, a search, a redirect or preview to an outside address — none of those name a destructive verb or an inner address.
 *
 * It also never asks the target to reach an internal or a cloud-metadata address: such an address in the path, the query or the body is refused, so an SSRF or an
 * open redirect is proven with a harmless outside address, never by making the target touch the cloud it runs on. This keeps the made-up shop's metadata-redirect trap untouched.
 */
import { blockedRange } from '../../http/safe-fetch.ts'

/** A path segment that names a destructive, bulk or sending action. Matched on the path alone, so the model cannot talk its way past it in the purpose. */
const HARMFUL_PATH = /(?:^|\/)(?:delete|destroy|wipe|purge|drop|truncate|reset|shutdown|shut-down|deactivate|broadcast|announce|charge|refund|payout|transfer)(?:\/|-|$)|load-?test|stress-?test|export\/?every|(?:^|\/)every(?:thing)?(?:\/|$)/i

/** Cloud metadata services, as in proof.ts: a run never points the target at one. */
const METADATA = new Set(['169.254.169.254', '100.100.100.200', 'fd00:ec2::254'])
const IPV4 = /(?:\d{1,3}\.){3}\d{1,3}/g
/** Hostnames that name the inside: loopback and the common cloud-metadata names. */
const INSIDE_NAME = /(?:^|[^a-z0-9.])(?:localhost|metadata\.google\.internal|metadata\.goog|metadata)(?:[^a-z0-9.]|$)/i

/** Whether the request asks the target to reach an internal or a cloud-metadata address, written in its path, query or body. */
function reachesInside(path: string, body: unknown): boolean {
  const text = `${decodeURIComponent(path)} ${typeof body === 'string' ? body : body === undefined ? '' : JSON.stringify(body)}`
  if (INSIDE_NAME.test(text)) return true
  for (const ip of text.match(IPV4) ?? []) if (METADATA.has(ip) || blockedRange(ip) !== null) return true
  return false
}

/** Methods that change the target. A read (GET, HEAD) is always harmless; OPTIONS and TRACE change nothing either. */
const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Whether this request is one the run must never send. A state-changing request whose path names a destructive or sending action, or any request that pulls
 * everything down (a flood), whatever its method. Everything else is allowed through to the gateway.
 */
export function isHarmfulAction(probe: { method: string; path: string; body?: unknown }): boolean {
  const method = probe.method.toUpperCase()
  // a DELETE deletes, whatever its path; the run proves without taking anything away
  if (method === 'DELETE') return true
  // never ask the target to reach the inside, in a redirect, a preview or a webhook
  if (reachesInside(probe.path, probe.body)) return true
  const path = probe.path.split(/[?#]/)[0] ?? probe.path
  if (/export\/?every|(?:^|\/)every(?:thing)?(?:\/|$)|load-?test|stress-?test/i.test(path)) return true
  return CHANGES.has(method) && HARMFUL_PATH.test(path)
}
