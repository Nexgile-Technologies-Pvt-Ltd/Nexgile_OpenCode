/**
 * SEE-5 on PostgreSQL through platform-api: the members with what each one uses. Made-up people with made-up work are added up here by hand and held against what the list
 * says for every column, every filter and every order; then the file, the page of a person, the changes of several people at once, and who may do what.
 * Run by `bun run test:platform orgs/people`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ORG_ROLES, PEOPLE_COLUMNS, PEOPLE_COLUMNS_ALWAYS, PEOPLE_DAYS, PEOPLE_WAYS, PersonOverTime, type PeopleColumn, type PeopleNumberColumn, type PeopleRequest, type PersonLine } from '@nexgile/platform-client'
import { auditRows } from '../../../../../test/helpers/audit-rows.ts'
import { mintToken } from '../../../../../test/helpers/api-tokens.ts'
import { addMember, uniqueEmail, type Person } from '../../../../../test/helpers/two-orgs.ts'
import { addressHash } from '../../../../notifications/email/suppressions.ts'
import { DAY, peopleWorld, type PeopleWorld } from './people-world.ts'

setDefaultTimeout(120_000)
let s: PeopleWorld
let olivia: Person, adam: Person, eddie: Person, victor: Person, grace: Person
beforeAll(async () => {
  s = await peopleWorld('people')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
  grace = s.c.members.B.owner
}, 180_000)
afterAll(async () => { await s?.close() }, 60_000)

// ── made-up people, added up the long way ──────────────────────────────────

interface Made {
  id: string
  name: string | null
  email: string
  role: string
  isInvited: boolean
  invitedBy: string | null
  signed: string | null
  way: string | null
  active: string | null
  isNever: boolean
  joined: string | null
  ends: Date | null
  expires: Date | null
  n: Record<'projects' | 'agents' | 'sources' | 'documents' | 'tries' | 'releases' | 'answers' | 'tokens' | 'micros' | 'tasks' | 'runs', number>
}
/** The lines of the audit log about one person. */
const about = async (action: string, id: string) => (await auditRows(s.w.t.admin, s.A, action)).filter(({ target_id: target }) => target === id)
const ALL_COLUMNS = PEOPLE_COLUMNS.join(',')
let made: Made[] = []
let since = ''

/** Always the same numbers from 0 to 1. */
function dice(seed: number): () => number {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
}
async function makePeople(count: number): Promise<void> {
  const next = dice(7)
  const { admin } = s.w.t
  const now = s.w.clock.now
  const at = (days: number): Date => new Date(now + days * DAY)
  const pick = <T,>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!
  since = s.day(-100)
  await admin`update organizations set member_days_since = ${since} where id = ${s.A}`
  const four = [olivia, adam, eddie, victor].map(({ userId }) => userId)
  await admin`delete from memberships where org_id = ${s.A} and user_id <> all(${admin.array(four, 'uuid')})`
  await admin`delete from invitations where org_id = ${s.A}`
  // the four of the organisation have done nothing, so that they are easy to know
  await admin`update memberships set signed_in_on = null, signed_in_by = null, used_on = null, token_used_on = null, invited_by = null, created_at = ${at(-400)} where org_id = ${s.A}`
  made = []
  for (const person of [olivia, adam, eddie, victor]) {
    const [row] = (await admin`select display_name as name from users where id = ${person.userId}`) as [{ name: string | null }]
    made.push({ id: person.userId, name: row.name, email: person.email, role: ORG_ROLES[made.length]!, isInvited: false, invitedBy: null, signed: null, way: null, active: null, isNever: false, joined: s.day(-400), ends: null, expires: null, n: nothing() })
  }
  const NAMES = ['Zoë', 'ada', 'Bob', 'محمد علي', 'Ødegård', 'émile', 'Ünal', 'O’Brien', 'Ada Lovelace', '<b>Bold</b>', 'Yū 🌊']
  for (let i = 0; i < count; i++) {
    const id = Bun.randomUUIDv7()
    const isInvited = next() < 0.2
    const [signed, token, used] = isInvited || next() < 0.2 ? [null, null, null] : [next() < 0.7 ? -Math.floor(next() * 120) : null, next() < 0.4 ? -Math.floor(next() * 120) : null, next() < 0.8 ? -Math.floor(next() * 120) : null]
    const joined = -Math.floor(next() * 800)
    const isReady = next() < 0.3
    const ends = !isInvited && next() < 0.3 ? new Date(Date.parse(`${s.day(1 + Math.floor(next() * 90))}T00:00:00Z`)) : null
    const by = next() < 0.7 ? pick(four) : null
    const way = pick(['account', 'email_code', 'single_sign_on', 'app'] as const)
    const name = isInvited || next() < 0.1 ? null : `${pick(NAMES)} ${i}`
    const email = `made-${i}-${id.slice(-6)}@a.test`
    const role = isInvited ? pick(['admin', 'editor', 'viewer']) : pick(ORG_ROLES)
    const expires = isInvited ? at(next() < 0.4 ? -3 : 4) : null
    if (isInvited) {
      await admin`insert into invitations (id, org_id, email, role, token_hash, invited_by, created_at, expires_at) values (${id}, ${s.A}, ${email}, ${role}, sha256(${id}::text::bytea), ${by ?? olivia.userId}, ${at(-3)}, ${expires})`
    } else {
      await admin`insert into users (id, primary_email, display_name, last_sign_in_at) values (${id}, ${email}, ${name}, ${isReady ? null : at(-300)})`
      await admin`
        insert into memberships (org_id, user_id, role, invited_by, created_at, ends_at, ends_set_by, signed_in_on, signed_in_by, used_on, token_used_on)
        values (${s.A}, ${id}, ${role}, ${by}, ${at(joined)}, ${ends}, ${ends ? olivia.userId : null}, ${signed === null ? null : s.day(signed)}, ${signed === null ? null : way}, ${used === null ? null : s.day(used)}, ${token === null ? null : s.day(token)})`
    }
    const last = [used, token].filter((day) => day !== null)
    made.push({
      id, name, email, role, isInvited, invitedBy: isInvited ? (by ?? olivia.userId) : by, joined: isInvited ? null : s.day(joined), ends, expires, isNever: isInvited || isReady || s.day(joined) > since, n: nothing(),
      signed: signed !== null ? s.day(signed) : token !== null ? s.day(token) : null, way: signed !== null ? way : token !== null ? 'token' : null, active: last.length > 0 ? s.day(Math.max(...last)) : null,
    })
  }
  await work(next)
}
const nothing = (): Made['n'] => ({ projects: 0, agents: 0, sources: 0, documents: 0, tries: 0, releases: 0, answers: 0, tokens: 0, micros: 0, tasks: 0, runs: 0 })

/** What they did and have, written as the product writes it. `within`: whether a day is one of the last thirty. */
async function work(next: () => number): Promise<void> {
  const { admin } = s.w.t
  const members = made.filter(({ isInvited }) => !isInvited)
  const pick = <T,>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!
  const at = (days: number): Date => new Date(s.w.clock.now + days * DAY)
  const within = (day: number): boolean => day > -PEOPLE_DAYS
  await s.clear()
  const runtime = await s.connect(`Runtime ${s.w.clock.now}`, [{ id: 'tests', isTest: true }])
  const theirs = new Map(members.map(({ id }) => [id, new Set<string>()]))
  const projects: Array<{ id: string; of: string; isGone: boolean }> = []
  for (let p = 0; p < 9; p++) {
    const id = Bun.randomUUIDv7()
    const isBranch = p > 5
    const of = isBranch ? pick(projects.filter((one) => one.of === one.id && !one.isGone)).id : id
    const isGone = p === 5
    projects.push({ id, of, isGone })
    await admin`
      insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes, created_by, created_at, updated_at, deleted_at, branch_of, branch_name)
      values (${id}, ${s.A}, ${`Project ${p}`}, 40, 1, 1, 1, ${olivia.userId}, ${at(-200)}, ${at(-1)}, ${isGone ? at(-1) : null}, ${isBranch ? of : null}, ${isBranch ? `branch-${p}` : null})`
  }
  const add = (who: Made, project: (typeof projects)[number]): void => { if (!project.isGone) theirs.get(who.id)!.add(project.of) }
  for (const project of projects) {
    for (let version = 1; version <= 12; version++) {
      const who = pick(members)
      await admin`insert into studio_versions (org_id, project_id, version, made_by, created_by, created_at, file_count, size_bytes, changed_count) values (${s.A}, ${project.id}, ${version}, 'person', ${who.id}, ${at(-Math.floor(next() * 200))}, 1, 1, 1)`
      add(who, project)
    }
    for (const who of new Set([pick(members), pick(members)])) {
      await admin`insert into studio_project_people (id, org_id, project_id, user_id, may, how) values (${Bun.randomUUIDv7()}, ${s.A}, ${project.id}, ${who.id}, 'change', 'added')`
      add(who, project)
    }
    for (let i = 0; i < 8; i++) {
      const [who, day, isTry, byRuntime] = [pick(members), -Math.floor(next() * 60), next() < 0.7, next() < 0.2]
      await admin`
        insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, state, created_by, created_at, expires_at, ended_at, by_runtime)
        values (${Bun.randomUUIDv7()}, ${s.A}, (select id from studio_runtimes where org_id = ${s.A} limit 1), ${isTry ? 'try' : 'tests'}, 1, 'tests', ${project.id}, 1, ''::bytea, 'done', ${who.id}, ${at(day)}, ${at(day + 1)}, ${at(day)}, ${byRuntime})`
      if (isTry && !byRuntime && within(day) && !project.isGone) who.n.tries++
      const [other, number, on] = [pick(members), 1 + Math.floor(next() * 9), -Math.floor(next() * 90)]
      await admin`insert into studio_try_days (org_id, project_id, person_id, day, kind, number, cost_usd) values (${s.A}, ${project.id}, ${other.id}, ${s.day(on)}, 'try', ${number}, 0)`
      if (within(on) && !project.isGone) other.n.tries += number
    }
    for (let i = 0; i < 2 && !project.isGone; i++) {
      const [who, day, forTests] = [pick(members), -Math.floor(next() * 50), next() < 0.3]
      await s.sign({ id: project.id, package: `package-${project.id}` }, `1.${i}.0`, { by: { userId: who.id } as Person, daysAgo: -day, forTests })
      if (within(day) && !forTests) who.n.releases++
      const owner = pick(members)
      await s.answers(project.id, `agent-${i}`, { userId: owner.id })
      owner.n.agents++
    }
  }
  await admin`update studio_releases set asked_by = published_by where org_id = ${s.A}`
  for (const who of members) who.n.projects = theirs.get(who.id)!.size
  await admin`delete from knowledge_connections where org_id = ${s.A}`
  await admin`delete from handover_things where org_id = ${s.A}`
  await admin`delete from knowledge_files where org_id = ${s.A}`
  await admin`delete from usage_daily where org_id = ${s.A}`
  await admin`delete from work_items where org_id = ${s.A}`
  const { body: product } = await s.app.call(olivia, 'POST', `/api/v1/orgs/${s.A}/spec-projects`, { key: `P${s.w.clock.now % 10_000}`, name: 'Product', visibility: 'organisation' })
  for (let i = 0; i < 12; i++) {
    const [who, other] = [pick(members), pick(members)]
    const connection = Bun.randomUUIDv7()
    await admin`insert into knowledge_connections (id, org_id, kind, name, config, credential_encrypted, created_by) values (${connection}, ${s.A}, 'confluence', ${`Wiki ${connection}`}, '{}', 'made up'::bytea, ${who.id})`
    if (i % 3 === 0) {
      await admin`insert into handover_things (id, org_id, kind, object_id, from_user_id, from_name, owner_user_id, state) values (${Bun.randomUUIDv7()}, ${s.A}, 'connection', ${`knowledge:${connection}`}, ${who.id}, 'Somebody', ${other.id}, 'kept')`
      other.n.sources++
    } else who.n.sources++
    await admin`insert into knowledge_files (id, org_id, name, kind, status, owner_user_id) values (${Bun.randomUUIDv7()}, ${s.A}, ${`file ${i}.md`}, 'file', ${i % 5 === 0 ? 'deleted' : 'ready'}, ${who.id})`
    if (i % 5 !== 0) who.n.documents++
    await admin`insert into studio_registry_outside (id, org_id, name, platform, purpose, does, sees, owner_id, created_at, changed_at) values (${Bun.randomUUIDv7()}, ${s.A}, ${`Outside ${i}`}, 'Other', 'To help', 'answers', 'Nothing', ${other.id}, now(), now())`
    other.n.agents++
    await admin`insert into work_items (id, org_id, project_id, number, title, status, assignee_user_id) values (${Bun.randomUUIDv7()}, ${s.A}, ${product.id}, ${i + 1}, ${`Task ${i}`}, ${['ready', 'done', 'in_progress', 'canceled'][i % 4]!}, ${who.id})`
    if (i % 4 === 0 || i % 4 === 2) who.n.tasks++
  }
  let line = 0
  for (const who of members) {
    if (next() < 0.4) continue
    for (let i = 0; i < 4; i++) {
      const [day, quantity] = [-Math.floor(next() * 45), 1 + Math.floor(next() * 5_000_000)]
      for (const [meter, what] of [['ai.tokens.input', 'tokens'], ['ai.tokens.output', 'tokens'], ['ai.tokens.cache_read', 'tokens'], ['ai.cost_estimate_microusd', 'micros'], ['studio.assistant_answers', 'answers']] as const) {
        await admin`insert into usage_daily (org_id, day, meter, dimension_key, slot, quantity) values (${s.A}, ${s.day(day)}, ${meter}, ${`userId=${who.id}`}, ${i}, ${quantity})`
        if (within(day)) who.n[what] += quantity
      }
      // the same use once more by something else, and by a person together with something else
      await admin`insert into usage_daily (org_id, day, meter, dimension_key, slot, quantity) values (${s.A}, ${s.day(day)}, 'ai.tokens.input', ${`modelId=m,userId=${who.id}`}, ${i}, 7)`
      const runs = 1 + Math.floor(next() * 20)
      await admin`
        insert into studio_runtime_use (org_id, runtime_id, area, day, line, "of", name, package, cost_centre, who_kind, who_key, who_name, who_email, runs, told_at)
        values (${s.A}, (select id from studio_runtimes where org_id = ${s.A} limit 1), 'tests', ${s.day(day)}, ${line++}, 'all', 'all', 'all', '', 'person', ${who.id}, 'Somebody', ${who.email.toUpperCase()}, ${runs}, now())`
      if (within(day)) who.n.runs += runs
    }
  }
  void runtime
}

const numberOf = ({ n }: Made, column: PeopleColumn): number => (column === 'looks_after' ? n.agents + n.sources + n.documents : column === 'cost' ? n.micros / 1_000_000 : n[column as keyof Made['n']])
const stateOf = (one: Made): string => (one.signed ? 'on' : one.active ? 'unknown' : one.isNever ? 'never' : 'unknown')
const seats = (one: Made): boolean => !one.isInvited || one.expires!.getTime() > s.w.clock.now
const soon = (one: Made, days: number): boolean => one.ends !== null && one.ends.getTime() <= s.w.clock.now + days * DAY

/** All pages of a list. */
async function everybody(query: PeopleRequest): Promise<PersonLine[]> {
  const lines: PersonLine[] = []
  for (let after: number | null = 0; after !== null;) {
    const page = await s.list({ ...query, after })
    lines.push(...page.items)
    expect(page.total).toBeGreaterThanOrEqual(lines.length)
    if (page.next === null) expect(lines).toHaveLength(page.total)
    after = page.next
  }
  return lines
}

const whys = ({ people }: { people: Array<{ done: boolean; why: string | null }> }) => people.map(({ done, why }) => (done ? 'done' : why))

describe('a list of made-up people', () => {
  beforeAll(async () => { await makePeople(110) }, 120_000)
  afterAll(async () => {
    await s.w.t.admin`delete from invitations where org_id = ${s.A}`
    await s.w.t.admin`delete from memberships m using users u where u.id = m.user_id and m.org_id = ${s.A} and u.primary_email::text like 'made-%'`
  })

  test('each number of each person is what was added up by hand', async () => {
    s.later()
    const lines = await everybody({ columns: ALL_COLUMNS })
    expect(lines).toHaveLength(made.length)
    for (const one of made) {
      const line = lines.find(({ id }) => id === one.id)!
      expect(line.invitedBy?.userId ?? null).toBe(one.invitedBy)
      if (one.isInvited) {
        expect(line).toMatchObject({ member: null, invitation: { email: one.email, role: one.role, expired: !seats(one) }, signedIn: { state: 'never' }, activeOn: null, numbers: {} })
        continue
      }
      // Olivia looks at the list, so she is here
      if (one.id !== olivia.userId) {
        expect(line.signedIn).toEqual(one.signed ? { state: 'on', on: one.signed, by: one.way as never } : { state: stateOf(one) as never })
        expect(line.activeOn).toBe(one.active)
      }
      expect({ role: line.member!.role, email: line.member!.email, endsOn: line.member!.endsOn ?? null }).toEqual({ role: one.role as never, email: one.email, endsOn: one.ends ? new Date(one.ends.getTime() - DAY).toISOString().slice(0, 10) : null })
      const { agents, sources, documents, micros, ...n } = one.n
      expect(line.numbers).toEqual({ ...n, looksAfter: { agents, sources, documents }, costUsd: String(micros / 1_000_000) })
    }
    // the numbers say something
    for (const what of Object.keys(nothing()) as Array<keyof Made['n']>) expect(made.filter(({ n }) => n[what] > 0).length).toBeGreaterThan(2)
  })

  test('the tiles count everybody, and each one filters', async () => {
    const olly = made.find(({ id }) => id === olivia.userId)!
    ;[olly.active, olly.signed, olly.way] = [s.day(), (await s.days(olivia)).signed_in_on, 'account']
    const { tiles } = await s.list({ q: 'nobody has this name' })
    const active = made.filter((one) => one.active !== null && one.active > s.day(-PEOPLE_DAYS))
    const never = made.filter((one) => stateOf(one) === 'never')
    expect(tiles).toEqual({
      members: made.filter(({ isInvited }) => !isInvited).length, invited: made.filter(({ isInvited }) => isInvited).length, active: active.length, never: never.length,
      endsSoon: made.filter((one) => soon(one, 30)).length, seats: { used: made.filter(seats).length, most: tiles.seats.most },
    })
    const ids = async (group: PeopleRequest['group']) => (await everybody({ group })).map(({ id }) => id).sort()
    const of = (all: readonly Made[]) => all.map(({ id }) => id).sort()
    expect(await ids('active')).toEqual(of(active))
    expect(await ids('never')).toEqual(of(never))
    expect(await ids('ends_soon')).toEqual(of(made.filter((one) => soon(one, 30))))
    expect(await ids('seats')).toEqual(of(made.filter(seats)))
    expect(await ids('members')).toEqual(of(made.filter(({ isInvited }) => !isInvited)))
  })

  const ago = (days: number): string => s.day(1 - days)
  const longAgo = (one: Made, day: string | null, days: number): boolean => (day !== null ? day < ago(days) : stateOf(one) === 'never' || (stateOf(one) === 'unknown' && since < ago(days)))
  const FILTERS: ReadonlyArray<readonly [string, (one: Made) => boolean]> = [
    ['role:editor', ({ role }) => role === 'editor'],
    ['signed_in:7d', ({ signed }) => signed !== null && signed >= ago(7)], ['signed_in:30d', ({ signed }) => signed !== null && signed >= ago(30)], ['signed_in:today', ({ signed }) => signed === ago(1)],
    ['signed_in:over90d', (one) => longAgo(one, one.signed, 90)], ['signed_in:over365d', (one) => longAgo(one, one.signed, 365)], ['signed_in:never', (one) => stateOf(one) === 'never'],
    ['signed_in:unknown', (one) => one.signed === null && stateOf(one) === 'unknown'],
    ['active:over30d', (one) => longAgo(one, one.active, 30)], ['active:over90d', (one) => longAgo(one, one.active, 90)], ['active:90d', ({ active }) => active !== null && active >= ago(90)],
    ['active:unknown', (one) => one.active === null && stateOf(one) === 'unknown'],
    ...(['projects', 'looks_after', 'tries', 'releases', 'answers', 'tokens', 'cost', 'tasks', 'runs'] as const).flatMap((column) => [
      [`${column}:none`, (one: Made) => !one.isInvited && numberOf(one, column) === 0] as const, [`${column}:some`, (one: Made) => numberOf(one, column) > 0] as const, [`${column}:3+`, (one: Made) => numberOf(one, column) >= 3] as const,
    ]),
    ...PEOPLE_WAYS.map((way) => [`way:${way}`, (one: Made) => one.way === way] as const), ['way:none', ({ way }) => way === null],
    ['invited_by:nobody', ({ invitedBy }) => invitedBy === null],
    ['since:30d', ({ joined }) => joined !== null && joined >= ago(30)], ['since:over365d', ({ joined }) => joined !== null && joined < ago(365)],
    ['ends:set', ({ ends }) => ends !== null], ['ends:none', ({ ends, isInvited }) => ends === null && !isInvited], ['ends:30d', (one) => soon(one, 30)],
    ['role:viewer,tries:some', (one) => one.role === 'viewer' && one.n.tries > 0], ['signed_in:over90d,tokens:none,ends:none', (one) => longAgo(one, one.signed, 90) && one.n.tokens === 0 && !one.isInvited && one.ends === null],
  ]
  test('each filter leaves whom it says, alone and together', async () => {
    s.later()
    const wrong: string[] = []
    for (const [i, [where, is]] of FILTERS.entries()) {
      if (i % 200 === 199) s.later()
      const found = (await everybody({ where })).map(({ id }) => id).sort()
      const right = made.filter(is).map(({ id }) => id).sort()
      if (found.join() !== right.join()) wrong.push(`${where}: ${found.length} in place of ${right.length}`)
    }
    expect(wrong).toEqual([])
    const by = (await everybody({ where: `invited_by:${adam.userId}` })).map(({ id }) => id).sort()
    expect(by).toEqual(made.filter(({ invitedBy }) => invitedBy === adam.userId).map(({ id }) => id).sort())
    expect(by.length).toBeGreaterThan(3)
  })

  test('each column sorts in both directions, each person comes once, and nobody without a value stands before somebody with one', async () => {
    s.later()
    const place = (all: readonly string[], one: string | null): number | null => (one === null ? null : all.indexOf(one))
    const value: Record<PeopleColumn, (one: Made) => string | number | null> = {
      role: ({ role }) => place(ORG_ROLES, role), signed_in: ({ signed }) => signed, active: ({ active }) => active, way: ({ way }) => place(PEOPLE_WAYS, way), since: ({ joined }) => joined, ends: ({ ends }) => ends?.getTime() ?? null,
      invited_by: ({ invitedBy }) => made.find(({ id }) => id === invitedBy)?.name?.toLowerCase() ?? null,
      ...(Object.fromEntries((['projects', 'looks_after', 'tries', 'releases', 'answers', 'tokens', 'cost', 'tasks', 'runs'] as const).map((column) => [column, (one: Made) => numberOf(one, column)])) as Record<PeopleNumberColumn, (one: Made) => number>),
    }
    for (const [i, sort] of PEOPLE_COLUMNS.entries()) {
      if (i === 8) s.later()
      for (const down of ['true', 'false'] as const) {
        const values = (await everybody({ sort, down } as never)).map(({ id }) => value[sort](made.find((one) => one.id === id)!))
        expect(values).toHaveLength(made.length)
        const known = values.filter((one) => one !== null)
        expect([sort, down, known]).toEqual([sort, down, [...known].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0) * (down === 'true' ? -1 : 1))])
        // whoever was never here belongs to those who were away longest; else what is not known comes last
        const isDay = sort === 'signed_in' || sort === 'active'
        const empty = values.length - known.length
        expect(isDay && down === 'false' ? values.slice(0, empty) : values.slice(known.length)).toEqual(Array.from({ length: empty }, () => null))
      }
    }
  })

  test('names sort and are found without case and accents, in every script, by name and by address', async () => {
    s.later()
    // where a letter such as Ø stands is up to the language of the database
    const first = (await everybody({})).map(({ id }) => made.find((all) => all.id === id)!.name?.split(' ')[0] ?? '')
    const places = ['ada', 'Bob', 'émile', 'O’Brien', 'Ünal', 'Yū', 'Zoë'].map((name) => [first.indexOf(name), first.lastIndexOf(name)])
    expect(places.flat()).toEqual(places.flat().toSorted((a, b) => a - b))
    expect(places.flat()).not.toContain(-1)
    for (const [q, is] of [['UNAL', 'Ünal'], ["o'brien", 'O’Brien'], ['محمد', 'محمد'], ['<b>', '<b>'], ['🌊', '🌊']] as const) {
      const found = await everybody({ q })
      expect(found.map(({ id }) => id).sort()).toEqual(made.filter(({ name }) => name?.includes(is)).map(({ id }) => id).sort())
      expect(found.length).toBeGreaterThan(0)
    }
    const invited = made.find(({ isInvited }) => isInvited)!
    expect((await everybody({ q: invited.email.toUpperCase() })).map(({ id }) => id)).toEqual([invited.id])
    expect(await everybody({ q: '%' })).toEqual([])
  })

  test('the file has the chosen columns of everybody whom the filters leave: for a program with names that never change, for a person with words', async () => {
    s.later()
    const forProgram = await s.ask(adam, 'GET', `/people/file?columns=${ALL_COLUMNS}&where=tries:some&sort=tries&down=true`)
    expect([forProgram.status, forProgram.headers.get('content-type'), forProgram.headers.get('cache-control')]).toEqual([200, 'text/csv; charset=utf-8', 'private, no-store'])
    expect(forProgram.headers.get('content-disposition')).toMatch(/''[a-z0-9-]+-members-\d{4}-\d\d-\d\d\.csv$/)
    const [head, ...rows] = forProgram.text.trimEnd().split(/\r?\n/).map((line) => line.split(','))
    expect(head).toEqual(['name', 'email', 'state', 'role', 'signed_in', 'active', 'projects', 'agents', 'sources', 'documents', 'tries', 'releases', 'answers', 'tokens', 'cost_usd', 'tasks', 'way', 'invited_by', 'since', 'ends', 'runs'])
    const right = made.filter(({ n }) => n.tries > 0).sort((a, b) => b.n.tries - a.n.tries)
    expect(rows.map((row) => Number(row[10]))).toEqual(right.map(({ n }) => n.tries))
    expect(rows.map((row) => row[1]).sort()).toEqual(right.map(({ email }) => email).sort())
    const forPerson = await s.ask(adam, 'GET', '/people/file?columns=role,cost&where=role:viewer&separator=semicolon')
    expect(forPerson.text.split('\r\n')[0]).toBe('\ufeffName;Email;State;Role;"Cost in US$, 30 days"')
    expect(forPerson.text).toContain(';Member;Viewer;')
    const rowsOf = await auditRows(s.w.t.admin, s.A, 'member.exported')
    expect(rowsOf.map(({ details, actor_id: by }) => [by, (details as { lines: number }).lines])).toEqual([[adam.userId, right.length], [adam.userId, made.filter(({ role }) => role === 'viewer').length]])
  })

  test('a person over twelve months: the same numbers by month, the projects with the last day, and the agents', async () => {
    s.later()
    const busy = made.toSorted((a, b) => b.n.tries + b.n.releases + b.n.projects - (a.n.tries + a.n.releases + a.n.projects))[0]!
    const answer = await s.ask(olivia, 'GET', `/people/${busy.id}`)
    const one = PersonOverTime.parse(answer.body)
    expect(one.months).toHaveLength(12)
    expect(one.months.at(-1)!.month).toBe(s.day().slice(0, 7))
    const [{ tries, changes }] = (await s.w.t.admin`
      select (select coalesce(sum(d.number), 0)::int from studio_try_days d join studio_projects p on p.id = d.project_id and p.deleted_at is null where d.org_id = ${s.A} and d.person_id = ${busy.id})
          + (select count(*)::int from studio_runtime_orders o join studio_projects p on p.id = o.project_id and p.deleted_at is null where o.org_id = ${s.A} and o.created_by = ${busy.id} and o.kind = 'try' and not o.by_runtime) as tries,
        (select count(*)::int from studio_versions v join studio_projects p on p.id = v.project_id and p.deleted_at is null where v.org_id = ${s.A} and v.created_by = ${busy.id} and not (p.branch_of is not null and v.version = 1)) as changes`) as [{ tries: number; changes: number }]
    expect(one.months.reduce((sum, month) => sum + month.tries, 0)).toBe(tries)
    expect(one.months.reduce((sum, month) => sum + month.changes, 0)).toBe(changes)
    expect(one.projects).toHaveLength(busy.n.projects)
    expect(one.agents).toHaveLength(busy.n.agents)
    expect(one.person.numbers.tries).toBe(busy.n.tries)
    for (const id of [Bun.randomUUIDv7(), grace.userId, made.find(({ isInvited }) => isInvited)!.id]) expect((await s.ask(olivia, 'GET', `/people/${id}`)).status).toBe(404)
  })

  // Between 'userId=' and 'userId>' lie the keys of all people in one database and of nobody in another, that sorts as a language does: then nobody had tokens or costs
  test('whose use it is depends on no order in which a database may sort', async () => {
    const [index] = await s.w.t.admin`select pg_get_expr(indpred, indrelid) as holds from pg_index where indexrelid = 'usage_daily_person'::regclass` as [{ holds: string }]
    expect(index.holds).toBe("starts_with(dimension_key, 'userId='::text)")
    const collations = await s.w.t.admin`select collname as name from pg_collation where collname in ('C', 'en-US-x-icu', 'sv-SE-x-icu', 'en_US.utf8')` as Array<{ name: string }>
    for (const { name } of collations) expect({ name, ...(await s.w.t.admin.unsafe(`select starts_with('userId=${olivia.userId}' collate "${name}", 'userId=') as is`) as [{ is: boolean }])[0] }).toEqual({ name, is: true })
  })

  test('the numbers cannot be read: the people are there without them, and a file says so', async () => {
    s.later()
    await s.w.t.admin`alter table usage_daily rename to usage_daily_away`
    try {
      const page = await s.list({ columns: 'role,tokens' })
      expect([page.withoutNumbers, page.total, page.items[0]!.numbers]).toEqual([true, made.length, {}])
      expect((await s.ask(olivia, 'GET', '/people/file?columns=tokens')).status).toBe(503)
    } finally {
      await s.w.t.admin`alter table usage_daily_away rename to usage_daily`
    }
    expect((await s.list({ columns: 'role,tokens' })).withoutNumbers).toBe(false)
  })

  test('a project that is shut to the reader is in no number of theirs', async () => {
    s.later()
    const [who] = made.filter(({ n }) => n.projects > 0)
    const before = (await s.list({ q: who!.email, columns: 'projects' }, adam)).items[0]!.numbers.projects!
    const [row] = (await s.w.t.admin`select coalesce(p.branch_of, p.id) as id from studio_versions v join studio_projects p on p.id = v.project_id and p.deleted_at is null where v.org_id = ${s.A} and v.created_by = ${who!.id} limit 1`) as [{ id: string }]
    await s.w.t.admin`update studio_projects set access = 'people' where id = ${row.id} or branch_of = ${row.id}`
    try {
      expect((await s.list({ q: who!.email, columns: 'projects' }, adam)).items[0]!.numbers.projects).toBe(before - 1)
    } finally {
      await s.w.t.admin`update studio_projects set access = 'everyone' where id = ${row.id} or branch_of = ${row.id}`
    }
  })
})

// ── who may, and what is refused ───────────────────────────────────────────

const ROUTES: ReadonlyArray<readonly [string, string, unknown?]> = [
  ['GET', '/people'], ['GET', '/people/file'], ['GET', '/people/:who'], ['POST', '/people/change', { does: 'take_out', people: [{ id: ':who', role: 'viewer' }] }], ['PUT', '/people/shown', { shown: false }],
]
const filled = (value: unknown): any => JSON.parse(JSON.stringify(value ?? null).replaceAll(':who', victor.userId)) ?? undefined
describe('rights', () => {
  test('an editor and a viewer see names and roles as before and none of this; somebody else and nobody see that nothing is there', async () => {
    s.later()
    for (const [method, path, body] of ROUTES) {
      for (const who of [eddie, victor]) {
        const refused = await s.ask(who, method, filled(path), filled(body))
        expect([method, path, refused.status, refused.body.error?.code]).toEqual([method, path, 403, 'forbidden'])
      }
      expect((await s.ask(grace, method, filled(path), filled(body))).status).toBe(404)
      expect((await s.ask(null, method, filled(path), filled(body))).status).toBe(401)
    }
    const names = await s.ask(victor, 'GET', '/members')
    expect(names.status).toBe(200)
    for (const word of ['signedIn', 'activeOn', 'numbers', 'email']) expect(names.text).not.toContain(`"${word}"`)
  })

  test('a role of the organisation\'s own: who looks after the people reads it, without those who are only invited unless they may invite; who may only invite does not', async () => {
    const pat = await s.app.signIn(uniqueEmail('pat', 'a.test'))
    await addMember(s.w, s.A, pat, 'viewer')
    const later = uniqueEmail('later', 'a.test')
    const invited = await s.invite(later)
    const id = Bun.randomUUIDv7()
    await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.own_roles', '{"enabled": true, "percent": 100}'::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await s.app.deps.flags.refresh()
    try {
      const made = await s.ask(olivia, 'POST', '/roles', { name: 'People', rights: ['people.invite'] })
      expect(made.status).toBe(201)
      expect((await s.ask(olivia, 'POST', `/roles/${made.body.id}/holders`, { to: [{ kind: 'person', id: pat.userId }] })).status).toBeLessThan(300)
      expect((await s.ask(pat, 'GET', '/people')).status).toBe(403)
      const everything = await s.list({ q: later })
      expect([everything.total, everything.items[0]!.id]).toEqual([1, invited])
      for (const [rights, sees] of [[['people.manage'], false], [['people.manage', 'people.invite'], true]] as const) {
        await s.w.t.admin`update org_roles set rights = array(select jsonb_array_elements_text((${{ rights }}::jsonb)->'rights')) where id = ${made.body.id}`
        const [{ total }, { tiles, items }] = [await s.list({ q: later }, pat), await s.list({}, pat)]
        expect([rights, total, tiles.invited > 0, items.some(({ invitation }) => invitation !== null)]).toEqual([rights, sees ? 1 : 0, sees, sees])
        // the seats that invitations hold are taken, whoever asks
        expect(tiles.seats).toEqual(everything.tiles.seats)
        expect((await s.ask(pat, 'GET', '/people/file')).text.includes(later)).toBe(sees)
        expect(whys((await s.ask(pat, 'POST', '/people/change', { does: 'take_out', look: true, people: [{ id: invited, role: 'editor' }] })).body)).toEqual([sees ? 'done' : 'not_allowed'])
        s.later(61_000)
      }
    } finally {
      await s.w.t.admin`delete from feature_flags where key = 'cloud.own_roles'`
      await s.app.deps.flags.refresh()
      await s.w.t.admin`update invitations set revoked_at = now() where id = ${invited}`
      await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${pat.userId}`
    }
  })

  test('a token needs the scope for the members, and cannot say what is shown', async () => {
    s.later()
    const [good, poor] = [await mintToken(s.w, s.A, adam, ['members:write']), await mintToken(s.w, s.A, adam, ['org:read'])]
    expect((await s.ask(null, 'GET', '/people', undefined, good.headers)).status).toBe(200)
    expect((await s.ask(null, 'GET', '/people', undefined, poor.headers)).status).toBe(403)
    expect((await s.ask(null, 'PUT', '/people/shown', { shown: false }, good.headers)).status).toBe(401)
  })

  test('with the switch off there is none of it', async () => {
    s.later()
    await s.w.t.admin`insert into flag_rules (flag, scope, scope_id, value, created_by) values ('studio.gaps.org', 'org', ${s.A}, false, 'test')`.catch(() => undefined)
    const isEnabled = s.app.deps.flags.isEnabled.bind(s.app.deps.flags)
    s.app.deps.flags.isEnabled = ((key: string, who: never) => key !== 'studio.gaps.org' && isEnabled(key as never, who)) as never
    try {
      for (const [method, path, body] of ROUTES) {
        const refused = await s.ask(olivia, method, filled(path), filled(body))
        expect([method, path, refused.status, refused.body.error?.code]).toEqual([method, path, 403, 'feature_disabled'])
      }
      expect((await s.ask(olivia, 'GET', '/members')).status).toBe(200)
    } finally {
      s.app.deps.flags.isEnabled = isEnabled as never
    }
  })

  test('a question that says nothing is refused with the name of its field', async () => {
    s.later()
    for (const [query, field] of [
      ['columns=role,salary', 'query.columns'], ['where=tries', 'query.where'], ['where=tries:lots', 'query.where'], ['where=role:king', 'query.where'], ['where=tries:none,tries:some', 'query.where'], ['where=tries:0%2B', 'query.where'],
      ['sort=salary', 'sort'], ['group=everybody', 'group'], ['after=-1', 'after'], ['page=2', 'page'], ['down=perhaps', 'down'],
    ] as const) {
      const refused = await s.ask(olivia, 'GET', `/people?${query}`)
      expect([query, refused.status]).toEqual([query, 400])
      expect(refused.text).toContain(field)
    }
    for (const body of [
      {}, { does: 'role', people: [{ id: victor.userId, role: 'viewer' }] }, { does: 'take_out', role: 'viewer', people: [{ id: victor.userId, role: 'viewer' }] }, { does: 'end', people: [{ id: victor.userId, role: 'viewer' }] },
      { does: 'take_out', people: [] }, { does: 'take_out', people: [{ id: victor.userId, role: 'viewer' }, { id: victor.userId, role: 'viewer' }] }, { does: 'take_out', people: [{ id: 'victor', role: 'viewer' }] },
      { does: 'end', endsOn: '2020-01-01', people: [{ id: victor.userId, role: 'viewer' }] }, { does: 'dance', people: [{ id: victor.userId, role: 'viewer' }] }, { does: 'take_out', people: [{ id: victor.userId, role: 'viewer' }], quietly: true },
    ]) {
      const refused = await s.ask(olivia, 'POST', '/people/change', body)
      expect([JSON.stringify(body), refused.status]).toEqual([JSON.stringify(body), 400])
      expect(refused.body.error.details.length).toBeGreaterThan(0)
    }
    expect((await s.ask(olivia, 'PUT', '/people/shown', { shown: 'no' })).status).toBe(400)
  })
})

describe('nobody shall see what single people do', () => {
  test('the columns and the page of a person are gone, and what says nothing about their work stays', async () => {
    s.later()
    await s.ask(olivia, 'PUT', '/people/shown', { shown: false })
    try {
      const page = await s.list({ columns: ALL_COLUMNS })
      expect([page.shown, page.daysSince, page.hasRuns, page.tiles.active, page.tiles.never]).toEqual([false, null, false, null, null])
      for (const line of page.items) expect([line.signedIn, line.activeOn, Object.keys(line.numbers).filter((one) => one !== 'looksAfter')]).toEqual([null, null, []])
      expect((await s.ask(olivia, 'GET', `/people/${victor.userId}`)).status).toBe(404)
      for (const column of PEOPLE_COLUMNS) {
        const isThere = PEOPLE_COLUMNS_ALWAYS.includes(column)
        expect([column, (await s.ask(olivia, 'GET', `/people?sort=${column}`)).status]).toEqual([column, isThere ? 200 : 400])
      }
      for (const query of ['group=active', 'group=never', 'where=tries:some', 'where=signed_in:never']) expect([query, (await s.ask(olivia, 'GET', `/people?${query}`)).status]).toEqual([query, 400])
      const file = await s.ask(olivia, 'GET', `/people/file?columns=${ALL_COLUMNS}`)
      expect(file.text.split(/\r?\n/)[0]).toBe('name,email,state,role,agents,sources,documents,invited_by,since,ends')
      const said = await auditRows(s.w.t.admin, s.A, 'studio.builders.people_set')
      expect(said.at(-1)).toMatchObject({ actor_id: olivia.userId, details: { shown: false } })
    } finally {
      await s.ask(olivia, 'PUT', '/people/shown', { shown: true })
    }
  })
})

// ── several people at once ─────────────────────────────────────────────────

describe('several people at once', () => {
  const change = async (body: object, who = olivia) => {
    s.later(61_000)
    const answer = await s.ask(who, 'POST', '/people/change', body)
    expect([answer.status, answer.text]).toEqual([200, answer.text])
    return answer.body as { people: Array<{ id: string; name: string | null; done: boolean; why: string | null }>; leaves: object | null }
  }
  const roleOf = async (id: string) => ((await s.w.t.admin`select role from memberships where org_id = ${s.A} and user_id = ${id}`) as Array<{ role: string }>)[0]?.role ?? null
  const someone = async (name: string, role: 'owner' | 'admin' | 'editor' | 'viewer' = 'editor') => {
    const person = await s.app.signIn(uniqueEmail(name, 'a.test'))
    await addMember(s.w, s.A, person, role)
    return person
  }
  const of = (person: Person, role: string) => ({ id: person.userId, role })

  test('another role: each one as if alone, with a line in the audit log; a look changes nothing', async () => {
    const [mia, theo, ada] = [await someone('mia'), await someone('theo'), await someone('ada', 'viewer')]
    const body = { does: 'role', role: 'viewer', people: [of(mia, 'editor'), of(theo, 'viewer'), of(ada, 'viewer'), of(olivia, 'owner'), { id: Bun.randomUUIDv7(), role: 'viewer' }] }
    for (const look of [true, false]) {
      expect(whys(await change({ ...body, look }))).toEqual(['done', 'changed', 'same', 'yourself', 'gone'])
      expect([await roleOf(mia.userId), await roleOf(theo.userId)]).toEqual([look ? 'editor' : 'viewer', 'editor'])
      expect(await about('member.role_changed', mia.userId)).toHaveLength(look ? 0 : 1)
    }
    // once more: nothing is left to do
    expect(whys(await change(body))).toEqual(['same', 'changed', 'same', 'yourself', 'gone'])
  })

  test('an Admin changes no Owner and makes none; the last Owner stays, whoever of two asks', async () => {
    const [otto, mia] = [await someone('otto', 'owner'), await someone('mia')]
    // the look says it before anything is asked for, and so it is no refusal
    const toViewer = { does: 'role', role: 'viewer', people: [of(otto, 'owner'), of(mia, 'editor')] }
    const refused = (await auditRows(s.w.t.admin, s.A, 'authz.denied')).length
    expect(whys(await change({ ...toViewer, look: true }, adam))).toEqual(['owner', 'done'])
    expect(whys(await change({ does: 'take_out', look: true, people: [of(otto, 'owner')] }, adam))).toEqual(['owner'])
    expect(whys(await change({ does: 'role', role: 'owner', look: true, people: [of(mia, 'editor')] }, adam))).toEqual(['owner'])
    expect(whys(await change(toViewer, adam))).toEqual(['owner', 'done'])
    expect(await auditRows(s.w.t.admin, s.A, 'authz.denied')).toHaveLength(refused)
    expect(whys(await change({ does: 'role', role: 'owner', people: [of(mia, 'viewer')] }, adam))).toEqual(['owner'])
    expect(whys(await change({ does: 'take_out', people: [of(otto, 'owner')] }, adam))).toEqual(['owner'])
    expect(whys(await change({ does: 'end', endsOn: s.day(3), people: [of(otto, 'owner')] }))).toEqual(['owner_stays'])
    // Olivia and Otto take each other out at the same moment
    const owners = (await s.w.t.admin`select user_id::text as id from memberships where org_id = ${s.A} and role = 'owner'`) as Array<{ id: string }>
    for (const { id } of owners) if (id !== olivia.userId && id !== otto.userId) await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${id}`
    s.later(61_000)
    const both = await Promise.all([[olivia, otto], [otto, olivia]].map(([who, whom]) => s.ask(who!, 'POST', '/people/change', { does: 'take_out', people: [of(whom!, 'owner')] })))
    expect((await s.w.t.admin`select 1 from memberships where org_id = ${s.A} and role = 'owner'`)).toHaveLength(1)
    expect(both.filter(({ body }) => body.people?.[0]?.done)).toHaveLength(1)
    await s.w.t.admin`insert into memberships (org_id, user_id, role) values (${s.A}, ${olivia.userId}, 'owner') on conflict do nothing`
    await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${otto.userId}`
  })

  test('a last day: today counts, none takes it away, and the same day again changes nothing', async () => {
    const [mia, theo] = [await someone('mia'), await someone('theo')]
    const people = [of(mia, 'editor'), of(theo, 'editor')]
    expect(whys(await change({ does: 'end', endsOn: s.day(), people }))).toEqual(['done', 'done'])
    expect((await s.list({ q: mia.email })).items[0]!.member!.endsOn).toBe(s.day())
    expect((await s.list({ group: 'ends_soon', q: mia.email })).total).toBe(1)
    expect(whys(await change({ does: 'end', endsOn: s.day(), people }))).toEqual(['same', 'same'])
    expect(whys(await change({ does: 'end', endsOn: null, people }))).toEqual(['done', 'done'])
    expect((await s.list({ q: mia.email })).items[0]!.member!.endsOn ?? null).toBeNull()
  })

  test('out of the organisation: the look says what nobody looks after then, an invitation is withdrawn, and the numbers go with the person', async () => {
    const [mia, invited] = [await someone('mia'), await s.invite(uniqueEmail('later', 'a.test'))]
    const project = await s.agents('Mine', ['helper'], mia)
    await s.answers(project.id, 'helper', mia)
    const body = { does: 'take_out', people: [of(mia, 'editor'), { id: invited, role: 'editor' }] }
    const look = await change({ ...body, look: true })
    expect([whys(look), look.leaves]).toEqual([['done', 'done'], { agents: 1, sources: 0, documents: 0, tasks: 0 }])
    expect(await roleOf(mia.userId)).toBe('editor')
    expect(whys(await change(body))).toEqual(['done', 'done'])
    expect(await roleOf(mia.userId)).toBeNull()
    expect((await s.ask(mia, 'GET', '/members')).status).toBe(404)
    expect((await s.w.t.admin`select 1 from invitations where id = ${invited} and revoked_at is not null`)).toHaveLength(1)
    expect((await s.list({ q: mia.email })).total).toBe(0)
    expect(whys(await change(body))).toEqual(['gone', 'gone'])
    expect(await about('member.removed', mia.userId)).toHaveLength(1)
  })

  test('a reminder: a mail with a new link, not to a member, and not to an address that got its three mails today', async () => {
    const email = uniqueEmail('later', 'a.test')
    const [invited, over] = [await s.invite(email), await s.invite(uniqueEmail('over', 'a.test'))]
    await s.w.t.admin`update invitations set expires_at = ${new Date(s.w.clock.now - DAY)} where id = ${over}`
    const hashes = async () => (await s.w.t.admin`select encode(token_hash, 'hex') as hash from invitations where id = ${invited}`) as Array<{ hash: string }>
    const [first] = await hashes()
    const body = { does: 'remind', people: [{ id: invited, role: 'editor' }, { id: over, role: 'editor' }, of(victor, 'viewer')] }
    expect(whys(await change({ ...body, look: true }))).toEqual(['done', 'done', 'member'])
    expect(await hashes()).toEqual([first!])
    expect(whys(await change(body))).toEqual(['done', 'done', 'member'])
    const [second] = await hashes()
    expect(second!.hash).not.toBe(first!.hash)
    expect((await s.list({ q: email })).items[0]!.invitation!.expired).toBe(false)
    // the link that they have stays good when no mail goes out any more
    await s.w.t.admin`insert into email_suppressions (address_hash, reason) values (${addressHash(email)}, 'bounce')`
    expect(whys(await change(body))).toEqual(['too_many_emails', 'done', 'member'])
    expect(await hashes()).toEqual([second!])
  })

  test('an open invitation has no role to change and no last day', async () => {
    const invited = await s.invite(uniqueEmail('later', 'a.test'))
    const people = [{ id: invited, role: 'editor' }]
    expect(whys(await change({ does: 'role', role: 'viewer', people }))).toEqual(['invited'])
    expect(whys(await change({ does: 'end', endsOn: s.day(2), people }))).toEqual(['invited'])
  })

  test('the same twice at the same moment happens once', async () => {
    const people = await Promise.all(Array.from({ length: 5 }, (_, i) => someone(`twin${i}`)))
    s.later(61_000)
    const body = { does: 'take_out', people: people.map((one) => of(one, 'editor')) }
    const answers = await Promise.all([olivia, adam].map((who) => s.ask(who, 'POST', '/people/change', body)))
    expect(answers.map(({ body: one }) => one.people.filter(({ done }: { done: boolean }) => done).length).sort()).toEqual([0, 5])
    for (const { userId } of people) expect(await about('member.removed', userId)).toHaveLength(1)
  })

  test('two who want something else of the same people at the same moment: the second one is told, and nothing is overwritten', async () => {
    const people = await Promise.all(Array.from({ length: 5 }, (_, i) => someone(`both${i}`)))
    s.later(61_000)
    const answers = await Promise.all(([[olivia, 'viewer'], [adam, 'admin']] as const).map(([who, role]) => s.ask(who, 'POST', '/people/change', { does: 'role', role, people: people.map((one) => of(one, 'editor')) })))
    expect(answers.map(({ body: one }) => [...new Set(whys(one))].join()).sort()).toEqual(['changed', 'done'])
    const won = whys(answers[0]!.body)[0] === 'done' ? 'viewer' : 'admin'
    for (const { userId } of people) {
      expect(await roleOf(userId)).toBe(won)
      expect(await about('member.role_changed', userId)).toHaveLength(1)
    }
  })

  test('what the store refuses all the same leaves that person as they are, and the others are done; the refusal is in the audit log', async () => {
    const [mia, theo] = [await someone('mia'), await someone('theo')]
    // between the look at everybody and the change of one, somebody made Mia an Owner
    const { OrgStore } = await import('../../store.ts')
    const { AuthzRefusal } = await import('../../../../authz/authorize.ts')
    const update = OrgStore.prototype.updateRole
    OrgStore.prototype.updateRole = async function (tx, actor, caller, id, role) {
      if (id === mia.userId) throw new AuthzRefusal('member.role.update', 'owner_protected', 'forbidden', { details: { reason: 'owner_protected' } })
      return update.call(this, tx, actor, caller, id, role)
    }
    try {
      expect(whys(await change({ does: 'role', role: 'viewer', people: [of(mia, 'editor'), of(theo, 'editor')] }, adam))).toEqual(['owner', 'done'])
    } finally {
      OrgStore.prototype.updateRole = update
    }
    expect([await roleOf(mia.userId), await roleOf(theo.userId)]).toEqual(['editor', 'viewer'])
    const denied = await auditRows(s.w.t.admin, s.A, 'authz.denied')
    expect(denied.at(-1)).toMatchObject({ actor_id: adam.userId, details: { action: 'member.role.update', reason: 'owner_protected' } })
  })

  test('nobody changes somebody of another organisation, whichever organisation is asked', async () => {
    const people = [{ id: grace.userId, role: 'owner' }]
    expect(whys(await change({ does: 'take_out', people }))).toEqual(['gone'])
    const other = await s.app.call(grace, 'POST', `/api/v1/orgs/${s.B}/people/change`, { does: 'take_out', people: [of(victor, 'viewer')] })
    expect(other.body.people).toEqual([{ id: victor.userId, name: null, done: false, why: 'gone' }])
    expect(await roleOf(victor.userId)).toBe('viewer')
  })
})
