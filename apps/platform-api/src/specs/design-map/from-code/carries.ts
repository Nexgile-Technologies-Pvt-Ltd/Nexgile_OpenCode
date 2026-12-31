/**
 * DGN-1: what goes over an arrow, as the code of the part that it starts at shows it: "orders, prices" over a call to another service,
 * "order placed" over a queue, the tables over a query. No model is asked, so the same code says the same words.
 *
 * - **To a part that runs:** the first word of each path that is asked at its address. Which address is which part is known from the setting
 *   that holds it (`CATALOG_URL`), and from the names that the code gives that setting.
 * - **To a store of messages:** the names of what is published and read.
 * - **To a database:** the tables of its statements and of its definitions. **To values in memory:** what stands before the first colon of a key.
 *
 * Only words made of letters leave this file: no address, no user, no password, no number, and nothing of a path after its first word.
 * What the code does not show has no words, and nothing is guessed. Pure.
 */
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { WORD_CHARS } from '../facts.ts'
import type { FoundPart } from './find.ts'
import { LEFT_OUT, nameOf } from './manifests.ts'
import { asCodeSays, asSettingsAreNamed } from './reached.ts'

/** Files of code that are read for it: of one part (at least `few`, however many parts there are), of no part alone, and of a whole system; characters of one. */
export const CARRY_FILES = { part: 40, few: 4, shared: 60, all: 400 } as const
export const CARRY_BYTES = 128 * 1024
/** Things that one arrow names. */
const THINGS = 3

export const SOURCE = /\.(?:[cm]?[jt]sx?|py|rb|php|go|rs|java|kt|kts|scala|cs|vb|dart|swift|ex|exs|sql|prisma)$|(?:^|\/)(?:application|bootstrap)[\w-]{0,40}\.(?:ya?ml|properties)$/i
/** Files where a part speaks to others, by what they are called. */
const SPEAKS = /client|gateway|api|http|request|fetch|service|remote|proxy|bff|event|messag|queue|topic|publish|subscri|consum|produc|bus|broker|repo(?:sitor)|store|db|database|sql|quer|schema|model|entit|table|cache|redis|config|setting|env/i

export const lies = (path: string, folder: string) => folder === '' || path === folder || path.startsWith(`${folder}/`)

/** The files of a repository that say what goes over the arrows of these parts, `most` at the most: of each part some, those that speak to others by their name first. */
export function filesThatSpeak(repository: string, paths: Iterable<string>, parts: readonly FoundPart[], most: number = CARRY_FILES.all): string[] {
  const all = [...paths].filter((p) => SOURCE.test(p) && !LEFT_OUT.test(p) && !isTestPath(p) && !/\.d\.ts$|\.min\.js$/.test(p))
  const depth = (p: string) => p.split('/').length
  const rank = (p: string) => (SPEAKS.test(nameOf(p)) ? 0 : SPEAKS.test(p) ? 1 : 2)
  all.sort((a, b) => rank(a) - rank(b) || depth(a) - depth(b) || (a < b ? -1 : 1))
  const out = new Set<string>()
  const own = parts.filter((p) => p.kind !== 'piece').flatMap((p) => p.code.filter((c) => c.repository === repository).map((c) => c.path))
  // what is shared says who uses a setting that all of them have
  const settings = parts.flatMap((p) => [...new Set((p.reaches ?? []).map((r) => r.setting))])
  if (new Set(settings).size < settings.length) for (const p of all.filter((path) => !own.some((f) => lies(path, f))).slice(0, Math.min(CARRY_FILES.shared, Math.floor(most / 2)))) out.add(p)
  const speaking = parts.filter((p) => p.uses.length > 0)
  // one that no start file shows an arrow of may name in its code whom it asks (reached.ts)
  const silent = parts.filter((p) => p.uses.length === 0 && (p.kind === 'application' || p.kind === 'service' || p.kind === 'job'))
  const ofEach = Math.min(CARRY_FILES.part, Math.max(CARRY_FILES.few, Math.floor(CARRY_FILES.all / Math.max(1, speaking.length + silent.length))))
  for (const part of [...speaking, ...silent]) {
    let left = ofEach
    const folders = part.code.filter((c) => c.repository === repository).map((c) => c.path)
    for (const path of all) {
      if (left === 0 || out.size >= most) break
      if (!folders.some((f) => lies(path, f))) continue
      out.add(path)
      left--
    }
  }
  return [...out]
}

/** Without what stands in remarks: words there are no code. By hand and not by one expression, which a file of nothing but open remarks would keep busy. */
export function withoutRemarks(text: string): string {
  let out = ''
  let at = 0
  for (;;) {
    const open = text.indexOf('/*', at)
    const end = open < 0 ? -1 : text.indexOf('*/', open + 2)
    if (end < 0) break
    // `'/orders/*'` is a path
    if (open > 0 && !/[\s;{}(),]/.test(text[open - 1]!)) {
      out += text.slice(at, open + 2)
      at = open + 2
      continue
    }
    out += `${text.slice(at, open)} `
    at = end + 2
  }
  return (out + text.slice(at)).replace(/(^|[\s;{}(])(?:\/\/|#(?![[{])|--\s)[^\n]*/g, '$1')
}
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A name of the code as words: `OrderPlaced`, `order.placed.v1` and `order_placed` are "order placed". Null for what is no name. */
export function thingOf(name: string): string | null {
  const words = name
    .slice(0, 120)
    .replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '' && !/^v?\d+$/i.test(w))
    .map((w) => w.toLowerCase())
  // an id, a key, or a word that somebody made up for a machine
  if (words.length === 0 || words.length > 4 || words.some((w) => /\d/.test(w) || w.length > 24)) return null
  const said = words.join(' ')
  return (said.match(/\p{L}/gu) ?? []).length < 3 ? null : said
}

/** What a path asks for: `/api/v1/orders/42/lines` is "orders". */
const NO_THING = /^(?:api|apis|rest|rpc|graphql|internal|public|private|v\d+(?:\.\d+)?|health(?:z|check)?|live(?:ness)?|ready(?:z|ness)?|ping|status|metrics|version|index|static|assets)$/i
export function thingOfPath(path: string): string | null {
  for (const part of path.split(/[?#]/)[0]!.split('/')) {
    if (part === '' || NO_THING.test(part)) continue
    // `:id`, `{id}`, `${id}`: what comes before it said nothing
    if (!/^[a-z][a-z_-]*$/i.test(part)) return null
    return thingOf(part)
  }
  return null
}

/** The words of an arrow: the things that are named most, each once, as many as fit. */
function wordOf(things: ReadonlyMap<string, number>): string | null {
  // of those that are named as often, the first
  const order = [...things].sort((a, b) => b[1] - a[1]).map(([thing]) => thing)
  const out: string[] = []
  for (const thing of order) if (out.length < THINGS && [...out, thing].join(', ').length <= WORD_CHARS) out.push(thing)
  return out.length === 0 ? null : out.join(', ')
}

/** The names that the code gives a setting: `const catalog = process.env.CATALOG_URL`, `catalogUrl: env.CATALOG_URL`. */
function namesOfSetting(texts: readonly string[], setting: string): Set<string> {
  const names = new Set([setting])
  const given = new RegExp(`\\b([A-Za-z_$][\\w$]*)[ \\t]{0,20}(?::[ \\t]{0,20}[\\w<>[\\]|]{1,40}[ \\t]{0,20})?(?::=|[:=])[^\\n;,:={}]{0,120}?\\b${escaped(setting)}\\b`, 'g')
  // a name that any code has says nothing
  for (const text of texts) for (const m of text.matchAll(given)) if (m[1]!.length > 3 && !/^(?:const|value|config|options|return|base|host|this|self|type|name|string|baseUrl|baseURL|base_url)$/.test(m[1]!)) names.add(m[1]!)
  return names
}

const PATH = String.raw`(\/[A-Za-z][^'"\`\s?#]{0,120})`
/** `<Page<Product>>`, of which the inner one is no longer than a line. */
const TYPES = String.raw`(?:<[^()\n]{0,160}>)?`
const VERB = String.raw`(?:['"](?:GET|POST|PUT|PATCH|DELETE|HEAD)['"]\s*,\s*)`
const CALL = new RegExp(String.raw`\.(?:(?:get|post|put|patch|delete|head|request|fetch|send)${TYPES}\(\s*|\w{2,30}${TYPES}\(\s*${VERB})f?['"\`]${PATH}`, 'g')
/** `CATALOGUE_URL` is the address of what the code calls `catalogue`. */
const clientOf = (setting: string): string | null => {
  const words = setting.toLowerCase().replace(/^(?:next_public|vite|react_app|public)_/, '').replace(/_(?:base_?)?(?:url|uri|host|hostname|address|addr|endpoint|origin|server)$/, '').replace(/_(?:service|svc|api)$/, '').split('_').filter((w) => w !== '')
  const name = words.map((w, i) => (i === 0 ? w : w[0]!.toUpperCase() + w.slice(1))).join('')
  return name.length < 4 ? null : name
}

/** What is asked at the address in these settings; `others`: the settings that hold the addresses of other parts. */
function calledPaths(texts: readonly string[], settings: readonly string[], others: readonly string[]): Map<string, number> {
  const things = new Map<string, number>()
  const add = (path: string) => {
    const thing = thingOfPath(path)
    if (thing) things.set(thing, (things.get(thing) ?? 0) + 1)
  }
  const given = [...new Set(settings.flatMap((s) => [...namesOfSetting(texts, s)]))]
  const names = given.map(escaped).join('|')
  // a client that has the name of the setting, or the one that the code gives it: `orders.ask('GET', '/orders')`
  const clients = [...new Set([...given, ...settings.flatMap((s) => clientOf(s) ?? [])])].map(escaped).join('|')
  const asked = new RegExp(String.raw`\b(?:${clients})(?:Client|Api|API|Service|Gateway)?(?:\(\))?\.\w{2,30}${TYPES}\(\s*${VERB}?(?:f?['"\`]${PATH}|([a-z_]\w{2,40})\b)`, 'g')
  const foreign = others.length === 0 ? null : new RegExp(`\\b(?:${[...new Set(others.flatMap((s) => [...namesOfSetting(texts, s)]))].map(escaped).join('|')})\\b`)
  const own = new RegExp(`\\b(?:${names})\\b`)
  const after = new RegExp(String.raw`\{[^}\n]{0,60}\b(?:${names})\b[^}\n]{0,20}\}${PATH}|\b(?:${names})\b[\w.()!]{0,20}\s*\+\s*f?['"\`]${PATH}|new URL\(\s*['"\`]${PATH}['"\`]\s*,[^)\n]{0,60}\b(?:${names})\b`, 'g')
  for (const text of texts) {
    let byClient = 0
    for (const m of text.matchAll(asked)) {
      // the path may have a name of its own: `const path = '/baskets/…'`
      const path = m[1] ?? new RegExp(String.raw`\b${m[2]!}\s{0,3}=\s{0,3}f?['"\`]${PATH}`).exec(text)?.[1]
      if (path === undefined) continue
      add(path)
      byClient++
    }
    if (byClient > 0 || !own.test(text)) continue
    let found = 0
    for (const m of text.matchAll(after)) {
      add((m[1] ?? m[2] ?? m[3])!)
      found++
    }
    // a client that was made with the address asks for paths alone; of two addresses in one file nobody can say whose they are
    if (found === 0 && foreign?.test(text) !== true) for (const m of text.matchAll(CALL)) add(m[1]!)
  }
  return things
}

const PUBLISHED = /\b(?:publish|publishEvent|publishMessage|produce|sendToQueue|sendMessage|enqueue|subscribe|consume|basicPublish|basic_publish|xadd|xAdd|XAdd|convertAndSend|assertQueue|assertExchange|queue_declare)(?:<[^>\n]{0,80}>)?\(\s*(?:['"`]([A-Za-z][\w.:/-]{2,100})['"`]|new\s+([A-Z]\w{3,60})\b)/g
const TOPIC = /\b(?:topics?|queue|queueName|channel|stream|routingKey|routing_key|eventType|event_type)\s*[:=]\s*\[?\s*['"`]([A-Za-z][\w.:/-]{2,100})['"`]/g
/** `queue.send('order.placed', …)`, `events.on('order.placed', …)`: words that say little by themselves, at something that is called a queue. */
const TOLD = /\b\w{0,30}(?:queue|bus|broker|events?|producer|publisher|consumer|channel|topic|stream)\w{0,20}\.(?:send|listen|emit|on|add|push|process|pull|handle|dispatch|notify|tell)(?:<[^>\n]{0,80}>)?\(\s*['"`]([A-Za-z][\w.:/-]{2,100})['"`]/gi
function messages(texts: readonly string[]): Map<string, number> {
  const things = new Map<string, number>()
  for (const text of texts) {
    for (const m of [...text.matchAll(PUBLISHED), ...text.matchAll(TOPIC), ...text.matchAll(TOLD)]) {
      const thing = thingOf((m[1] ?? m[2])!)
      if (thing) things.set(thing, (things.get(thing) ?? 0) + 1)
    }
  }
  return things
}

const TABLES = [
  /\bselect\b[^;'"`]{0,800}?\bfrom\s+(?:only\s+)?([a-z_][\w.]*)/gi,
  /\binsert\s+into\s+([a-z_][\w.]*)/gi,
  /\bupdate\s+([a-z_][\w.]*)\s+(?:as\s+\w+\s+)?set\b/gi,
  /\bdelete\s+from\s+([a-z_][\w.]*)/gi,
  /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?([a-z_][\w.]*)/gi,
  /\bjoin\s+([a-z_][\w.]*)\s+(?:(?:as\s+)?\w+\s+)?(?:on|using)\b/gi,
  /\b(?:pgTable|mysqlTable|sqliteTable)\(\s*['"`]([a-z_]\w*)['"`]/g,
  /@(?:Entity|Table)\(\s*(?:name\s*=\s*)?['"]([A-Za-z_]\w*)['"]/g,
  /^[ \t]{0,8}model[ \t]+([A-Z]\w*)[ \t]*\{/gm,
  /__tablename__\s*=\s*['"]([a-z_]\w*)['"]/g,
  /\b(?:table|collection|getCollection|from)(?:<[^>()\n]{0,80}>)?\(\s*['"`]([a-z_]\w*)['"`]\s*\)/g,
]
/** What stands where a table does and is none. */
const NO_TABLE = /^(?:select|unnest|lateral|values|generate_series|information_schema|pg_\w+|jsonb?_\w+|the|a|an|this|that|it|dual|if|exists|migrations?|schema_migrations|\w+_migrations)$/i
function tables(texts: readonly string[]): Map<string, number> {
  const things = new Map<string, number>()
  for (const text of texts) {
    for (const pattern of TABLES) {
      for (const m of text.matchAll(pattern)) {
        const table = m[1]!.split('.').at(-1)!
        const thing = NO_TABLE.test(table) || NO_TABLE.test(m[1]!.split('.')[0]!) ? null : thingOf(table)
        if (thing) things.set(thing, (things.get(thing) ?? 0) + 1)
      }
    }
  }
  return things
}

const KEYS = /\.(?:get|set|del|expire|hget|hset|hgetall|incr|setex|sadd|zadd|lpush|rpush|exists)\w*\(\s*f?['"`]([a-z][a-z_-]{2,40}):/gi
function keysInMemory(texts: readonly string[]): Map<string, number> {
  const things = new Map<string, number>()
  for (const text of texts) {
    for (const m of text.matchAll(KEYS)) {
      const thing = thingOf(m[1]!)
      if (thing) things.set(thing, (things.get(thing) ?? 0) + 1)
    }
  }
  return things
}

const MESSAGES = /^(?:Kafka|RabbitMQ|NATS)$/
/** What known.ts and find.ts say of one that is called a queue. */
const MESSAGES_LINE = 'Messages between parts'
const MEMORY = /^(?:Redis|Memcached)$/
const DATABASE = /^(?:PostgreSQL|MySQL|SQL Server|Oracle Database|Firebird|MongoDB|ClickHouse|Cassandra|DynamoDB)$/

/** The parts of one repository with the arrows that their code has (reached.ts) and the words for them, by the texts of `filesThatSpeak`. */
export function withWords(repository: string, found: readonly FoundPart[], sources: ReadonlyMap<string, string>): FoundPart[] {
  const plain = new Map([...sources].map(([path, text]) => [path, withoutRemarks(text.slice(0, CARRY_BYTES))]))
  const parts = asCodeSays(repository, asSettingsAreNamed(repository, found, plain), plain)
  const byKey = new Map(parts.map((p) => [p.key, p]))
  return parts.map((part) => {
    const folders = part.code.filter((c) => c.repository === repository).map((c) => c.path)
    // `packages/bus` that a part uses speaks for it to the queue, but only the part names what it sends: its own folder is enough
    const texts = [...plain].filter(([path]) => folders.some((f) => lies(path, f))).map(([, text]) => text)
    if (texts.length === 0) return part
    const words = part.uses.flatMap((key) => {
      const to = byKey.get(key)
      if (!to || to.kind === 'piece') return []
      const settingsOf = (is: (k: string) => boolean) => (part.reaches ?? []).filter((r) => is(r.key)).map((r) => r.setting)
      const product = to.product ?? to.name
      const own = settingsOf((k) => k === key)
      const others = settingsOf((k) => k !== key && byKey.get(k)?.kind !== 'store')
      const things = to.kind === 'store' ? (MESSAGES.test(product) || to.line === MESSAGES_LINE ? messages(texts) : MEMORY.test(product) ? keysInMemory(texts) : DATABASE.test(product) ? tables(texts) : new Map<string, number>()) : own.length > 0 ? calledPaths(texts, own, others) : new Map<string, number>()
      const word = wordOf(things)
      return word === null ? [] : [{ key, word }]
    })
    return words.length === 0 ? part : { ...part, words: [...(part.words ?? []), ...words] }
  })
}
