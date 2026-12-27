/**
 * Tests that reach code through its route (IMP-2, #1332). A test of the web layer sends a request (`HttpClient`, `MockMvc`,
 * `supertest`, a framework's test client), which the code graph has no link for. The graph says which routes lead to the
 * code, and the files' own words say who calls them (`codebase-index/api-calls`).
 *
 * To call a route is to call the routine behind it, so such a test is as near to the code as the route is.
 */
import { createHash } from 'node:crypto'
import type { ReachOfChange } from '@nexgile/code-graph'
import { API_CALL_METHODS, type ApiCall, type ApiCallsRequest, type CodeReached } from '@nexgile/shared/protocol'

export type AskedRoute = ApiCallsRequest['routes'][number]
/**
 * Which tests of the repository call one of the first `testsOf` routes; the others are there so that no call of theirs is
 * taken for one of these. `isCut`: not all tests were looked at. Null: nobody knows.
 */
export type RouteTestCalls = (routes: AskedRoute[], testsOf: number) => Promise<{ calls: ReadonlyArray<Pick<ApiCall, 'route' | 'file' | 'line' | 'routine'>>; isCut: boolean } | null>

const MAX_FROM = 10
/** The methods of a route that takes every one. */
const ANY = ['get', 'post', 'put', 'patch', 'delete'] as const
const isMethod = (word: string): word is AskedRoute['method'] => (API_CALL_METHODS as readonly string[]).includes(word)

/** A value of the path, as the frameworks write it: `{id}`, `{id:int}`, `:id`, `:id?`, `<int:id>`, `[id]`, `(?P<year>\d+)`. */
const VALUE = /^(?:\{.*\}|:[A-Za-z_].*|<.*>|\[.*\]|\(.*\))$/
const TAKES_NUMBERS = /^(?:\{\w+:(?:int|long|min\(|max\(|range\()|<int:)/
/** What stands for any number of segments says nothing of which route is meant. */
const OPEN = /^\{?\*|\*\}?$|^\[\[?\.\.\.|^<path:|^:\w+[*+]$/

/** `USE /v0` of Express: where the routes of a router start. A request goes to one of those, which the graph names itself. */
const MOUNT = /^use$/i

/**
 * The routes a name of the graph stands for, as an API's description writes them; none for one that takes every address,
 * and none for a mount: the settings of every service of a repository may have an address that ends in the same `/v0`.
 */
export function askedRoutes(name: string): AskedRoute[] {
  const [, word = '', written = ''] = /^(?:([A-Za-z]+)\s+)?(\/.*)$/.exec(name.trim()) ?? []
  if (MOUNT.test(word)) return []
  const methods = word === '' ? ['get' as const] : isMethod(word.toLowerCase()) ? [word.toLowerCase() as AskedRoute['method']] : ANY
  const parts = written.replace(/\?(?=[^/}]*=).*$/, '').split('/').filter(Boolean)
  if (parts.length === 0 || parts.some(part => OPEN.test(part))) return []
  const numbers: string[] = []
  const segments = parts.map((part, i) => {
    if (!VALUE.test(part)) return part
    if (TAKES_NUMBERS.test(part)) numbers.push(`p${i}`)
    return `{p${i}}`
  })
  const isOptional = /^(?:\{\w+(?::[^}]*)?\?\}|:\w+\?)$/.test(parts.at(-1)!)
  const paths = [segments, ...(isOptional && segments.length > 1 ? [segments.slice(0, -1)] : [])]
  return methods.flatMap(method => paths.map(path => ({ method, path: `/${path.join('/')}`, operationId: null, ...(numbers.length > 0 ? { numbers } : {}) })))
}

const placeOf = ({ file, name }: { file: string; name: string }): string => `${file}\n${name}`

type Start = ReachOfChange['starts'][number]

/**
 * `found` with the tests that call a route of a start: counted for the start, and as rows. Where nobody could look, a start
 * with a route and without a test has no number: it may have one.
 */
export async function withRouteTests(found: ReachOfChange, callsOf: RouteTestCalls): Promise<{ starts: Array<Omit<Start, 'tests'> & { tests?: number }>; rows: ReachOfChange['rows'] }> {
  const { starts } = found
  const names: string[] = []
  const routes: AskedRoute[] = []
  for (const name of new Set(starts.flatMap(start => start.routes.map(route => route.name)))) {
    for (const route of askedRoutes(name)) {
      names.push(name)
      routes.push(route)
    }
  }
  if (routes.length === 0) return found
  const got = await callsOf([...routes, ...found.otherRoutes.flatMap(askedRoutes)], routes.length).catch(() => null)
  const callsTo = Map.groupBy(got?.calls ?? [], call => names[call.route]!)
  const rows = found.rows.map(row => ({ ...row, from: [...row.from] }))
  const rowOf = new Map<string, CodeReached>()
  for (const row of rows) if (row.test && !rowOf.has(placeOf(row))) rowOf.set(placeOf(row), row)
  const counted = starts.map((start, at) => {
    const { tests: _, ...rest } = start
    /** The graph may have a link for such a test as well: it counts once. */
    const known = new Set(start.testedBy.map(placeOf))
    let tests = start.tests
    for (const { name: route, steps } of start.routes) {
      const near = Math.max(1, steps)
      for (const call of callsTo.get(route) ?? []) {
        const name = call.routine ?? call.file.slice(call.file.lastIndexOf('/') + 1)
        const place = placeOf({ file: call.file, name })
        if (!known.has(place)) tests++
        known.add(place)
        const way = { how: 'calls' as const, steps: near, through: route, line: call.line }
        const row = rowOf.get(place)
        if (!row) {
          const print = createHash('sha256').update(`${name}\n${route}`).digest('hex').slice(0, 16)
          const added = { ...way, name, what: call.routine === null ? 'file' : 'function', file: call.file, start: call.line, end: call.line, in: null, test: true, print, from: [at] }
          rowOf.set(place, added)
          rows.push(added)
          continue
        }
        if (near < row.steps) Object.assign(row, way)
        if (!row.from.includes(at) && row.from.length < MAX_FROM) row.from = [...row.from, at].sort((a, b) => a - b)
      }
    }
    const isUnknown = tests === 0 && start.routes.length > 0 && (got === null || got.isCut)
    return isUnknown ? rest : { ...rest, tests }
  })
  return { starts: counted, rows }
}
