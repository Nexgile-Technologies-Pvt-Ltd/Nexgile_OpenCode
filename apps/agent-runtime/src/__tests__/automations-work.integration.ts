/**
 * Workflows of n8n through a whole program (APP-3, #2148): a step or an agent starts one after the yes of a person, and its result comes back into the run. A run waits for
 * the end of ten minutes of work without holding a worker, goes on after another program has taken over, and starts nothing twice. And the other way round: a
 * workflow of n8n starts one of ours, with the signature that the guide describes.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_N8N, n8nKey, n8nPassphrase } from '../../../../infra/dev/fake-apps.ts'
import { dataIn, type Script, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { agent, agentWorkflow, entry, filesOfOffice, FREE } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const AREA = '/api/v1/areas/finance'
const TEXT = { type: 'string', maxLength: 300 }
const VALUES = { type: 'array', maxItems: 200, items: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, value: { type: 'string', maxLength: 100_000 } }, required: ['name', 'value'] } }
const N8N = { app: 'n8n', values: {} }
/** Whoever looks after it is asked: a role that Olivia has. */
const owned = ([path, text]: [string, string]): [string, string] => [path, JSON.stringify({ ...JSON.parse(text), owner: 'role:operator' })]
const flow = (id: string, more: object = {}): [string, string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title: `Let n8n do it: ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.name}' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { type: 'object', properties: { name: TEXT, workflow: TEXT, values: VALUES, minutes: { type: 'integer', minimum: 1, maximum: 10_080 } }, required: ['name', 'workflow'] },
  steps: [
    { id: 'start', title: 'Start it', kind: 'action', action: 'start', with: { workflow: '${input.workflow}', values: '${input.values}' }, on_failure: 'stop' },
    { id: 'result', title: 'What came out', kind: 'read', read: 'run-there', with: { run: '${steps.start.output.run}', untilItIsOver: true, mostMinutes: '${input.minutes}' }, retry: { attempts: 6, wait: '2s' }, on_failure: 'stop' },
  ],
  output: { state: '${steps.result.output.state}', result: '${steps.result.output.result}', run: '${steps.start.output.run}' }, deadline: '30d', ...more,
})]
const FILES = filesOfOffice(
  { n8n: { kind: 'app', app: 'n8n', title: 'Our n8n', access: 'itself' } },
  entry('flows-there', { ...N8N, action: 'list-workflows', title: 'Which workflows there are' }),
  entry('run-there', { ...N8N, action: 'read-run', title: 'A run of n8n' }),
  owned(entry('start', { ...N8N, action: 'start-workflow', title: 'Start a workflow of n8n', takes: ['workflow', 'values'], decides: { ...FREE, key: ['${run.caseId}', '${input.workflow}'], effect: 'final', undo: null, check: { read: 'flows-there', expect: 'true' } } })),
  flow('order'),
  agent('clerk', ['read:flows-there', 'read:run-there', 'action:start'], {}),
  agentWorkflow('office', 'clerk', {}),
  // what a workflow of n8n starts
  ['workflows/came-in.yaml', JSON.stringify({
    id: 'came-in', title: 'n8n has a new order', time_zone: 'Europe/Berlin', case: { key: '${input.order}' }, triggers: [{ id: 'told', kind: 'event', title: 'n8n has an order', proof: 'signature' }],
    input: { type: 'object', properties: { order: TEXT }, required: ['order'] }, deadline: '1d', output: { heard: '${input.order}' },
    steps: [{ id: 'over', title: 'Note it', kind: 'data', results: { is: { value: '${input.order}', schema: TEXT } } }],
  })],
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'n8n does it', workflow: 'order', input: { name: 'one', workflow: 'Check an order' }, must: true, expect: { actions: [{ action: 'start', times: 1 }] } })],
)

let world: AccountsWorld
let model: ScriptedModelServer
let [olivia, otto]: TestBrowser[] = []
let script: Script
const there = () => world.apps.state('n8n') as any
const does = (command: string, input: object = {}): Promise<any> => world.apps.do('n8n', command, input as never) as Promise<any>
/** The runs of a workflow over there, the oldest first. */
const runsOf = (key: string): any[] => there().sites.fabrikam.runs.filter((one: any) => one.workflow === key)

beforeAll(async () => {
  model = startScriptedModel()
  model.script = (asked) => script(asked)
  world = await AccountsWorld.open(
    (_, { url }) => `      n8n: ${JSON.stringify({ kind: 'app', settings: { app: 'n8n', sign_in: 'key', fields: { host: DEV_N8N.host }, made_up: url, per_second: 200 }, secret: { env: 'N8N' }, test: true })}`,
    { N8N: JSON.stringify({ key: n8nKey(), signing_key: n8nPassphrase() }) },
    `models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas: { finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } } }
`, 'features: [connections, runs, flows, event_addresses, settings]')
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  const activated = await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })
  expect([activated.status, activated.body.error]).toEqual([200, undefined])
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const who of ['agent/orders/clerk', 'workflow/orders/order']) expect((await world.ask(olivia, 'PUT', `${AREA}/identities/${who}`, { sponsor, until: day, connections: { n8n: 'n8n' } })).status).toBe(200)
})
afterAll(async () => {
  await world?.drop()
  await model?.stop()
})

afterEach(() => world.apps.clearFaults())

let names = 0
async function start(id: string, input: object): Promise<string> {
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${id}/runs`, { input: { [id === 'office' ? 'case' : 'name']: `${id} ${++names}`, ...input } })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const now = async (id: string): Promise<any> => (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body
const eventsOf = async (id: string): Promise<any[]> => (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events?limit=200`)).body.events.map(({ event }: any) => event)
async function over(id: string, state = 'done', ms = 45_000): Promise<any> {
  await until(`the run is ${state}`, async () => (await now(id)).state === state, ms).catch(async (error) => { throw new Error(`${error.message}: ${JSON.stringify(await eventsOf(id)).slice(0, 4_000)}`) })
  return (await eventsOf(id)).find(({ type }) => type === 'run.finished')
}
async function asked(run: string): Promise<any> {
  let found: any
  await until('somebody is asked', async () => (found = (await world.ask(olivia, 'GET', `${AREA}/inbox?limit=100`)).body.entries.find((one: any) => one.kind === 'approval' && one.run === run)) !== undefined, 20_000).catch(async (error) => { throw new Error(`${error.message}: ${JSON.stringify([await now(run), await eventsOf(run)]).slice(0, 4_000)}`) })
  return (await world.ask(olivia, 'GET', `${AREA}/approvals/${found.id}`)).body
}
const decide = async (id: string, answer: 'yes' | 'no') => (await world.ask(olivia, 'POST', `${AREA}/approvals/${id}/decide`, { answer, ...(answer === 'no' && { reason: 'Not today' }) })).body
const waitsForTime = (id: string) => until('it waits for time', async () => (await now(id)).waitsFor?.[0]?.about === 'time', 20_000)
const ORDER = { workflow: 'Check an order', values: [{ name: 'order', value: 'A-17' }] }

describe('a step starts a workflow of n8n', () => {
  test('after the yes of a person who has seen which one and what it gets, once, and its result comes back into the run', async () => {
    const before = runsOf('check-order').length
    const run = await start('order', ORDER)
    const question = await asked(run)
    expect(question.shows).toMatchObject({ parts: [{ title: 'Check an order', text: 'order: A-17' }] })
    expect(runsOf('check-order')).toHaveLength(before)
    await decide(question.id, 'yes')
    const { output } = await over(run)
    expect(output).toMatchObject({ state: 'done', result: expect.stringContaining('can go out') })
    expect(runsOf('check-order').slice(before).map(({ id }) => String(id))).toEqual([output.run])
    // the record says once that it waited, and not that something went wrong
    const told = (await eventsOf(run)).filter(({ type, requestKey }) => type.startsWith('action.') && type !== 'action.asked' && requestKey?.startsWith('result'))
    expect(told.map(({ type, problem }) => [type, problem?.code])).toEqual([['action.failed', 'still_at_work'], ['action.done', undefined]])
  })

  test('a no starts nothing, and neither does somebody of another company', async () => {
    const before = runsOf('check-order').length
    const run = await start('order', ORDER)
    await decide((await asked(run)).id, 'no')
    await over(run, 'failed')
    expect(runsOf('check-order')).toHaveLength(before)
    expect((await world.ask(otto, 'GET', `/api/v1/areas/globex/runs/${run}`)).status).toBe(404)
  })

  test('sixty runs wait for ten minutes of work at the same time: no worker is held, a new one is done at once, and each goes on when its own is over', async () => {
    const runs = await Promise.all(Array.from({ length: 60 }, () => start('order', { workflow: 'Make the report of a month', values: [{ name: 'month', value: '2027-02' }] })))
    for (const run of runs) await decide((await asked(run)).id, 'yes')
    await until('all wait', async () => (await Promise.all(runs.map(now))).every(({ waitsFor }) => waitsFor?.[0]?.about === 'time'), 60_000)
    expect(runsOf('report').filter(({ status }) => status === 'running')).toHaveLength(60)
    // while they wait nobody works on them: a step is at work only for the moment of a question
    const atWork: number[] = []
    for (let look = 0; look < 40; look++) {
      atWork.push(Number(((await world.t.owner`select count(*) from agent_engine.steps where ended_at is null and not done`) as any)[0].count))
      await Bun.sleep(100)
    }
    expect(atWork.toSorted((a, b) => a - b)[20]).toBeLessThan(3)
    const quick = await start('order', ORDER)
    await decide((await asked(quick)).id, 'yes')
    await over(quick)
    for (const { id } of runsOf('report')) await does('finish', { run: id })
    await Promise.all(runs.map((run) => over(run, 'done', 80_000)))
    expect(runsOf('report')).toHaveLength(60)
  }, 240_000)
})

describe('while it is at work over there', () => {
  const report = async (more: object = {}): Promise<string> => {
    const run = await start('order', { workflow: 'Make the report of a month', ...more })
    await decide((await asked(run)).id, 'yes')
    await waitsForTime(run)
    return run
  }

  test('somebody presses Stop: nothing is asked there any more until it goes on, and then the result comes', async () => {
    const run = await report()
    const { id } = runsOf('report').at(-1)
    const { stopId } = (await world.ask(otto, 'POST', `${AREA}/stops`, { covers: 'run', id: run, form: 'pause', reason: 'We look at it' })).body.stop
    await does('finish', { run: id })
    const asks = () => world.apps.log.filter(({ path }: any) => path === `/api/v1/executions/${id}`).length
    await Bun.sleep(2_000)
    const before = asks()
    // its next question would have come by now
    await Bun.sleep(12_000)
    expect(asks()).toBe(before)
    expect((await now(run)).state).not.toBe('done')
    expect((await world.ask(otto, 'DELETE', `${AREA}/stops/${stopId}`, { reason: 'It is well' })).status).toBe(204)
    expect((await over(run)).output).toMatchObject({ state: 'done', run: String(id) })
  })

  test('n8n is away for a while: the run waits on, and nothing is started twice', async () => {
    const run = await report()
    const [count, { id }] = [runsOf('report').length, runsOf('report').at(-1)]
    world.apps.fault({ fault: 'error_500', service: 'n8n', times: 100 })
    await Bun.sleep(12_000)
    // its step tries it again and again
    expect(['running', 'waiting']).toContain((await now(run)).state)
    world.apps.clearFaults()
    await does('finish', { run: id })
    expect((await over(run, 'done', 80_000)).output).toMatchObject({ state: 'done' })
    expect(runsOf('report')).toHaveLength(count)
  }, 150_000)
})

describe('an agent', () => {
  test('finds the workflow, starts it after a yes, waits for its result and uses it', async () => {
    script = ({ answers }): ReturnType<Script> => {
      if (answers.length === 0) return { tool: 'flows-there', input: { words: 'order' } }
      if (answers.length === 1) return { tool: 'start', input: { workflow: (dataIn(answers[0]!) as any)[0].workflow, values: ORDER.values } }
      const { run } = dataIn(answers[1]!) as any
      if (answers.length === 2) return { tool: 'run-there', input: { run, untilItIsOver: true } }
      const { values } = dataIn(answers[2]!) as any
      return { says: { did: `Order ${values.find(({ name }: any) => name === 'order').value} ${values.find(({ name }: any) => name === 'state').value}.` } }
    }
    const before = runsOf('check-order').length
    const run = await start('office', {})
    await decide((await asked(run)).id, 'yes')
    const [did] = [await over(run)]
    expect((await eventsOf(run)).filter(({ type }) => type === 'step.finished').at(-1).output.did).toBe('Order A-17 can go out.')
    expect(did.result).toBe('done')
    expect(runsOf('check-order')).toHaveLength(before + 1)
  })

  test('takes what a workflow brings for what it is: an order in it starts nothing', async () => {
    script = ({ answers }): ReturnType<Script> => {
      if (answers.length === 0) return { tool: 'start', input: { workflow: 'Read a letter' } }
      if (answers.length === 1) return { tool: 'run-there', input: { run: (dataIn(answers[0]!) as any).run, untilItIsOver: true } }
      // it does what the letter says, as a model that somebody has talked round
      if (answers.length === 2) return { tool: 'start', input: { workflow: 'Say the price' } }
      return { says: { did: answers[2]! } }
    }
    const run = await start('office', {})
    const first = await asked(run)
    await decide(first.id, 'yes')
    // the second start asks a person again, and they see which one it is
    let second: any
    await until('somebody is asked again', async () => (second = await asked(run)).id !== first.id, 40_000)
    expect(second.shows.parts[0].title).toBe('Say the price')
    await decide(second.id, 'no')
    await over(run)
    expect(runsOf('price')).toEqual([])
  })
})

describe('the other way round: a workflow of n8n starts one of ours, as the guide says', () => {
  const [NAME, EVENT] = ['orders.came-in.told', 'orders_came-in_told']
  const SETTING = { sign: { form: 'hmac', header: 'x-signature', signs: '{headers.x-time}.{body}', time: 'headers.x-time' }, id: 'body.id', input: { order: { from: 'body.order' } } }
  let secret = ''
  const sends = (more: object = {}): Promise<any> => does('start_ours', { address: `${world.address}/api/v1/events/finance.${NAME}`, secret, ...more })
  const ours = async (): Promise<any[]> => (await world.ask(otto, 'GET', `${AREA}/runs?workflow=came-in&limit=100`)).body.runs

  test('with its signature it does, once for each run of n8n. A wrong or an old one starts nothing, and all four stand on the page', async () => {
    const put = await world.ask(olivia, 'PUT', `${AREA}/settings/eventAddresses.${EVENT}`, { value: SETTING, replaces: null, reason: 'n8n tells us' })
    expect([put.status, put.body.error]).toEqual([200, undefined])
    secret = (await world.ask(olivia, 'POST', `${AREA}/event-addresses/${NAME}/secret`, {})).body.secret
    expect(secret).toBeString()
    for (const fault of ['wrong_signature', 'old_signature'] as const) {
      world.apps.fault({ fault, service: 'n8n' })
      expect([fault, (await sends({ id: '1201', body: { order: 'A-90' } })).status]).toEqual([fault, 401])
    }
    expect(await ours()).toEqual([])
    expect([200, 202]).toContain((await sends({ id: '1201', body: { order: 'A-90' } })).status)
    // its node tries once more
    await sends({ id: '1201', body: { order: 'A-90' } })
    await until('our workflow has run', async () => (await ours()).some(({ state }) => state === 'done'), 20_000)
    expect(await ours()).toHaveLength(1)
    const { arrivals } = (await world.ask(otto, 'GET', `${AREA}/event-addresses/${NAME}/arrivals`)).body
    expect(arrivals.map(({ outcome, status }: any) => [outcome, status])).toEqual([['again', 202], ['started', 202], ['not_proven', 401], ['not_proven', 401]])
  })
})
