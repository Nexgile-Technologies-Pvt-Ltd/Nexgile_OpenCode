/** CTL-11: forty pull requests that were counted by hand, and the same numbers from the platform. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { countAll } from '../count.ts'
import { askCount } from '../settings.ts'
import { DAY, NOW, benefitWorld, type BenefitWorld, type Made, type Member } from './benefit-world.ts'

setDefaultTimeout(60_000)

let x: BenefitWorld
let shop: Member[]
let data: Member[]
let design: Member[]
const g = { shop: '', data: '', design: '' }
let web: Awaited<ReturnType<BenefitWorld['repository']>>
let api: typeof web
let quiet: typeof web

/**
 * October to December 2026, by hand. A thread is named by its first letter: s = somebody of Shop, d = of Data, g = of Design (four people).
 *
 * web, agents:   merged 12 (s01 to s07 without s05, d01 to d03, g01, g02, and x01 of nobody), closed 1 (s05), open 1 (s08)
 * web, people:   merged 8, closed 1, open 1; one more was merged in September
 * api, agents:   merged 4 (s09, d04, d05, x02), closed 1 (d06)
 * api, people:   merged 5; programs: merged 2
 * quiet:         no agent: 3 of people, which count nowhere
 * Together 40.
 */
const WEB: Array<Made & { n: number }> = [
  // Agents. Hours until merged: 2, 4, 6, 8, 1, 3, 5, 7, 24, 48, 10, 12
  { n: 1, thread: 's0100000', opened: '2026-10-05T08:00:00Z', merged: '2026-10-05T10:00:00Z' },
  { n: 2, thread: 's0200000', opened: '2026-10-12T08:00:00Z', merged: '2026-10-12T12:00:00Z', changed: '2026-10-12T11:00:00Z' },
  { n: 3, thread: 's0300000', opened: '2026-11-02T08:00:00Z', merged: '2026-11-02T14:00:00Z' },
  { n: 4, thread: 's0400000', opened: '2026-11-16T08:00:00Z', merged: '2026-11-16T16:00:00Z', changed: '2026-11-16T15:00:00Z' },
  { n: 5, thread: 's0500000', opened: '2026-11-17T08:00:00Z', closed: '2026-11-18T08:00:00Z' },
  { n: 6, thread: 's0600000', opened: '2026-12-01T08:00:00Z', merged: '2026-12-01T09:00:00Z' },
  // squashed: its commits went, and the host keeps the commit it was merged as
  { n: 7, thread: 's0700000', opened: '2026-12-22T08:00:00Z', merged: '2026-12-22T11:00:00Z', mergeCommit: 'abcdef0123'.padEnd(40, '0') },
  { n: 8, thread: 's0800000', opened: '2026-12-23T08:00:00Z' },
  { n: 9, thread: 'd0100000', opened: '2026-10-20T08:00:00Z', merged: '2026-10-20T13:00:00Z' },
  { n: 10, thread: 'd0200000', opened: '2026-11-20T08:00:00Z', merged: '2026-11-20T15:00:00Z', changed: '2026-11-20T14:00:00Z' },
  { n: 11, thread: 'd0300000', opened: '2026-12-07T08:00:00Z', merged: '2026-12-08T08:00:00Z' },
  { n: 12, thread: '9a010000', opened: '2026-12-08T08:00:00Z', merged: '2026-12-10T08:00:00Z' },
  { n: 13, thread: '9a020000', opened: '2026-12-09T08:00:00Z', merged: '2026-12-09T18:00:00Z' },
  // of nobody whom we know: a schedule
  { n: 14, thread: 'c0100000', opened: '2026-12-11T08:00:00Z', merged: '2026-12-11T20:00:00Z' },
  // People. 15 takes back 1 (two days later), 16 takes back 3 by its commit (15 days later: too late), 17 takes back 11
  { n: 15, by: 'shop0', opened: '2026-10-07T08:00:00Z', merged: '2026-10-07T10:00:00Z', title: 'Revert "Round the price"', body: 'Reverts northwind/web#1' },
  { n: 16, by: 'shop1', opened: '2026-11-17T08:00:00Z', merged: '2026-11-17T18:00:00Z', title: 'Revert "One more"', body: 'Reverts #3' },
  { n: 17, by: 'data0', opened: '2026-12-09T08:00:00Z', merged: '2026-12-09T28:00:00Z'.replace('T28', 'T20'), title: 'Revert "The export (#11)"' },
  { n: 18, by: 'shop0', opened: '2026-10-08T08:00:00Z', merged: '2026-10-09T08:00:00Z' },
  { n: 19, by: 'ada', opened: '2026-11-09T08:00:00Z', merged: '2026-11-11T08:00:00Z', changed: '2026-11-10T08:00:00Z' },
  // 20 is taken back by the agent's 21 of the same day
  { n: 20, by: 'data1', opened: '2026-12-14T08:00:00Z', merged: '2026-12-14T14:00:00Z' },
  { n: 22, by: 'ada', opened: '2026-12-15T08:00:00Z', merged: '2026-12-16T00:30:00Z' },
  { n: 23, by: 'shop2', opened: '2026-12-01T08:00:00Z', merged: '2026-12-01T12:00:00Z' },
  { n: 24, by: 'ada', opened: '2026-12-02T08:00:00Z', closed: '2026-12-03T08:00:00Z' },
  { n: 25, by: 'ada', opened: '2026-12-28T08:00:00Z' },
  { n: 26, by: 'ada', opened: '2026-09-01T08:00:00Z', merged: '2026-09-02T08:00:00Z' },
]
const API: Array<Made & { n: number }> = [
  { n: 1, thread: 's0900000', opened: '2026-10-26T08:00:00Z', merged: '2026-10-26T10:30:00Z' },
  { n: 2, thread: 'd0400000', opened: '2026-11-03T08:00:00Z', merged: '2026-11-03T17:00:00Z', changed: '2026-11-03T16:00:00Z' },
  { n: 3, thread: 'd0500000', opened: '2026-12-21T08:00:00Z', merged: '2026-12-21T19:00:00Z' },
  { n: 4, thread: 'c0200000', opened: '2026-12-21T08:00:00Z', merged: '2026-12-21T21:00:00Z' },
  { n: 5, thread: 'd0600000', opened: '2026-12-22T08:00:00Z', closed: '2026-12-22T09:00:00Z' },
  { n: 6, by: 'ada', opened: '2026-10-27T08:00:00Z', merged: '2026-10-27T16:00:00Z' },
  { n: 7, by: 'data0', opened: '2026-11-04T08:00:00Z', merged: '2026-11-05T00:00:00Z' },
  { n: 8, by: 'design0', opened: '2026-11-05T08:00:00Z', merged: '2026-11-05T09:00:00Z' },
  { n: 9, by: 'ada', opened: '2026-12-22T08:00:00Z', merged: '2026-12-22T09:00:00Z' },
  { n: 10, by: 'ada', opened: '2026-12-23T08:00:00Z', merged: '2026-12-23T18:00:00Z' },
  { n: 11, by: 'dependabot[bot]', isByProgram: true, opened: '2026-12-01T08:00:00Z', merged: '2026-12-01T08:10:00Z' },
  { n: 12, by: 'dependabot[bot]', isByProgram: true, opened: '2026-12-08T08:00:00Z', merged: '2026-12-08T08:10:00Z' },
]
const QUIET: Array<Made & { n: number }> = [1, 2, 3].map((n) => ({ n, by: 'ada', opened: '2026-12-01T08:00:00Z', merged: '2026-12-01T09:00:00Z' }))

/** Who asked, on which day, and what it cost. */
const USE: Array<[thread: string, who: () => Member | null, day: string, usd: number, work?: string]> = [
  ['s0100000', () => shop[0]!, '2026-10-05', 1], ['s0200000', () => shop[1]!, '2026-10-12', 2], ['s0300000', () => shop[2]!, '2026-11-02', 3], ['s0400000', () => shop[0]!, '2026-11-16', 1.5], ['s0500000', () => shop[1]!, '2026-11-17', 4],
  ['s0600000', () => shop[3]!, '2026-12-01', 0.5], ['s0700000', () => shop[0]!, '2026-12-22', 0.25], ['s0800000', () => shop[4]!, '2026-12-23', 9], ['s0900000', () => shop[5]!, '2026-10-26', 1],
  ['d0100000', () => data[0]!, '2026-10-20', 2], ['d0200000', () => data[1]!, '2026-11-20', 2], ['d0300000', () => data[2]!, '2026-12-07', 1], ['d0300000', () => data[2]!, '2026-12-08', 1], ['d0400000', () => data[3]!, '2026-11-03', 5],
  // after it was merged: this belongs to no pull request
  ['d0400000', () => data[3]!, '2026-11-04', 100],
  ['d0500000', () => data[0]!, '2026-12-21', 3], ['d0600000', () => data[1]!, '2026-12-22', 2],
  ['9a010000', () => design[0]!, '2026-12-08', 7], ['9a020000', () => design[1]!, '2026-12-09', 8],
  ['c0100000', () => null, '2026-12-11', 0.1, 'automation'], ['c0200000', () => null, '2026-12-21', 0.2, 'automation'],
]

beforeAll(async () => {
  x = await benefitWorld('forty')
  shop = await x.members(['Shop 0', 'Shop 1', 'Shop 2', 'Shop 3', 'Shop 4', 'Shop 5'])
  data = await x.members(['Data 0', 'Data 1', 'Data 2', 'Data 3', 'Data 4'])
  design = await x.members(['Design 0', 'Design 1', 'Design 2', 'Design 3'])
  g.shop = await x.group('Shop team', shop)
  g.data = await x.group('Data', data)
  g.design = await x.group('Design', design)
  web = await x.repository({ name: 'northwind/web' })
  api = await x.repository({ name: 'northwind/api' })
  quiet = await x.repository({ name: 'northwind/quiet' })
  for (const [team, list] of [['shop', shop], ['data', data], ['design', design]] as const) {
    for (const [i, { userId }] of list.entries()) {
      await x.w.t.admin`
        insert into person_git_accounts (org_id, id, user_id, provider, base_url, host_user_id, login, display_name, commit_email, state, linked_at, updated_at)
        values (${x.A}, ${Bun.randomUUIDv7()}, ${userId}, 'github', 'https://github.com', ${`id-${team}${i}`}, ${`${team}${i}`}, ${team}, 'someone@a.test', 'identity', now(), now())`
    }
  }
  for (const { n, ...m } of WEB) x.pull(web, { number: n, ...m })
  // 21: an agent takes back what a person merged that morning
  x.pull(web, { number: 21, thread: 's0100000', opened: '2026-12-14T15:00:00Z', merged: '2026-12-14T15:30:00Z', title: 'Revert "The menu (#20)"', body: 'This reverts commit 1234567.' })
  for (const { n, ...m } of API) x.pull(api, { number: n, ...m })
  for (const { n, ...m } of QUIET) x.pull(quiet, { number: n, ...m })
  for (const [thread, who, day, usd, work] of USE) await x.use(who(), day, usd, { thread, work: work ?? 'thread' })
  // somebody of Shop asks in December for the thread of October again, and it ends in 21
  await x.use(shop[0]!, '2026-12-14', 0.75, { thread: 's0100000', work: 'thread' })
  expect(await x.count()).toBe(true)
}, 120_000)
afterAll(async () => {
  await x?.close()
})

const QUARTER = 'from=2026-10&to=2026-12'
const hours = (n: number | null) => (n === null ? null : n / 60)

describe('forty pull requests, counted by hand', () => {
  test('the quarter', async () => {
    const r = await x.report(QUARTER)
    expect([WEB.length + 1 + API.length + QUIET.length - 1]).toEqual([40])
    // web 13 with number 21, api 4; opened: these 17, the 2 closed and the open one
    // hours of the 17 in their order: 0.5 1 2 2.5 3 4 5 6 7 8 9 10 11 12 13 24 48; the one in the middle is the 9th
    // changed: web 2, 4, 10 and api 2. Taken back: web 1 and 11; 17 less those of the last 14 days (web 7; api 3, 4: after 15 December) are 14
    // money: everything but the open s08 and what came after a merge: 1+2+3+1.5+4+0.5+0.25+0.75 (Shop, web) + 1 + 2+2+2+5+3+2 (Data) + 7+8 + 0.1+0.2
    expect(r.agents).toEqual({ opened: 20, merged: 17, minutesToMerge: 7 * 60, changed: { n: 4, of: 17 }, takenBack: { n: 2, of: 14 }, usd: 45.3, usdForEach: 2.6647, finished: 0 })
    // web 15 to 20, 22, 23 and api 6 to 10. Hours: 2 10 12 24 48 6 16.5 4, 8 16 1 1 10 → 1 1 2 4 6 8 10 10 12 16 16.5 24 48: the 7th
    // changed: 19. Taken back: 20. Of the 13 those until 15 December: less 22 (it is the 16th in Berlin), api 9 and 10: 10
    expect(r.people).toEqual({ opened: 15, merged: 13, minutesToMerge: 10 * 60, changed: { n: 1, of: 13 }, takenBack: { n: 1, of: 10 } })
    expect([r.programsMerged, r.repositories, r.firstMonth, r.countedUntil, r.isCounting]).toEqual([2, 2, '2026-10', '2026-12-29', false])
  })

  test('by week, in the days of Berlin', async () => {
    const { weeks } = await x.report(QUARTER)
    expect(weeks.length).toBe(14)
    expect(weeks[0]).toEqual({ startsOn: '2026-09-28', week: 40, agents: 0, people: 0 })
    const at = (week: number) => weeks.find((w) => w.week === week)!
    expect([41, 42, 43, 44, 45, 46, 47, 49, 50, 51, 52, 53].map((n) => [n, at(n).agents, at(n).people])).toEqual([
      [41, 1, 2], [42, 1, 0], [43, 1, 0], [44, 1, 1], [45, 2, 2], [46, 0, 1], [47, 2, 1], [49, 1, 1], [50, 4, 1], [51, 1, 2], [52, 3, 2], [53, 0, 0],
    ])
    expect([weeks.reduce((n, w) => n + w.agents, 0), weeks.reduce((n, w) => n + w.people, 0)]).toEqual([17, 13])
  })

  test('by month: the lines add up to the quarter', async () => {
    const { items } = await x.lines('month', QUARTER)
    expect(items.map((l) => [l.key, l.used, l.agents!.opened, l.agents!.merged, hours(l.agents!.minutesToMerge), l.agents!.usd, l.people!.merged, l.programsMerged])).toEqual([
      ['2026-12', { n: 8, of: 19 }, 11, 9, 11, 23.8, 6, 2],
      ['2026-11', { n: 5, of: 19 }, 5, 4, 7.5, 15.5, 4, 0],
      ['2026-10', { n: 4, of: 19 }, 4, 4, 3.25, 6, 3, 0],
    ])
  })

  test('by group; four people have no number', async () => {
    const { items } = await x.lines('group', QUARTER)
    expect(items.map((l) => [l.name, l.kind, l.used, l.agents?.merged ?? null, l.agents?.changed ?? null, l.agents?.usd ?? null, l.people?.merged ?? null])).toEqual([
      ['Shop team', 'named', { n: 3, of: 6 }, 8, { n: 2, of: 8 }, 14, 4],
      ['Data', 'named', { n: 3, of: 5 }, 5, { n: 2, of: 5 }, 16, 3],
      [null, 'small', null, null, null, null, null],
      ['Design', 'small', null, null, null, null, null],
    ])
  })

  test('by repository and by kind of work', async () => {
    const repositories = await x.lines('repository', QUARTER)
    expect(repositories.items.map((l) => [l.name, l.agents!.merged, l.people!.merged, l.programsMerged, l.used])).toEqual([['northwind/web', 13, 8, 0, null], ['northwind/api', 4, 5, 2, null]])
    const works = await x.lines('work', QUARTER)
    expect(works.items.map((l) => [l.key, l.agents!.merged, l.agents!.usd, l.people])).toEqual([['thread', 15, 45, null], ['automation', 2, 0.3, null]])
  })

  test('one group, one repository, one kind of work, and two together', async () => {
    const one = await x.report(`${QUARTER}&group=${g.shop}`)
    expect([one.group, one.agents!.merged, one.people!.merged, one.repositories, one.used.months]).toEqual([
      { id: g.shop, kind: 'named', name: 'Shop team', monthsLeftOut: 0 }, 8, 4, 2, [{ startsOn: '2026-10-01', n: 3, of: 6 }, { startsOn: '2026-11-01', n: 3, of: 6 }, { startsOn: '2026-12-01', n: 3, of: 6 }],
    ])
    expect((await x.report(`${QUARTER}&repository=${api.id}`)).agents).toMatchObject({ opened: 5, merged: 4, minutesToMerge: 10 * 60 })
    // automations worked in both repositories, so the people of both stand beside them
    const automations = await x.report(`${QUARTER}&work=automation`)
    expect([automations.agents!.merged, automations.people!.merged]).toEqual([2, 13])
    const both = await x.report(`${QUARTER}&group=${g.data}&repository=${web.id}`)
    expect([both.agents!.merged, both.agents!.takenBack, both.people!.merged]).toEqual([3, { n: 1, of: 3 }, 2])
    // somebody of Shop did nothing in `quiet`
    expect((await x.report(`${QUARTER}&repository=${quiet.id}`)).people!.merged).toBe(0)
  })

  test('one month alone', async () => {
    const r = await x.report('from=2026-11&to=2026-11')
    expect([r.agents!.merged, r.people!.merged, r.repositories, r.weeks.length, r.used.days.length]).toEqual([4, 4, 2, 6, 30])
    expect(r.used.days.filter((d) => d.n > 0).map((d) => [d.startsOn, d.n])).toEqual([['2026-11-02', 1], ['2026-11-03', 1], ['2026-11-04', 1], ['2026-11-16', 1], ['2026-11-17', 1], ['2026-11-20', 1]])
  })

  test('the file has the same numbers, and none of the group of four', async () => {
    const [head, ...rows] = await x.file('group', QUARTER)
    expect(head!.slice(0, 7)).toEqual(['group', 'kind', 'months_left_out', 'people_who_used_it', 'of_people', 'agents_opened', 'agents_merged'])
    const design = rows.find((r) => r[0] === 'Design')!
    expect([design.slice(0, 3), design.slice(3).join('')]).toEqual([['Design', 'small', '3'], ''])
    expect(rows.find((r) => r[0] === 'Shop team')!.slice(0, 8)).toEqual(['Shop team', 'named', '0', '3', '6', '10', '8', '2.75'])
  })
})

describe('worked out again', () => {
  test('gives the same numbers, whoever asks and how often', async () => {
    const before = [await x.report(QUARTER), await x.lines('group', QUARTER), await x.lines('month', QUARTER)]
    const same = async () => expect([await x.report(QUARTER), await x.lines('group', QUARTER), await x.lines('month', QUARTER)].map((r) => ({ ...r, countedAt: null }))).toEqual(before.map((r) => ({ ...r, countedAt: null })) as never)
    await x.count()
    await same()
    await x.w.t.admin`update benefit_orgs set asked_from = '2026-10-01', asked_at = ${new Date(NOW)} where org_id = ${x.A}`
    await Promise.all([x.count(), x.count(), x.count()])
    await same()
    // and from nothing
    for (const table of ['benefit_requests', 'benefit_repositories', 'benefit_days', 'benefit_threads', 'benefit_sums', 'benefit_people', 'benefit_orgs']) await x.w.t.admin.unsafe(`delete from ${table} where org_id = '${x.A}'`)
    await x.count()
    await same()
  })

  test('leaves the days of somebody who went to another group where they were', async () => {
    const lines = async () => ({ ...(await x.lines('group', QUARTER)), countedAt: null })
    const before = await lines()
    const move = (from: string, to: string) => x.w.t.admin`update org_group_members set group_id = ${to} where org_id = ${x.A} and user_id = ${shop[0]!.userId} and group_id = ${from}`
    await move(g.shop, g.data)
    await x.count()
    expect(await lines()).toEqual(before)
    await move(g.data, g.shop)
    await x.count()
    expect(await lines()).toEqual(before)
  })

  test('a run that was missed for three days makes up for them', async () => {
    const day = async (from: number, to: number, isDaily: boolean) => {
      for (let i = from; i <= to; i++) {
        x.w.clock.now = NOW + i * DAY
        if (isDaily || i === to) await x.count()
      }
    }
    const merge = () => {
      x.pull(web, { number: 40, thread: 's0a00000', opened: '2026-12-30T10:00:00Z', merged: '2026-12-31T10:00:00Z' })
      web.host.change(25, { state: 'merged', mergedAt: '2027-01-01T08:00:00.000Z', mergeCommit: 'b'.repeat(40) })
      web.host.change(8, { state: 'closed', closedAt: '2027-01-01T09:00:00.000Z' })
      // taken back three days later, on a day without a count
      x.pull(web, { number: 41, by: 'ada', opened: '2027-01-01T10:00:00Z', merged: '2027-01-01T11:00:00Z', body: 'Reverts #40' })
    }
    merge()
    await x.use(shop[0]!, '2026-12-30', 1, { thread: 's0a00000', work: 'thread' })
    await day(1, 4, false)
    const missed = [await x.report('from=2026-12&to=2027-01'), await x.lines('month', 'from=2026-12&to=2027-01')]
    expect(missed[0]).toMatchObject({ countedUntil: '2027-01-02', agents: { merged: 10, opened: 12 } })
    for (const table of ['benefit_requests', 'benefit_repositories', 'benefit_days', 'benefit_sums', 'benefit_people', 'benefit_orgs']) await x.w.t.admin.unsafe(`delete from ${table} where org_id = '${x.A}'`)
    x.w.clock.now = NOW
    // as it was on the 30th: nothing of what comes later is there yet
    const later = [40, 41].map((n) => [n, web.host.requests.get(n)!] as const)
    for (const [n] of later) web.host.requests.delete(n)
    web.host.change(25, { state: 'open', mergedAt: null })
    web.host.change(8, { state: 'open', closedAt: null })
    await x.count()
    for (const [n, r] of later) web.host.requests.set(n, r)
    merge()
    await day(1, 4, true)
    const daily = [await x.report('from=2026-12&to=2027-01'), await x.lines('month', 'from=2026-12&to=2027-01')]
    expect(daily).toEqual(missed as never)
  })

  test('what a workspace without a connection tells late is counted on its day, up to 35 days back', async () => {
    const november = async () => (await x.report('from=2026-11&to=2026-11')).used.days.flatMap((d) => (d.n > 0 ? [`${d.startsOn} ${d.n}`] : []))
    const december = async () => (await x.report('from=2026-12&to=2026-12')).used.days.find((d) => d.startsOn === '2026-12-13')!.n
    const before = await november()
    expect([before.length, await december()]).toEqual([6, 0])
    // the last count was up to 2 January
    await x.use(shop[3]!, '2026-12-13', 1, { thread: 's0b00000', work: 'thread' })
    await x.use(shop[3]!, '2026-11-13', 1, { thread: 's0b00000', work: 'thread' })
    x.w.clock.now = NOW + 5 * DAY
    await x.count()
    expect([await november(), await december()]).toEqual([before, 1])
    // what is older is worked out again only when somebody asks for it
    await x.w.t.admin`update benefit_orgs set asked_from = '2026-11-01', asked_at = ${new Date(x.w.clock.now)} where org_id = ${x.A}`
    await x.count()
    expect(await november()).toContain('2026-11-13 1')
  })

  test('somebody who asks for an earlier month while a count is on its way gets it with the next one', async () => {
    const asked = async () => (await x.w.t.admin<{ from: string | null }[]>`select asked_from::text as from from benefit_orgs where org_id = ${x.A}`)[0]!.from
    expect(await asked()).toBeNull()
    await x.w.t.db.withOrg(x.A, (tx) => {
      const slow = new Proxy(tx, {
        get(of, key) {
          const own = Reflect.get(of, key) as unknown
          if (key !== 'named') return typeof own === 'function' ? own.bind(of) : own
          return (name: string) => async (words: TemplateStringsArray, ...values: unknown[]) => {
            if (name === 'benefit.counted') await x.w.t.db.withOrg(x.A, (other) => askCount(other, '2026-10-01', new Date(x.w.clock.now)), { name: 'test.ask' })
            return (of.named(name) as (words: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>)(words, ...values)
          }
        },
      })
      return countAll(slow, new Date(x.w.clock.now), [])
    }, { name: 'test.count' })
    expect(await asked()).toBe('2026-10-01')
    // a later month of somebody else takes nothing from it
    await x.w.t.db.withOrg(x.A, (tx) => askCount(tx, '2026-12-01', new Date(x.w.clock.now)), { name: 'test.ask' })
    expect(await asked()).toBe('2026-10-01')
    await x.count()
    expect(await asked()).toBeNull()
  })
})
