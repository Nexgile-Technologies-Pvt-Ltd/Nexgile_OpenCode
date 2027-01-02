/**
 * No page asks the database once for each thing that it shows. With two things in a list nobody notices; a company has thousands, and each question costs a third of a millisecond at least.
 *
 * Every route that reads is asked twice: with what its fixture made, and after every table of the organisation has sixty rows (`helpers/more-rows.ts`). It may ask a little more then, never
 * once for each row. What a route says with these rows is not looked at: some are more than the limits allow.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { responseKind, ROUTES, type RouteDef } from '@nexgile/platform-client'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { everyRoute, type EveryRoute } from './helpers/every-route.ts'
import { requestFor } from './helpers/isolation.ts'
import { moreRows } from './helpers/more-rows.ts'
import { twoOrgs, type Person } from './helpers/two-orgs.ts'

const ROWS = 60
/** More questions than this after the rows came are one for each row. */
const MORE = 25
/** And so many more of one question: many routes ask it only for some of their rows, such as those that nothing else holds. */
const OF_ONE = 10

/** Each with its reason. */
const KNOWN: Readonly<Record<string, string>> = {
  'companyMapWatched.people': 'finds ten people at most, and each of them is asked what of the map they see',
  'specs.productMerges.list': 'a project has five merges at most, and each says how its files stand',
  'settingsApi.list': 'reads the whole list of a kind through the routes of the pages, which answer in pages',
}

/** The questions of the call that goes on, by name. */
let asked = new Map<string, number>()
let all: EveryRoute
beforeAll(async () => {
  all = await everyRoute('rows', { observer: { onQuery: (name) => void asked.set(name, (asked.get(name) ?? 0) + 1) } })
}, 120_000)
afterAll(() => all?.close(), 60_000)

test('no route that reads asks the database once for each row', async () => {
  const { w } = all
  let { ctx } = all
  const calls: Array<{ id: string; path: string; who: Person }> = []
  const orgs = new Set([ctx.orgA.id])
  for (const [id, route] of Object.entries(ROUTES) as Array<[string, RouteDef]>) {
    const fixture = (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]
    if (route.method !== 'GET' || responseKind(route) === 'websocket' || typeof fixture?.setup !== 'function') continue
    const made = await fixture.setup(ctx).catch(async () => {
      // what one before it made is in its way, such as a rule that somebody else approves: it gets two organisations of its own
      ctx = await twoOrgs(w, 'rows')
      orgs.add(ctx.orgA.id)
      return fixture.setup!(ctx)
    })
    calls.push({ id, path: requestFor(route, made.input).path, who: ctx.members.A.owner })
  }
  expect(calls.length).toBeGreaterThan(1000)
  const ask = async ({ path, who }: (typeof calls)[number]) => {
    w.clock.now += 1_000
    asked = new Map()
    const answer = await w.call(who, 'GET', path)
    return { status: answer.status, asked, n: [...asked.values()].reduce((a, b) => a + b, 0) }
  }
  const before = new Map<string, Awaited<ReturnType<typeof ask>>>()
  for (const call of calls) before.set(call.id, await ask(call))
  for (const orgId of orgs) {
    const { grown } = await moreRows(w.t.admin, orgId, ROWS)
    if (orgId === all.ctx.orgA.id) expect(grown).toBeGreaterThan(400)
  }
  const found: string[] = []
  /** What is known to ask more, by how many. That differs from run to run: who the ten people are, and who of them has a right. */
  const known = new Map<string, number>()
  for (const call of calls) {
    const [was, is] = [before.get(call.id)!, await ask(call)]
    if (call.id in KNOWN) known.set(call.id, is.n - was.n)
    const most = [...is.asked].map(([name, n]) => [name, n - (was.asked.get(name) ?? 0)] as const).toSorted((a, b) => b[1] - a[1]).slice(0, 3)
    if (is.n - was.n <= MORE && (most[0]?.[1] ?? 0) <= OF_ONE) continue
    found.push(`${call.id}: ${was.n} questions, and ${is.n} with ${ROWS} rows: ${most.map(([name, n]) => `${name} ${n} more`).join(', ')}`)
  }
  expect(found.filter((line) => !(line.split(':')[0]! in KNOWN))).toEqual([])
  expect(Object.keys(KNOWN).filter((id) => (known.get(id) ?? 0) < 5)).toEqual([])
}, 600_000)
