/**
 * Each limit of Studio on how many of something there can be (#2215), exactly at its edge: when one place is left and three people press at once, one of
 * them gets it, the others read how many there can be, and the list that is full can still be read. With one fewer there is room again.
 * The request is that of the isolation suite, and what fills the place are copies of what it made. Run by `bun run test:platform studio/programs` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type AnyRouteDef, ROUTES, type StudioFileInput } from '@nexgile/platform-client'
import { requestFor } from '../../../../test/helpers/isolation.ts'
import { type FixtureRequest, ISOLATION_FIXTURES, type IsolationFixture } from '../../../../test/isolation-fixtures.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { OTHER, points } from '../../decision-tables/__tests__/tables-world.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { type AccessWorld, accessWorld } from '../../access/__tests__/access-world.ts'

setDefaultTimeout(120_000)
type Json = Record<string, any>
interface Limit {
  most: number
  /** The route that makes one. */
  press: string
  table: string
  /** Which rows count, beside those of the organisation. `:name` is the parameter of the request. */
  where?: string
  /** What is another one in each copy, as an object of SQL: `k` is its number, `u` an id of its own. Without it, its id and its name. */
  other?: string
  /** What has to be there first. */
  first?: (input: FixtureRequest) => Promise<unknown>
  /** What belongs to each copy. */
  then?: string
  body?: (n: number, input: FixtureRequest) => unknown
  query?: (n: number) => Record<string, string>
  params?: () => Record<string, string>
  by?: 'editor'
  /** It takes the bytes of a file. */
  isFile?: true
  /** The list in which they stand. */
  list?: string
}
const LIMITS: Record<string, Limit> = {
  studio_projects_per_org: { most: 500, press: 'studio.projects.create', table: 'studio_projects', where: 'branch_of is null and deleted_at is null', other: "'id', u", list: 'studio.projects.list' },
  studio_branches: {
    most: 200, press: 'studio.branches.make', table: 'studio_projects', where: "coalesce(branch_of, id) = :projectId and deleted_at is null", other: "'id', u, 'branch_name', 'branch ' || k, 'branch_of', coalesce(branch_of, id)", list: 'studio.branches.list',
    then: `insert into studio_branches select (jsonb_populate_record(null::studio_branches, to_jsonb(b) || jsonb_build_object('project_id', p.id))).* from studio_projects p, lateral (select * from studio_branches b where b.org_id = p.org_id limit 1) b
      where p.branch_of = :projectId and not exists (select from studio_branches o where o.project_id = p.id);
      insert into studio_versions select (jsonb_populate_record(null::studio_versions, to_jsonb(v) || jsonb_build_object('project_id', p.id))).* from studio_projects p join studio_versions v on v.project_id = :projectId and v.version = p.version
      where p.branch_of = :projectId on conflict do nothing`,
  },
  studio_locks: {
    most: 50, press: 'studio.locks.lock', table: 'studio_project_locks', where: 'project_id = :projectId and ended_at is null', other: "'id', u, 'path', 'docs/' || k || '.md'", list: 'studio.locks.list',
    first: (input) => withFiles(input.params!.projectId!, AGENTS),
    body: (n) => ({ path: `agents/one-${n}.yaml`, reason: 'For a while', until: null }),
  },
  org_units: { most: 1_000, press: 'studio.units.create', table: 'org_units', other: "'id', u, 'name', 'unit ' || k, 'path', to_jsonb(path[1:cardinality(path) - 1] || u)", list: 'studio.units.list' },
  org_groups: { most: 500, press: 'studio.groups.create', table: 'org_groups', list: 'studio.groups.list' },
  studio_runtimes_per_org: { most: 200, press: 'studio.runtimes.create', table: 'studio_runtimes', other: "'id', u, 'name', 'Runtime ' || k, 'code_hash', null, 'code_expires_at', null, 'paired_at', now(), 'public_key', repeat('A', 43)", list: 'studio.runtimes.list' },
  studio_ways: { most: 20, press: 'studio.ways.create', table: 'studio_ways', list: 'studio.ways.list' },
  studio_step_values: {
    most: 100, press: 'studio.ways.addValue', table: 'studio_step_values', where: 'project_id = :projectId', other: "'id', u, 'file', 'filled/' || k || '.yaml'", list: 'studio.ways.values',
    first: (input) => withFiles(input.params!.projectId!, AGENTS),
    body: (n) => ({ file: `agents/one-${n}.yaml`, path: ['id'] }),
  },
  studio_texts: { most: 1_000, press: 'studio.texts.create', table: 'studio_texts', list: 'studio.skills.list' },
  studio_decision_tables: {
    most: 1_000, press: 'studio.decisionTables.create', table: 'studio_decision_tables', first: async () => { for (const at of SIX) several[at] = await s.project(`With rules ${at}`, s.c.members.A.editor, { files: RULES }) }, body: (n) => ({ projectId: several[n], rule: `rule-${n}`, base: 1 }), list: 'studio.decisionTables.list' },
  studio_judges: { most: 1_000, press: 'studio.judges.create', table: 'studio_judges', list: 'studio.judges.list' },
  studio_judge_answers: { most: 200, press: 'studio.judges.addAnswers', table: 'studio_judge_answers', where: 'judge_id = :judgeId', other: "'id', u", list: 'studio.judges.answers' },
  studio_test_sets_per_project: { most: 20, press: 'studio.tests.createSet', table: 'studio_test_sets', where: 'project_id = :projectId', other: "'id', u, 'title', title || k", list: 'studio.tests.get', first: (input) => withFiles(input.params!.projectId!, RULES), body: (n) => ({ title: `Set ${n}`, tests: { kind: 'rule', id: `rule-${n}` } }) },
  studio_class_cases: { most: 500, press: 'studio.classes.add', table: 'studio_class_cases', where: 'project_id = :projectId', other: "'id', u" },
  studio_registry_folders: { most: 200, press: 'studio.registry.makeFolder', table: 'studio_registry_folders', other: "'id', u, 'name', 'folder ' || k, 'name_key', 'folder ' || k", list: 'studio.registry.list' },
  studio_registry_outside: { most: 1_000, press: 'studio.registry.addOutside', table: 'studio_registry_outside', list: 'studio.registry.list' },
  studio_registry_views: { most: 50, press: 'studio.registry.keepView', table: 'studio_registry_views', where: `user_id = ':me'`, other: "'id', u, 'name', 'view ' || k, 'name_key', 'view ' || k", list: 'studio.registry.views' },
  studio_registry_fields: { most: 30, press: 'studio.registry.makeField', table: 'studio_registry_fields', other: "'id', u, 'name', 'field ' || k, 'name_key', 'field ' || k", list: 'studio.registry.fields' },
  studio_agent_notes: {
    most: 30, press: 'studio.registry.setValues', table: 'studio_registry_values', where: "project_id is not null and name not like 'a-secret%'", other: "'id', u, 'name', 'note ' || k, 'name_key', 'note ' || k",
    body: (n, input) => ({ changes: [{ of: (input.body as Json).changes[0].of, note: `own ${n}`, values: ['x'], revision: 0 }] }),
  },
  studio_mail_designs: { most: 100, press: 'studio.mailDesigns.create', table: 'studio_mail_designs', list: 'studio.mailDesigns.list' },
  studio_mail_fronts: { most: 50, press: 'studio.mailDesigns.allowFront', table: 'studio_mail_fronts', other: "'id', u, 'address', 'https://f' || k || '.acme.test/'", list: 'studio.mailDesigns.list' },
  studio_store_entries: {
    most: 200, press: 'studio.store.putIn', table: 'studio_store_entries', other: "'id', u", list: 'studio.store.list', first: async () => { ready = await s.project('Ready', s.c.members.A.editor, { files: OTHER }) }, body: (n) => ({ projectId: ready, version: 1, title: `Put in ${n}`, description: 'x', area: 'it', ofPrivate: true }),
    then: `insert into studio_store_versions (org_id, entry_id, number, state, title, description, area, note, project_version, files, file_count, size_bytes, digest, summary, put_in_by, put_in_at, decided_at)
      select v.org_id, e.id, v.number, v.state, v.title, v.description, v.area, v.note, v.project_version, v.files, v.file_count, v.size_bytes, v.digest, v.summary, v.put_in_by, v.put_in_at, v.decided_at
      from studio_store_entries e, lateral (select * from studio_store_versions v where v.org_id = e.org_id and v.number = 1 limit 1) v where e.org_id = :orgId and not exists (select from studio_store_versions o where o.entry_id = e.id)`,
  },
  studio_given_reports: {
    most: 5, press: 'studio.given.report', table: 'studio_given_reports', where: 'given_id = :givenId and answered_at is null', other: "'id', u, 'words', words || k",
    first: (input) => s.w.t.admin`update studio_given_versions set state = 'approved', decided_at = now() where given_id = ${input.params!.givenId!}`,
  },
  studio_rule_papers: {
    most: 1_000, press: 'studio.rulePapers.addFile', table: 'studio_paper_files', isFile: true, where: "law = 'irap'", other: "'id', u", list: 'studio.rulePapers.page', query: (n) => ({ name: `paper-${n}.txt`, point: 'irap:Papers.1' }),
    then: `insert into objects select (jsonb_populate_record(null::objects, to_jsonb(o) || jsonb_build_object('id', p.id, 'key', o.key || p.id))).* from studio_paper_files p, lateral (select * from objects o where o.org_id = p.org_id and o.class = 'studio_rule_paper' and o.state = 'ready' limit 1) o
      where not exists (select from objects x where x.id = p.id)`,
  },
  studio_rule_examples: { most: 1_000, press: 'studio.contentRules.addExample', table: 'studio_rule_examples', other: "'id', u", list: 'studio.contentRules.examples' },
  studio_hosted_addresses: { most: 200, press: 'studio.hosted.allow', table: 'studio_hosted_addresses', other: "'address', 'a' || k || '.acme.test'", list: 'studio.hosted.get' },
  studio_access_entries: { most: 1_000, press: 'studio.access.add', table: 'studio_project_people', where: 'project_id = :projectId', other: "'id', u, 'user_id', u", list: 'studio.access.get', by: 'editor', body: () => ({ kind: 'person', id: people.pop(), may: 'look' }) },
  org_unit_people: { most: 1_000, press: 'studio.units.addPerson', table: 'org_unit_people', where: 'unit_id = :unitId', other: "'id', u, 'user_id', u", list: 'studio.units.people', body: () => ({ kind: 'person', id: people.pop(), may: 'look' }) },
  org_group_people: {
    most: 5_000, press: 'studio.groups.add', table: 'org_group_members', where: 'group_id = :groupId', other: "'user_id', u", list: 'studio.groups.get', params: () => ({ userId: people.pop()! }),
    then: `insert into memberships select (jsonb_populate_record(null::memberships, to_jsonb(m) || jsonb_build_object('user_id', g.user_id))).* from org_group_members g, lateral (select * from memberships where org_id = g.org_id limit 1) m
      where g.group_id = :groupId on conflict do nothing`,
  },
}
const SIX = [1, 2, 3, 4, 5, 6]
const AGENTS = SIX.map((at) => ({ path: `agents/one-${at}.yaml`, content: `id: one-${at}\n` }))
const RULES = SIX.map((at) => ({ path: `ontology/rules/rule-${at}.yaml`, content: points(['id: delay-points\n', `id: rule-${at}\n`]).content }))
const withFiles = (projectId: string, files: StudioFileInput[]) => s.ok(s.c.members.A.editor, 'POST', `/projects/${projectId}/versions`, { base: 2, files })
const routeOf = (id: string) => (ROUTES as Record<string, AnyRouteDef>)[id]!

let s: AccessWorld
/** People of the organisation who have no place anywhere yet. */
const people: string[] = []
beforeAll(async () => {
  s = await accessWorld('every-limit')
  for (let at = 0; at < 24; at++) people.push((await s.member(`somebody${at}`, 'editor')).userId)
  // what is encrypted is bound to the id of its row: in a copy, to the id of the one that it was made from, with which its own id begins
  const keys = s.w.deps.keys as { decryptForOrg: typeof s.w.deps.keys.decryptForOrg }
  const decrypt = keys.decryptForOrg.bind(keys)
  keys.decryptForOrg = (tx, of, value) => decrypt(tx, { ...of, id: copied.get(of.id) ?? of.id }, value)
})
afterAll(() => s?.close())
/** A project without a mistake. */
let ready = ''
const several: string[] = []
/** From which row each copy was made. */
const copied = new Map<string, string>()

const fixture = async (id: string): Promise<FixtureRequest> => (await (ISOLATION_FIXTURES as unknown as Record<string, IsolationFixture>)[id]!.setup!(s.c)).input
let n = 0
const NAMES = new Set(['name', 'title', 'address', 'text', 'words', 'rule'])
/** The same request about something with another name. */
function another(value: unknown, key = ''): unknown {
  if (typeof value === 'string' && NAMES.has(key)) return value.startsWith('https://') ? value.replace('https://', `https://x${n}.`) : key === 'address' ? `x${n}.${value}` : /^[a-z-]+$/.test(value) ? `${value}-${n}` : `${value} ${n}`
  if (Array.isArray(value)) return value.map((one) => another(one))
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, another(one, name)])) : value
}
async function send(id: string, input: FixtureRequest, { by = 'owner', isFile }: { by?: 'owner' | 'editor'; isFile?: true } = {}): Promise<{ status: number; text: string }> {
  const { method, path, body } = requestFor(routeOf(id), input)
  const who = s.c.members.A[by]
  if (!isFile) return s.w.call(who, method, path, body)
  const answer = await s.w.fetch(`${BASE}${path}`, { method, headers: { ...authHeaders(who, BASE), 'content-type': 'application/octet-stream' }, body: Buffer.from('words') })
  return { status: answer.status, text: await answer.text() }
}

describe.each(Object.entries(LIMITS))('%s', (limit, { most, press, table, by, isFile, where = 'true', other = "'id', u, 'name', name || '-' || k", first, then, body, query, params, list }) => {
  test('the last place goes to one of three', async () => {
    const sql = s.w.t.admin
    const input = await fixture(press)
    const of = (text: string) => text.replace(/(?<!:):(\w+)/g, (_, name: string) => (name === 'me' ? s.c.members.A.owner.userId : `'${(input.params as Json)[name]}'`))
    const here = `org_id = '${s.A}' and ${of(where)}`
    const count = async () => ((await sql.unsafe(`select count(*)::int as n from ${table} where ${here}`)) as unknown as Array<{ n: number }>)[0]!.n
    let last: FixtureRequest
    const one = () => {
      n++
      return send(press, last = { ...input, ...(input.body !== undefined || body ? { body: body ? body(n % 6 + 1, input) : another(input.body) } : {}), ...(query && { query: query(n) }), ...(params && { params: { ...input.params, ...params() } }) } as FixtureRequest, { by, isFile })
    }
    await first?.(input)
    const made = await one()
    if (made.status >= 300) throw new Error(`The first one: ${made.status} ${made.text.slice(0, 400)}`)
    const same = last!
    const before = await count()
    const isQuietTwice = (await send(press, same, { by, isFile })).status < 300 && (await count()) === before

    const columns = ((await sql`select a.attname as name from pg_attribute a where a.attrelid = ${table}::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''`) as unknown as Array<{ name: string }>).map(({ name }) => `"${name}"`)
    const had = await count()
    await sql.begin(async (tx) => {
      await tx.unsafe('set local session_replication_role = replica')
      await tx.unsafe(`insert into ${table} (${columns.join(', ')}) select ${columns.map((name) => `r.${name}`).join(', ')}
        from (select * from ${table} where ${here} order by ctid desc limit 1) t cross join generate_series(1, ${most - 1 - had}) k, lateral (select (left(coalesce(to_jsonb(t) ->> 'id', gen_random_uuid()::text), 24) || left(md5(to_jsonb(t)::text || k), 12))::uuid as u) u,
        lateral (select (jsonb_populate_record(null::${table}, to_jsonb(t) || jsonb_build_object(${other}))).*) r`)
      if (then) await tx.unsafe(of(then))
    })
    if (columns.includes('"id"')) {
      const begun = new Map<string, string>()
      for (const { id } of (await sql.unsafe(`select id::text as id from ${table} where ${here} order by ctid`)) as unknown as Array<{ id: string }>) {
        if (!begun.has(id.slice(0, 24))) begun.set(id.slice(0, 24), id)
        copied.set(id, begun.get(id.slice(0, 24))!)
      }
    }
    expect(await count()).toBe(most - 1)

    const three = await Promise.all([one(), one(), one()])
    expect([three.map(({ status }) => Math.floor(status / 100)).toSorted(), await count()]).toEqual([[2, 4, 4], most])
    for (const { status, text } of three.filter(({ status: how }) => how >= 400)) {
      const { error } = JSON.parse(text)
      expect([status, error.code, error.details]).toEqual([422, 'limit_reached', { limit, max: most }])
      expect(error.message).toMatch(new RegExp(`\\b${most}\\b`))
    }
    // who asks for what is there already hears the same as when there was room
    if (isQuietTwice) expect([(await send(press, same, { by, isFile })).status < 300, await count()]).toEqual([true, most])
    // what is full can still be read, and as soon as one is gone there is a place again
    if (list) expect((await send(list, { params: input.params } as FixtureRequest, { by })).status).toBe(200)
    await sql.begin(async (tx) => {
      await tx.unsafe('set local session_replication_role = replica')
      await tx.unsafe(`delete from ${table} where ctid = (select ctid from ${table} where ${here} order by ctid desc limit 1)`)
    })
    expect(Math.floor((await one()).status / 100)).toBe(2)
    expect((await one()).status).toBe(422)
  })
})
