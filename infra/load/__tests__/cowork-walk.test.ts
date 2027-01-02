/** The parts of the walk with many at once (LST-4) that need no program: sizes, troubles, the way in front of a program, plans, and the page. */
import { afterAll, describe, expect, test } from 'bun:test'
import { tidied } from '../cowork/compare.ts'
import { PARTS } from '../cowork/load.ts'
import { linesOf, pageOf } from '../cowork/page.ts'
import { answerOf, isSentence, Platform } from '../cowork/platform.ts'
import { questionsOf } from '../cowork/plans.ts'
import { ORDER, TROUBLES } from '../cowork/troubles.ts'
import { wentWrong, type CoworkRun, type Times } from '../cowork/walk.ts'
import { Way } from '../cowork/way.ts'
import { FULL, sizeAt } from '../cowork/world.ts'
import { stepsOf, troublesOf } from '../scenarios/C1-cowork-many-at-once.ts'

const ends: Array<() => unknown> = []
afterAll(async () => {
  for (const end of ends) await end()
})

test('the full size is the one of the issue, and a small one has something of each part', () => {
  expect(sizeAt(1)).toEqual(FULL)
  expect(FULL).toEqual({ organisations: 10, people: 2_000, threads: 400, messagesPerSecond: 50, pullRequestsPerHour: 200, previews: 100, waitingCalls: 1_000, real: 3 })
  for (const n of Object.values(sizeAt(0.01))) expect(n).toBeGreaterThan(0)
  expect(sizeAt(0.01).organisations).toBeGreaterThan(1)
})

test('each trouble comes alone, and then two and three together', () => {
  expect(ORDER.filter(ids => ids.length === 1).map(([id]) => id!).sort()).toEqual(Object.keys(TROUBLES).sort() as never)
  expect(ORDER.some(ids => ids.length === 2) && ORDER.some(ids => ids.length === 3)).toBe(true)
  expect(troublesOf(undefined)).toBe(ORDER)
  expect(troublesOf('none')).toEqual([])
  expect(troublesOf('database;api,git')).toEqual([['database'], ['api', 'git']])
  expect(() => troublesOf('databse')).toThrow('COWORK_TROUBLES names databse')
})

test('a message that a limit skipped and that is older than the hundred that stay is not lost; each other one that is missing is', () => {
  const at = { workspaceId: 'w', taskId: 't' }
  const kept = (n: number, state = 'skipped', reason: string | null = 'limit_hour') => Array.from({ length: n }, (_, i) => ({ workspace: 'w', task: 't', number: 200 + i, state, reason }))
  expect(tidied(kept(100))(at, 199)).toBe(true)
  // the list has room, so nothing was tidied away
  expect(tidied(kept(99))(at, 199)).toBe(false)
  // runs that ended, or that the task did not want for another reason, do not push one out
  expect(tidied(kept(100, 'finished', null))(at, 199)).toBe(false)
  expect(tidied(kept(100, 'skipped', 'task_off'))(at, 199)).toBe(false)
  // one in the middle of those that stay, and one of another address
  expect(tidied(kept(100))(at, 250)).toBe(false)
  expect(tidied(kept(100))({ workspaceId: 'w', taskId: 'another' }, 199)).toBe(false)
})

test('the steps of a run are named by their part, and one says what gave way first', () => {
  expect(stepsOf('none')).toEqual([])
  expect(stepsOf('threads:2,4;all:1.5')).toEqual([{ part: 'threads', factors: [2, 4] }, { part: 'all', factors: [1.5] }])
  // by itself each part alone, and then all of them
  expect(stepsOf(undefined).map(({ part }) => part).sort()).toEqual([...PARTS, 'all'].sort())
  for (const wrong of ['2,3', 'thread:2', 'threads', 'threads:2,x', 'threads:0']) expect(() => stepsOf(wrong)).toThrow('COWORK_STEPS says')
  const fine = { part: 'all' as const, factor: 2, requestsPerSecond: 400, p95: 900, failedShare: 0.001, toTheRunP95: 9_000, toWorkP95: 2_000, toReviewP95: 20_000, processors: {}, waited: 0 }
  expect(wentWrong(fine)).toBeNull()
  expect(wentWrong({ ...fine, failedShare: 0.02 }, 'a page: 503')).toBe('2.00 % of the requests failed, such as a page: 503')
  expect([{ p95: 2_100 }, { toTheRunP95: 31_000 }, { toWorkP95: 44_000 }, { toReviewP95: 61_000 }].map(some => wentWrong({ ...fine, ...some }))).toEqual(['95 of 100 answers took up to 2100 ms', 'a message came to its run after 31 s', 'a thread began to work after 44 s', 'a review began after 61 s'])
})

test('a sentence is an answer with words in it', () => {
  expect(isSentence({ error: { code: 'rate_limited', message: 'Too many messages. Try again in 3 seconds.' } })).toBe(true)
  for (const none of [null, 'Bad gateway', {}, { error: 'oops' }, { error: { message: 'internal_error' } }, { error: { message: 42 } }]) expect(isSentence(none)).toBe(false)
  // a visitor of a shared app gets a page
  expect(isSentence(null, '<!doctype html><html><head><title>This app is closed</title></head>\n<body class="a"><h1>Not now</h1>\n<p>Try again in a minute.</p></body></html>')).toBe(true)
  for (const none of ['<!doctype html><html><body><script>const some = words in here</script><p>503</p></body></html>', '<html><body class="these are no words"></body></html>']) expect(isSentence(null, none)).toBe(false)
})

test('an answer of the platform is read in the same way, also where a stream was asked for', async () => {
  const body = { error: { code: 'unavailable', message: 'The service is unavailable. Try again later.' } }
  const answer = await answerOf(Response.json(body, { status: 503, headers: { 'retry-after': '4' } }))
  expect(answer).toEqual({ status: 503, text: JSON.stringify(body), body, retryAfter: 4 })
  expect(isSentence(answer.body, answer.text)).toBe(true)
  expect(await answerOf(new Response('no json', { status: 502 }))).toMatchObject({ status: 502, text: 'no json', retryAfter: null })
})

describe('the way in front of a program', () => {
  const program = (name: string) => {
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async request => Response.json({ name, host: request.headers.get('host'), path: new URL(request.url).pathname, body: await request.text() }) })
    ends.push(() => server.stop(true))
    return server
  }

  test('hands a request on as it came, fails when it is told to, and goes to the next program when one is not there', async () => {
    const [a, b] = [program('a'), program('b')]
    const way = new Way([a, b].map(({ port }) => `http://127.0.0.1:${port}`))
    ends.push(() => way.close())
    const ask = async () => (await fetch(`${way.address}/some/thing?x=1`, { method: 'POST', body: 'words', headers: { host: 'app.previews.localhost' } })).json() as Promise<{ name: string }>
    const first = await ask()
    expect(first).toEqual({ name: first.name, host: 'app.previews.localhost', path: '/some/thing', body: 'words' } as never)
    expect(new Set([first.name, (await ask()).name])).toEqual(new Set(['a', 'b']))
    way.fails = { status: 503, headers: { 'retry-after': '5' }, body: 'busy' }
    const failed = await fetch(way.address)
    expect([failed.status, failed.headers.get('retry-after'), await failed.text(), way.failed]).toEqual([503, '5', 'busy', 1])
    way.fails = null
    await a.stop(true)
    for (let n = 0; n < 4; n++) expect((await ask()).name).toBe('b')
    await b.stop(true)
    expect((await fetch(way.address)).status).toBe(502)
  })
})

test('what a program had when it died is not handed to the next one, which would let a call wait twice as long', async () => {
  const seen: string[] = []
  const serve = (name: string) => Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, async fetch(request) {
    const { pathname, search } = new URL(request.url)
    if (pathname !== '/') {
      seen.push(`${name} ${request.method} ${pathname}${search}`)
      await Bun.sleep(1_000)
    }
    return new Response(name)
  } })
  const throughWay = (programs: string[]) => {
    const way = new Way(programs)
    ends.push(() => way.close())
    return (path: string, init?: BunFetchRequestInit) => fetch(`${way.address}${path}`, init)
  }
  const ofThePeople = (programs: string[]) => {
    const platform = new Platform(programs.map(address => ({ address })) as never, '')
    return (path: string, init: BunFetchRequestInit = {}) => platform.fetch(path, init).catch(() => new Response(null, { status: 502 }))
  }
  const calls = [['GET', '/thread?waitFor=change&seconds=50'], ['POST', '/message']] as const
  for (const [[method, path], through] of calls.flatMap(call => [throughWay, ofThePeople].map(one => [call, one] as const))) {
    seen.length = 0
    const [a, b] = [serve('a'), serve('b')]
    const ask = through([a, b].map(({ port }) => `http://127.0.0.1:${port}`))
    ends.push(() => a.stop(true), () => b.stop(true))
    // the connections are ones that were used before, as in a walk
    for (let i = 0; i < 4; i++) await (await ask('/')).text()
    const answer = ask(path, { method, ...(method === 'POST' && { body: 'x' }) })
    while (seen.length === 0) await Bun.sleep(5)
    await a.stop(true)
    expect([method, (await answer).status]).toEqual([method, 502])
    expect(seen).toEqual([`a ${method} ${path}`])
  }
})

test('the log of the database says which question read a whole table', () => {
  const plan = (text: string, node: object) => `2026-12-31 21:00:00 UTC [77] LOG:  duration: 12.345 ms  plan:\n\t${JSON.stringify({ 'Query Text': text, Plan: node }, null, 1).replaceAll('\n', '\n\t')}\n`
  const whole = { 'Node Type': 'Aggregate', 'Plan Rows': 1, Plans: [{ 'Node Type': 'Seq Scan', 'Relation Name': 'jobs', 'Plan Rows': 9 }] }
  const log = [
    plan('select count(*)\n  from jobs', whole), 'an ordinary line\n', plan('select count(*) from jobs', whole),
    plan('select 1 from orders where id = $1', { 'Node Type': 'Index Scan', 'Relation Name': 'orders', 'Plan Rows': 1 }), 'LOG:  duration: 1.0 ms  plan:\n\tnot JSON\n',
  ].join('')
  expect([...questionsOf(log)].map(([table, questions]) => [table, [...questions]])).toEqual([['jobs', [['select count(*) from jobs', 2]]]])
})

describe('the page', () => {
  const times: Times = { count: 1_000, p50: 20, p95: 80, p99: 200 }
  const right = { afterMs: 1_200, differences: [], looked: { messages: 90_000, threads: 700, threadMessages: 4_000, pullRequests: 101, jobs: 0 } }
  const run = (): CoworkRun => ({
    size: FULL,
    quiet: { minutes: 30, requests: 120_000, failed: 12, failures: [], routes: [], neighbours: times, large: times, toTheRun: times, programs: { 'api-1': { processors: 0.8, memoryMb: 700 }, database: { processors: 1.1, memoryMb: null } }, waited: 0, threadsAtWork: 391, streams: 2_000, messagesPerSecond: 50, comparison: right },
    troubles: [{ ids: ['database'], what: TROUBLES.database.what, comparison: { ...right, afterMs: 40_000 }, hung: 0, failed: 9, wordless: [], alarms: [] }],
    steps: [], limits: [{ sentence: 'a message: 429 <b>Too many</b>', count: 3 }], leaks: [], answersRead: 10_000, hung: 0, hungAt: [], wordless: [], givenUp: [], queries: [], fullTables: [], alarms: [], brokenAlarms: [],
  })

  test('has a line for each part and for each trouble, and says what is not good', () => {
    const good = linesOf(run())
    expect(good.filter(({ isOk }) => !isOk)).toEqual([])
    expect(good.map(({ what, number }) => `${what}: ${number}`)).toContain('The database is away for 30 seconds: goes on after 40 s')
    expect(good.map(({ what, number }) => `${what}: ${number}`)).toContain('50 messages a second: 0 lost, 0 double')

    const bad = run()
    bad.leaks.push('a page of mark1xa says mark2xb')
    bad.quiet.threadsAtWork = 101
    bad.quiet.failed = 121
    bad.quiet.neighbours = { ...times, p95: 1_500 }
    bad.quiet.comparison = { ...right, differences: [{ kind: 'lost', what: 'a message that was taken is not in the database', count: 2, example: 'x' }] }
    bad.troubles[0]!.comparison = { ...right, afterMs: null, differences: [{ kind: 'hangs', what: 'a review did not end', count: 4, example: 'y' }] }
    expect(linesOf(bad).filter(({ isOk }) => !isOk).map(({ number }) => number)).toEqual(['p95 1,500 ms', '101 at work, 700 MB', '2 lost, 0 double', '121 of 120,000', '1 of 10,000', '4 things are wrong'])
    bad.troubles[0]!.comparison = right
    bad.troubles[0]!.hung = 3
    expect(linesOf(bad).at(-1)).toMatchObject({ number: '3 requests hung', isOk: false })
  })

  test('is one file, and shows as text what came from outside', () => {
    const step = { part: 'waitingCalls' as const, factor: 3, requestsPerSecond: 588, p95: 2_261, failedShare: 0, toTheRunP95: 42_174, toWorkP95: 900, toReviewP95: 0, processors: { 'api-1': 0.44, 'api-2': 0.44, worker: 0.14, database: 1.2, machine: 3.91 }, waited: 31, gaveWay: '95 of 100 answers took up to 2261 ms' }
    const page = pageOf({ ...run(), steps: [step] }, new Date('2026-12-31T21:00:00Z'))
    expect(page).toContain('<tr><td>calls that wait</td><td>3 times</td><td>588</td><td>2,261 ms</td><td>0.00 %</td><td>42.2 s</td><td>900 ms</td><td>0 ms</td><td>1.0, 1.2, 3.9</td><td>31</td><td>95 of 100')
    expect(page).toContain('run of 2026-12-31, 21:00 UTC')
    expect(page).toContain('&lt;b&gt;Too many&lt;/b&gt;')
    expect(page).not.toMatch(/<script|https?:\/\//)
  })
})
