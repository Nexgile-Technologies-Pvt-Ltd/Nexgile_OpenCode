/**
 * What a form takes, the service keeps and the page reads again (#2215). Each route of Studio that writes is called with the largest request
 * that its schema allows, and after it every list and page that shows what was written. The browser checks each answer against the schema of
 * its route, and a page whose answer does not fit breaks for everybody, until somebody changes the row by hand. So no answer here is one that
 * its schema refuses, and none is "internal error".
 *
 * A refusal that says what is wrong is right too: not every largest value fits beside the others, and a made-up name is unknown. `TAKEN` says
 * how many routes have to take at least one, so that this goes on to ask something. The same for another part of the service, by hand:
 * `LARGEST_OF='^specs\.' bun run test:platform largest-values`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type AnyRouteDef, responseKind, ROUTES } from '@nexgile/platform-client'
import { FLAGS } from '../src/flags/registry.ts'
import { createHandlers } from '../src/handlers.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { requestFor } from './helpers/isolation.ts'
import { largest, placesOf } from './helpers/largest.ts'
import { type Answer, orgsWorld, type OrgsWorld, type Person, type TwoOrgContext, twoOrgs } from './helpers/two-orgs.ts'
import { type FixtureSetup, ISOLATION_FIXTURES } from './isolation-fixtures.ts'

/** So many parts, each of less than a minute. */
const PARTS = 4
/** One sign for a browser, and three bytes for the database: nothing is larger than a text of these. */
const LETTER = '审'
const MOST_PLACES = 60
const OF = new RegExp(process.env.LARGEST_OF ?? '^studio\\.')
const TAKEN = process.env.LARGEST_OF === undefined ? 100 : 1

type Route = [id: string, route: AnyRouteDef]
const all = (Object.entries(ROUTES) as Route[]).filter(([id, route]) => route.scope === 'org' && OF.test(id))
// not a stream, which ends when the reader goes
const reading = all.filter(([, route]) => route.method === 'GET' && responseKind(route) === 'json')
const writing = all.filter(([id, { method, body }]) => method !== 'GET' && body && typeof ISOLATION_FIXTURES[id as keyof typeof ISOLATION_FIXTURES]?.setup === 'function')

let w: OrgsWorld
beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig() } })
  for (const { key, killSwitch } of FLAGS) {
    if (!killSwitch && key !== 'cloud.beta_allowlist') await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  }
  createHandlers(w.deps)
}, 120_000)
afterAll(() => w?.close())

const namesIn = (path: string): string[] => [...path.matchAll(/:([a-zA-Z]+)/g)].map((found) => found[1]!)
/** The ids in an answer, by the names that paths have for them: `steps: [{ id }]` is a `stepId`. */
function idsIn(value: unknown, into: Record<string, string>, depth = 0): void {
  if (!value || typeof value !== 'object' || depth > 3) return
  for (const [key, one] of Object.entries(value)) {
    const inside: unknown = Array.isArray(one) ? one[0] : one
    if (!inside || typeof inside !== 'object') continue
    if ('id' in inside && typeof inside.id === 'string') into[`${Array.isArray(one) ? key.replace(/ies$/, 'y').replace(/s$/, '') : key}Id`] ??= inside.id
    idsIn(inside, into, depth + 1)
  }
}

interface LogLine { level?: string; event?: string; route?: string; reason?: unknown; msg?: string; error?: unknown }
/** What the log has since `from` that nobody may ever see: an answer that does not fit, or a mistake of the program. */
const mistakesSince = (from: number): string[] =>
  (w.logs() as LogLine[]).slice(from).filter(({ level, event }) => event === 'response_invalid' || level === 'error')
    .map(({ event, route, reason, msg, error }) => (event === 'response_invalid' ? `${route}: its answer does not fit: ${String(reason).slice(0, 300)}` : `${route ?? ''}: ${msg} ${JSON.stringify(error ?? '').slice(0, 300)}`))

/** Whoever may do it: the projects of the fixtures belong to the editor, and some things only an owner may set. */
async function asSomebody(ctx: TwoOrgContext, send: (who: Person) => Promise<Answer>): Promise<{ who: Person; answer: Answer }> {
  const { editor, owner, admin, viewer } = ctx.members.A
  let last!: { who: Person; answer: Answer }
  for (const who of [editor, owner, admin, viewer]) {
    last = { who, answer: await send(who) }
    if (last.answer.status !== 403 && last.answer.status !== 404) break
  }
  return last
}

/** Everything that shows this thing, and what stands beside it. */
async function readAgain(ctx: TwoOrgContext, who: Person, id: string, known: Record<string, string>): Promise<void> {
  const beside = `${id.split('.').slice(0, 2).join('.')}.`
  const list = reading.filter(([one, { path }]) => {
    const names = namesIn(path)
    return names.every((name) => known[name] !== undefined) && (one.startsWith(beside) || names.some((name) => name !== 'orgId' && name !== 'projectId'))
  })
  for (let at = 0; at < list.length; at += 6) await Promise.all(list.slice(at, at + 6).map(([, route]) => w.call(who, 'GET', requestFor(route, { params: known }).path)))
}

/** True: the service has taken at least one of them. */
async function tryRoute(id: string, route: AnyRouteDef, mistakes: string[]): Promise<boolean> {
  const fixture = ISOLATION_FIXTURES[id as keyof typeof ISOLATION_FIXTURES] as { setup(ctx: TwoOrgContext): Promise<FixtureSetup> }
  // people sign in for each route, and only so many may do that in a minute
  w.clock.now += 61_000
  const ctx = await twoOrgs(w, 'large')
  let setup = await fixture.setup(ctx)
  const attempt = async (place?: string): Promise<boolean> => {
    const body = largest(route.body, setup.input.body ?? {}, LETTER, place)
    if (!route.body!.safeParse(body).success) return false
    const from = w.logs().length
    const { who, answer } = await asSomebody(ctx, (who) => w.call(who, route.method, requestFor(route, setup.input).path, body))
    if (answer.status < 300) {
      const known: Record<string, string> = { orgId: ctx.orgA.id, ...(setup.input.params as Record<string, string> | undefined) }
      idsIn(answer.body, known)
      await readAgain(ctx, who, id, known)
    }
    mistakes.push(...mistakesSince(from).map((mistake) => `${id}, ${place ?? 'everything'} as large as it may be: ${mistake}`))
    return answer.status < 300
  }
  if (await attempt()) return true
  let wasTaken = false
  for (const place of placesOf(route.body, setup.input.body ?? {}).slice(0, MOST_PLACES)) {
    if (!(await attempt(place))) continue
    wasTaken = true
    setup = await fixture.setup(ctx)
  }
  return wasTaken
}

describe('the largest that a form takes', () => {
  let taken = 0
  for (let part = 0; part < PARTS; part++) {
    test(`is kept and read again, or refused with a word: part ${part + 1} of ${PARTS}`, async () => {
      const mistakes: string[] = []
      for (const [id, route] of writing.filter((_, at) => at % PARTS === part)) if (await tryRoute(id, route, mistakes)) taken += 1
      expect(mistakes).toEqual([])
    }, 300_000)
  }
  test('most routes took one of them', () => {
    expect(taken).toBeGreaterThanOrEqual(TAKEN)
  })
})
