/** "Check everything" (RDY-3), and what happens in the middle of it: nothing is left over there, or the page names it. */
import { COPY_RECORDS } from '@nexgile/agent-connectors/proof/copies'
import { copyOf } from '@nexgile/agent-connectors/proof'
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { COPIES } from '../../../../infra/dev/connection-copies/accounts.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { ChecksWorld } from './checks-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)

let world: ChecksWorld
let olaf: TestCaller
/** What this program thinks that the copy answers. */
let isOther = false
beforeAll(async () => {
  world = await ChecksWorld.open(['todoist', 'zendesk', 'shopify', 'clickup', 'linear'], {
    options: {
      connectionChecks: {
        copyOf: async (app) => {
          const { lines, ends } = await COPY_RECORDS[app]!()
          return copyOf(isOther ? { ends, lines: JSON.parse(JSON.stringify(lines).replaceAll('"content":', '"text_of_it":').replaceAll('"priority":"number"', '"priority":"text"')) } : { lines, ends })
        },
      },
    },
  })
  olaf = await addPerson(world.program, 'Olaf', { finance: ['operator'] })
})
afterEach(() => {
  world.way.slow(0)
  world.way.rests()
  world.apps.clearFaults()
  isOther = false
})
afterAll(() => world?.drop())

const refusal = ({ status, body }: { status: number; body: any }) => [status, body.error?.reason]
const hasMade = (connection: string, count = 1) => until(`${connection} has made something`, async () => (await world.look(connection)).last.now?.made >= count)
const stopIt = async (id: string, form = 'pause') => (await call(world.program, olaf, 'POST', '/api/v1/areas/finance/stops', { covers: 'connection', id, form, reason: 'Odd' })).body.stop?.stopId ?? (await call(world.program, olaf, 'POST', '/api/v1/areas/finance/stops', { covers: 'connection', id, form, reason: 'Odd' })).body
const lift = async (stop: string) => expect((await call(world.program, olaf, 'DELETE', `/api/v1/areas/finance/stops/${stop}`, { reason: 'It is well again' })).status).toBeLessThan(300)

test('where our copy is not as the system, the page says it, and there is a test that shows it', async () => {
  isOther = true
  const last = await world.whole('todoist')
  const differs = last.now.results.filter(({ state }: any) => state === 'differs')
  expect(differs.length).toBeGreaterThan(2)
  expect(differs.flatMap(({ differences }: any) => differences)).toContainEqual({ what: 'kind', line: 'GET /tasks/{task}', at: 'priority', ours: 'text', theirs: 'number' })
  expect(last).toMatchObject({ state: 'done', left: [] })
  const { body } = await world.ask('GET', 'todoist', `/${last.id}/files`)
  expect(body.test.name).toMatch(/^nexgile-check-todoist-.*\.test\.ts$/)
  expect([body.test.text.includes('GET /tasks/{task}'), body.report.text.includes('differs from our copy')]).toEqual([true, true])
  for (const secret of [world.secretOf('todoist'), last.account]) expect(body.test.text + body.report.text).not.toContain(secret)
})

test('a person of the area does what nothing else can do, or says no: the check goes on', async () => {
  /** What it asks next, or null when it is over. */
  const asked = async (connection: string, after = 0): Promise<any> => {
    let last: any
    await until('it asks or ends', async () => ((last = (await world.look(connection)).last), last.state !== 'open' || (last.question !== null && last.question.number > after)), 40_000)
    return last.state === 'open' ? last.question : null
  }
  const answer = (connection: string, id: string, question: number, does: boolean) => world.ask('POST', connection, '/answer', { id, question, does })

  const { id } = await world.begin('shopify', { lasts: true, given: world.given.shopify })
  let count = 0
  for (let question = await asked('shopify'); question !== null; question = await asked('shopify', count)) {
    expect([question.number, question.isAgreed, question.words.en.includes('Nexgile check'), question.words.de.includes('Nexgile check')]).toEqual([++count, false, true, true])
    expect(refusal(await answer('shopify', id, 7, true))).toEqual([409, 'is_over'])
    await COPIES.shopify!.person!(world.apps, question)
    expect((await answer('shopify', id, question.number, true)).status).toBe(204)
  }
  expect(count).toBeGreaterThan(1)
  const last = await world.over('shopify')
  expect([last.state, last.question, last.now.results.filter(({ state }: any) => state !== 'works')]).toEqual(['done', null, []])
  // what a person has made is for them to take away
  expect(last.left.filter(({ isForGood }: any) => !isForGood)).toEqual([])

  const second = await world.begin('shopify', { lasts: true, given: world.given.shopify })
  for (let [number, question] = [0, await asked('shopify')]; question !== null; question = await asked('shopify', number)) expect((await answer('shopify', second.id, (number = question.number), false)).status).toBe(204)
  const without = await world.over('shopify')
  expect([without.id, without.state, without.question]).toEqual([second.id, 'done', null])
  expect(without.now.results.filter(({ why }: any) => why === 'not_done').length).toBeGreaterThan(0)
})

test('an operator stops the connection: nothing goes out any more, and what was made is taken away when the stop is over', async () => {
  world.way.slow(40)
  await world.begin('clickup')
  await hasMade('clickup')
  const stop = await stopIt('clickup')
  await until('it waits', async () => (await world.look('clickup')).last.state === 'leaving')
  expect(world.marks('clickup').length).toBeGreaterThan(0)
  const heard = world.apps.log.filter(({ service }) => service === 'clickup').length
  expect(refusal(await world.ask('POST', 'clickup', '/account'))).toEqual([409, 'is_stopped'])
  await Bun.sleep(1_000)
  expect(world.apps.log.filter(({ service }) => service === 'clickup')).toHaveLength(heard)
  await lift(stop)
  expect(await world.over('clickup')).toMatchObject({ state: 'stopped', why: 'stop', left: [], now: { made: expect.any(Number) } })
  expect(world.marks('clickup')).toEqual([])
})

test('the sign-in ends in the middle: the page says so and names what is left, and later it goes with one press', async () => {
  world.way.slow(20)
  const { id } = await world.begin('zendesk')
  await hasMade('zendesk')
  world.apps.fault({ service: 'zendesk', fault: 'token_ended', times: 10_000 })
  const last = await world.over('zendesk')
  expect(last).toMatchObject({ state: 'failed', why: 'sign_in' })
  expect(last.left).toEqual([expect.objectContaining({ action: 'make-ticket', name: expect.stringMatching(/^Nexgile check \d{6} a ticket$/), at: expect.any(String), isForGood: false, account: last.account })])
  expect((await world.look('zendesk')).triedAt).toBeNull()
  world.apps.clearFaults()
  expect((await world.ask('POST', 'zendesk', '/clean-up', { id })).status).toBe(204)
  // its report stays, and it is the same check
  expect(await world.over('zendesk')).toMatchObject({ id, state: 'failed', why: 'sign_in', left: [], now: { made: last.now.made } })
  expect(world.marks('zendesk')).toEqual([])
  expect(refusal(await world.ask('POST', 'zendesk', '/clean-up', { id }))).toEqual([409, 'nothing_left'])
})

test('the system fails now and then, is slow, takes no more calls for a while and loses answers: everything is tried, and nothing is there twice', async () => {
  world.way.slow(20)
  await world.begin('todoist')
  for (const order of [{ fault: 'error_500', times: 2 }, { fault: 'limit_429', times: 2, retry_after: 1 }, { fault: 'lost_answer', times: 1, method: 'POST' }, { fault: 'slow', times: 2, ms: 2_000 }, { fault: 'small_pages', times: 5 }] as const) world.apps.fault({ service: 'todoist', ...order })
  const last = await world.over('todoist', 80_000)
  expect([last.state, last.now.results.filter(({ state }: any) => state !== 'works'), last.left, world.marks('todoist')]).toEqual(['done', [], [], []])
})

test('while it is at work, nobody removes the connection, and after it the check goes with it', async () => {
  const { program } = world
  expect((await world.t.owner`select 1 from connection_checks where connection = 'linear'`).length).toBe(0)
  world.way.slow(50)
  const { id } = await world.begin('linear')
  await hasMade('linear')
  expect(program.runtime.connectionChecks).toBeDefined()
  expect((await world.ask('POST', 'linear', '/stop', { id })).status).toBe(204)
  expect(await world.over('linear')).toMatchObject({ state: 'stopped', why: 'asked', left: [] })
  await world.t.owner`delete from connections where area_id = 'finance' and name = 'linear'`
  expect((await world.t.owner`select 1 from connection_checks where connection = 'linear'`).length).toBe(0)
})

test('no secret, no name of the account and no name of what it has made stands in the database, in the log or in the record of the area', async () => {
  const all = await world.kept()
  for (const copy of Object.keys(world.given)) expect([copy, all.includes(world.secretOf(copy))]).toEqual([copy, false])
  expect(all).not.toMatch(/Nexgile check \d/)
  expect(all).toContain('connection.checked')
})
