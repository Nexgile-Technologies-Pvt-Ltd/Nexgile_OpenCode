/**
 * OBS-5 on PostgreSQL through platform-api: what the page over all Runtimes says, from what made-up Runtimes told over the signed link; who sees
 * what of it; and what a Runtime keeps back. Run by `bun run test:platform studio/all-runtimes` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ORG_ROLES, STUDIO_RUNTIME_LIMITS, StudioRuntimeNumbers, type StudioTold } from '@nexgile/platform-client'
import { allWorld, DAY, Program, type AllWorld, type StudioLinkDay } from './all-world.ts'

setDefaultTimeout(120_000)

let s: AllWorld
beforeAll(async () => {
  s = await allWorld('obs5')
}, 120_000)
beforeEach(async () => {
  s.w.clock.now += 61_000
  await s.clear()
})
afterAll(async () => {
  await s?.w.deps.studioLink.close()
  await s?.close()
}, 60_000)

const known = <T>(value: T): StudioTold<T> => ({ value, why: null })
const KEPT = { value: null, why: 'kept_back' as const }
const UNKNOWN = { value: null, why: 'not_known' as const }
const AREA = { id: 'finance' }
const ok = (sent: { status: number }) => expect(sent.status).toBe(200)
/** The cells of each row, as a program for spreadsheets reads them. */
const cellsOf = (text: string): string[][] => {
  expect(text.startsWith('\uFEFF')).toBe(true)
  const rows: string[][] = [[]]
  for (const [, cell, end] of text.slice(1).matchAll(/("(?:[^"]|"")*"|[^,\r\n]*)(,|\r\n|$)/g)) {
    rows.at(-1)!.push(cell!.startsWith('"') ? cell!.slice(1, -1).replaceAll('""', '"') : cell!)
    if (end === '\r\n') rows.push([])
    if (end === '') break
  }
  return rows.slice(0, -1)
}
const add = (values: readonly string[]) => Number(values.reduce((sum, one) => sum + Number(one), 0).toFixed(6))

describe('the sums', () => {
  test('every number is what the pages of the single Runtimes say, for each range, and no line is lost', async () => {
    const names = ['Plant north', 'Plant south', 'Head office']
    const programs = await Promise.all(names.map(async () => null)).then(async () => {
      const made: Program[] = []
      for (const name of names) made.push(await s.connect(name, [{ id: 'finance' }, { id: 'claims' }]))
      return made
    })
    let seed = 7
    const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below
    for (const program of programs) {
      const lines: Array<Partial<StudioLinkDay>> = []
      for (let ago = 0; ago < 40; ago++) {
        for (const area of ['finance', 'claims']) {
          for (const name of ['refunds', 'letters']) {
            const failed = random(3)
            lines.push({ day: s.day(-ago), area, package: name, started: failed + random(20), done: random(9), failed, canceled: random(2), costUsd: `${random(3)}.${String(random(999_999)).padStart(6, '0')}`, quality: { judged: 2, sum: String(2 + random(9)) } })
          }
        }
      }
      ok(await program.numbers(...lines))
    }
    for (const days of [1, 7, 30, 365]) {
      const page = await s.page(undefined, days)
      const single = await Promise.all(programs.map(async ({ id }) => StudioRuntimeNumbers.parse(await s.ok(s.c.members.A.viewer, 'GET', `/runtimes/${id}/numbers?days=${days}`))))
      const all = single.flatMap((one) => one.days)
      expect(page.lines).toHaveLength(6)
      expect([days, page.sums.runs, page.sums.failed]).toEqual([days, { value: all.reduce((sum, one) => sum + one.started, 0), without: 0 }, { value: all.reduce((sum, one) => sum + one.failed, 0), without: 0 }])
      expect(Number(page.sums.costUsd.value)).toBeCloseTo(add(all.map(({ costUsd }) => costUsd)), 6)
      for (const [i, { packages }] of single.entries()) {
        for (const area of ['finance', 'claims']) {
          const line = s.line(page, names[i]!, area)
          const mine = packages.filter((one) => one.area === area)
          expect([line.runs.value, line.failed.value]).toEqual([mine.reduce((sum, one) => sum + one.started, 0), mine.reduce((sum, one) => sum + one.failed, 0)])
          expect(Number(line.costUsd.value)).toBeCloseTo(add(mine.map(({ costUsd }) => costUsd)), 6)
        }
      }
    }
  })

  test('the comparison is of whole days up to yesterday; today is in the numbers and not in the comparison', async () => {
    const program = await s.connect('Plant', [AREA])
    const line = (ago: number, started: number, costUsd: string) => ({ day: s.day(-ago), started, failed: 1, costUsd })
    ok(await program.numbers(line(0, 100, '9'), line(1, 10, '1'), line(7, 20, '2'), line(8, 5, '0.5'), line(14, 7, '0.25'), line(15, 1_000, '70')))
    const { sums } = await s.page()
    expect(sums.runs).toEqual({ value: 110, without: 0 })
    expect(sums.compared).toEqual({
      now: { from: s.day(-7), to: s.day(-1), runs: 30, failed: 2, costUsd: '3' },
      before: { from: s.day(-14), to: s.day(-8), runs: 12, failed: 2, costUsd: '0.75' },
    })
    // for one day it is yesterday against the day before
    expect((await s.page(undefined, 1)).sums.compared).toEqual({ now: { from: s.day(-1), to: s.day(-1), runs: 10, failed: 1, costUsd: '1' }, before: null })
  })

  test('the same day told twice counts once, with what was told last', async () => {
    const program = await s.connect('Plant', [AREA])
    for (const started of [3, 8]) ok(await program.numbers({ started, costUsd: '0.5' }))
    expect(s.line(await s.page(), 'Plant', 'finance')).toMatchObject({ runs: known(8), costUsd: known('0.5') })
  })

  test('where the next day has begun already, it counts and is named; the first day stays the same', async () => {
    const program = await s.connect('Plant', [AREA])
    ok(await program.numbers({ started: 3 }))
    expect(await s.page()).toMatchObject({ from: s.day(-6), to: s.day() })
    // from ten in the morning of UTC it is tomorrow somewhere
    const noon = Date.parse(`${s.day(1)}T12:00:00Z`)
    s.w.clock.now = noon
    await program.news()
    ok(await program.numbers({ day: s.day(1), started: 4 }))
    const page = await s.page()
    expect(page).toMatchObject({ from: s.day(-6), to: s.day(1) })
    expect(s.line(page, 'Plant', 'finance').runs).toEqual(known(7))
  })

  test('the quality is the mean of every score, not the mean of the days; without a score there is nothing to say', async () => {
    const program = await s.connect('Plant', [AREA, { id: 'claims' }])
    ok(await program.now([{ id: 'finance' }, { id: 'claims' }]))
    ok(await program.numbers({ day: s.day(-1), started: 1, quality: { judged: 1, sum: '5' } }, { day: s.day(-2), started: 9, quality: { judged: 9, sum: '27' } }, { area: 'claims', started: 2, quality: { judged: 0, sum: '0' } }))
    const page = await s.page()
    expect(s.line(page, 'Plant', 'finance').quality).toEqual({ value: '3.2', why: null, judged: 10 })
    expect(s.line(page, 'Plant', 'claims').quality).toEqual({ value: null, why: null, judged: 0 })
  })

  test('budgets of the areas are added by the time for which they are, and what waits stands with its oldest', async () => {
    const [north, south] = [await s.connect('North', [AREA]), await s.connect('South', [AREA, { id: 'claims' }])]
    const since = new Date(s.w.clock.now - 2 * DAY).toISOString()
    const budget = (per: 'day' | 'month', usedUsd: string, mostUsd: string) => ({ per, from: s.day(), to: s.day(), usedUsd, mostUsd })
    ok(await north.now([{ id: 'finance', waiting: { runs: 14, since }, budget: budget('month', '10.5', '100') }]))
    ok(await south.now([{ id: 'finance', waiting: { runs: 0, since: null }, budget: budget('month', '1.25', '50') }, { id: 'claims', waiting: { runs: 1, since: new Date(s.w.clock.now + DAY).toISOString() }, budget: budget('day', '2', '5') }]))
    const page = await s.page()
    expect(page.sums.budgets).toEqual([{ per: 'month', areas: 2, usedUsd: '11.75', mostUsd: '150' }, { per: 'day', areas: 1, usedUsd: '2', mostUsd: '5' }])
    expect(s.line(page, 'North', 'finance')).toMatchObject({ waiting: known({ runs: 14, since }), budget: known({ per: 'month', usedUsd: '10.5', mostUsd: '100' }) })
    expect(s.line(page, 'South', 'finance').waiting).toEqual(known({ runs: 0, since: null }))
    // a clock that is ahead makes no time that is still to come
    expect(Date.parse(s.line(page, 'South', 'claims').waiting.value!.since!)).toBeLessThanOrEqual(s.w.clock.now)
  })
})

describe('which lines there are', () => {
  test('an area for tests only when something ran in it; one that is gone while its days count; a Runtime without an area has a line', async () => {
    const program = await s.connect('Plant', [AREA, { id: 'try-out', isTest: true }])
    await s.ok(s.c.members.A.admin, 'POST', '/runtimes', { name: 'Not yet' })
    ok(await program.numbers({ started: 1 }, { area: 'old', day: s.day(-3), started: 4, costUsd: '1' }))
    const page = await s.page()
    expect(page.lines.map(({ runtime, area, isTest, isGone }) => [runtime.name, runtime.state, area, isTest, isGone])).toEqual([['Not yet', 'waiting', null, false, false], ['Plant', 'connected', 'finance', false, false], ['Plant', 'connected', 'old', false, true]])
    expect(page.sums).toMatchObject({ runtimes: 2, notConnected: 1, notReached: 0, runs: { value: 5, without: 1 } })
    expect(s.line(page, 'Not yet')).toMatchObject({ runs: UNKNOWN, costUsd: UNKNOWN, agents: UNKNOWN, waiting: UNKNOWN, heardAt: null })
    // of today alone the area that is gone did nothing
    expect((await s.page(undefined, 1)).lines.map(({ area }) => area)).toEqual([null, 'finance'])
    ok(await program.numbers({ area: 'try-out', costUsd: '0.01' }))
    expect(s.line(await s.page(), 'Plant', 'try-out')).toMatchObject({ isTest: true, costUsd: known('0.01') })
  })

  test('a Runtime that is not heard any more keeps its last numbers and says so; one whose key was taken back does too', async () => {
    const [plant, office] = [await s.connect('Plant', [AREA]), await s.connect('Office', [AREA])]
    for (const program of [plant, office]) ok(await program.numbers({ started: 5 }))
    ok(await plant.now([{ id: 'finance', waiting: { runs: 2, since: s.day(-1) + 'T00:00:00.000Z' } }]))
    await s.ok(s.c.members.A.admin, 'POST', `/runtimes/${office.id}/take-back`)
    s.w.clock.now += (STUDIO_RUNTIME_LIMITS.silentMinutes + 1) * 60_000
    const page = await s.page()
    expect(page.sums).toMatchObject({ runtimes: 2, notReached: 1, notConnected: 1 })
    expect(s.line(page, 'Plant', 'finance')).toMatchObject({ runtime: { state: 'silent' }, runs: known(5), waiting: known({ runs: 2, since: s.day(-1) + 'T00:00:00.000Z' }) })
    expect(s.line(page, 'Office', 'finance')).toMatchObject({ runtime: { state: 'taken_back' }, runs: known(5), waiting: UNKNOWN })
  })

  test('a program that is too old to tell of its areas: what it does not know is "not known", never 0', async () => {
    const program = await s.connect('Old plant', [{ id: 'finance', active: [{ package: 'made-without-studio', version: '1.0.0', digest: 'd'.repeat(64) }] }])
    ok(await program.numbers({ started: 5, costUsd: '2' }))
    expect(s.line(await s.page(), 'Old plant', 'finance')).toMatchObject({ runs: known(5), costUsd: known('2'), waiting: UNKNOWN, budget: UNKNOWN, quality: { value: null, why: 'not_known', judged: 0 }, agents: UNKNOWN })
    const { sums } = await s.page()
    expect(sums.agents).toEqual({ value: null, without: 1 })
  })
})

describe('what a Runtime keeps back', () => {
  test('is "kept back" and not 0, leaves the sums, and is forgotten here for the days before too', async () => {
    const [open, shy] = [await s.connect('Open', [AREA]), await s.connect('Shy', [AREA])]
    for (const program of [open, shy]) ok(await program.numbers({ started: 5, failed: 1, costUsd: '2', quality: { judged: 1, sum: '4' } }, { day: s.day(-1), started: 5, failed: 1, costUsd: '2' }))
    ok(await shy.now([{ id: 'finance' }], ['cost', 'waiting', 'quality', 'budget']))
    // today is told again, with the mark
    ok(await shy.numbers({ started: 6, failed: 1, costUsd: '0', quality: null, keptBack: ['cost', 'quality'] }))
    const page = await s.page()
    expect(s.line(page, 'Shy', 'finance')).toMatchObject({ runs: known(11), failed: known(2), costUsd: KEPT, waiting: KEPT, budget: KEPT, quality: { ...KEPT, judged: 0 } })
    expect(page.sums).toMatchObject({ runs: { value: 21, without: 0 }, costUsd: { value: '4', without: 1 }, compared: { now: { costUsd: '2' } } })
    const stored = await s.w.t.admin`select cost_usd::float8 as cost, judged from studio_runtime_numbers where runtime_id = ${shy.id}`
    expect(stored.every((row: { cost: number; judged: number | null }) => row.cost === 0 && row.judged === null)).toBe(true)
    // the page of the one Runtime says it too
    const single = StudioRuntimeNumbers.parse(await s.ok(s.c.members.A.viewer, 'GET', `/runtimes/${shy.id}/numbers?days=7`))
    expect(single.days.map(({ keptBack }) => keptBack)).toEqual([['cost'], ['cost']])

    // it is told again: today counts, and the day before stays unknown until the Runtime tells it
    ok(await shy.now([{ id: 'finance' }]))
    ok(await shy.numbers({ started: 6, failed: 1, costUsd: '3' }, { day: s.day(-1), started: 5, failed: 1, costUsd: '2' }))
    expect(s.line(await s.page(), 'Shy', 'finance').costUsd).toEqual(known('5'))
  })

  test('what is kept back from now on is not stored here any more, whichever number it is', async () => {
    const program = await s.connect('Shy', [AREA])
    const day = { started: 5, done: 3, failed: 1, canceled: 1, overdue: 1, costUsd: '2', quality: { judged: 1, sum: '4' } }
    const stored = async () => (await s.w.t.admin`select started, done, failed, canceled, overdue, cost_usd::float8 as cost, judged from studio_runtime_numbers where runtime_id = ${program.id}`)[0]
    ok(await program.numbers(day))
    const all = { started: 5, done: 3, failed: 1, canceled: 1, overdue: 1, cost: 2, judged: 1 }
    expect(await stored()).toEqual(all)
    ok(await program.now([{ id: 'finance' }], ['failed']))
    expect(await stored()).toEqual({ ...all, failed: 0 })
    ok(await program.now([{ id: 'finance' }], ['failed', 'runs']))
    expect(await stored()).toEqual({ started: 0, done: 0, failed: 0, canceled: 0, overdue: 0, cost: 2, judged: 1 })
    ok(await program.now([{ id: 'finance' }], ['failed', 'runs', 'cost', 'quality']))
    expect(await stored()).toEqual({ started: 0, done: 0, failed: 0, canceled: 0, overdue: 0, cost: 0, judged: null })
  })

  test('runs and failed ones alone; without the runs there is no share of the failed ones', async () => {
    const program = await s.connect('Shy', [AREA])
    ok(await program.now([{ id: 'finance' }], ['runs']))
    ok(await program.numbers({ failed: 3, costUsd: '1', keptBack: ['runs'] }))
    const page = await s.page()
    expect(s.line(page, 'Shy', 'finance')).toMatchObject({ runs: KEPT, failed: known(3), costUsd: known('1') })
    expect(page.sums).toMatchObject({ runs: { value: null, without: 1 }, failed: { value: 3, without: 0 } })
  })

  test('the numbers of its agents go with the numbers of their area, and the names of the agents with "agents"', async () => {
    const program = await s.connect('Shy', [AREA])
    const agents = { areas: { finance: [{}] }, days: [{ runs: 4, costUsd: '1' }] }
    const count = async (table: string) => ((await s.w.t.admin`select count(*)::int as n from ${s.w.t.admin(table)} where runtime_id = ${program.id}`) as [{ n: number }])[0].n
    ok(await program.agents(agents))
    expect([await count('studio_runtime_agent_numbers'), await count('studio_runtime_agents')]).toEqual([1, 1])
    ok(await program.now([{ id: 'finance' }], ['cost']))
    expect([await count('studio_runtime_agent_numbers'), await count('studio_runtime_agents')]).toEqual([0, 1])
    ok(await program.now([{ id: 'finance' }], ['agents']))
    expect([await count('studio_runtime_agent_numbers'), await count('studio_runtime_agents')]).toEqual([0, 0])
  })

  test('a budget of a unit still counts a cost that is kept back, and nothing shows it', async () => {
    const unitId = await s.unit('Finance')
    const program = await s.connect('Shy', [AREA], unitId)
    ok(await program.numbers({ started: 1, costUsd: '7' }))
    expect((await program.now([{ id: 'finance' }], ['cost'])).body).toEqual({})
    await s.ok(s.c.members.A.owner, 'PUT', `/units/${unitId}/rules`, { rules: { models: null, connections: null, monthUsd: '50', approverOfUnit: false, content: [] }, was: 0 })
    expect((await program.now([{ id: 'finance' }], ['cost'])).body).toEqual({ costCounts: true })
    ok(await program.numbers({ started: 1, costUsd: '7', keptBack: ['cost'] }))
    const page = await s.page()
    expect(s.line(page, 'Shy', 'finance').costUsd).toEqual(KEPT)
    expect(page.sums.costUsd).toEqual({ value: null, without: 1 })
    expect(page.sums.compared.now.costUsd).toBe('0')
    const text = JSON.stringify([page, await s.ok(s.c.members.A.owner, 'GET', `/runtimes/${program.id}/numbers?days=7`), await s.ok(s.c.members.A.owner, 'GET', `/runtimes/${program.id}`)])
    expect(text).not.toContain('"7"')
  })

  test('where its Console is stands in its lines while the Runtime says so, and nothing that is no page of the web does', async () => {
    const program = await s.connect('Berlin', [AREA])
    const console = async () => s.line(await s.page(), 'Berlin', 'finance').runtime.console
    const tell = (address?: string | null) => program.send('POST', '/now', JSON.stringify({ keepsBack: [], areas: [], ...(address !== undefined && { console: address }) }))
    expect(await console()).toBeNull()
    ok(await tell('https://agents.berlin.example.com/console'))
    expect(await console()).toBe('https://agents.berlin.example.com/console')
    for (const wrong of ['javascript:alert(1)', 'data:text/html,x', 'https://ada:secret@example.com', 'https://example.com/?next=x', 'https://example.com/#x', 'agents.example.com', `https://example.com/${'x'.repeat(300)}`, 7]) {
      expect([wrong, (await tell(wrong as string)).status]).toEqual([wrong, 400])
    }
    expect(await console()).toBe('https://agents.berlin.example.com/console')
    ok(await tell())
    expect(await console()).toBeNull()
    // nobody can work in the Console of a Runtime whose key was taken back, and the next program says its own
    ok(await tell('https://agents.berlin.example.com'))
    const { code } = await s.ok(s.c.members.A.admin, 'POST', `/runtimes/${program.id}/code`)
    const next = new Program(s.w, s.w.clock).has(AREA)
    ok(await next.pair(code))
    await next.news()
    expect(await console()).toBeNull()
  })

  test('words that this Studio does not know, a second pairing and a body with something wrong', async () => {
    const program = await s.connect('Plant', [AREA])
    ok(await program.send('POST', '/now', JSON.stringify({ keepsBack: ['cost', 'something-newer'], areas: [{ id: 'finance', waiting: null, budget: null, later: 1 }] })))
    expect(Array.from(await s.w.t.admin`select to_jsonb(keeps_back) as k from studio_runtimes where id = ${program.id}`)).toEqual([{ k: ['cost'] }])
    for (const body of [{}, { keepsBack: [], areas: [{ id: 'finance', waiting: { runs: -1, since: null }, budget: null }] }, { keepsBack: [], areas: Array.from({ length: 201 }, (_, i) => ({ id: `area-${i}`, waiting: null, budget: null })) }, { keepsBack: [], areas: [{ id: 'Finance and claims', waiting: null, budget: null }] }]) {
      expect((await program.send('POST', '/now', JSON.stringify(body))).status).toBe(400)
    }
    expect((await program.send('POST', '/now', '{"keepsBack":[],"areas":[]}', { signed: { body: '{}' } })).status).toBe(401)
    ok(await program.now([{ id: 'finance', waiting: { runs: 3, since: null } }], ['cost']))
    // another program takes the place: nothing that the one before said of now holds
    const { code } = await s.ok(s.c.members.A.admin, 'POST', `/runtimes/${program.id}/code`)
    const next = new Program(s.w, s.w.clock).has(AREA)
    ok(await next.pair(code))
    await next.news()
    expect(s.line(await s.page(), 'Plant', 'finance')).toMatchObject({ waiting: UNKNOWN, costUsd: known('0') })
    // an area that the settings do not have any more is gone with the next word
    ok(await next.now([{ id: 'claims' }]))
    expect(Array.from(await s.w.t.admin`select area from studio_runtime_areas where runtime_id = ${program.id}`)).toEqual([{ area: 'claims' }])
  })
})

describe('who answers, and what is behind', () => {
  test('agents, who answers for them, those of nobody with who signed last, and packages that are not the newest', async () => {
    const { owner, editor, viewer } = s.c.members.A
    const refunds = await s.agents('Refunds', ['reader', 'payer', 'writer'])
    const old = await s.sign(refunds, '1.9.0', { daysAgo: 20 })
    const newest = await s.sign(refunds, '1.10.0', { by: editor, daysAgo: 2 })
    // one for tests is newer, and nobody is behind because of it
    await s.sign(refunds, '2.0.0', { forTests: true })
    await s.answers(refunds.id, 'reader', { userId: viewer.userId })
    await s.answers(refunds.id, 'payer', { role: 'Finance lead' })
    await s.connect('North', [{ id: 'finance', active: [old] }, { id: 'claims', active: [newest] }])
    await s.connect('South', [{ id: 'finance', active: [newest] }, { id: 'try-out', isTest: true, active: [old] }])
    const page = await s.page(owner)
    expect(page.reading).toBe(0)
    expect(s.line(page, 'North', 'finance').agents).toEqual(known(3))
    expect(s.line(page, 'North', 'finance').owners).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'person', id: viewer.userId }), expect.objectContaining({ kind: 'role', name: 'Finance lead' })]))
    expect(page.sums.agents).toEqual({ value: 9, without: 0 })
    expect(page.nobody).toEqual([{
      project: { id: refunds.id, title: 'Refunds' }, package: refunds.package, id: 'writer', title: 'The writer', morePlaces: 0,
      places: [['North', 'claims'], ['North', 'finance'], ['South', 'finance']].map(([name, area]) => ({ runtime: expect.objectContaining({ name }), area: area! })) as never,
      lastRelease: { version: '1.10.0', at: expect.any(String), by: { id: editor.userId, name: expect.any(String) }, hasLeft: false } as never,
    }])
    expect(page.behind).toEqual([{ project: { id: refunds.id, title: 'Refunds' }, package: refunds.package, newest: '1.10.0', newestAt: expect.any(String) as never, places: [{ runtime: expect.objectContaining({ name: 'North' }) as never, area: 'finance', version: '1.9.0' }], morePlaces: 0 }])
  })

  test('nobody has to answer for an agent that does no real work: a draft, and one that is only in an area for tests', async () => {
    const draft = await s.agents('Drafts', ['reader'])
    const tried = await s.agents('Tried', ['payer'])
    await s.connect('North', [{ id: 'finance' }, { id: 'try-out', isTest: true, active: [await s.sign(tried, '1.0.0', { forTests: true })] }])
    const page = await s.page()
    expect([page.nobody, page.moreNobody]).toEqual([[], 0])
    // the same agent, once it is released and works
    await s.connect('South', [{ id: 'finance', active: [await s.sign(draft, '1.0.0')] }])
    expect((await s.page()).nobody.map(({ project, id }) => [project?.title, id])).toEqual([['Drafts', 'reader']])
  })

  test('an agent of a package that Studio did not release has nobody either, with its package in place of a project', async () => {
    const letters = await s.agents('Letters', ['reader'])
    await s.sign(letters, '0.9.0')
    await s.answers(letters.id, 'reader', { role: 'Office' })
    const own = (name: string, digit: string) => ({ package: name, version: '1.0.0', digest: digit.repeat(64) })
    const active = [own('returns', 'a'), own(letters.package, 'b'), await s.sign(await s.agents('Refunds', ['payer']), '1.0.0')]
    const north = await s.connect('North', [{ id: 'finance', active }, { id: 'claims', active }, { id: 'try-out', isTest: true, active }])
    const told = [{ package: 'returns', agent: 'sorter' }, { package: letters.package, agent: 'reader' }, { package: active[2]!.package, agent: 'payer' }, { package: 'gone', agent: 'reader' }]
    ok(await north.agents({ areas: { finance: told, claims: told, 'try-out': told } }))
    const page = await s.page()
    // the one of Letters has an owner in Studio, also in a release that somebody made without it; "gone" is not active any more
    expect(page.nobody.map(({ project, package: name, id, title, places, lastRelease }) => [project?.title ?? null, name, id, title, places.map(({ area }) => area), lastRelease?.version ?? null])).toEqual([
      [null, 'returns', 'sorter', null, ['claims', 'finance'], null],
      ['Refunds', active[2]!.package, 'payer', 'The payer', ['claims', 'finance'], '1.0.0'],
    ])
    // with its key taken back it tells of nothing any more
    await s.ok(s.c.members.A.admin, 'POST', `/runtimes/${north.id}/take-back`)
    expect((await s.page()).nobody.filter(({ project }) => project === null)).toEqual([])
  })

  test('a release that somebody made without Studio is behind when its number is lower, and not when it is higher', async () => {
    const refunds = await s.agents('Refunds', ['reader'])
    await s.sign(refunds, '1.10.0')
    const own = (version: string, digit: string) => ({ package: refunds.package, version, digest: digit.repeat(64) })
    await s.connect('North', [{ id: 'old', active: [own('1.9.0', 'a')] }, { id: 'new', active: [own('1.11.0', 'b')] }])
    expect((await s.page()).behind.map(({ newest, places }) => [newest, places.map(({ area, version }) => [area, version])])).toEqual([['1.10.0', [['old', '1.9.0']]]])
  })

  test('the Runtimes in which the newest content rules do not hold are named with the version that they have', async () => {
    const { admin } = s.w.t
    const { userId } = s.c.members.A.owner
    const [key, rules] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await s.connect('North', [AREA])
    expect((await s.page()).rulesBehind).toBeNull()
    await admin`insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_by, created_at) values (${key}, ${s.A}, 'Key of the rules', 'a public key', ${'c'.repeat(64)}, ${userId}, now())`
    try {
      await admin`
        insert into studio_content_rules (org_id, id, number, state, revision, rules_encrypted, written_by, changed_by, changed_at, asked_by, asked_at, asked_words, approved_by, approved_at, approved_words, file_encrypted, signed_by, signed_at, signed_with, digest, file_bytes)
        values (${s.A}, ${rules}, 3, 'signed', 1, ${Buffer.from('x')}, array[${userId}]::uuid[], ${userId}, now(), ${userId}, now(), ${Buffer.from('x')}, ${userId}, now(), ${Buffer.from('x')}, ${Buffer.from('x')}, ${userId}, now(), ${key}, ${'d'.repeat(64)}, 9)`
      expect((await s.page()).rulesBehind).toEqual({ newest: 3, runtimes: [{ id: expect.any(String) as never, name: 'North', number: null }], more: 0 })
    } finally {
      await admin`delete from studio_content_rules where org_id = ${s.A}`
      await admin`delete from studio_signing_keys where id = ${key}`
    }
  })

  test('whoever signed last and left is still named, and the page says that they left', async () => {
    const gone = await s.member('gone', 'editor')
    const project = await s.agents('Letters', ['reader'])
    const release = await s.sign(project, '1.0.0', { by: gone })
    await s.connect('North', [{ id: 'finance', active: [release] }])
    await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${gone.userId}`
    expect((await s.page()).nobody[0]).toMatchObject({ id: 'reader', lastRelease: { by: { id: gone.userId }, hasLeft: true } })
  })

  test('a Runtime that keeps its agents back: those that Studio released are known all the same, others are not', async () => {
    const project = await s.agents('Refunds', ['reader', 'payer'])
    const release = await s.sign(project, '1.0.0')
    const program = await s.connect('Shy', [{ id: 'finance', active: [release] }, { id: 'claims', active: [{ package: 'own', version: '1.0.0', digest: 'e'.repeat(64) }] }])
    ok(await program.now([{ id: 'finance' }, { id: 'claims' }], ['agents']))
    const page = await s.page()
    expect([s.line(page, 'Shy', 'finance').agents, s.line(page, 'Shy', 'claims').agents]).toEqual([known(2), KEPT])
  })
})

describe('who sees what', () => {
  test('each role reads it; nobody of another organisation, and nobody without a sign-in', async () => {
    const program = await s.connect('A secret plant', [{ id: 'secret-area' }])
    ok(await program.numbers({ area: 'secret-area', started: 3 }))
    for (const role of ORG_ROLES) {
      expect((await s.page(s.c.members.A[role])).lines).toHaveLength(1)
      for (const rest of ['', '/csv']) {
        const other = await s.call(s.c.members.B[role], 'GET', `/all-runtimes${rest}`)
        expect([role, other.status, other.text.includes('secret')]).toEqual([role, 404, false])
        expect((await s.call(null, 'GET', `/all-runtimes${rest}`)).status).toBe(401)
      }
      const own = await s.w.call(s.c.members.B[role], 'GET', `/api/v1/orgs/${s.B}/studio/all-runtimes`)
      expect([own.status, own.body.lines]).toEqual([200, []])
    }
  })

  test('somebody of a unit sees what belongs to it and to the whole organisation, and each sum is of those alone', async () => {
    const [outsider, insider] = [await s.member('outsider', 'viewer'), await s.member('insider', 'viewer')]
    const unitId = await s.unit('Finance', null, [[insider, 'look']])
    const [shared, own] = [await s.connect('Shared', [AREA]), await s.connect('Finance only', [AREA], unitId)]
    ok(await shared.numbers({ started: 1, costUsd: '1' }))
    ok(await own.numbers({ started: 10, costUsd: '10' }))
    ok(await own.now([{ id: 'finance', waiting: { runs: 4, since: null } }]))
    expect((await s.page(insider)).sums).toMatchObject({ runtimes: 2, runs: { value: 11 }, costUsd: { value: '11' } })
    const page = await s.page(outsider)
    expect(page.lines.map(({ runtime }) => runtime.name)).toEqual(['Shared'])
    expect(page.sums).toMatchObject({ runtimes: 1, runs: { value: 1 }, costUsd: { value: '1' } })
    expect(JSON.stringify(page)).not.toContain('Finance only')
    const file = await s.call(outsider, 'GET', '/all-runtimes/csv')
    expect(file.text).not.toContain('Finance only')
  })

  test('a project that is shut: neither its agents, nor its numbers, nor its release show to those outside', async () => {
    const outsider = await s.member('outsider', 'viewer')
    const [secret, open] = [await s.agents('Secret plan', ['spy']), await s.agents('Letters', ['reader'])]
    const [one, newer, two] = [await s.sign(secret, '1.0.0', { daysAgo: 3 }), await s.sign(secret, '1.1.0'), await s.sign(open, '1.0.0')]
    const program = await s.connect('Plant', [{ id: 'finance', active: [one, two] }])
    ok(await program.numbers({ package: secret.package, started: 100, costUsd: '50' }, { package: open.package, started: 2, costUsd: '1' }))
    expect((await s.page(outsider)).sums).toMatchObject({ runs: { value: 102 }, agents: { value: 2 } })
    await s.shut(secret.id)
    const page = await s.page(outsider)
    expect(page).toMatchObject({ behind: [], nobody: [{ id: 'reader' }], sums: { runs: { value: 2 }, costUsd: { value: '1' }, agents: { value: 1 } } })
    for (const word of ['Secret plan', secret.package, secret.id, 'spy', newer.digest]) expect(JSON.stringify(page)).not.toContain(word)
    expect((await s.page(s.c.members.A.owner)).sums).toMatchObject({ runs: { value: 102 } })
  })

  test('while the switch is off nobody reads it, and the numbers that Runtimes tell are still taken', async () => {
    const program = await s.connect('Plant', [AREA])
    const isEnabled = s.w.deps.flags.isEnabled.bind(s.w.deps.flags)
    s.w.deps.flags.isEnabled = ((key: string, of: never) => (key === 'studio.gaps.obs' ? false : isEnabled(key as never, of))) as typeof isEnabled
    try {
      for (const rest of ['', '/csv']) expect((await s.call(s.c.members.A.owner, 'GET', `/all-runtimes${rest}`)).status).toBe(403)
      ok(await program.now([{ id: 'finance' }], ['cost']))
      ok(await program.numbers({ started: 2, keptBack: ['cost'] }))
    } finally {
      s.w.deps.flags.isEnabled = isEnabled
    }
    expect(s.line(await s.page(), 'Plant', 'finance')).toMatchObject({ runs: known(2), costUsd: KEPT })
  })

  test('days: 1 to 400, and nothing else', async () => {
    for (const [days, status] of [['1', 200], ['400', 200], ['0', 400], ['401', 400], ['x', 400], ['2.5', 400]] as const) expect([days, (await s.call(s.c.members.A.viewer, 'GET', `/all-runtimes?days=${days}`)).status]).toEqual([days, status])
  })
})

describe('the file', () => {
  test('one row for each line, a reason where there is no number, no formula from a name, and the record says who took it', async () => {
    const [plant, shy] = [await s.connect('=HYPERLINK("x")', [AREA]), await s.connect('Shy, "quoted"', [AREA])]
    ok(await plant.numbers({ started: 5, failed: 1, costUsd: '1.5', quality: { judged: 2, sum: '9' } }))
    ok(await plant.now([{ id: 'finance', waiting: { runs: 2, since: null }, budget: { per: 'month', from: s.day(), to: s.day(), usedUsd: '1', mostUsd: '9' } }]))
    ok(await shy.now([{ id: 'finance' }], ['cost']))
    ok(await shy.numbers({ started: 1, keptBack: ['cost'] }))
    await s.ok(s.c.members.A.admin, 'POST', '/runtimes', { name: 'Not yet' })
    await s.ok(s.c.members.A.admin, 'POST', `/runtimes/${shy.id}/take-back`)
    const res = await s.call(s.c.members.A.viewer, 'GET', '/all-runtimes/csv?days=7')
    expect([res.status, res.headers.get('content-type'), res.headers.get('cache-control')]).toEqual([200, 'text/csv; charset=utf-8', 'private, no-store'])
    expect(res.headers.get('content-disposition')).toContain('.csv')
    const [head, ...rows] = cellsOf(res.text)
    expect(rows).toHaveLength(3)
    const of = (row: string[]) => Object.fromEntries(head!.map((name, i) => [name, row[i]!]))
    const [first, second, third] = rows.map(of)
    expect(first).toMatchObject({ Runtime: `'=HYPERLINK("x")`, Area: 'finance', State: 'Connected', Runs: '5', Failed: '1', 'Cost (US$)': '1.5', 'Quality (1 to 5)': '4.5', 'Waits for people': '2', 'Budget for each': 'Month', 'Budget (US$)': '9', From: s.day(-6) })
    expect(second).toMatchObject({ Runtime: 'Not yet', State: 'Not connected yet', Runs: 'Not known' })
    expect(third).toMatchObject({ Runtime: 'Shy, "quoted"', State: 'Key taken back', 'Cost (US$)': 'Kept back' })
    expect(JSON.stringify(rows)).not.toContain('studio.')
    const [event] = (await s.w.t.admin`select actor_id, details from audit_events where org_id = ${s.A} and action = 'studio.all_runtimes.exported' order by occurred_at desc limit 1`) as [{ actor_id: string; details: unknown }]
    expect(event).toEqual({ actor_id: s.c.members.A.viewer.userId, details: { days: 7, lines: 3 } })
    // somebody who saves it reads the times by their own clock, and the head says which
    const here = cellsOf((await s.call(s.c.members.A.viewer, 'GET', '/all-runtimes/csv?days=7&timeZone=Asia/Kolkata')).text)
    const [then, now] = [first!['Last heard']!, here[1]![here[0]!.indexOf('Last heard (Asia/Kolkata)')]!]
    expect([then, now]).toEqual([expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/), new Date(Date.parse(then) + 5.5 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')])
    expect((await s.call(s.c.members.A.viewer, 'GET', '/all-runtimes/csv?timeZone=Nowhere/Here')).status).toBe(400)
    // for a spreadsheet where people write 1,5
    const german = await s.call(s.c.members.A.viewer, 'GET', '/all-runtimes/csv?days=7&separator=semicolon')
    expect(german.text.slice(1).split('\r\n')[0]!.split(';')).toEqual(head!)
    expect(german.text).toContain(';"1,5";"4,5";2;')
    expect((await s.call(s.c.members.A.viewer, 'GET', '/all-runtimes/csv?separator=tab')).status).toBe(400)
  })

  test('an area for tests, and one that is gone, are named as on the page: nobody takes their numbers for real work', async () => {
    const program = await s.connect('Plant', [AREA, { id: 'try-out', isTest: true }])
    ok(await program.numbers({ started: 5 }, { area: 'old', started: 4 }, { area: 'try-out', started: 41, failed: 4 }))
    const [head, ...rows] = cellsOf((await s.call(s.c.members.A.viewer, 'GET', '/all-runtimes/csv?days=7')).text)
    const at = (name: string) => head!.indexOf(name)
    expect(rows.map((row) => [row[at('Area')], row[at('Kind of area')], row[at('Runs')]])).toEqual([['finance', '', '5'], ['old', 'Not there any more', '4'], ['try-out', 'For tests', '41']])
  })
})
