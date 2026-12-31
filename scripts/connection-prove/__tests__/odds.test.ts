/** A check of an account and a service as they can be (RDY-3): few calls allowed, away for a while, a sign-in that ends, nothing there, far too much there. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { type CheckReport, reportText } from '@nexgile/agent-connectors/proof'
import { copyWorld, START } from './copies-world.ts'
import { marksIn } from '../../../infra/dev/connection-copies/marks.ts'

const world = await copyWorld()
afterAll(() => world.stop())
beforeEach(() => world.reset())
// a connector measures the pause that a system asks for with this clock. Here it goes on when somebody waits, like the other one
const real = performance.now.bind(performance)
performance.now = () => real() + world.now().getTime() - START.getTime()
afterAll(() => { performance.now = real })

const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const notWorking = (report: CheckReport) => report.results.filter(({ state }) => state !== 'works').map(({ name, state, why, differences }) => `${name}: ${state} ${why} ${differences.map((one) => JSON.stringify(one)).join()}`)

describe('the service', () => {
  test.each(['todoist', 'trello', 'linear', 'zendesk'])('%s takes ten calls a minute: it waits, and everything is done and gone', async (name) => {
    let [minute, calls, most] = [0, 0, 0]
    const { run } = await world.check(name, {
      around: async (go) => {
        const now = Math.floor(world.now().getTime() / 60_000)
        if (now !== minute) [minute, calls] = [now, 0]
        if (++calls <= 10) return go()
        most = Math.max(most, calls)
        return answer(429, { error: 'Zu viele Anfragen' }, { 'retry-after': '60' })
      },
    })
    const { report } = await run()
    expect([notWorking(report), report.left, marksIn(world.apps, name)]).toEqual([[], [], []])
    // it does not knock again and again
    expect(most).toBeLessThan(14)
  }, 20_000)

  // a personal token of Notion never sees who the people are, so here it is a connection of the company
  test.each([['todoist', 9], ['todoist', 13], ['jira', 30], ['notion-connection', 40]] as const)('%s is away for a minute at request %d: it goes on, and nothing is there twice', async (name, at) => {
    let count = 0
    let until = 0
    const { run } = await world.check(name, {
      around: async (go) => {
        if (++count === at) until = world.now().getTime() + 60_000
        return world.now().getTime() < until ? answer(503, { error: 'Der Dienst ist gerade nicht erreichbar.' }) : go()
      },
    })
    const { report } = await run()
    expect([report.left, marksIn(world.apps, name), report.isStopped]).toEqual([[], [], false])
    expect(notWorking(report)).toEqual([])
  }, 20_000)

  test('it goes away and does not come back: the check ends by itself and names each thing that is there', async () => {
    let count = 0
    const { run, kept } = await world.check('todoist', { around: async (go) => { if (++count > 8) throw new Error('connect ECONNREFUSED'); return go() } })
    const { report } = await run()
    const there = marksIn(world.apps, 'todoist')
    expect(there.length).toBeGreaterThan(0)
    // a comment lies in its task
    for (const one of there.filter((one) => !one.endsWith('a comment'))) expect(report.left.some(({ name }) => one.includes(name))).toBe(true)
    // once it waits long, and then not once more for each thing
    expect(world.now().getTime() - START.getTime()).toBeLessThan(25 * 60_000)
    expect(kept.made.map(({ name }) => name).sort()).toEqual(report.left.map(({ name }) => name).sort())
    expect(notWorking(report).length).toBeGreaterThan(0)
  }, 20_000)

  test('the sign-in ends in the middle: it says so, tries nothing more for long, and names what is there', async () => {
    let count = 0
    const { run } = await world.check('zendesk', { around: async (go) => (++count > 12 ? answer(401, { error: 'invalid_token', error_description: 'Der Zugang gilt nicht mehr' }) : go()) })
    const { report } = await run()
    const [there, asked] = [marksIn(world.apps, 'zendesk'), count - 12]
    expect(there.length).toBeGreaterThan(0)
    for (const one of there.filter((one) => /check \d+ a ticket/.test(one))) expect(report.left.some(({ name }) => one.includes(name))).toBe(true)
    expect(report.results.filter(({ why }) => why === 'sign_in').length).toBeGreaterThan(5)
    expect(asked).toBeLessThan(25)
    expect(reportText(report, APPS.zendesk!, { way: 'with a key' })).not.toContain('Zugang')
  }, 20_000)

  test('every answer takes five seconds: that is slow, and no mistake', async () => {
    const { run } = await world.check('todoist', { around: async (go) => { world.later(5_000); return go() } })
    const { report } = await run()
    expect([notWorking(report), report.left]).toEqual([[], []])
  }, 20_000)
})

describe('the account', () => {
  test('has nothing in it: what needs something says so, and is no mistake', async () => {
    const { run } = await world.check('trello', { alters: async (asked, given) => (/^GET .*(members|labels|boards|lists|organizations)$/.test(asked) && given.ok ? answer(200, []) : given) })
    const { report } = await run()
    expect(report.results.filter(({ state }) => state === 'differs').map(({ name, differences }) => [name, differences])).toEqual([])
    expect([report.left, marksIn(world.apps, 'trello')]).toEqual([[], []])
  }, 20_000)
  test('has a hundred thousand tasks: it does not read them all', async () => {
    let asked = 0
    const { run } = await world.check('todoist', {
      alters: async (line, given) => {
        if (!/^GET \/api\/v1\/(tasks|projects)$/.test(line) || !given.ok) return given
        asked++
        const body = (await given.clone().json()) as { results: any[] }
        const [like] = body.results
        return answer(200, { results: [...body.results, ...Array.from({ length: 200 }, (_, index) => ({ ...like, id: `more${asked}x${index}`, content: 'Something else', name: 'Something else' }))].slice(0, 200), next_cursor: `page-${asked}` })
      },
    })
    const { report } = await run()
    expect(asked).toBeLessThan(30)
    expect([report.left, marksIn(world.apps, 'todoist')]).toEqual([[], []])
  }, 20_000)
})
