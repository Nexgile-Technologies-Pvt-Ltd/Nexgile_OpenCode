/** CTL-11: a year of 300 people with known results, and every number of the page, of its tables and of its file beside them. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { BENEFIT_WORKS, type BenefitLine } from '@nexgile/platform-client'
import { benefitWorld, NOW, type BenefitWorld } from './benefit-world.ts'
import { knownResults, madeUpYear, putYear, type Asked, type Placed } from './made-up-year.ts'

setDefaultTimeout(60_000)

const year = madeUpYear(2391)
/** The four of `twoOrgs` are in no group and used nothing. */
const known = knownResults(year, 4)
const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)
let x: BenefitWorld
let at: Placed
let compared = 0
/** The longest that each statement took. */
const slowest = new Map<string, number>()

beforeAll(async () => {
  x = await benefitWorld('year', { observer: { onQuery: (name, ms) => void slowest.set(name, Math.max(slowest.get(name) ?? 0, ms)) } })
  const { installationId, id } = await x.repository({ worksThere: false })
  await x.w.t.admin`update repositories set removed_at = now() where id = ${id}`
  at = await putYear(x.w.t.admin, x.A, year, installationId, 'year')
  // the hosts were asked already: the rows are what they said
  await x.w.t.admin`insert into benefit_orgs (org_id, asked_from, asked_at) values (${x.A}, '2026-01-01', ${new Date(NOW - 1)})`
  const began = performance.now()
  expect(await x.count()).toBe(true)
  const longest = [...slowest].filter(([name]) => name.startsWith('benefit.')).sort((a, b) => b[1] - a[1])[0]!
  console.info(`the longest statement: ${longest[0]}, ${Math.round(longest[1])} ms`)
  // the platform stops a statement after 15 s: a company of this size has to stay far below it, also on a slow machine
  expect(longest[1]).toBeLessThan(5_000)
  console.info(`${year.requests.length} pull requests and ${year.use.length} uses counted in ${Math.round(performance.now() - began)} ms`)
}, 120_000)
afterAll(async () => {
  console.info(`${compared} numbers compared`)
  await x?.close()
})

const same = (is: unknown, want: unknown, what: string) => {
  compared += JSON.stringify(want).match(/-?\d+(?:\.\d+)?|null/g)?.length ?? 0
  expect({ what, is }).toEqual({ what, is: want } as never)
}
const query = (a: Asked): string =>
  [`from=${MONTHS[a.from]}`, `to=${MONTHS[a.to]}`, ...(a.group === undefined ? [] : [`group=${a.group === -1 ? 'none' : at.groupIds[a.group]}`]), ...(a.repository === undefined ? [] : [`repository=${at.repositoryIds[a.repository]}`]), ...(a.work ? [`work=${a.work}`] : [])].join('&')
const withoutPart = (l: Pick<BenefitLine, 'agents' | 'people' | 'programsMerged'>) => ({ agents: l.agents, people: l.people, programsMerged: l.programsMerged })
const wanted = ({ repositories: _, ...n }: ReturnType<typeof known.numbers>) => n
const QUARTERS: Asked[] = [{ from: 0, to: 11 }, { from: 0, to: 2 }, { from: 3, to: 5 }, { from: 6, to: 8 }, { from: 9, to: 11 }]

describe('a year with known results', () => {
  test('there is enough of everything in it', () => {
    const { agents, people, programsMerged } = known.numbers({ from: 0, to: 11 })
    for (const n of [agents.merged, agents.changed.n, agents.takenBack.n, people.merged, people.takenBack.n, programsMerged]) expect(n).toBeGreaterThan(20)
    expect(year.groups.map((_, g) => known.isHidden(g))).toEqual([false, false, false, false, false, false, true, true])
  })

  test('the whole company, the year and each quarter and month', async () => {
    for (const a of [...QUARTERS, ...MONTHS.map((_, i) => ({ from: i, to: i }))]) {
      const r = await x.report(query(a))
      const want = known.numbers(a)
      same({ ...withoutPart(r), repositories: r.repositories }, want, query(a))
      same(r.used.months, MONTHS.slice(a.from, a.to + 1).map((m) => ({ startsOn: `${m}-01`, n: known.used(`${m}-01`, `${m}-31`), of: 304 })), `${query(a)} used`)
      same([r.weeks.reduce((n, w) => n + w.agents, 0), r.weeks.reduce((n, w) => n + w.people, 0)], [want.agents.merged, want.people.merged], `${query(a)} weeks`)
    }
  })

  test('how many used it on each day and in each week', async () => {
    const { used } = await x.report('from=2026-01&to=2026-12')
    same(used.days, used.days.map(({ startsOn }) => ({ startsOn, n: known.used(startsOn, startsOn), of: 304 })), 'days')
    const later = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10)
    same(used.weeks, used.weeks.map(({ startsOn }) => ({ startsOn, n: known.used(startsOn, later(startsOn, 6)), of: 304 })), 'weeks')
    expect([used.days.length, used.weeks.length]).toEqual([363, 53])
  })

  test('each group, and none of those of under five people', async () => {
    for (const a of QUARTERS.slice(0, 2)) {
      for (const group of [-1, ...year.groups.keys()]) {
        const r = await x.report(query({ ...a, group }))
        if (known.isHidden(group)) {
          expect([r.group!.kind, r.agents, r.people, r.programsMerged, r.weeks, r.used]).toEqual(['small', null, null, null, [], { days: [], weeks: [], months: [] }])
          continue
        }
        same({ ...withoutPart(r), repositories: r.repositories }, known.numbers({ ...a, group }), query({ ...a, group }))
      }
    }
  })

  test('each repository and each kind of work', async () => {
    for (const repository of Array(year.repositories).keys()) same(withoutPart(await x.report(query({ from: 9, to: 11, repository }))), wanted(known.numbers({ from: 9, to: 11, repository })), `repository ${repository}`)
    for (const work of BENEFIT_WORKS) same(withoutPart(await x.report(query({ from: 9, to: 11, work }))), wanted(known.numbers({ from: 9, to: 11, work })), work)
    const a = { from: 3, to: 8, group: 1, repository: 2, work: 'thread' } as const
    same(withoutPart(await x.report(query(a))), wanted(known.numbers(a)), 'all three together')
  })

  test('the tables have the same numbers', async () => {
    const a = { from: 9, to: 11 }
    const groups = (await x.lines('group', query(a))).items
    expect(groups.length).toBe(9)
    for (const group of [-1, ...year.groups.keys()]) {
      const line = groups.find((l) => l.key === (group === -1 ? 'none' : at.groupIds[group]))!
      if (known.isHidden(group)) expect([line.kind, line.monthsLeftOut, line.used, withoutPart(line)]).toEqual(['small', 3, null, { agents: null, people: null, programsMerged: null }])
      else same({ ...withoutPart(line), used: line.used }, { ...wanted(known.numbers(a, (r) => known.place(r.person) === group)), used: { n: known.used('2026-12-01', '2026-12-31', group), of: known.sizeOf(group) } }, `line ${group}`)
    }
    for (const line of (await x.lines('month', query({ from: 0, to: 11 }))).items) {
      const month = MONTHS.indexOf(line.key)
      // the repositories are those of the whole year
      const there = new Set(year.requests.filter((r) => r.madeBy === 'agent').map((r) => r.repository))
      const only = known.numbers({ from: month, to: month }, () => true)
      same(line.agents, only.agents, line.key)
      expect([line.people!.merged >= only.people.merged, there.size]).toEqual([true, 18])
    }
    const repositories = (await x.lines('repository', query(a))).items
    expect(repositories.length).toBe(18)
    for (const line of repositories) same(withoutPart(line), wanted(known.numbers({ ...a, repository: at.repositoryIds.indexOf(line.key) })), line.name!)
    for (const line of (await x.lines('work', query(a))).items) same(line.agents, known.numbers({ ...a, work: line.key as never }).agents, line.key)
  })

  test('the list of single people, once the organisation shows it', async () => {
    expect(await x.lines('person', query({ from: 9, to: 11 }))).toMatchObject({ shown: false, items: [], nextCursor: null })
    await x.w.t.admin`update benefit_orgs set people_shown = true where org_id = ${x.A}`
    const a = { from: 9, to: 11 }
    let cursor: string | null = null
    let seen = 0
    do {
      const page = await x.lines('person', `${query(a)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      for (const line of page.items) {
        const person = line.key === 'none' ? null : at.personIds.indexOf(line.key)
        same(withoutPart(line), wanted(known.numbers(a, (r) => r.person === person)), `person ${person}`)
        seen += 1
      }
      cursor = page.nextCursor
    } while (cursor)
    expect(seen).toBeGreaterThan(250)
    expect((await x.lines('person', `${query(a)}&q=${encodeURIComponent('person 12')}`)).items.map((l) => l.name).sort()).toEqual(expect.arrayContaining(['Person 12', 'Person 120']) as never)
    await x.w.t.admin`update benefit_orgs set people_shown = false where org_id = ${x.A}`
  })

  test('the file', async () => {
    const [head, ...rows] = await x.file('repository', query({ from: 9, to: 11 }))
    const column = (name: string) => head!.indexOf(name)
    for (const row of rows) {
      const want = known.numbers({ from: 9, to: 11, repository: Number(row[0]!.split('-')[1]) })
      same([row[column('agents_merged')], row[column('agents_usd')], row[column('agents_taken_back_in_14_days')], row[column('people_opened')], row[column('programs_merged')]].map(Number), [want.agents.merged, want.agents.usd, want.agents.takenBack.n, want.people.opened, want.programsMerged], row[0]!)
    }
  })

  test('is read fast enough', async () => {
    const times: number[] = []
    for (let i = 0; i < 12; i++) {
      const began = performance.now()
      await Promise.all([x.report('from=2026-01&to=2026-12'), x.lines('group', 'from=2026-01&to=2026-12')])
      times.push(performance.now() - began)
    }
    times.sort((a, b) => a - b)
    console.info(`the page of a year with its table: ${Math.round(times[6]!)} ms in the middle, ${Math.round(times.at(-1)!)} ms at most`)
    expect(times[6]!).toBeLessThan(1_000)
  })
})
