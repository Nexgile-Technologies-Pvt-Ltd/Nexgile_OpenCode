/**
 * An agent gets worse, somebody is told, the mistake is found, judged, repaired and released, and is found again when it comes back (END-2, #2212): two weeks, with both real programs. The story and
 * its clock are in `two-weeks.ts`. Each test goes on where the one before it ended.
 *
 * It takes about twenty minutes, so `.github/workflows/agent-two-weeks.yml` runs it each night. By hand: `TWO_WEEKS=1 bun run test:platform studio/runtimes/__tests__/two-weeks` with
 * TEST_DATABASE_URL. It needs `openssl`, for the certificate of the proxy.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { call } from '../../../../../agent-runtime/src/__tests__/callers.ts'
import { until } from '../../../../../agent-runtime/src/__tests__/test-runs.ts'
import { hasOpenssl } from '../../../../../../packages/agent-runtime/src/testing/company-network.ts'
import * as world from './real-world.ts'
import { DAY, MINUTE } from './real-world.ts'
import * as story from './two-weeks.ts'
import { closePages, openPages, stepsOfWalk, walk } from './two-weeks-pages.ts'
import { ask, AWAY, HASTY, inStudio, install, letters, LETTERS, mails, momentIn, NAMES, night, s, starts, takeAlerts, to } from './two-weeks.ts'

setDefaultTimeout(900_000)
const HOUR = 60 * MINUTE

const AGENTS = Object.entries(NAMES)

/** The findings of the shop in Studio, by their names, those that are done with as well. */
async function findings(): Promise<Record<string, Record<string, any>>> {
  const { status, body } = await world.w.call(world.c.members.A.viewer, 'GET', `/api/v1/orgs/${world.c.orgA.id}/studio/findings?state=new,back,seen,working,repaired,dismissed`)
  expect(status).toBe(200)
  return Object.fromEntries(body.findings.map((one: Record<string, any>) => [one.name, one]))
}
const look = (id: string) => inStudio('GET', `/improve/findings/${id}`)
/** What the emails since then are about, each with everybody who got it. */
function told(from: number): Record<string, string[]> {
  const all: Record<string, string[]> = {}
  for (const { to, subject } of mails().slice(from)) (all[subject.replace('[Finanzbuchhaltung Nordstern] ', '')] ??= []).push(to)
  return Object.fromEntries(Object.entries(all).filter(([subject]) => !subject.startsWith('Finanzbuchhaltung')).map(([subject, those]) => [subject, those.sort()]))
}
const BOTH = ['olga@nordstern.test', 'otto@nordstern.test']
const critical = (agent: string) => `The judge "Takes the amount of the right page" found something critical in the work of the agent "${agent}" of "refund"`
const hours = (ms: number) => `${(ms / HOUR).toFixed(1)} hours`
const daysOf = async (agent: string, days: number): Promise<Array<Record<string, any>>> => (await ask(s.olga, 'GET', `/quality/days?package=refund&agent=${agent}&days=${days}`)).days

describe.skipIf(!hasOpenssl || !process.env.TWO_WEEKS)('two weeks of an agent that gets worse', () => {
  beforeAll(story.openTwoWeeks, 180_000)
  afterAll(async () => {
    await closePages()
    await world.closeRealWorld()
  }, 60_000)

  test('days 1 to 7: both agents do well, two nights go wrong, the line to Studio is cut for three days, and the clocks change', async () => {
    s.releases['2.0.0'] = await world.release('2.0.0')
    await install(s.releases['2.0.0'].digest)
    s.branches = await story.goThroughTest()
    await story.lookByItself(Object.keys(NAMES))
    for (const day of [1, 2]) {
      await letters(day, 0)
      expect((await night(day)).series).toMatchObject({ state: 'done', times: 2, tries: [{ number: 1 }] })
    }
    // the finance system is away for one try: the second one does it, and nobody is told
    await letters(3, 0)
    const third = await night(3, { away: 1 })
    expect([third.series.state, third.series.tries.map(({ state }: Record<string, any>) => state)]).toEqual(['done', ['failed', 'done']])
    expect(told(0)).toEqual({})

    await letters(4, 0)
    await world.closeStudio()
    await night(4, { studio: false })
    await letters(5, 0)
    // now it is away the whole night. The operators get one message at seven, and Olga takes it
    const fifth = await night(5, { studio: false, away: 3, atSeven: async () => void (await takeAlerts('night-is-over', 1)) })
    expect([fifth.series.state, fifth.series.tries.map(({ state }: Record<string, any>) => state)]).toEqual(['over', ['failed', 'failed', 'failed']])
    await letters(6, 0)
    world.openStudio()
    await night(6)
    await letters(7, 0)
    await night(7)
    const after = told(0)
    expect(Object.values(after)).toEqual([BOTH])
    expect(Object.keys(after)[0]).toMatch(/^"Close the day" of \d{4}-\d\d-\d\d at 02:00 \(Europe\/Berlin\) did not go well, 3 times$/)

    // each night begins once, at two o'clock on the wall, also in the one in which the clocks change
    expect((await starts()).map(({ plannedAt, outcome }) => [Date.parse(plannedAt), outcome])).toEqual([8, 7, 6, 5, 4, 3, 2].map((day) => [momentIn(day, '02:00'), 'started']))
    for (const [agent] of AGENTS) {
      expect((await daysOf(agent, 7)).map(({ average, runs, judged, critical, waits, problem }) => [average, runs, judged, critical, waits, problem])).toEqual(Array(7).fill([5, LETTERS, LETTERS, 0, 0, null]))
    }
    // of the two bad nights Studio knows as well, and that no text of an agent repairs them
    const found = await findings()
    expect(Object.keys(found)).toEqual([AWAY])
    expect(found[AWAY]).toMatchObject({ agent: null, cause: 'system', state: 'new', cases: 4, change: null })
  })

  test('day 8: the form changes, and by the next morning the operators and Studio know of it, with a repair that is tried', async () => {
    s.planted = world.w.clock.now
    const from = mails().length
    await letters(8, 1)
    await night(8, { atSeven: async () => {
      expect(told(from)).toEqual(Object.fromEntries(AGENTS.map(([agent]) => [critical(agent), BOTH])))
      for (const { text } of mails().slice(from)) {
        // it goes out with the first ones, while the judge still reads the others
        expect(Number(/^Findings: (\d+)$/m.exec(text)?.[1])).toBeWithin(1, LETTERS + 1)
        expect(text).toContain('This message holds no text of a case.')
        for (const one of ['blue form', ...s.customers]) expect(text).not.toContain(one)
      }
    } })
    const { entries } = await ask(s.olga, 'GET', '/told-alerts?alert=bad-work&state=now')
    expect(entries.map(({ found }: Record<string, any>) => found.findings)).toEqual([LETTERS, LETTERS])
    const toMessage = Math.max(...entries.map(({ openedAt }: Record<string, any>) => Date.parse(openedAt) - s.planted))
    const found = await findings()
    let toFinding = 0
    for (const [agent, name] of AGENTS) {
      expect(found[name]).toMatchObject({ agent, area: 'finance', kind: 'outdated', cause: 'instructions', severity: 'critical', state: 'working', cases: LETTERS, change: { state: 'done', verdict: 'better', decision: null, branch: null } })
      const { events, releases } = await look(found[name]!.id)
      expect(events.map(({ what }: Record<string, any>) => what)).toEqual(['proposal', 'severity', 'opened'])
      expect(releases).toMatchObject([{ release: '2.0.0', cases: LETTERS }])
      toFinding = Math.max(toFinding, Date.parse(events.at(-1).at) - s.planted)
      expect((await daysOf(agent, 1))[0]).toMatchObject({ average: 1, judged: LETTERS, critical: LETTERS })
    }
    console.log(`played time from the mistake to the message ${hours(toMessage)}, to the finding ${hours(toFinding)}`)
    expect(toMessage).toBeLessThan(DAY)
    expect(toFinding).toBeLessThan(DAY)
  })

  test('day 9, in the morning: one operator is on leave, two people reach for the same finding, and a repair in a hurry makes another test worse', async () => {
    // nobody takes it, so every four hours everybody with the role hears of it once more. Olga is away: Otto takes it, and it is said no more
    const still = () => Object.fromEntries(Object.entries(told(0)).filter(([subject]) => subject.startsWith('Still: ')))
    const each = (all: Record<string, string[]>) => AGENTS.every(([agent]) => {
      const heard = all[`Still: ${critical(agent)}`] ?? []
      const [olga, otto] = BOTH.map((who) => heard.filter((one) => one === who).length)
      return olga! >= 1 && olga === otto
    })
    await to(9, '11:15')
    await until('it is said again', () => each(still()), 40_000)
    await takeAlerts('bad-work', 2, s.otto)
    const said = still()
    expect(Object.keys(said)).toHaveLength(AGENTS.length)
    await to(9, '16:00')
    await story.heard()
    expect(still()).toEqual(said)

    await story.signInAgain()
    const { editor, admin, viewer } = world.c.members.A
    const { id, version } = (await findings())[NAMES.helper]!
    const until_ = new Date(world.w.clock.now + 2 * DAY).toISOString().slice(0, 10)
    const both = await Promise.all([editor, admin].map((who) => world.r.call(who, 'POST', world.project, `/improve/findings/${id}/give`, { to: who.userId, until: until_, note: 'I look after it.', version })))
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    const { finding, events } = await look(id)
    expect(finding.givenTo.id).toBe([editor, admin][both.findIndex(({ status }) => status === 200)]!.userId)
    expect(events.filter(({ what }: Record<string, any>) => what === 'given')).toHaveLength(1)

    await story.heard()
    // what Eddie writes himself is tried like every other change, and the tests say what it breaks
    const own = { findingId: id, version: await story.promotions().newest(world.project), usd: '5', own: [{ do: 'say', agent: 'helper', text: HASTY }] }
    expect((await world.r.call(viewer, 'POST', world.project, '/improve/changes', own)).status).toBe(403)
    const { id: change } = await inStudio('POST', '/improve/changes', own)
    await world.untilShown('his change is tried', async () => (await inStudio('GET', `/improve/changes/${change}`)).change.state === 'done', 5 * MINUTE)
    const tried = await inStudio('GET', `/improve/changes/${change}`)
    expect(tried.change).toMatchObject({ isOwn: true, isByItself: false, verdict: 'worse', decision: null })
    await inStudio('POST', `/improve/changes/${change}/refuse`, { why: 'It breaks the red form.' })
    expect((await inStudio('GET', `/improve/changes/${change}`)).change.decision).toBe('refused')
  })

  test('day 9: 200 runs are judged, 60 of them become tests, and the repair goes on a branch through the area for tests to the real work', async () => {
    const { main, test } = s.branches
    const { admin, owner } = world.c.members.A
    const judged = await story.round('The week with the new form', 9, 200)
    expect(judged).toMatchObject({ state: 'done', found: 208, runs: 200, judged: 200, waits: 0, noResult: 0 })
    // 26 letters had the blue form; the round takes 200 of the 208, whichever they are
    expect(judged.low).toBeWithin(18, 27)
    expect(judged.critical).toBe(judged.low)
    const from = world.arrived.length
    await story.caseSet('The new form', judged.id, 60)
    expect((await inStudio('GET', '/tests')).sets).toMatchObject([{ title: 'The new form', runs: { from: { tests: 60 }, counts: { toLookAt: 60 } } }])
    expect(world.arrived.length).toBeGreaterThan(from)
    await story.takeCases('The new form')
    expect((await inStudio('GET', '/tests')).sets).toMatchObject([{ cases: { ready: 60, open: 0 } }])

    // both repairs go into one new branch, and nothing of the real work changes with it
    const p = story.promotions()
    const before = await p.newest(main)
    const found = await findings()
    let branch = ''
    for (const [, name] of AGENTS) {
      const { changes } = await inStudio('GET', '/improve')
      const change = changes.find((one: Record<string, any>) => one.group.name === name && one.verdict === 'better')
      const into = branch === '' ? { name: 'blue-form' } : { branchId: branch, version: await p.newest(branch) }
      const taken = await inStudio('POST', `/improve/changes/${change.id}/take`, { newestVersion: await p.newest(main), into })
      branch ||= taken.branch.id
      expect((await look(found[name]!.id)).finding).toMatchObject({ state: 'working', repairedIn: null, change: { decision: 'taken', branch: { id: branch, name: 'blue-form' } } })
    }
    expect(await p.newest(main)).toBe(before)
    await world.r.number(branch, '2.1.0', world.c.members.A.editor)
    await story.bringIn(branch, test, admin)

    // to the real work it goes with green tests, a judge that is content, and a second person
    expect((await p.look(test, main)).needs.step).toMatchObject({ tests: { ok: false }, judge: { ok: false } })
    const report = await story.runTests(test)
    expect(report).toMatchObject({ result: 'passed', notPassed: [], counts: { cases: 63, rows: 60 } })
    expect((await p.look(test, main)).needs.step).toMatchObject({ tests: { ok: true }, judge: { ok: true } })
    await story.bringIn(test, main, owner)
    s.repairedIn = await p.newest(main)
    expect(s.repairedIn).toBeGreaterThan(before)
    for (const [, name] of AGENTS) {
      const { finding, events } = await look(found[name]!.id)
      expect(finding).toMatchObject({ state: 'repaired', repairedIn: s.repairedIn })
      expect(events.map(({ what }: Record<string, any>) => what)).toContain('arrived')
    }
  })

  test('day 9, in the afternoon: the release is signed and installed, and the mistake is gone', async () => {
    // until then the old release goes on with the mistake, which is no surprise
    await letters(9, 1)
    expect(await story.runTests(s.branches.main)).toMatchObject({ result: 'passed' })
    const released = await story.releaseOf('It knows the blue form.')
    s.releases['2.1.0'] = released
    await install(released.digest, 'It knows the blue form')
    const toRelease = Date.parse(released.published!.at) - s.planted
    console.log(`played time from the mistake to the released repair ${hours(toRelease)}`)
    expect(toRelease).toBeLessThan(2 * DAY)
    await letters(9, 1)
    await night(9)
    const found = await findings()
    for (const [agent, name] of AGENTS) {
      expect((await daysOf(agent, 1))[0]).toMatchObject({ average: 3, judged: 2 * LETTERS, critical: LETTERS, versions: [{ version: '2.0.0', average: 1, judged: LETTERS }, { version: '2.1.0', average: 5, judged: LETTERS }] })
      expect(found[name]).toMatchObject({ state: 'repaired', repairedIn: s.repairedIn, cases: 2 * LETTERS })
    }
  })

  test('days 10 and 11: it stays quiet, and each number that two pages show is the same on both', async () => {
    for (const day of [10, 11]) {
      const from = mails().length
      await letters(day, 1)
      await night(day)
      for (const [agent] of AGENTS) expect((await daysOf(agent, 1))[0]).toMatchObject({ average: 5, judged: LETTERS, critical: 0 })
      // after 36 hours without a critical run both operators hear that it is over, once. The score of a week forgets the bad days later; nobody hears of another mistake
      const heard = Object.fromEntries(Object.entries(told(from)).filter(([subject]) => !subject.includes('The score of the agent')))
      expect(heard).toEqual(day === 11 ? Object.fromEntries(AGENTS.map(([agent]) => [`Over: ${critical(agent)}`, BOTH])) : {})
    }
    for (const [, name] of AGENTS) expect((await findings())[name]).toMatchObject({ state: 'repaired', cases: 2 * LETTERS })
    await numbersAgree()
  })

  test('the steps as an operator, a builder and a head of a unit see them: each page shows what happened, on a computer and on a phone', async () => {
    await openPages()
    expect(await walk(await stepsOfWalk('Repaired', '2.1.0'))).toEqual([])
  })

  test('day 12: the release is taken back, the old one goes on with the mistake, and Studio says so', async () => {
    const { owner, admin } = world.c.members.A
    const back = await world.r.call(await world.r.fresh(owner), 'POST', world.project, `/releases/${s.releases['2.1.0']!.id}/take-back`, { words: 'It answers one customer twice.' })
    expect([back.status, back.body.state]).toEqual([200, 'taken_back'])
    const here = async () => (await ask(s.olga, 'GET', '/releases')).releases as Array<Record<string, any>>
    await until('the Runtime lays it aside', async () => (await here()).find(({ version }) => version === '2.1.0')!.state === 'retired', 40_000)
    // no new work begins with it. Olga goes back to the one before it, and says why
    const refused = await call(s.there.program, s.olga, 'POST', '/api/v1/areas/finance/workflows/letter/runs', { input: { number: 'L-0', letter: 'It is the red form.' } })
    expect(refused.status).toBeWithin(400, 500)
    const old = (await here()).find(({ version }) => version === '2.0.0')!
    await ask(s.olga, 'POST', `/releases/${old.id}/activate`, { reason: 'The new one was taken back' })
    await letters(12, 1)
    await night(12)
    for (const [, name] of AGENTS) {
      const { finding, events } = await look((await findings())[name]!.id)
      expect(finding).toMatchObject({ state: 'back', cases: 3 * LETTERS, repairedIn: null })
      expect(events.find(({ what }: Record<string, any>) => what === 'back')).toMatchObject({ back: 'taken_back', release: '2.0.0' })
    }

    // the next morning there is a new release of the same repair, and Eddie says that it has it
    const { main } = s.branches
    await world.r.number(main, '2.1.1', owner)
    s.repairedIn = await story.promotions().newest(main)
    expect(await story.runTests(main)).toMatchObject({ result: 'passed' })
    s.releases['2.1.1'] = await story.releaseOf('The same, and each customer gets one answer.')
    await install(s.releases['2.1.1'].digest, 'It knows the blue form')
    for (const [, name] of AGENTS) {
      const { id, version } = (await findings())[name]!
      await inStudio('POST', `/improve/findings/${id}/state`, { state: 'repaired', repairedIn: s.repairedIn, version }, admin)
    }
    await letters(13, 1)
    await night(13)
    for (const [, name] of AGENTS) expect((await findings())[name]).toMatchObject({ state: 'repaired', repairedIn: s.repairedIn, cases: 3 * LETTERS })
  })

  test('day 14: with a green form the same mistake is there again, and the same findings open again with their history', async () => {
    const from = mails().length
    const was = await findings()
    const began = world.w.clock.now
    await letters(14, 2)
    // what the old release did on day 12 is over in the afternoon, when it was gone for some minutes, so what comes now is told as something new
    await to(14, '13:00')
    const isOver = () => AGENTS.every(([agent]) => told(from)[`Over: ${critical(agent)}`] !== undefined)
    for (let n = 0; n < 18 && !isOver(); n++) {
      await world.pass(10 * MINUTE)
      await Bun.sleep(3_000)
    }
    expect(isOver()).toBe(true)
    await night(14)
    const now = await findings()
    expect(Object.keys(now).sort()).toEqual([AWAY, ...Object.values(NAMES)].sort())
    for (const [agent, name] of AGENTS) {
      expect(now[name]).toMatchObject({ id: was[name]!.id, state: 'back', severity: 'critical', cases: 4 * LETTERS, repairedIn: null })
      const { events, releases } = await look(now[name]!.id)
      const history = events.map(({ what }: Record<string, any>) => what) as string[]
      for (const what of ['opened', 'proposal', 'taken', 'arrived', 'state']) expect(history).toContain(what)
      const again = events.find(({ what }: Record<string, any>) => what === 'back')
      expect(again).toMatchObject({ back: 'release', release: '2.1.1', cases: 4 * LETTERS })
      expect(Date.parse(again.at) - began).toBeLessThan(DAY)
      expect(releases.map(({ release }: Record<string, any>) => release)).toEqual(['2.1.1', '2.0.0'])
      expect(told(from)[critical(agent)]).toEqual(BOTH)
    }
    await numbersAgree()
  })

  test('and the pages say that it is back', async () => {
    expect(await walk(await stepsOfWalk('Back again', '2.1.1'))).toEqual([])
  })

  test('nobody was told the same twice, and no email holds a word of a letter', () => {
    const all = mails().map(({ to, subject, text }) => `${to}\n${subject}\n${text}`)
    expect(all.length - new Set(all).size).toBe(0)
    for (const one of s.customers) expect(all.filter((mail) => mail.includes(one))).toEqual([])
  })

  test('each one sees and does what the role may, and another organisation and another area find nothing', async () => {
    const { A, B } = world.c.members
    const { id, change } = (await findings())[NAMES.helper]!
    const watch = { runtimeId: s.runtimeId, area: 'finance', agent: 'helper', isOn: false, every: 'day', afterLow: null, monthUsd: '20', proposeFrom: 'high', timeZone: 'UTC', version: 1 }
    const reads = [`/improve/findings/${id}`, `/improve/changes/${change.id}`, '/improve', '/improve/watches', '/tests', '/releases', '/branches']
    const writes: Array<[string, string, object]> = [
      ['POST', `/improve/findings/${id}/state`, { state: 'seen', version: 1 }], ['POST', `/improve/findings/${id}/give`, { to: null, version: 1 }], ['PUT', '/improve/watches', watch],
      ['POST', `/improve/changes/${change.id}/take`, { newestVersion: 1 }], ['POST', `/improve/changes/${change.id}/refuse`, { why: 'No.' }], ['POST', `/releases/${s.releases['2.1.1']!.id}/take-back`, { words: 'No.' }],
    ]
    const [viewer, grace] = [await world.r.fresh(A.viewer), await world.r.fresh(B.owner)]
    const statusOf = async (who: typeof viewer, method: string, rest: string, body?: object) => [method, rest, (await world.r.call(who, method, world.project, rest, body)).status]
    for (const rest of reads) {
      expect(await statusOf(viewer, 'GET', rest)).toEqual(['GET', rest, 200])
      expect(await statusOf(grace, 'GET', rest)).toEqual(['GET', rest, 404])
    }
    for (const [method, rest, body] of writes) {
      expect(await statusOf(viewer, method, rest, body)).toEqual([method, rest, 403])
      expect(await statusOf(grace, method, rest, body)).toEqual([method, rest, 404])
    }
    const { body } = await world.w.call(grace, 'GET', `/api/v1/orgs/${world.c.orgB.id}/studio/findings`)
    expect(body).toMatchObject({ findings: [], total: 0 })

    const { rounds: [round] } = await ask(s.olga, 'GET', '/quality/rounds')
    const [aRound, aRun] = [`/quality/rounds/${round.id}`, `/runs/${s.runs.get(8)![0]}`]
    const inside = async (who: typeof s.olga, area: string, rest: string) => [rest, (await call(s.there.program, who, 'GET', `/api/v1/areas/${area}${rest}`)).status]
    for (const rest of ['/runs/numbers', '/quality', '/quality/rounds', '/told-alerts', '/case-sets', aRound, aRun]) {
      expect(await inside(s.olga, 'finance', rest)).toEqual([rest, 200])
      expect(await inside(s.stranger, 'finance', rest)).toEqual([rest, 404])
    }
    // the numbers of the other area, asked where the stranger may ask
    for (const rest of [aRound, aRun]) expect(await inside(s.stranger, 'sandbox', rest)).toEqual([rest, 404])
  })

  test('nothing of a customer or of a person of the company is in Studio, neither on the line nor in its database', async () => {
    const names = [...s.customers, 'Personenname']
    expect(names.length).toBeGreaterThan(1000)
    expect(world.arrived.length).toBeGreaterThan(100)
    for (const { path, text } of world.arrived) expect([path, names.filter((one) => text.includes(one))]).toEqual([path, []])
    const { admin } = world.w.t
    const tables = await admin<Array<{ name: string }>>`select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname not in ('pg_catalog', 'information_schema')`
    expect(tables.length).toBeGreaterThan(300)
    const found: string[] = []
    for (const { name } of tables) {
      const rows = await admin.unsafe(`select 1 from ${name} t where t::text like any ($1::text[]) limit 1`, [names.map((one) => `%${one.replaceAll('%', '')}%`)])
      if (rows.length > 0) found.push(name)
    }
    expect(found).toEqual([])
    // the log of the Runtime has the ids of its own people, and nothing of a customer
    const log = JSON.stringify(s.there.log)
    expect([...s.customers].filter((one) => log.includes(one))).toEqual([])
  })
})

/** At least thirty numbers that stand on two pages, and none of them differs. */
async function numbersAgree(): Promise<void> {
  const twice = await story.shownTwice()
  expect(twice.length).toBeGreaterThan(30)
  expect(twice.filter(([, one, other]) => !Bun.deepEquals(one, other))).toEqual([])
  console.log(`${twice.length} numbers stand on two pages, and none of them differs`)
}
