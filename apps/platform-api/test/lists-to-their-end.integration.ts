/**
 * Every list that comes in pages is read to its end: nothing is left out, nothing stands there twice.
 *
 * A page says where the next one begins. That goes wrong when many entries came in one moment and the place holds the moment alone, or less of it than the database knows; when the place holds
 * a name and a long one has no room in it; and when the entry on which it rests is taken away before the next page is asked for. So each list gets many entries of one moment, each with the
 * longest name it may have (`helpers/same-again.ts`), and is read page by page, once as it is and once with the last entry of the first page taken away behind it.
 *
 * It knows no list: it takes every route that reads and has a place in its query, and makes its entries of the one that the fixture of the route made. Where that does not work, the list is not
 * looked at, and `LEAST` says how many are. A new list is read here by itself.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type AnyRouteDef, responseKind, ROUTES, type RouteDef } from '@nexgile/platform-client'
import { everyRoute, type EveryRoute } from './helpers/every-route.ts'
import { requestFor } from './helpers/isolation.ts'
import { type Copies, IS_ID, SameAgain } from './helpers/same-again.ts'
import { twoOrgs, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'

type Json = Record<string, unknown>
const PLACES = ['cursor', 'after', 'before', 'offset'] as const
/** Entries of a page, where a page can be asked for that is so small. */
const PAGE = 7
const ENTRIES = 24
/** Entries where the list says itself how long a page is: 100 at most. */
const MANY = 130
/** So many lists are looked at at least. */
const LEAST = 118

/** Their place is a number of rows, so one that is taken away before it moves the others up. Whoever reads them asks for the last row once more, and sees it (`counts` in `paged-list.ts`, `readOnFrom`). */
const COUNTS: ReadonlySet<string> = new Set([
  'orgs.people.list', 'budgets.report', 'benefit.lines', 'roles.holders', 'ruleSets.places', 'orgPlugins.list', 'studio.access.shut', 'studio.access.people', 'studio.access.personProjects', 'studio.groups.list', 'studio.groups.get',
  'studio.units.people', 'studio.registry.list', 'studio.findings.agents',
])
/** With these none is taken away. */
const STAY: Readonly<Record<string, string>> = {
  'companyMap.history': 'what was decided stays as long as the organisation',
  'companyMap.draftRuns.list': 'a run is forgotten 90 days after its end',
  'specs.outsideActions.lists': 'when the list is gone, the time in its id says where it stood, and the copies here have ids that are newer than they are',
  'studio.findings.audit': 'a finding goes with its project, or as one of the oldest when there are too many',
}
/** Each with its reason. */
const LEFT_OUT: Readonly<Record<string, string>> = {
  'specs.ruleChecks.mine': 'its page is the work for one sitting: what is left comes when the first ones are answered',
}

let all: EveryRoute
let again: SameAgain
beforeAll(async () => {
  all = await everyRoute('pages')
  again = await SameAgain.of(all.w.t.admin)
}, 120_000)
afterAll(() => all?.close(), 60_000)

const at = (value: unknown, path: readonly string[]): unknown => path.reduce<unknown>((v, key) => (v as Json | null | undefined)?.[key], value)
const isThing = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The lists in an answer, `items` first, then the longest. */
function listsIn(value: unknown, path: string[] = []): Array<{ path: string[]; items: Json[] }> {
  if (Array.isArray(value)) return value.length > 0 && isThing(value[0]) ? [{ path, items: value as Json[] }] : []
  const found = !isThing(value) || path.length > 1 ? [] : Object.entries(value).flatMap(([key, v]) => listsIn(v, [...path, key]))
  return path.length > 0 ? found : found.toSorted((a, b) => Number(b.path[0] === 'items') - Number(a.path[0] === 'items') || b.items.length - a.items.length)
}
/** What an entry can be known by, its own id first. */
function namesIn(item: unknown, path: string[] = []): Array<{ path: string[]; value: string }> {
  if (!isThing(item)) return []
  const own = Object.entries(item).flatMap(([key, v]) => (typeof v === 'string' && (IS_ID.test(v) || (path.length === 0 && /^(id|key|name)$/.test(key) && v.length > 2)) ? [{ path: [...path, key], value: v }] : []))
  const first = (one: { path: string[]; value: string }) => (one.path[0] === 'id' ? 0 : IS_ID.test(one.value) ? 1 : 2)
  return [...own.toSorted((a, b) => first(a) - first(b)), ...(path.length > 1 ? [] : Object.entries(item).flatMap(([key, v]) => namesIn(v, [...path, key])))]
}
/** Where the next page begins, by what the page says. Null: this was the last one. Undefined: it does not say. */
function nextOf(body: Json, items: readonly Json[], read: number, place: string): string | null | undefined {
  const key = Object.keys(body).find((one) => /^next(Cursor|Offset)?$/.test(one))
  if (key) return body[key] === null || body[key] === undefined ? null : String(body[key])
  const isMore = Object.entries(body).find(([one, v]) => /^(more|isMore|hasMore)$/.test(one) && typeof v === 'boolean')?.[1]
  if (isMore !== undefined) return isMore === true && items.length > 0 ? String(items.at(-1)!.id) : null
  return place === 'offset' ? (items.length > 0 ? String(read) : null) : undefined
}

test('every list that comes in pages is read to its end', async () => {
  const { w } = all
  let ctx: TwoOrgContext = all.ctx
  const [read, wrong]: [string[], string[]] = [[], []]
  for (const [id, route] of Object.entries(ROUTES) as Array<[string, RouteDef & AnyRouteDef]>) {
    const query = (route.query as { shape?: Json } | undefined)?.shape ?? {}
    const place = PLACES.find((one) => one in query)
    const fixture = (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]
    if (route.method !== 'GET' || responseKind(route) !== 'json' || !place || id in LEFT_OUT || typeof fixture?.setup !== 'function') continue
    const made = await fixture.setup(ctx).catch(async () => {
      ctx = await twoOrgs(w, 'pages')
      return fixture.setup!(ctx)
    })
    const asked = Object.fromEntries(Object.entries((made.input as { query?: Record<string, string> }).query ?? {}).filter(([key]) => key !== 'limit' && key !== place))
    const ask = (who: Person, more: Record<string, string>) => {
      w.clock.now += 1_000
      return w.call(who, 'GET', requestFor(route, { ...made.input, query: { ...asked, ...more } }).path)
    }
    const { A } = ctx.members
    let who: Person | null = null
    let first: Json = {}
    for (const one of [A.owner, A.admin, A.editor, A.viewer]) {
      const answer = await ask(one, {})
      if (answer.status !== 200) continue
      ;[who, first] = [one, answer.body as Json]
      break
    }
    if (!who) continue
    const reader = who

    /** Of one entry another one is made, and when the list shows it, all the others are. */
    const fill = async (): Promise<{ path: string[]; name: string[]; copies: Copies } | null> => {
      for (const { path, items } of listsIn(first)) {
        const tried = new Set<string>()
        for (const item of items.slice(-2).reverse()) for (const { path: name, value } of namesIn(item)) {
          if (tried.has(value) || tried.size >= 6) continue
          tried.add(value)
          for (const isLong of [true, false]) {
            const some = await again.make(value, 3, isLong)
            if (some.tables.length === 0) break
            const answer = await ask(reader, {})
            const shown = answer.status === 200 ? ((at(answer.body, path) ?? []) as Json[]).filter((entry) => some.ids.includes(String(at(entry, name)))) : []
            if (shown.length === some.ids.length) {
              const rest = await again.make(value, ('limit' in query ? ENTRIES : MANY) - some.ids.length, isLong)
              return { path, name, copies: { ids: [...some.ids, ...rest.ids], tables: some.tables } }
            }
            await again.remove(some)
          }
        }
      }
      return null
    }
    const filled = await fill()
    if (!filled) continue
    read.push(id)
    const { path, name, copies } = filled

    /** What is wrong when the list is read, or null. `isTaken`: the last entry of the first page is taken away behind it. */
    const walk = async (isTaken: boolean): Promise<string | null> => {
      const found: Json[] = []
      let next: string | null | undefined = null
      let pages = 0
      do {
        const answer = await ask(reader, { ...('limit' in query && { limit: String(PAGE) }), ...(next !== null && { [place]: next }) })
        if (answer.status !== 200) return `page ${pages + 1} answers ${answer.status} ${JSON.stringify((answer.body as { error?: unknown }).error)}`
        const items = (at(answer.body, path) ?? []) as Json[]
        found.push(...items)
        const before: string | null = next
        next = nextOf(answer.body as Json, items, found.length, place)
        if (next === undefined) return 'does not say where it goes on'
        if (next !== null && (next === before || ++pages > 200)) return 'comes to no end'
        if (isTaken && pages === 1) {
          const last = items.map((entry) => String(at(entry, name))).findLast((one) => copies.ids.includes(one))
          if (last) await again.remove({ ids: [last], tables: copies.tables })
          isTaken = false
        }
      } while (next !== null)
      const seen = new Set(found.map((entry) => String(at(entry, name))))
      const lost = copies.ids.filter((one) => !seen.has(one)).length
      const twice = found.length - new Set(found.map((entry) => JSON.stringify(entry))).size
      if (lost > 0) return `leaves out ${lost} of ${copies.ids.length}`
      return twice > 0 ? `shows ${twice} twice` : null
    }
    const whole = await walk(false)
    if (whole) wrong.push(`${id}: ${whole}`)
    const taken = whole || id in STAY ? null : await walk(true)
    if (taken && !(COUNTS.has(id) && taken.startsWith('leaves out 1 of'))) wrong.push(`${id}, with an entry taken away between two pages: ${taken}`)
    await again.remove(copies)
  }
  expect(wrong).toEqual([])
  expect(read.length, read.join(' ')).toBeGreaterThanOrEqual(LEAST)
}, 600_000)
