/**
 * SEE-4 on PostgreSQL through platform-api: who builds in Studio. Made-up years of versions, releases and tries are added up here by hand and held against what the
 * route says for every grouping; what counts for whom is tested through the routes with which people work. Run by `bun run test:platform studio/builders`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { unzipSync } from 'fflate'
import {
  STUDIO_BUILDERS_BY, STUDIO_BUILDERS_COLUMNS, STUDIO_BUILT_THINGS, StudioBuildersReport, StudioProject, StudioSaved, type StudioBuildersBy, type StudioBuildersKey, type StudioBuildersSums, type StudioBuiltThing,
  type StudioFileInput,
} from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { allWorld, DAY, type AllWorld } from '../../all-runtimes/__tests__/all-world.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'

setDefaultTimeout(120_000)

let s: AllWorld
let olivia: Person, adam: Person, eddie: Person, victor: Person, mia: Person, grace: Person
beforeAll(async () => {
  s = await allWorld('builders')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = s.c.members.A)
  grace = s.c.members.B.owner
  mia = await s.member('mia', 'editor')
}, 180_000)
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.clear()
  await s.w.t.admin`update organizations set settings = settings - 'studio' - 'timeZone' where id = ${s.A}`
})
afterAll(async () => {
  await s?.w.deps.studioLink.close()
  await s?.close()
}, 60_000)

const report = async (query: string, who = olivia): Promise<StudioBuildersReport> => StudioBuildersReport.parse(await s.ok(who, 'GET', `/builders?${query}`))
const lineOf = ({ lines }: StudioBuildersReport, is: (key: StudioBuildersKey) => boolean): StudioBuildersSums | null => lines.find(({ key }) => is(key))?.sums ?? null
const ofPerson = (found: StudioBuildersReport, who: Person | null) => lineOf(found, (key) => key.by === 'person' && (key.person?.id ?? null) === (who?.userId ?? null))
const NONE = { made: 0, changed: 0 }

// ── made-up years ────────────────────────────────────────────────────────────

/** One thing that somebody did, as the test knows it. */
interface Did {
  at: string
  person: string | null
  project: string
  unit: string | null
  what: 'changes' | 'releases' | 'checked' | 'tries' | 'tests' | StudioBuiltThing
  n: number
  cost?: number
  path?: string
  isNew?: boolean
}
const mondayOf = (day: string): string => new Date(Date.parse(day) - ((new Date(day).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10)
const keyOfDid = (by: StudioBuildersBy | null, { at, person, project, unit }: Did): string =>
  by === null ? '' : by === 'person' ? (person ?? 'nobody') : by === 'project' ? project : by === 'unit' ? (unit ?? 'none') : by === 'day' ? at.slice(0, 10) : by === 'week' ? mondayOf(at.slice(0, 10)) : at.slice(0, 7)
const keySaid = (key: StudioBuildersKey): string => (key.by === 'person' ? (key.person?.id ?? 'nobody') : key.by === 'project' ? key.id : key.by === 'unit' ? (key.unit?.id ?? 'none') : key.at)
/** The numbers of these deeds, added up the long way. */
function sumsOf(did: readonly Did[]): Omit<StudioBuildersSums, 'before' | 'lastOn'> {
  const often = (what: Did['what']): number => did.filter((one) => one.what === what).reduce((sum, { n }) => sum + n, 0)
  const built = Object.fromEntries(STUDIO_BUILT_THINGS.map((what) => {
    const each = [...Map.groupBy(did.filter((one) => one.what === what), ({ project, path }) => `${project} ${path}`).values()]
    const made = each.filter((all) => all.some(({ isNew }) => isNew)).length
    return [what, { made, changed: each.length - made }]
  })) as Record<StudioBuiltThing, { made: number; changed: number }>
  return {
    people: new Set(did.flatMap(({ person }) => person ?? [])).size, projects: new Set(did.map(({ project }) => project)).size, changes: often('changes'), ...built, releases: often('releases'), checked: often('checked'),
    tries: often('tries'), tests: often('tests'), tryCostUsd: String(did.reduce((sum, { what, cost = 0 }) => sum + (what === 'tries' ? cost : 0), 0) / 100),
  }
}
const withoutTimes = ({ lastOn: _at, before: _before, ...sums }: StudioBuildersSums) => sums

const PATHS: ReadonlyArray<readonly [StudioBuiltThing | null, string]> = [
  ['agents', 'agents/one.yaml'], ['agents', 'agents/two.yaml'], ['workflows', 'workflows/pay.yaml'], ['documents', 'documents/terms.md'], ['map', 'ontology/rules/limit.yaml'], ['map', 'ontology/objects/bill.yaml'], [null, 'tests/first.yaml'],
  [null, 'agents-old/three.yaml'],
]
/** The made-up year has 360 days and ends two weeks ago. It lies in the 400 days of a report with what the reports below have beside them: a fixed year would leave them some day. */
const FIRST_DAY = Math.floor(Date.now() / DAY) * DAY - 375 * DAY
const dayOfYear = (day: number): string => new Date(FIRST_DAY + day * DAY).toISOString().slice(0, 10)
/** A year of work in some projects, written into the database as Studio writes it. `next`: a number from 0 to 1. */
async function years(next: () => number): Promise<Did[]> {
  const { admin } = s.w.t
  const did: Did[] = []
  const pick = <T,>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!
  const people = [olivia, adam, eddie, mia].map(({ userId }) => userId)
  const units = [null, await s.unit('North'), await s.unit('South')]
  const runtime = await s.connect(`Runtime ${s.w.clock.now}`, [{ id: 'tests', isTest: true }])
  const time = (): Date => new Date(FIRST_DAY + Math.floor(next() * 360 * DAY))
  const versions: object[] = [], files: object[] = [], orders: object[] = [], tries: object[] = [], days: object[] = []
  for (let p = 0; p < 6; p++) {
    const unit = pick(units)
    const id = Bun.randomUUIDv7()
    await admin`insert into studio_projects (id, org_id, title, description, version, file_count, size_bytes, stored_bytes, unit_id, created_at, updated_at) values (${id}, ${s.A}, ${`Project ${p}`}, '', 40, 0, 0, 0, ${unit}, now(), now())`
    const isCopy = p % 3 === 2
    if (isCopy) await admin`insert into studio_project_origins (org_id, project_id, ready_id) values (${s.A}, ${id}, 'offer')`
    const [there, ever] = [new Set<string>(), new Set<string>()]
    const times = Array.from({ length: 40 }, time).toSorted((a, b) => a.getTime() - b.getTime())
    for (const [at, made] of times.entries()) {
      const [version, by, stands] = [at + 1, next() < 0.05 ? null : pick(people), next() < 0.2 && at > 0 ? 1 + Math.floor(next() * 5) : 1]
      const others = at > 0 && next() < 0.3 ? [...new Set([pick(people), pick(people)])] : []
      versions.push({ org_id: s.A, project_id: id, version, made_by: 'person', created_by: by, created_at: made, message: '', file_count: 1, size_bytes: 1, changed_count: 1, stands_for: stands, written_by: others })
      const when = made.toISOString()
      did.push({ at: when, person: by, project: id, unit, what: 'changes', n: stands })
      const writers = stands > 1 ? [...new Set([...others, by])] : others.some((one) => one !== by) ? others : [by]
      for (const [what, path] of PATHS.filter(() => next() < 0.35)) {
        const isNew = !ever.has(path)
        if (there.has(path) && next() < 0.2) {
          // it goes, and may come back, which makes nothing new: so it is too when somebody takes a version back
          there.delete(path)
          files.find((one: any) => one.project_id === id && one.path === path && one.to_version === null)!['to_version' as never] = version as never
          continue
        }
        const last = files.find((one: any) => one.project_id === id && one.path === path && one.to_version === null)
        if (last) last['to_version' as never] = version as never
        files.push({ org_id: s.A, project_id: id, path, from_version: version, to_version: null, content: `${version}`, sha256: 'a'.repeat(64), size_bytes: 1 })
        there.add(path)
        ever.add(path)
        if (what && !(isCopy && version === 1)) for (const person of writers) did.push({ at: when, person, project: id, unit, what, n: 1, path, isNew })
      }
    }
    for (let n = 0; n < 30; n++) {
      const [order, by, kind, at, cost] = [Bun.randomUUIDv7(), pick(people), pick(['try', 'tests', 'judge'] as const), time(), Math.floor(next() * 500)]
      const byRuntime = next() < 0.1
      orders.push({ id: order, org_id: s.A, runtime_id: runtime.id, kind, link: 1, area: 'tests', project_id: id, project_version: 1, order_encrypted: Buffer.from('x'), created_by: by, created_at: at, expires_at: at, by_runtime: byRuntime })
      if (kind === 'try') tries.push({ id: order, org_id: s.A, project_id: id, group_id: order, start_kind: 'agent', start_id: 'one', cost_usd: cost / 100, changes: 0, stored_bytes: 0 })
      if (kind !== 'judge' && !byRuntime) did.push({ at: at.toISOString(), person: by, project: id, unit, what: kind === 'try' ? 'tries' : 'tests', n: 1, cost })
      const [day, number, spent] = [time().toISOString().slice(0, 10), 1 + Math.floor(next() * 9), Math.floor(next() * 500)]
      const known = next() < 0.1 ? null : by
      days.push({ org_id: s.A, project_id: id, person_id: known, day, kind: 'try', number, cost_usd: spent / 100 })
      did.push({ at: `${day}T23:59:00.000Z`, person: known, project: id, unit, what: 'tries', n: number, cost: spent })
    }
  }
  await admin`insert into studio_versions ${admin(versions)}`
  await admin`insert into studio_files ${admin(files)}`
  await admin`insert into studio_runtime_orders ${admin(orders)}`
  await admin`insert into studio_tries ${admin(tries)}`
  await admin`insert into studio_try_days ${admin(days)}`
  return did
}
/** Numbers by chance that are the same in every run. */
function chance(seed: number): () => number {
  let now = seed
  return () => {
    now = (now * 1_103_515_245 + 12_345) % 2_147_483_648
    return now / 2_147_483_648
  }
}

describe('the numbers', () => {
  test('are what people did, for every grouping, alone and one within the other, and the parts add up', async () => {
    const did = await years(chance(7))
    const next = chance(11)
    const pairs = STUDIO_BUILDERS_BY.flatMap((by) => [null, ...STUDIO_BUILDERS_BY].filter((then) => then !== by).map((then) => [by, then] as const))
    expect(pairs).toHaveLength(36)
    for (const [by, then] of pairs) {
      // the days beside them have to lie in the 400 days of a report too
      const first = Math.floor(next() * 330)
      const [from, to] = [first, Math.min(359, first + Math.floor(next() * (first + 20)))].map(dayOfYear) as [string, string]
      const found = await report(`from=${from}&to=${to}&by=${by}${then ? `&then=${then}` : ''}`)
      const within = did.filter(({ at }) => at.slice(0, 10) >= from && at.slice(0, 10) <= to)
      const about = `${by} ${then} ${from} ${to}`
      expect([about, withoutTimes(found.total)]).toEqual([about, sumsOf(within)])
      const lines = Map.groupBy(within, (each) => keyOfDid(by, each))
      expect([about, found.lines.map(({ key }) => keySaid(key)).toSorted()]).toEqual([about, [...lines.keys()].toSorted()])
      for (const { key, sums, lines: inner, moreLines } of found.lines) {
        const mine = lines.get(keySaid(key))!
        expect([about, keySaid(key), withoutTimes(sums)]).toEqual([about, keySaid(key), sumsOf(mine)])
        expect([sums.lastOn, moreLines]).toEqual([mine.map(({ at }) => at).toSorted().at(-1)!.slice(0, 10), 0])
        const inside = then ? Map.groupBy(mine, (each) => keyOfDid(then, each)) : new Map<string, Did[]>()
        expect(inner.map((each) => [keySaid(each.key), withoutTimes(each.sums)] as const).toSorted(([a], [b]) => (a < b ? -1 : 1))).toEqual([...inside].map(([name, all]) => [name, sumsOf(all)] as const).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      }
      for (const what of ['changes', 'releases', 'checked', 'tries', 'tests'] as const) expect(found.lines.reduce((sum, { sums }) => sum + sums[what], 0)).toBe(found.total[what])
      expect(found.lines.reduce((sum, { sums }) => sum + Math.round(Number(sums.tryCostUsd) * 100), 0)).toBe(Math.round(Number(found.total.tryCostUsd) * 100))
      // and those of the days before, beside each
      const length = Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1
      expect(found.beside).toEqual({ from: new Date(Date.parse(from) - length * DAY).toISOString().slice(0, 10), to: new Date(Date.parse(from) - DAY).toISOString().slice(0, 10) })
      const earlier = did.filter(({ at }) => at.slice(0, 10) >= found.beside!.from && at.slice(0, 10) <= found.beside!.to)
      const three = ({ changes, releases, tries }: ReturnType<typeof sumsOf>) => ({ changes, releases, tries })
      expect(found.total.before).toEqual(three(sumsOf(earlier)))
      if (by === 'person' || by === 'project' || by === 'unit') {
        for (const { key, sums } of found.lines) expect([about, keySaid(key), sums.before]).toEqual([about, keySaid(key), three(sumsOf(earlier.filter((each) => keyOfDid(by, each) === keySaid(key))))])
      }
    }
  })

  test('whoever changed the most comes first, times stand in their order, and an empty organisation has a report with nothing in it', async () => {
    const empty = await report('by=person')
    expect([empty.lines, empty.total.changes, empty.total.lastOn, empty.triesFrom, empty.people]).toEqual([[], 0, null, null, 'all'])
    await years(chance(3))
    const people = (await report(`from=${dayOfYear(0)}&to=${dayOfYear(359)}&by=person`)).lines.map(({ sums }) => sums.changes)
    expect(people).toEqual(people.toSorted((a, b) => b - a))
    const months = (await report(`from=${dayOfYear(0)}&to=${dayOfYear(359)}&by=month`)).lines.map(({ key }) => keySaid(key))
    expect(months).toEqual(months.toSorted())
  })
})

// ── through the routes with which people work ────────────────────────────────

const AGENT = (id: string, text = 'Be kind.'): StudioFileInput => ({ path: `agents/${id}.yaml`, content: `id: ${id}\ntitle: ${id}\ninstructions: ${text}\n` })
const FLOW = (limit: number): StudioFileInput => ({ path: 'workflows/pay.yaml', content: `id: pay\ntitle: Pay\nlimit: ${limit}\n` })
const save = async (id: string, files: StudioFileInput[], who: Person, deleted: string[] = []): Promise<StudioSaved> => {
  const { version } = StudioProject.parse(await s.ok(who, 'GET', `/projects/${id}`))
  return StudioSaved.parse(await s.ok(who, 'POST', `/projects/${id}/versions`, { base: version, files, deleted }))
}
const signed = async (projectId: string, version: string, { by, checked, daysAgo = 0, forTests = false }: { by: Person; checked?: Person; daysAgo?: number; forTests?: boolean }): Promise<string> => {
  const { digest } = await s.sign({ id: projectId, package: `package-${projectId}` }, version, { daysAgo, forTests })
  const at = new Date(s.w.clock.now - daysAgo * DAY)
  await s.w.t.admin`update studio_releases set asked_by = ${by.userId}, reviewed_by = ${checked?.userId ?? null}, reviewed_at = case when reviewed_at is null then null else ${at}::timestamptz end where digest = ${digest}`
  return digest
}
const ordered = async (runtimeId: string, projectId: string, by: Person | null, { kind = 'try', daysAgo = 0, usd = '0', byRuntime = false }: { kind?: string; daysAgo?: number; usd?: string; byRuntime?: boolean } = {}): Promise<string> => {
  const [id, at] = [Bun.randomUUIDv7(), new Date(s.w.clock.now - daysAgo * DAY)]
  const { admin } = s.w.t
  await admin`
    insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, created_by, created_at, expires_at, by_runtime)
    values (${id}, ${s.A}, ${runtimeId}, ${kind}, 1, 'tests', ${projectId}, 1, 'x', ${by?.userId ?? null}, ${at}, ${at}, ${byRuntime})`
  if (kind === 'try') await admin`insert into studio_tries (id, org_id, project_id, group_id, start_kind, start_id, cost_usd, changes, stored_bytes) values (${id}, ${s.A}, ${projectId}, ${id}, 'agent', 'one', ${usd}, 0, 0)`
  return id
}

describe('what counts for whom', () => {
  test('what is new is made, what was there is changed, twice is once, and what somebody made and went on with is made', async () => {
    const id = await s.project('Refunds', eddie, { files: [AGENT('one'), FLOW(100)] })
    await save(id, [AGENT('one', 'Be short.')], eddie)
    await save(id, [AGENT('one', 'Be polite.')], mia)
    await save(id, [AGENT('one', 'Be polite and short.'), AGENT('two')], mia)
    await save(id, [{ path: 'documents/terms.md', content: '---\nid: terms\ntitle: Terms\n---\nThirty days.\n' }, { path: 'ontology/rules/limit.yaml', content: 'id: limit\n' }], mia, ['workflows/pay.yaml'])
    const found = await report('by=person')
    expect(ofPerson(found, eddie)).toMatchObject({ people: 1, projects: 1, changes: 2, agents: { made: 1, changed: 0 }, workflows: { made: 1, changed: 0 }, documents: NONE, map: NONE })
    expect(ofPerson(found, mia)).toMatchObject({ projects: 1, changes: 3, agents: { made: 1, changed: 1 }, workflows: NONE, documents: { made: 1, changed: 0 }, map: { made: 1, changed: 0 } })
    // two people worked on one agent, and it is one agent
    expect(found.total).toMatchObject({ people: 2, projects: 1, changes: 5, agents: { made: 2, changed: 0 }, workflows: { made: 1, changed: 0 } })
    expect(found.lines.map(({ key }) => key)).toEqual([{ by: 'person', person: { id: mia.userId, name: expect.any(String) }, isYou: false }, { by: 'person', person: { id: eddie.userId, name: expect.any(String) }, isYou: false }])
  })

  test('a branch counts for its project, and begins with no change', async () => {
    const id = await s.project('Refunds', eddie, { files: [AGENT('one'), FLOW(100)] })
    const branch = await s.ok(mia, 'POST', `/projects/${id}/branches`, { name: 'try-it' })
    expect(ofPerson(await report('by=person'), mia)).toBeNull()
    await save(branch.id, [FLOW(200)], mia)
    const found = await report('by=person&then=project')
    expect(ofPerson(found, mia)).toMatchObject({ changes: 1, agents: NONE, workflows: { made: 0, changed: 1 } })
    expect(found.lines.flatMap(({ lines }) => lines.map(({ key }) => key))).toEqual([{ by: 'project', id, title: 'Refunds' }, { by: 'project', id, title: 'Refunds' }])
    expect(found.total).toMatchObject({ projects: 1, workflows: { made: 1, changed: 0 } })
  })

  test('whoever copies a project of others has made nothing that is new', async () => {
    const id = await s.project('Refunds', eddie, { files: [AGENT('one')] })
    await s.ok(adam, 'POST', '/projects', { title: 'Refunds of mine', from: { projectId: id, version: 1 } })
    expect(ofPerson(await report('by=person'), adam)).toMatchObject({ changes: 1, projects: 1, agents: NONE })
  })

  test('a release counts for whoever asked for it, and for whoever checked it, but not one for tests', async () => {
    const id = await s.project('Refunds', eddie, { files: [AGENT('one')] })
    await signed(id, '1.0.0', { by: eddie, checked: adam })
    await signed(id, '1.1.0', { by: mia, checked: adam })
    await signed(id, '1.2.0', { by: eddie, checked: adam, forTests: true })
    await signed(id, '0.9.0', { by: eddie, checked: olivia, daysAgo: 40 })
    const found = await report('by=person')
    expect([eddie, mia, adam, olivia].map((who) => [ofPerson(found, who)?.releases ?? null, ofPerson(found, who)?.checked ?? null])).toEqual([[1, 0], [1, 0], [0, 2], [null, null]])
    expect([found.total.releases, found.total.checked, found.total.before]).toEqual([2, 2, { changes: 0, releases: 1, tries: 0 }])
    await s.w.t.admin`update studio_releases set state = 'taken_back', taken_back_at = now(), taken_back_words = 'Wrong' where version = '1.1.0'`
    expect((await report('by=person')).total.releases).toBe(2)
  })

  test('a day is one of the organisation: what somebody did in the evening of the west is not of the next day', async () => {
    const id = await s.project('Refunds', eddie, { files: [AGENT('one')] })
    await s.w.t.admin`update studio_versions set created_at = '2026-06-01T05:00:00Z' where project_id = ${id}`
    expect((await report('from=2026-06-01&to=2026-06-01&by=day')).total.changes).toBe(1)
    await s.w.t.admin`update organizations set settings = settings || '{"timeZone": "America/Los_Angeles"}' where id = ${s.A}`
    expect((await report('from=2026-06-01&to=2026-06-01&by=day')).total.changes).toBe(0)
    const { total, lines } = await report('from=2026-05-31&to=2026-05-31&by=month')
    expect([total.changes, total.lastOn, lines.map(({ key }) => keySaid(key))]).toEqual([1, '2026-05-31', ['2026-05']])
  })
})

describe('tries', () => {
  test('are counted once: while they are there, after they were deleted, and after their Runtime was removed', async () => {
    const id = await s.project('Refunds', eddie, { files: [AGENT('one')] })
    const [one, two] = [await s.connect('Berlin', [{ id: 'tests', isTest: true }]), await s.connect('Paris', [{ id: 'tests', isTest: true }])]
    for (const daysAgo of [0, 10, 29, 31, 31, 45]) await ordered(one.id, id, eddie, { daysAgo, usd: '0.125' })
    await ordered(one.id, id, mia, { daysAgo: 31, kind: 'tests' })
    await ordered(one.id, id, null, { daysAgo: 45 })
    await ordered(two.id, id, mia, { daysAgo: 3, usd: '0.5' })
    // none of these is a try of a person
    await ordered(one.id, id, eddie, { daysAgo: 31, kind: 'judge' })
    await ordered(one.id, id, eddie, { daysAgo: 31, kind: 'tests', byRuntime: true })
    const ask = async () => {
      const found = await report('time=90_days&by=person')
      return [found.total.tries, found.total.tryCostUsd, found.total.tests, found.triesFrom, ...[eddie, mia, null].map((who) => ofPerson(found, who)?.tries ?? null)]
    }
    const all = [8, '1.25', 1, s.day(-45), 6, 1, 1]
    expect(await ask()).toEqual(all)
    const { deleted } = await watchRuntimes(s.w.t.db, s.w.clock.now)
    expect(deleted).toBe(7)
    expect(await ask()).toEqual(all)
    expect((await watchRuntimes(s.w.t.db, s.w.clock.now)).deleted).toBe(0)
    expect(await ask()).toEqual(all)
    const rows = await s.w.t.admin`select number, kind, trim_scale(cost_usd)::text as cost from studio_try_days where org_id = ${s.A} order by day, kind desc, cost_usd`
    expect(rows).toEqual([{ number: 1, kind: 'try', cost: '0' }, { number: 1, kind: 'try', cost: '0.125' }, { number: 2, kind: 'try', cost: '0.25' }, { number: 1, kind: 'tests', cost: '0' }])
    // the page of a Runtime takes its key back first
    await s.ok(adam, 'DELETE', `/runtimes/${two.id}`)
    expect((await s.w.t.admin`select 1 from studio_runtime_orders where runtime_id = ${two.id}`).length).toBe(0)
    expect(await ask()).toEqual(all)
  })

  test('go after 400 days, and with their project; the account of a person can go before them', async () => {
    const id = await s.project('Refunds', eddie, { files: [AGENT('one')] })
    const gone = await s.member('gone', 'editor')
    const { admin } = s.w.t
    for (const [day, person] of [[s.day(-401), eddie], [s.day(-60), eddie], [s.day(-60), gone]] as const) await admin`insert into studio_try_days (org_id, project_id, person_id, day, kind, number) values (${s.A}, ${id}, ${person.userId}, ${day}, 'try', 2)`
    await watchRuntimes(s.w.t.db, s.w.clock.now)
    await admin`delete from users where id = ${gone.userId}`
    const found = await report('time=90_days&by=person')
    expect([ofPerson(found, eddie)?.tries, ofPerson(found, null)?.tries, found.triesFrom]).toEqual([2, 2, s.day(-60)])
    await admin`delete from studio_projects where id = ${id}`
    expect((await admin`select 1 from studio_try_days where org_id = ${s.A}`).length).toBe(0)
  })
})

describe('who sees what', () => {
  const work = async (): Promise<string> => {
    const id = await s.project('Refunds', eddie, { files: [AGENT('one')] })
    await save(id, [AGENT('one', 'Be short.')], mia)
    return id
  }
  test('an Owner and an Admin see everybody; everybody else the sums and their own line, also within another grouping and in a file', async () => {
    const id = await work()
    for (const who of [olivia, adam]) expect((await report('by=person', who)).lines).toHaveLength(2)
    const mine = await report('by=person', mia)
    expect([mine.people, mine.total.changes, mine.lines.map(({ key }) => key), mine.moreLines]).toEqual(['role', 2, [{ by: 'person', person: { id: mia.userId, name: expect.any(String) }, isYou: true }], 0])
    expect((await report('by=person', victor)).lines).toEqual([])
    const inside = await report('by=project&then=person', mia)
    expect(inside.lines.map(({ key, sums, lines, moreLines }) => [keySaid(key), sums.changes, lines.map((one) => keySaid(one.key)), moreLines])).toEqual([[id, 2, [mia.userId], 0]])
    const file = await s.call(mia, 'GET', '/builders/file?by=person')
    expect(file.text.trimEnd().split('\n')).toHaveLength(2)
    expect(file.text).not.toContain('Eddie')
  })

  test('a project that is shut to somebody is in none of their numbers', async () => {
    const id = await work()
    await s.ok(eddie, 'PUT', `/projects/${id}/access`, { access: 'people', was: 'everyone' })
    for (const by of ['project', 'person', 'month']) {
      const found = await report(`by=${by}`, victor)
      expect([by, found.total.changes, found.total.people, found.lines]).toEqual([by, 0, 0, []])
    }
    expect((await report('by=project', eddie)).total.changes).toBe(2)
  })

  test('nobody of another organisation, and nobody without a session', async () => {
    await work()
    for (const rest of ['/builders', '/builders/file']) expect([rest, (await s.call(grace, 'GET', rest)).status, (await s.call(null, 'GET', rest)).status]).toEqual([rest, 404, 401])
    expect([(await s.call(grace, 'PUT', '/builders/people', { shown: false })).status, (await s.call(null, 'PUT', '/builders/people', { shown: false })).status]).toEqual([404, 401])
    const theirs = StudioBuildersReport.parse((await s.w.call(grace, 'GET', `/api/v1/orgs/${s.B}/studio/builders?by=person`)).body)
    expect([theirs.total.changes, theirs.lines]).toEqual([0, []])
  })

  test('the organisation can show nobody what single people do: then an Owner sees their own line too, and it is recorded who switched', async () => {
    await work()
    const put = (who: Person, body: unknown) => s.call(who, 'PUT', '/builders/people', body)
    for (const who of [eddie, victor]) expect((await put(who, { shown: false })).status).toBe(403)
    for (const body of [{}, { shown: 'no' }, { shown: false, more: 1 }]) expect((await put(olivia, body)).status).toBe(400)
    expect((await report('by=person')).people).toBe('all')
    const before = (await auditRows(s.w.t.admin, s.A, 'studio.builders.people_set')).length
    expect([(await put(adam, { shown: false })).body, (await put(adam, { shown: false })).body]).toEqual([{ shown: false }, { shown: false }])
    for (const who of [olivia, adam]) {
      const found = await report('by=person', who)
      expect([found.people, found.total.changes, found.lines]).toEqual(['off', 2, []])
      expect((await report('by=project&then=person', who)).lines[0]!.lines).toEqual([])
    }
    expect((await report('by=person', mia)).lines).toHaveLength(1)
    expect((await put(olivia, { shown: true })).body).toEqual({ shown: true })
    expect((await report('by=person')).lines).toHaveLength(2)
    const rows = (await auditRows(s.w.t.admin, s.A, 'studio.builders.people_set')).slice(before)
    expect(rows.map(({ actor_id, details }) => [actor_id, details])).toEqual([[adam.userId, { shown: false }], [olivia.userId, { shown: true }]])
  })

  test('what cannot be asked is refused with the field', async () => {
    for (const [query, path] of [['by=person&then=person', 'then'], ['from=2026-01-01', 'to'], ['from=2026-02-01&to=2026-01-01', 'to'], ['from=2024-01-01&to=2026-01-01', 'from'], ['time=today&from=2026-01-01&to=2026-01-02', 'time'], ['by=agent', 'query.by'], ['time=ever', 'query.time']]) {
      const { status, body } = await s.call(olivia, 'GET', `/builders?${query}`)
      expect([query, status, body.error.details[0].path]).toEqual([query, 400, path])
    }
    expect((await s.call(olivia, 'GET', '/builders/file?columns=changes,wages')).status).toBe(400)
  })
})

describe('files', () => {
  test('for a program: every number, in names that do not change; for a person: the chosen columns with those of before; and each is recorded', async () => {
    const id = await s.project('=Refunds; "all"', eddie, { files: [AGENT('one'), FLOW(1)] })
    const runtime = await s.connect('Berlin', [{ id: 'tests', isTest: true }])
    await ordered(runtime.id, id, eddie, { usd: '0.125' })
    await ordered(runtime.id, id, eddie, { daysAgo: 40, usd: '0.5' })
    const before = (await auditRows(s.w.t.admin, s.A, 'studio.builders.exported')).length
    const forProgram = await s.call(olivia, 'GET', '/builders/file?by=project&then=person')
    expect(forProgram.headers.get('content-disposition')).toMatch(new RegExp(`''[a-z0-9-]+-who-builds-${s.day(-29)}-${s.day()}\\.csv$`))
    const [heads, row, ...rest] = forProgram.text.trimEnd().split('\n').map((line) => line.trimEnd())
    expect(heads).toBe('from,to,project,person,people,projects,changes,agents_made,agents_changed,workflows_made,workflows_changed,documents_made,documents_changed,map_made,map_changed,releases,checked,tries,try_cost_usd,tests,last_on')
    expect([rest, row!.startsWith(`${s.day(-29)},${s.day()},"'=Refunds; ""all""",`), row!.includes(',1,1,1,1,0,1,0,0,0,0,0,0,0,1,0.125,0,')]).toEqual([[], true, true])
    const forPeople = await s.call(olivia, 'GET', '/builders/file?by=person&columns=tries,agents,try_cost&separator=semicolon')
    expect(forPeople.text.replace('\ufeff', '').split('\n')[0]!.trimEnd()).toBe(`From;To;Person;Tries;"Tries, ${s.day(-59)} – ${s.day(-30)}";Agents made;Agents changed;Cost of tries in US dollars`)
    expect(forPeople.text).toContain(';1;1;1;0;"0,125"')
    const book = await s.w.fetch(`http://localhost:8080/api/v1/orgs/${s.A}/studio/builders/file?by=person&as=xlsx&columns=${STUDIO_BUILDERS_COLUMNS.join()}`, { headers: { cookie: olivia.cookie } })
    expect(Object.keys(unzipSync(new Uint8Array(await book.arrayBuffer())))).toContain('xl/worksheets/sheet1.xml')
    const rows = (await auditRows(s.w.t.admin, s.A, 'studio.builders.exported')).slice(before)
    expect(rows.map(({ details }) => details)).toEqual([
      { from: s.day(-29), to: s.day(), by: 'project', then: 'person', as: 'csv', lines: 1 }, { from: s.day(-29), to: s.day(), by: 'person', then: null, as: 'csv', lines: 1 }, { from: s.day(-29), to: s.day(), by: 'person', then: null, as: 'xlsx', lines: 1 },
    ])
  })
})
