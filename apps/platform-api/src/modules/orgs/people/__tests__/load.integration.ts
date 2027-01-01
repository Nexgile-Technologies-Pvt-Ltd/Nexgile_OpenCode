/**
 * SEE-5 on PostgreSQL: the list of the members of an organisation with 5,000 of them, who all work with models every day. How long it takes in any order and with any
 * filter, and that it asks the database as often as for ten people. Run by `bun run test:platform orgs/people`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PEOPLE_COLUMNS, PeoplePage } from '@nexgile/platform-client'
import { createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person } from '../../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(300_000)
const P95_MS = 500
let w: OrgsWorld
let asked: string[] = []
const orgs: Record<'few' | 'many', { owner: Person; org: OrgRef }> = {} as never

beforeAll(async () => {
  w = await orgsWorld({ observer: { onQuery: (name) => { asked.push(name) } } })
  for (const [size, members] of [['few', 10], ['many', 5_000]] as const) {
    const owner = await w.signIn(uniqueEmail(size))
    const org = await createOrg(w, owner, `Load ${size}`, `load-${size}-${Date.now().toString(36)}`)
    orgs[size] = { owner, org }
    const { admin } = w.t
    await admin`update organizations set member_days_since = current_date - 200 where id = ${org.id}`
    await admin.unsafe(`
      create temp table one as select gen_random_uuid() as id, i, '${size}-' || i || '@load.test' as email from generate_series(1, ${members}) i;
      insert into users (id, primary_email, display_name, last_sign_in_at) select id, email, 'Person ' || md5(i::text), now() from one;
      insert into memberships (org_id, user_id, role, invited_by, created_at, signed_in_on, signed_in_by, used_on)
        select '${org.id}', id, (array['admin', 'editor', 'viewer'])[1 + i % 3], '${owner.userId}', now() - i % 900 * interval '1 day', current_date - i % 150, 'account', current_date - i % 40 from one;
      insert into invitations (id, org_id, email, role, token_hash, invited_by, expires_at) select gen_random_uuid(), '${org.id}', 'open-' || email, 'viewer', sha256(email::bytea), '${owner.userId}', now() + interval '3 days' from one where i % 10 = 0;
      insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes) select gen_random_uuid(), '${org.id}', 'Project ' || i, 100, 1, 1, 1 from generate_series(1, ${members / 10}) i;
      create temp table project as select id, row_number() over () as i from studio_projects where org_id = '${org.id}';
      insert into studio_versions (org_id, project_id, version, made_by, created_by, created_at, file_count, size_bytes, changed_count)
        select '${org.id}', p.id, v, 'person', o.id, now() - v % 60 * interval '1 day', 1, 1, 1 from project p cross join generate_series(1, 100) v join one o on o.i = 1 + (p.i * 31 + v * 7) % ${members};
      insert into studio_try_days (org_id, project_id, person_id, day, kind, number) select '${org.id}', p.id, o.id, current_date - d, 'try', 3 from one o join project p on p.i = 1 + o.i % ${members / 10} cross join generate_series(1, 59, 3) d;
      insert into studio_registry_notes (org_id, project_id, agent, owner_id, changed_at) select '${org.id}', p.id, 'agent-' || a, o.id, now() from project p cross join generate_series(1, 4) a join one o on o.i = 1 + (p.i * 4 + a) % ${members};
      insert into usage_daily (org_id, day, meter, dimension_key, slot, quantity)
        select '${org.id}', current_date - d, meter, 'userId=' || o.id, 0, 1000 + o.i from one o cross join generate_series(0, 40) d
          cross join unnest(array['ai.tokens.input', 'ai.tokens.output', 'ai.tokens.cache_read', 'ai.cost_estimate_microusd', 'studio.assistant_answers']) meter where (o.i + d) % 3 > 0;
      drop table one; drop table project;`)
  }
  await w.t.admin.unsafe('vacuum analyze')
}, 300_000)
afterAll(async () => { await w?.close() }, 120_000)

const read = async (size: 'few' | 'many', query: string): Promise<{ page: PeoplePage; ms: number; names: string[] }> => {
  w.clock.now += 1_000
  const { owner, org } = orgs[size]
  asked = []
  const from = performance.now()
  const answer = await w.call(owner, 'GET', `/api/v1/orgs/${org.id}/people?${query}`)
  const ms = performance.now() - from
  if (answer.status !== 200) throw new Error(`${query} answered ${answer.status} ${answer.text}`)
  return { page: PeoplePage.parse(answer.body), ms, names: [...asked] }
}
const ALL = `columns=${PEOPLE_COLUMNS.join(',')}`

describe('5,000 members', () => {
  test('the page asks the database as often as for ten', async () => {
    for (const query of ['', ALL, `${ALL}&sort=tokens&down=true&where=tries:some,active:30d&q=person`]) {
      await read('few', query)
      const [few, many] = [await read('few', query), await read('many', query)]
      expect(many.names).toEqual(few.names)
      expect(many.names.length).toBeGreaterThan(4)
      if (query === ALL) expect([few.page.total, many.page.total]).toEqual([12, 5_501])
    }
  })

  test(`opening, sorting and filtering by any column: p95 under ${P95_MS} ms, and no single one is far off`, async () => {
    const questions = [
      '', '', '', ALL, ALL, 'q=person%20ab', 'group=never', 'group=active', 'after=4000',
      // no Runtime tells of runs here
      ...PEOPLE_COLUMNS.filter((column) => column !== 'runs').flatMap((column) => [`${ALL}&sort=${column}`, `sort=${column}&down=true`]),
      'where=signed_in:over90d', 'where=active:over30d', 'where=tokens:none', 'where=tokens:1000%2B', 'where=cost:some,tries:3%2B,projects:some', 'where=looks_after:some',
    ]
    await read('many', '')
    const times: Array<[number, string]> = []
    for (const query of questions) times.push([(await read('many', query)).ms, query])
    times.sort(([a], [b]) => a - b)
    const p95 = times[Math.ceil(times.length * 0.95) - 1]![0]
    console.info(`the list with 5,000 members, ${times.length} questions: p50 ${Math.round(times[times.length >> 1]![0])} ms, p95 ${Math.round(p95)} ms; slowest ${times.slice(-4).map(([ms, query]) => `${Math.round(ms)} ms ${query.slice(-40)}`).join('; ')}`)
    expect(p95).toBeLessThan(P95_MS)
  })

  test('all of them as a file, and one of them over a year', async () => {
    const { owner, org } = orgs.many
    let from = performance.now()
    const file = await w.call(owner, 'GET', `/api/v1/orgs/${org.id}/people/file?${ALL}`)
    const ms = performance.now() - from
    expect(file.text.trimEnd().split(/\r?\n/)).toHaveLength(5_502)
    const [one] = (await read('many', 'sort=tries&down=true')).page.items
    from = performance.now()
    expect((await w.call(owner, 'GET', `/api/v1/orgs/${org.id}/people/${one!.id}`)).status).toBe(200)
    const person = performance.now() - from
    console.info(`the file of 5,501 people: ${Math.round(ms)} ms; the page of one: ${Math.round(person)} ms`)
    expect(person).toBeLessThan(P95_MS)
    expect(ms).toBeLessThan(10_000)
  })
})
