/** What the way to a system over HTTP counts of the calls of a day, and where it hears what the whole company has used. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { DAY_USED_UP } from '../../../contracts/index.ts'
import { CallFailure } from '../../failure.ts'
import { type DayBook, type DayCall, type DayShare, type DayUse, usedOfDay } from '../day.ts'
import { HttpSettingsSchema } from '../settings.ts'
import { HttpWay, type SendOptions } from '../way.ts'

const begun: Array<[DayCall, DayShare]> = []
const said: DayUse[] = []
const asked: string[] = []
let left = Number.POSITIVE_INFINITY
/** One that has so many calls left. */
const days: DayBook = {
  async begin(call, share) {
    if (!call.isNeeded && left <= 0) throw new CallFailure('not_sent', DAY_USED_UP, 'None is left.')
    left--
    begun.push([call, share])
  },
  said: (_, use) => void said.push(use),
}
let server: ReturnType<typeof Bun.serve>
let answers: Array<() => Response> = []
beforeAll(() => {
  server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(request) {
      asked.push(`${request.method} ${new URL(request.url).pathname}`)
      return answers.shift()?.() ?? Response.json({}, { headers: { 'sforce-limit-info': 'api-usage=18/15000; per-app-api-usage=17/250(appName=sample)' } })
    },
  })
})
afterAll(() => server.stop(true))
beforeEach(() => {
  for (const list of [begun, said, asked]) list.splice(0)
  answers = []
  left = Number.POSITIVE_INFINITY
})

const BY_RUN = { runId: 'run-1', requestKey: 'k' }
function open(settings: object = {}) {
  const way = new HttpWay(HttpSettingsSchema, { days, pause: async () => {}, connectionOf: async () => ({ settings: { url: server.url.origin, sign_in: 'none', ...settings }, secret: null }) })
  return (kind: 'read' | 'write', requests: Array<[method: string, path: string, options?: SendOptions]>, call: object = {}) =>
    way.run(kind, { areaId: 'finance', connection: 'ledger', forPerson: null, timeoutMs: 5_000, from: BY_RUN, ...call }, async (system) => {
      for (const [method, path, options] of requests) await system.ask({ method, url: `${server.url.origin}${path}`, headers: new Headers(), body: null }, async () => null, options)
      return { kind: 'done', output: null, at: '2027-03-31T09:00:00.000Z', version: null, more: false, notes: [] }
    })
}

test('each request to the system is one call of the day, also one that goes once more', async () => {
  answers = [() => new Response('', { status: 503 })]
  expect(await open({ per_day: 40 })('read', [['GET', '/a'], ['GET', '/b']])).toMatchObject({ kind: 'done' })
  expect(asked).toEqual(['GET /a', 'GET /a', 'GET /b'])
  const call = { areaId: 'finance', connection: 'ledger', runId: 'run-1', isNeeded: false }
  expect(begun).toEqual(Array.from({ length: 3 }, () => [call, { perDay: 40, keptForOthers: null }]))
})

test('a request to another address, such as the store in which a file lies, is none of its calls', async () => {
  await open()('read', [['GET', '/a'], ['GET', '/store', { withoutSignIn: true }]])
  expect([asked.length, begun.length]).toEqual([2, 1])
})

test('with none left, nothing leaves: a write says that it was not sent', async () => {
  left = 0
  for (const kind of ['read', 'write'] as const) expect(await open()(kind, [[kind === 'read' ? 'GET' : 'POST', '/a']])).toMatchObject({ kind: 'not_sent', code: DAY_USED_UP })
  expect(asked).toEqual([])
})

test('a write that has begun gets to its end, and a look whether something has happened goes', async () => {
  left = 1
  expect(await open()('write', [['POST', '/order'], ['POST', '/order/lines'], ['GET', '/order', { isRead: true }]])).toMatchObject({ kind: 'done' })
  expect(begun.map(([{ isNeeded }]) => isNeeded)).toEqual([false, true, true])
  // before anything has left, the first look of a write is a call as every other one
  expect(await open()('write', [['GET', '/order', { isRead: true }], ['POST', '/order']])).toMatchObject({ kind: 'not_sent', code: DAY_USED_UP })
  expect(await open()('read', [['GET', '/order']], { isNeeded: true })).toMatchObject({ kind: 'done' })
  // the test of a connection tries one of its secrets
  expect(await open()('read', [['GET', '/order']], { uses: 'new', from: undefined })).toMatchObject({ kind: 'done' })
  expect(begun.at(-1)).toEqual([{ areaId: 'finance', connection: 'ledger', runId: null, isNeeded: true }, { perDay: null, keptForOthers: null }])
})

test('what the system says with an answer is heard only where its description says so', async () => {
  await open()('read', [['GET', '/a']])
  expect(said).toEqual([])
})

test.each([
  ['one header for both', { header: 'Sforce-Limit-Info', name: 'api-usage' }, { 'sforce-limit-info': 'api-usage=10018/100000' }, { used: 10_018, all: 100_000 }],
  ['beside the use of one app', { header: 'Sforce-Limit-Info', name: 'api-usage' }, { 'sforce-limit-info': 'api-usage=25/5000; per-app-api-usage=17/250(appName=sample-connected-app)' }, { used: 25, all: 5_000 }],
  ['only the use of one app', { header: 'Sforce-Limit-Info', name: 'api-usage' }, { 'sforce-limit-info': 'per-app-api-usage=17/250(appName=a)' }, null],
  ['more than there are', { header: 'Sforce-Limit-Info', name: 'api-usage' }, { 'sforce-limit-info': 'api-usage=15010/15000' }, { used: 15_010, all: 15_000 }],
  ['no header', { header: 'Sforce-Limit-Info', name: 'api-usage' }, {}, null],
  ['none for the company', { header: 'Sforce-Limit-Info', name: 'api-usage' }, { 'sforce-limit-info': 'api-usage=0/0' }, null],
  ['how many are left', { all: 'X-Daily', left: 'X-Daily-Remaining' }, { 'x-daily': '250000', 'x-daily-remaining': '249990' }, { used: 10, all: 250_000 }],
  ['more left than there are', { all: 'X-Daily', left: 'X-Daily-Remaining' }, { 'x-daily': '100', 'x-daily-remaining': '101' }, { used: 0, all: 100 }],
  ['one of two', { all: 'X-Daily', left: 'X-Daily-Remaining' }, { 'x-daily': '100' }, null],
  ['no number', { all: 'X-Daily', left: 'X-Daily-Remaining' }, { 'x-daily': 'many', 'x-daily-remaining': '-1' }, null],
] as const)('reads %s', (_, says, headers, use) => expect(usedOfDay(says, new Headers(headers))).toEqual(use))

test('two systems of the catalogue say how much of a day is used', () => {
  expect(Object.values(APPS).flatMap(({ id, pace }) => (pace?.says_day ? [[id, pace.says_day]] : []))).toEqual(
    expect.arrayContaining([['salesforce', { header: 'Sforce-Limit-Info', name: 'api-usage' }], ['hubspot', { all: 'X-HubSpot-RateLimit-Daily', left: 'X-HubSpot-RateLimit-Daily-Remaining' }]]),
  )
})
