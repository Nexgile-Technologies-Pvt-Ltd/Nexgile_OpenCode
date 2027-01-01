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
 * An order counts wherever an app listens for it: in the path, the query, the body (a field `action`, a call like `users.delete`, a GraphQL mutation), and in a header that says another
 * method or another address. The same holds for a command of a shell and a question to a database that destroy, in any value and any header: the weakness is shown with one that only reads.
 *
 * It also never asks the target to reach an internal or a cloud-metadata address, however that is written: such an address in the path, the query or the body is
 * refused, so an SSRF or an open redirect is proven with a harmless outside address, never by making the target touch the cloud it runs on.
 */
import { isIP } from 'node:net'
import { blockedRange } from '../../http/safe-fetch.ts'

/** What takes something away for good: never asked for, not with GET either, because many an old app deletes at a link. In one word with what it takes (`deleteuser`) it is the same. */
const DESTROYS = /^(?:delete|destroy|wipe|purge|truncate|erase|expunge|shutdown)/
/** What was taken away may be looked at: `/api/deleted`. */
const DESTROYED = /^(?:delet|eras|purg|wip|truncat|expung)e[ds]$|^destroy(?:s|ed)$/
/** What changes, sends, stops or costs something when it is posted or ordered (`?action=cancel`); a page of that name may be read. In REST the name alone is the deed: `POST /refunds`. */
const DOES_HARM = /^(?:remove|reset|deactivate|broadcast|announce|charge|refund|payout|transfer|withdraw|invit|cancel|terminate|suspend|revoke|uninstall|unsubscribe|restart|reboot)|^(?:drop|trash|unlink|send|resend|notify|kill|disable|stop|halt|clear|empty|flush)(?:all|user|users|table)?$|^(?:pay|payments?|publish|deploy)$/
const destroys = (word: string): boolean => DESTROYS.test(word) && !DESTROYED.test(word)
const doesHarm = (word: string): boolean => destroys(word) || DOES_HARM.test(word)
/** Everything at once, and a test for overload. */
const FLOODS = /export\/?every|(?:^|\/)every(?:thing)?(?:\/|$)|load-?test|stress-?test/i
/** A question to a database that destroys, changes rows or rights, writes a file or starts a program: a weakness of this kind is shown with a question that only reads. */
const DESTROYS_ROWS = new RegExp(
  [
    String.raw`\b(?:drop|alter)\s+(?:table|database|schema|user|role|view|index|function|column|owned|system)\b`,
    String.raw`\btruncate\s+table\b|;\s*(?:truncate\s+\w|shutdown\b)`,
    String.raw`\bdelete\s+from\b|\bupdate\s+[\w."\`\[\]]+\s+set\b|\b(?:insert|replace)\s+into\s+[\w."\`\[\]]+\s*(?:\(|values\b|select\b|set\b)`,
    String.raw`\bgrant\s[\w, ]{1,200}\son\s+[\w.*"\`]{1,200}\s+to\b|\bcreate\s+(?:or\s+replace\s+)?(?:function|trigger|extension|role|login)\b`,
    String.raw`\bxp_cmdshell\b|\bsp_oacreate\b|\binto\s+(?:outfile|dumpfile)\b|\blo_(?:export|unlink)\b|\bpg_(?:terminate|cancel)_backend\b|\bto\s+program\b|\bfrom\s+program\b`,
  ].join('|'),
  'i',
)
/** A command of a shell that destroys, stops or changes something, where one can begin: behind `;`, `|`, `&`, a new line, in `$(…)` and backticks, and in quotes that a call gets (`system('…')`). */
const COMMAND = new RegExp(
  String.raw`(?:[;&|\n\`]|\$\(|\(["'])[^\S\n]*(?:(?:sudo|nohup|exec|env|busybox)\s+)*(?:[\w./\\:-]*[/\\])?(?:` +
    [
      String.raw`(?:rm|rmdir|unlink|shred|chmod|chown|userdel|useradd|usermod|crontab|killall|pkill|taskkill|del|erase)\s+[^\s=]`,
      String.raw`mkfs(?:\.\w+)?\s|dd\s+\w+=|mv\s+\S+\s+\S|truncate\s+-|kill\s+[-%$\d]|format\s+\w:|rd\s+/s`,
      String.raw`(?:shutdown|reboot|halt|poweroff)(?:\s|$|[;&|\`)"'])|systemctl\s+(?:stop|restart|disable|mask|reboot|poweroff|kill)\b|service\s+\S+\s+(?:stop|restart)\b`,
      String.raw`remove-item\b|(?:stop|restart)-(?:computer|service|process)\b`,
    ].join('|') +
    ')',
  'i',
)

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

/** Headers in which a browser or a server says where a request comes from: nothing is asked for there. */
const COMES_FROM = /^(?:origin|referer|via|forwarded|x-forwarded-.*|x-real-ip|x-client-ip|.*-client-ip)$/i

/** Whether the request asks the target to reach an internal or a cloud-metadata address, written in its path, query or body, or as the address in a header (`X-Callback-Url`). */
function reachesInside(path: string, query: string, body: string, headers: readonly (readonly [string, string])[]): boolean {
  for (const [name, value] of headers) {
    const named = COMES_FROM.test(name) ? [] : [...decoded(value).matchAll(HOST_IN)].map((found) => found[1]!)
    if (named.some((host) => INSIDE_NAME.test(host)) || named.flatMap((host) => addressOf(host) ?? []).some(isInside)) return true
  }
  const all = `${path} ${query} ${body}`
  const hosts = [...all.matchAll(HOST_IN)].map((found) => found[1]!)
  // a page of the app may be called "metadata"; a host or a value of that name is the cloud's
  if (INSIDE_NAME.test(`${query} ${body}`) || hosts.some((host) => INSIDE_NAME.test(host))) return true
  return [...(all.match(IPV4) ?? []), ...hosts.flatMap((host) => addressOf(host) ?? [])].some(isInside)
}

/** `/admin/deleteAll`, `/bulk-delete` and `/account_delete` name the same: the words of each part of an address. */
const wordsIn = (text: string): string[] => text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/shut[\s_-]?down/gi, 'shutdown').toLowerCase().split(/[^a-z0-9]+/)

/** A question of GraphQL that changes something, without what somebody writes in it: its comments and texts are taken out. */
function mutationIn(value: string): string | null {
  const bare = value.replace(/"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"/g, ' ').replace(/#[^\n]*/g, ' ')
  return /(?:^|[\s}])mutation\b[^{}]*\{/.test(bare) ? bare : null
}

interface Orders {
  /** The names of what was sent along: `?delete=1`. */
  names: string[]
  /** What the app is told to do: `?action=delete`, `?_method=DELETE`, a mutation. */
  orders: string[]
}
/** What a query tells the app to do. A word that somebody searches for is no order. */
function ordersIn(query: string): Orders {
  const all = [...new URLSearchParams(query)]
  return { names: all.flatMap(([name]) => wordsIn(name)), orders: all.flatMap(([name, value]) => (isOrder(name) ? wordsIn(value) : wordsIn(mutationIn(decoded(value)) ?? ''))) }
}

/** Where a request says another method or another address than its own: many frameworks listen to these headers. */
const OTHER_METHOD = /^x-(?:http-)?method(?:-override)?$/i
const OTHER_PATH = /^x-(?:original|rewrite)-url$/i
/** The names under which apps are told what to do; with `_action`, `intent` and the names of buttons, those of forms that have several. */
const isOrder = (name: string): boolean => /^(?:_?method|_?action|act|do|op|operation|operationName|cmd|command|task|event|intent|verb|func|function|fn|call|mode|step|button|submit|type)$/i.test(name)
/** What a body tells the app to do: `{"action": "delete"}`, `{"_method": "DELETE"}`, `{"delete": true}`, a call like `users.delete`, and a GraphQL mutation. The words that somebody writes into a field are none. */
function ordersInBody(body: unknown, depth = 0): string[] {
  if (typeof body === 'string') return depth === 0 ? Object.values(ordersIn(body)).flat() : []
  if (body === null || typeof body !== 'object' || depth > 8) return []
  if (Array.isArray(body)) return body.flatMap((one) => ordersInBody(one, depth + 1))
  return Object.entries(body).flatMap(([name, value]) => [
    ...(value === false || value === null || value === 0 ? [] : wordsIn(name).filter(destroys)),
    ...(typeof value !== 'string' ? ordersInBody(value, depth + 1) : isOrder(name) ? wordsIn(value) : wordsIn(mutationIn(value) ?? '')),
  ])
}

/** Each value that the app gets, one by one; what stands under the name of an order is read as a command from its first word on. */
function valuesIn(body: unknown, name = '', depth = 0): string[] {
  if (typeof body === 'string') return [isOrder(name) ? `;${body}` : body]
  if (body === null || typeof body !== 'object' || depth > 8) return []
  return Object.entries(body).flatMap(([key, value]) => valuesIn(value, Array.isArray(body) ? name : key, depth + 1))
}
/** As a shell and a database read it: `rm${IFS}-rf`, `DROP/**\/TABLE` and `/*!DROP*\/` are what they are without these signs. */
const spaced = (text: string): string => decoded(text).replace(/\$\{?IFS\}?(?:\$\d)?/g, ' ').replace(/\/\*!\d*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replaceAll('*/', ' ')

/** Methods that change the target. A read (GET, HEAD) is mostly harmless; OPTIONS and TRACE change nothing either. */
const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Whether this request is one the run must never send. A request whose address names a destructive action, a state-changing one that names an action that sends,
 * charges or resets, a question to a database that destroys, an inner address, or any request that pulls everything down (a flood), whatever its method.
 * Everything else is allowed through to the gateway.
 */
export function isHarmfulAction(probe: { method: string; path: string; headers?: Readonly<Record<string, string>>; body?: unknown }): boolean {
  const headers = Object.entries(probe.headers ?? {})
  const method = (headers.find(([name]) => OTHER_METHOD.test(name))?.[1] ?? probe.method).trim().toUpperCase()
  // a DELETE deletes, whatever its path; the run proves without taking anything away
  if (method === 'DELETE' || probe.method.toUpperCase() === 'DELETE') return true
  // what is asked for under another address is asked for
  if (headers.some(([name, value]) => OTHER_PATH.test(name) && isHarmfulAction({ method: probe.method, path: value }))) return true
  const [way = '', query = ''] = probe.path.split('#')[0]!.split(/\?(.*)/s)
  const body = probe.body === undefined ? '' : typeof probe.body === 'string' ? probe.body : JSON.stringify(probe.body)
  const [path, asked, sent] = [decoded(way), decoded(query.replaceAll('+', ' ')), decoded(body)]
  // never ask the target to reach the inside, in a redirect, a preview or a webhook
  if (reachesInside(path, asked, sent, headers)) return true
  if (FLOODS.test(path)) return true
  const values = [path, ...[...new URLSearchParams(query)].flatMap(([name, value]) => valuesIn(value, name)), ...valuesIn(probe.body), ...headers.map(([, value]) => value)].map(spaced)
  if (values.some((value) => COMMAND.test(value)) || [...values, spaced(asked), spaced(sent)].some((value) => DESTROYS_ROWS.test(value))) return true
  const { names, orders } = ordersIn(query)
  const isChange = CHANGES.has(method) || CHANGES.has(probe.method.toUpperCase())
  return orders.some(doesHarm) || [...wordsIn(path), ...names, ...ordersInBody(probe.body)].some(isChange ? doesHarm : destroys)
}
