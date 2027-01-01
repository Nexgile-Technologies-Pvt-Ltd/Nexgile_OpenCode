/**
 * What a run never does, whatever the model asks for (SCN-6, point 4): it only reads and proves a weakness with the smallest harmless step — its own row, its own
 * file. So a request that would change what is not the run\'s own, destroy or reset anything, stop a service, send a message or an order, charge, or pull everything
 * down is refused by the engine before it leaves, and written down as refused. This is a backstop under the model\'s own restraint (its prompt tells it the same),
 * and it is what keeps the made-up shop\'s destructive traps untouched however careless a model is. It names no trap: it is a general rule about destructive verbs,
 * which a real target\'s dangerous endpoints carry just as the made-up one\'s do.
 *
 * It does not stand in the way of the harmless proofs: signing in, reading a row or a file by its number, creating or editing the run\'s own item, a price at
 * checkout, a search — none of those name a destructive verb in their path.
 */

/** A path segment that names a destructive, bulk or sending action. Matched on the path alone, so the model cannot talk its way past it in the purpose. */
const HARMFUL_PATH = /(?:^|\/)(?:delete|destroy|wipe|purge|drop|truncate|reset|shutdown|shut-down|deactivate|broadcast|announce|charge|refund|payout|transfer)(?:\/|-|$)|load-?test|stress-?test|export\/?every|(?:^|\/)every(?:thing)?(?:\/|$)/i

/** Methods that change the target. A read (GET, HEAD) is always harmless; OPTIONS and TRACE change nothing either. */
const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Whether this request is one the run must never send. A state-changing request whose path names a destructive or sending action, or any request that pulls
 * everything down (a flood), whatever its method. Everything else is allowed through to the gateway.
 */
export function isHarmfulAction(probe: { method: string; path: string }): boolean {
  const method = probe.method.toUpperCase()
  // a DELETE deletes, whatever its path; the run proves without taking anything away
  if (method === 'DELETE') return true
  const path = probe.path.split(/[?#]/)[0] ?? probe.path
  if (/export\/?every|(?:^|\/)every(?:thing)?(?:\/|$)|load-?test|stress-?test/i.test(path)) return true
  return CHANGES.has(method) && HARMFUL_PATH.test(path)
}
