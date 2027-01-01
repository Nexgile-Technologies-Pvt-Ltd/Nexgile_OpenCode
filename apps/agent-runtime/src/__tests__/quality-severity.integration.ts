/**
 * How bad a finding is, in the running program (EVA-2, #2187), over HTTP: what stands first in the lists, what a release did that the one before it did not, which judges are proposed, and
 * who is told when. How a result gets its severity, and a whole month of alerts, are tested in packages/agent-runtime.
 */
import { afterAll, afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { call, type TestCaller } from './callers.ts'
import { answered, letterFiles, lettersIn, MovedClock, morningAfter, peopleOf, type People, POLITE, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new QualityWorld()
let t: TestInstallation
let program: Program
let clock: MovedClock
let people: People
const usual = { says: world.says, writes: world.writes }

/** The judge of the package says it: 1 is critical, 2 is high, and 3 is medium. */
const POLITE_FILE = new TextDecoder().decode(letterFiles().get('judges/polite.yaml')!)
const saysSeverity = (told?: string, severity = '{ critical: 1, high: 2, medium: 3 }') => letterFiles(told, { 'judges/polite.yaml': `${POLITE_FILE}severity: ${severity}\n` })
async function begin(quality: object | null, files = saysSeverity(), features?: string[]): Promise<void> {
  clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())
  t = await createInstallation(world.settings(quality, features))
  program = await t.start({ clock, qualityTimes: { everyMs: 25 } })
  people = await peopleOf(program)
  await lettersIn(program, files)
}
/** The number in the letter is the mark that the judge gives. */
beforeEach(() => {
  world.writes = (_, letter) => `Letter ${letter}.`
  world.says = (text) => ({ level: Number(/Letter (\d)/.exec(text)?.[1] ?? 5), reason: 'So it is' })
})
afterEach(async () => {
  Object.assign(world, usual)
  await t?.drop()
})
afterAll(() => world.stop())

const get = async (path: string, caller: TestCaller = people.olga, status = 200) => {
  const answer = await call(program, caller, 'GET', `/api/v1/areas/finance${path}`)
  expect({ path, status: answer.status, error: answer.body?.error }).toMatchObject({ path, status })
  return answer.body
}
const agent = async () => (await get('/quality')).agents[0]
const days = async () => await get('/quality/days?package=letters&agent=writer')
const sampled = async (day: string) => ((await t.owner`select count(*)::int as n from quality_agents where chosen_until >= ${day}::text::date and not exists (select 1 from quality_runs where state = 'waits')`) as [{ n: number }])[0].n === 1
async function nextMorning(): Promise<void> {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(clock.now())
  clock.goTo(morningAfter(clock.now()))
  await until(`the judges of ${day}`, () => sampled(day))
}
const nine = (): void => clock.goTo(new Date(clock.now().getTime() + 9 * 3_600_000))
interface Listed { runs: Array<{ run: string; day: string; severity: string | null; score: number }>; next: string | null }

describe('the runs that a judge found bad', () => {
  test('stand with the worst first when asked for, page by page, and with the newest day first else', async () => {
    await begin({ letters: POLITE })
    await answered(program, people.olga, ['1', '2', '3', '5'])
    await nextMorning()
    nine()
    await answered(program, people.olga, ['3', '1', '2', '4'])
    await nextMorning()
    const all = async (query: string, caller?: TestCaller) => {
      const [found, pages] = [[] as Listed['runs'], [] as number[]]
      for (let next: string | null = ''; next !== null;) {
        const page: Listed = await get(`/quality/runs?limit=2${query}${next ? `&before=${encodeURIComponent(next)}` : ''}`, caller)
        pages.push(page.runs.length)
        found.push(...page.runs)
        next = page.next
      }
      return { found, pages, seen: found.map(({ day, severity }) => `${day.slice(-2)} ${severity}`) }
    }
    const worst = await all('&low=true&order=worst')
    expect(worst.seen).toEqual(['02 critical', '01 critical', '02 high', '01 high', '02 medium', '01 medium'])
    expect(worst.pages).toEqual([2, 2, 2])
    const every = await all('&order=worst')
    expect(every.seen).toEqual([...worst.seen, '02 null', '01 null'])
    expect(new Set(every.found.map(({ run }) => run)).size).toBe(8)
    // as before, with cursors as before
    const newest = await all('&low=true')
    expect(newest.seen.map((one) => one.slice(0, 2))).toEqual(['02', '02', '02', '01', '01', '01'])
    const { next } = await get('/quality/runs?limit=1&low=true')
    expect(next).toMatch(/^2027-02-02~[^~]+~writer$/)
    // the severity is a number like the score: whoever may not read the words sees it all the same
    expect((await all('&low=true&order=worst', people.ada)).seen).toEqual(worst.seen)
    for (const wrong of ['order=bad', 'before=2027-02-02~a~b~awful', 'before=2027-02-02~a~b~high~c']) await get(`/quality/runs?${wrong}`, people.olga, 400)

    // on the page of the run, of the agent and of all agents
    const [first] = worst.found
    expect((await get(`/runs/${first!.run}/quality`)).judged).toMatchObject([{ severity: 'critical', judges: [{ result: 1, severity: 'critical' }] }])
    expect(await agent()).toMatchObject({ critical: 2, judged: 8 })
    const { days: both, judges, versions } = await days()
    expect(both.map(({ critical }: { critical: number }) => critical)).toEqual([1, 1])
    expect(judges).toMatchObject([{ id: 'judge:polite', critical: 2, low: 6, judged: 8 }])
    expect(versions).toMatchObject([{ critical: 2, judged: 8, runs: 8, found: [{ id: 'judge:polite', title: 'Speaks with respect', critical: 2, isNew: false }] }])
  })

  test('are as bad as the worse one of the setting and the package says, and nobody loses the word for an old day', async () => {
    await begin({ letters: { ...POLITE, judges: [{ judge: 'polite', severity: { critical: 2, medium: 3 } }] } })
    await answered(program, people.olga, ['1', '2', '3', '4'])
    await nextMorning()
    expect((await get('/quality/runs?order=worst')).runs.map(({ score, severity }: Listed['runs'][number]) => [score, severity])).toEqual([[expect.any(Number), 'critical'], [expect.any(Number), 'critical'], [3, 'medium'], [4, null]])
    expect((await agent()).setting.judges).toEqual([{ id: 'judge:polite', title: 'Speaks with respect', values: null, program: null, severity: { critical: 2, medium: 3 }, ofPackage: { critical: 1, high: 2, medium: 3 }, scale: { least: 1, most: 5, goodFrom: 4 } }])
    // a setting without it goes on with the word of the package, from now on
    const { status } = await call(program, people.ada, 'PUT', '/api/v1/areas/finance/settings/quality.letters', { value: POLITE, replaces: null, reason: 'As the package says' })
    expect(status).toBe(200)
    nine()
    await answered(program, people.olga, ['2'])
    await nextMorning()
    expect((await get('/quality/runs?order=worst')).runs.map(({ day, severity }: Listed['runs'][number]) => `${day.slice(-2)} ${severity}`)).toEqual(['01 critical', '01 critical', '02 high', '01 medium', '01 null'])
  })

  test('have no severity where nobody says it, and count as nothing critical', async () => {
    await begin({ letters: POLITE }, letterFiles())
    await answered(program, people.olga, ['1', '5'])
    await nextMorning()
    expect((await get('/quality/runs?low=true&order=worst')).runs).toMatchObject([{ score: 1, isLow: true, severity: null, judges: [{ severity: null }] }])
    expect(await agent()).toMatchObject({ critical: 0, setting: { judges: [{ severity: null, ofPackage: null }] } })
    expect((await days()).versions).toMatchObject([{ critical: 0, found: [], average: 3 }])
  })
})

test('a new release that does something critical is told before its average, and only what the one before it did not do is new', async () => {
  await begin({ letters: { ...POLITE, judges: [{ judge: 'polite' }, { judge: 'short', severity: { critical: 0 } }] } })
  await answered(program, people.olga, ['1', '5'])
  await nextMorning()
  nine()
  await lettersIn(program, saysSeverity('Be friendly. Write long letters.'))
  world.writes = (_, letter) => `Letter ${letter}.${letter === '5' ? ' It is long.'.repeat(40) : ''}`
  await answered(program, people.olga, ['5', '5', '5', '1'])
  await nextMorning()
  const { versions } = await days()
  expect(versions).toMatchObject([
    { critical: 4, judged: 4, found: [{ id: 'judge:short', critical: 3, isNew: true }, { id: 'judge:polite', critical: 1, isNew: false }] },
    { critical: 1, judged: 2, found: [{ id: 'judge:polite', critical: 1, isNew: false }] },
  ])
  // the days before the first release of these are not looked at, and nothing is new there
  expect((await get('/quality/days?package=letters&agent=writer&days=1')).versions).toMatchObject([{ found: [{ isNew: false }, { isNew: false }] }])
})

describe('whoever chooses the judges', () => {
  const PUT = (value: object, name = 'letters', replaces: number | null = null) => call(program, people.ada, 'PUT', `/api/v1/areas/finance/settings/quality.${name}`, { value, replaces, reason: 'We want to know' })

  test('sees which ones fit this agent and why, which ones see nothing, and from what on a finding is how bad', async () => {
    await begin(null)
    const [{ judges, others }] = (await get('/quality/choices', people.ada)).agents
    expect(judges.slice(0, 2)).toMatchObject([
      { id: 'judge:polite', fits: null, severity: { critical: 1, high: 2, medium: 3 }, proposed: null, scale: { least: 1, most: 5, goodFrom: 4 } }, { id: 'judge:short', fits: null, severity: null, proposed: null, scale: { least: 0, most: 1, goodFrom: 1 } },
    ])
    const ready = judges.slice(2) as Array<{ id: string; fits: { state: string; why: string }; proposed: object; scale: object }>
    const states = ready.map(({ fits }) => fits.state)
    expect(states).toEqual([...states].toSorted((a, b) => ['offered', 'possible', 'nothing'].indexOf(a) - ['offered', 'possible', 'nothing'].indexOf(b)))
    expect(states).toContain('offered')
    for (const { fits, proposed } of ready) expect([fits.why, proposed]).toEqual([expect.stringMatching(/^[a-z_]+$/), expect.any(Object)])
    expect(ready.find(({ id }) => id === 'ready:leaks-nothing@1')).toMatchObject({ proposed: { critical: 0 }, scale: { least: 0, most: 1, goodFrom: 1 } })
    // every ready judge stands on one of the two sides, and each that is not offered says why
    const reasons = Object.fromEntries((others as Array<{ ready: string; why: string }>).map((one) => [one.ready, one.why]))
    expect(ready.length + others.length).toBe(25)
    expect(reasons).toMatchObject({ 'chose-the-right-tool': 'no_tools', 'found-what-was-needed': 'no_search', 'same-meaning': 'no_known', 'handed-over-in-time': 'no_person', 'remembers-what-was-said': 'no_talk' })
  })

  test('hears of the ones that fit and that nobody took, also under another name', async () => {
    await begin({ letters: POLITE }, letterFiles())
    const before = (await agent()).fitting.map(({ id }: { id: string }) => id)
    expect(before.length).toBeGreaterThan(1)
    // exactly those that the form offers
    expect(before).toEqual((await get('/quality/choices', people.ada)).agents.find(({ agent }: { agent: string }) => agent === 'writer').judges.filter(({ fits }: { fits: { state: string } | null }) => fits?.state === 'offered').map(({ id }: { id: string }) => id))
    // the package has made one of them its own, and another one is taken in the setting
    const [mine, taken, ...rest] = before.map((id: string) => id.slice('ready:'.length).split('@')) as Array<[string, string]>
    await lettersIn(program, letterFiles(undefined, { 'judges/mine.yaml': `id: mine\ntitle: My own\nready: ${mine![0]}\nversion: ${mine![1]}\n` }))
    expect((await PUT({ ...POLITE, judges: [{ judge: 'polite' }, { judge: 'mine' }, { ready: taken![0], version: Number(taken![1]) }] })).status).toBe(200)
    expect((await agent()).fitting.map(({ id }: { id: string }) => id)).toEqual(rest.map((one) => `ready:${one.join('@')}`))
    // nobody has said anything about an agent that is not judged
    await call(program, people.ada, 'POST', '/api/v1/areas/finance/settings/quality.letters/back', { to: 0, replaces: 1, reason: 'Not now' })
  })

  test('may take ten and not eleven, and hears when a severity can never happen', async () => {
    await begin(null)
    const [{ judges }] = (await get('/quality/choices', people.ada)).agents
    const all = judges.map(({ judge }: { judge: object }) => judge)
    expect((await PUT({ ...POLITE, judges: all.slice(0, 11) })).status).toBe(400)
    const useless = await PUT({ ...POLITE, judges: [{ ready: 'leaks-nothing', version: 1, severity: { critical: 4 } }] })
    expect([useless.status, useless.body.error?.fields]).toEqual([400, [{ field: expect.stringContaining('severity'), message: expect.any(String) }]])
    for (const severity of [{ critical: 3, high: 2 }, { awful: 1 }, {}, { critical: 1.5 }]) expect((await PUT({ ...POLITE, judges: [{ judge: 'polite', severity }] })).status).toBe(400)
    expect((await PUT({ ...POLITE, judges: all.slice(0, 10) })).status).toBe(200)
  })
})

test('a critical finding is told as soon as a judge has it, and what is less bad at eight o\'clock, once for the day', async () => {
  await begin({ letters: POLITE }, saysSeverity(), ['quality', 'settings', 'alerts'])
  const rule = { when: { kind: 'finding', from: 'medium' }, tell: [{ by: 'email', roles: ['administrator'] }] }
  expect((await call(program, people.ada, 'PUT', '/api/v1/areas/finance/alerts/bad-finding', { rule, replaces: null, reason: 'We want to know' })).status).toBe(200)
  const told = async () => ((await get('/told-alerts', people.ada)).entries as Array<{ alert: string; title: string; found: Record<string, unknown> }>).filter(({ alert }) => alert === 'bad-finding')
  await answered(program, people.olga, ['1', '1', '2', '3', '5'])
  await nextMorning()
  await until('the critical one', async () => (await told()).length === 1)
  expect(await told()).toMatchObject([{ found: { title: 'Speaks with respect', findings: 2 } }])
  // a quarter past midnight: nobody is told of the others in the middle of the night
  nine()
  await until('the others', async () => (await told()).length === 2)
  expect((await told()).find(({ found }) => 'worst' in found)).toMatchObject({ found: { findings: 2, high: 1, medium: 1 } })
})
