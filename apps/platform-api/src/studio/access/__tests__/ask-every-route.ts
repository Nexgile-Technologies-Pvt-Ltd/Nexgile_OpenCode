/** What the tests that ask every route of Studio have in common (ORG-1, ORG-3): the requests of the isolation suite, and whether an answer or the database gives something away. */
import { expect } from 'bun:test'
import { ROUTES, type AnyRouteDef, type StudioProjectRight } from '@nexgile/platform-client'
import { requestFor } from '../../../../test/helpers/isolation.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type FixtureRequest, type FixtureSetup, type IsolationFixture } from '../../../../test/isolation-fixtures.ts'
import type { AccessWorld } from './access-world.ts'
import { BELOW } from './routes-by-right.ts'

export const routeOf = (id: string) => (ROUTES as Record<string, AnyRouteDef>)[id]!
export const errorOf = ({ status, body }: Answer) => ({ status, code: body.error?.code, message: body.error?.message, details: body.error?.details })

/** What can belong to a unit. */
export const IN_UNITS = ['studio_projects', 'studio_runtimes', 'studio_texts', 'studio_store_entries'] as const

export function askEveryRoute(s: AccessWorld) {
  let tables: string[] = []
  /** A project and what the request names, in an organisation without units, with every new part on, and as if nobody had changed what a new project is. */
  const setUp = async (id: string): Promise<FixtureSetup> => {
    const { admin } = s.w.t
    await admin`delete from studio_access_settings where org_id = ${s.A}`
    for (const table of IN_UNITS) await admin`update ${admin(table)} set unit_id = null where org_id = ${s.A} and unit_id is not null`
    await admin`delete from org_units where org_id = ${s.A}`
    if ((await admin`delete from org_studio_parts where org_id = ${s.A} returning part`).length > 0) await s.w.deps.flags.reread()
    return (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]!.setup!(s.c)
  }
  const send = (id: string, who: Person, input: FixtureRequest): Promise<Answer> => {
    const { method, path, body } = requestFor(routeOf(id), input)
    // more than a person asks in a minute
    s.w.clock.now += 1_000
    return s.w.call(who, method, path, body)
  }
  /** A sum of everything that Studio keeps of organisation A. */
  const studioOfA = async (): Promise<string> => {
    if (tables.length === 0) {
      tables = ((await s.w.t.admin`
        select c.table_name as name from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
        where c.table_schema = 'public' and c.column_name = 'org_id' and (c.table_name like 'studio\\_%' or c.table_name like 'org\\_group%' or c.table_name like 'org\\_unit%' or c.table_name in ('jobs', 'notifications'))`) as Array<{ name: string }>).map(({ name }) => name)
      expect(tables.length).toBeGreaterThan(37)
    }
    const each = tables.map((name) => `select '${name}' || count(*) || ':' || coalesce(bit_xor(hashtextextended(row_to_json(t)::text, 0)), 0) as sum from ${name} t where org_id = '${s.A}'`)
    return ((await s.w.t.admin.unsafe(`select string_agg(sum, ' ' order by sum) as sums from (${each.join(' union all ')}) x`)) as Array<{ sums: string }>)[0]!.sums
  }
  /** Asks each route below a project, with a new one after each answer that may have changed something. `expected`: the refusal, or null. */
  const askAll = async (who: Person, shut: () => Promise<void>, expected: (route: { id: string; needs: StudioProjectRight }) => string | null): Promise<unknown[]> => {
    const wrong: unknown[] = []
    for (const route of BELOW) {
      const { input } = await setUp(route.id)
      await shut()
      // whoever proposed something takes it back. For somebody else's it takes the right to decide
      if (route.id === 'studio.tests.takeBack') await s.w.t.admin`update studio_test_sets set asked_by = ${who.userId} where org_id = ${s.A} and asked_by is not null`
      const refusal = expected(route)
      const before = refusal === null ? '' : await studioOfA()
      const answer = await send(route.id, who, input)
      // a chat is its own person's, a try needs a Runtime, and Git needs an app (503): what is not there then is not the project
      const isGone = answer.status === 404 && /project/i.test(answer.body.error.message)
      const reason = answer.status === 403 ? (answer.body.error.details?.reason ?? 'role') : isGone ? 'not there' : answer.status >= 500 && answer.status !== 503 ? answer.status : null
      if (reason !== refusal) wrong.push({ id: route.id, expected: refusal, ...errorOf(answer) })
      if (refusal !== null && (await studioOfA()) !== before) wrong.push({ id: route.id, changed: true })
    }
    return wrong
  }
  return { setUp, send, studioOfA, askAll }
}
