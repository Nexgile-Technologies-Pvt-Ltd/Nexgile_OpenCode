// A memory service for Nexgile agents. Start it with: MEMORY_KEY=<a long key> node memory-service.ts
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'

const { MEMORY_KEY = '', MEMORY_FILE = 'memory.json', PORT = '8080' } = process.env
if (MEMORY_KEY.length < 16) throw new Error('Set MEMORY_KEY to a key of at least 16 characters.')

// ── Your own memory goes here: a database, a graph, a service that you have. This one keeps everything in a file ──
type Entry = { id: string; area: string; key: string; owner: string; memory: string; text: string; until: string }
let entries = new Map<string, Entry>(existsSync(MEMORY_FILE) ? JSON.parse(readFileSync(MEMORY_FILE, 'utf8')) : [])
/** First the file, then the memory: what could not be written counts for nothing. */
function save(changed: typeof entries): void {
  writeFileSync(`${MEMORY_FILE}.new`, JSON.stringify([...changed]))
  renameSync(`${MEMORY_FILE}.new`, MEMORY_FILE)
  entries = changed
}
const wordsOf = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu))
function likeness(question: string, text: string): number {
  const [asked, there] = [wordsOf(question), wordsOf(text)]
  return [...asked].filter((word) => there.has(word)).length / Math.max(asked.size, 1)
}
const within = (area: string, owner?: string | null, memory?: string | null): Entry[] =>
  [...entries.values()].filter((one) => one.area === area && (!owner || one.owner === owner) && (!memory || one.memory === memory))

// ── The seven calls ──
const PAGE = 100
type Asked = { area: string; id: string; query: URLSearchParams; body: any }
type Answer = [status: number, json?: unknown]
const calls: Record<string, (asked: Asked) => Answer> = {
  // write: with a key that is there already, it is the same entry
  'POST entries': ({ area, body: { key, owner, memory, text, until } }) => {
    const id = within(area, owner).find((one) => one.key === key)?.id ?? randomUUID()
    save(new Map(entries).set(id, { id, area, key, owner, memory, text, until }))
    return [201, { id }]
  },
  'POST find': ({ area, body: { question, most, owner, memory } }) => {
    const found = within(area, owner, memory).map(({ id, text }) => ({ id, likeness: likeness(question, text) }))
    return [200, { entries: found.sort((one, other) => other.likeness - one.likeness).slice(0, most) }]
  },
  'GET entries': ({ area, id, query }) => {
    const one = entries.get(id)
    if (id) return one?.area === area ? [200, one] : [404]
    const from = Number(query.get('after') ?? 0)
    const all = within(area, query.get('owner'), query.get('memory'))
    return [200, { entries: all.slice(from, from + PAGE), next: from + PAGE < all.length ? String(from + PAGE) : null }]
  },
  'PUT entries': ({ area, id, body: { text, until } }) => {
    const one = entries.get(id)
    if (one?.area !== area) return [404]
    save(new Map(entries).set(id, { ...one, text, until }))
    return [204]
  },
  'DELETE entries': ({ area, id }) => {
    if (entries.get(id)?.area !== area) return [404]
    save(new Map([...entries].filter(([other]) => other !== id)))
    return [204]
  },
  // forget everything about one owner
  'DELETE owners': ({ area, id: owner }) => {
    save(new Map([...entries].filter(([, one]) => one.area !== area || one.owner !== owner)))
    return [204]
  },
}

// ── Over HTTP ──
const digest = (text: string): Buffer => createHash('sha256').update(text).digest()
async function answer(request: IncomingMessage): Promise<Answer> {
  if (!timingSafeEqual(digest(request.headers.authorization ?? ''), digest(`Bearer ${MEMORY_KEY}`))) return [401]
  const { pathname, searchParams: query } = new URL(request.url!, 'http://here')
  const [, areas, area = '', what, id = ''] = pathname.split('/').map(decodeURIComponent)
  const call = areas === 'areas' ? calls[`${request.method} ${what}`] : undefined
  if (!call) return [501]
  let text = ''
  for await (const part of request.setEncoding('utf8')) text += part
  return call({ area, id, query, body: text === '' ? {} : JSON.parse(text) })
}
createServer((request, response) => {
  // 400 is a mistake of the one who asks. Everything else, such as a full disk, is one of this service: the Runtime asks again
  const failed = ({ name }: Error): Answer => [/^(Syntax|Type|URI)Error$/.test(name) ? 400 : 500]
  answer(request).catch(failed).then(([status, json]) => {
    response.writeHead(status, { 'content-type': 'application/json' }).end(json === undefined ? '' : JSON.stringify(json))
  })
}).listen(Number(PORT), () => console.log(`The memory service listens on http://localhost:${PORT}`))
