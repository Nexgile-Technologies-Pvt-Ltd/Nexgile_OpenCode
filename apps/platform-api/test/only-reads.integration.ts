/**
 * The database takes no changes for a while: another server takes its place, or its provider has stopped all changes because its disk is nearly full.
 * Everything can still be read then, so every route that reads has to answer. One that puts something right before it reads leaves that out (`asUpkeep`).
 * Refused are only what goes into the record when somebody takes it along, and the few below, each with its reason.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { responseKind, ROUTES, type RouteDef } from '@nexgile/platform-client'
import { SQL } from 'bun'
import { ISOLATION_FIXTURES, type IsolationFixture } from './isolation-fixtures.ts'
import { everyRoute, type EveryRoute } from './helpers/every-route.ts'
import { requestFor } from './helpers/isolation.ts'
import { twoOrgs, type Person } from './helpers/two-orgs.ts'

/** Nothing leaves without its line in the audit log or in the activity of a project. */
const RECORDS: ReadonlySet<unknown> = new Set(['audit.insert', 'specs.activity.insert'])

/** Closes a workspace for somebody (docs/cloud/repository-rights.md). */
const CLOSES = 'repository_rights.hold'

const REFUSED: Readonly<Record<string, string>> = {
  'chatPrograms.installed': 'the way back from a chat program: it connects it',
  'oauth.requests.get': 'a request of a program is held while somebody decides about it',
  'sourceSignIns.callback': 'the way back from a sign-in: it keeps the account',
  'specs.feedback.form': 'the first look at the form makes its address',
  'specs.knowledgeRemovals.preview': 'the first half of a removal: it holds the files',
  'specs.systems.callback': 'the way back from a sign-in: it keeps the account',
  'studio.hosted.export': 'orders an export',
  'studio.hosted.exportKeys': 'hands keys out, once',
  'studio.hosted.takeExport': 'an export is taken once',
  'studio.trial.enter': 'begins a trial',
}

let all: EveryRoute
let control: SQL
beforeAll(async () => {
  all = await everyRoute('ro')
  const url = new URL(all.w.t.url)
  url.pathname = '/postgres'
  control = new SQL(url.href, { max: 1 })
}, 120_000)
afterAll(async () => {
  await control?.close()
  await all?.close()
}, 60_000)

/** As the other server finds it: each connection that there was is gone, and each new one is to a database that takes changes or not. */
async function takesChanges(takes: boolean): Promise<void> {
  const { w, ctx } = all
  await control.unsafe(`alter database "${w.t.name}" set default_transaction_read_only = ${takes ? 'off' : 'on'}`)
  await control`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${w.t.name}`
  for (let good = 0, n = 0; good < 4 && n < 200; n++) {
    good = (await w.call(ctx.members.A.owner, 'GET', '/api/v1/orgs').catch(() => null))?.status === 200 ? good + 1 : 0
    if (!good) await Bun.sleep(50)
  }
}

test('everything can be read while the database takes no changes', async () => {
  const { w } = all
  let { ctx } = all
  const calls: Array<{ id: string; path: string; who: Person }> = []
  for (const [id, route] of Object.entries(ROUTES) as Array<[string, RouteDef]>) {
    const fixture = (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]
    if (route.method !== 'GET' || responseKind(route) === 'websocket' || typeof fixture?.setup !== 'function') continue
    const made = await fixture.setup(ctx).catch(async () => {
      // what one before it made is in its way, such as a rule that somebody else approves: it gets two organisations of its own
      ctx = await twoOrgs(w, 'ro')
      return fixture.setup!(ctx)
    })
    calls.push({ id, path: requestFor(route, made.input).path, who: ctx.members.A.owner })
  }
  expect(calls.length).toBeGreaterThan(1000)
  /** What is refused, and the question that was not allowed to write. */
  const ask = async (of: typeof calls): Promise<Map<string, string>> => {
    const refused = new Map<string, string>()
    await takesChanges(false)
    try {
      for (const { id, path, who } of of) {
        const seen = w.logs().length
        const answer = await w.call(who, 'GET', path)
        if (answer.status !== 503 || !answer.text.includes('"no_changes"')) continue
        const query = String(w.logs().slice(seen).find((line) => line.event === 'db_no_changes' && line.route === id)?.query)
        if (!RECORDS.has(query)) refused.set(id, query)
      }
    } finally {
      await takesChanges(true)
    }
    return refused
  }
  // nobody has looked at any of it before
  const refused = await ask(calls)
  // a workspace with a repository that the person may not read is closed for them. It does not open before that is written down; from then on it can be read as all else
  const closing = calls.filter(({ id }) => refused.get(id) === CLOSES)
  for (const { path, who } of closing) await w.call(who, 'GET', path)
  w.clock.now += 60_000
  for (const { id } of closing) refused.delete(id)
  for (const [id, query] of await ask(closing)) refused.set(id, query)

  // a new line here: put what the page writes before it reads into `asUpkeep`
  expect([...refused].filter(([id]) => !Object.hasOwn(REFUSED, id)).map((one) => one.join(': '))).toEqual([])
  expect(Object.keys(REFUSED).filter((id) => !refused.has(id))).toEqual([])
}, 300_000)
