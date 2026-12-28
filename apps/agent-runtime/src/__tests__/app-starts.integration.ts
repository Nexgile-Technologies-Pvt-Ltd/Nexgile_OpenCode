/**
 * What happens in a ready connection starts runs (CNX-3), through a whole program with the made-up Todoist: it sends events with its signature, and
 * is asked. What is lost, sent twice or signed wrongly over there starts neither too much nor too little here.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { listConnections } from '@nexgile/agent-runtime/store'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_TODOIST, todoistSignature } from '../../../../infra/dev/fake-apps.ts'
import { AccountsWorld, pageOf } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { addPerson, call } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const TRIGGER = 'orders.returns.task-done'
const EVENTS = '/api/v1/connection-events'
const OWN = 'a secret of its own that is long enough'
const FILES = {
  ...workflow({ triggers: '- { id: task-done, kind: app, connection: to-dos, start: task-finished, version: "1", input: { order: "${output.title}" } }', key: '${input.order}' }),
  'connections.yaml': 'connections:\n  to-dos: { kind: app, app: todoist, title: Tasks of the team, access: itself }\n',
}

let world: AccountsWorld
let [olivia, otto]: TestBrowser[] = []
beforeAll(async () => {
  const [client, secret] = [`{ client_id: ${DEV_TODOIST.clientId} }`, 'secret: { env: TODOIST_CLIENT }, test: true']
  world = await AccountsWorld.open(
    (settings) => `      to-dos: { kind: app, settings: ${settings(`{ area: ${client} }`)}, ${secret} }
      own-secret: { kind: app, settings: ${settings('key')}, secret: { env: TODOIST_KEY }, events: { secret: { env: NEW_SECRET }, oldSecret: { env: OLD_SECRET } }, test: true }
      no-secret: { kind: app, settings: ${settings('key')}, secret: { env: TODOIST_KEY }, test: true }
      lost: { kind: app, settings: ${settings('key')}, secret: { env: TODOIST_KEY }, events: { secret: { env: NOBODY_SET_IT } }, test: true }
      short: { kind: app, settings: ${settings('key')}, secret: { env: TODOIST_KEY }, events: { secret: { env: SHORT_SECRET } }, test: true }`,
    { TODOIST_KEY: DEV_TODOIST.personalToken('eddie'), NEW_SECRET: OWN, OLD_SECRET: `${OWN} before`, SHORT_SECRET: 'short' },
  )
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  otto = (await world.openAs('otto', '/sign-in')).browser
}, 30_000)
afterAll(() => world?.drop())

const list = async () => (await world.ask(otto!, 'GET', `${AREA}/starts`)).body.starts.find(({ id }: { id: string }) => id === TRIGGER)
const runs = async (): Promise<string[]> => ((await world.t.owner`select c.key from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id order by r.id`) as Array<{ key: string }>).map(({ key }) => key)
/** What the operators read. The secret of "lost" is not there, and that stands in the list from the start. */
const troubles = async () => (await world.ask(otto!, 'GET', `${AREA}/troubles`)).body.troubles.map(({ code, times }: { code: string; times: number }) => `${code} ${times}`).filter((one: string) => !one.startsWith('secret.unreadable'))
const finish = async (title: string, person = 'nora') => {
  await world.apps.do('todoist', 'add_task', { person, title })
  await world.apps.do('todoist', 'finish_task', { person, task: title })
}
const tellTo = (connection: string | null) => world.apps.do('todoist', 'app', { request_url: connection === null ? '' : `${world.address}${EVENTS}/finance.${connection}` })
/** Its time to be asked has come. */
const askNow = async () => {
  const before = (await list()).app.askedAt
  await world.program.runtime.appAsker.hurryConnection('finance', 'to-dos')
  await until('Todoist was asked', async () => (await list()).app.askedAt !== before)
}
const started = (title: string) => until(`a run for ${title}`, async () => (await runs()).includes(title))
const post = (address: string, body: string, headers: Record<string, string> = {}) => fetch(`${world.address}${EVENTS}/${address}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body })
const signed = (body: string, secret: string = DEV_TODOIST.clientSecret) => ({ 'x-todoist-hmac-sha256': todoistSignature(body, secret) })

test('a release says what is missing, an account is connected, and what happens there starts runs', async () => {
  await finish('before the release')
  // Todoist gives the time to the second or better, and the release comes after it
  await Bun.sleep(5)
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  const activated = await world.ask(otto!, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })
  expect([activated.status, activated.body.missingAccounts]).toEqual([200, [expect.objectContaining({ connection: 'to-dos', state: 'none' })]])
  await until('nobody could ask', async () => (await list()).app.problem !== null)
  expect(await list()).toMatchObject({ kind: 'app', isForYou: false, event: null, app: {
    connection: 'to-dos', system: 'Todoist', start: 'task-finished', version: '1', what: { en: 'A task was finished', de: 'Eine Aufgabe wurde erledigt' }, everySeconds: 300, askedAt: null, eventAt: null, problem: { code: 'no_secret' },
    events: { address: `${world.address}${EVENTS}/finance.to-dos`, page: 'https://app.todoist.com/app/settings/integrations/app-management', hasSecret: true },
  } })
  // it happened after the release was activated and before anybody could see it
  await finish('between')
  await world.connect(olivia!, await olivia!.open(`${world.address}${pageOf()}`), 'nora')
  await started('between')
  expect((await list()).app).toMatchObject({ problem: null, askedAt: expect.stringMatching(/Z$/) })
  expect([await runs(), await troubles()]).toEqual([['between'], []])
}, 60_000)

test('an event starts its run at once, and asking afterwards starts none again', async () => {
  await tellTo('to-dos')
  await finish('by event')
  await started('by event')
  expect((await list()).app.eventAt).toMatch(/Z$/)
  world.apps.fault({ fault: 'sent_twice', service: 'todoist', path: 'item:completed' })
  await finish('sent twice')
  await started('sent twice')
  await askNow()
  expect(await runs()).toEqual(['between', 'by event', 'sent twice'])
})

test('an event that is lost or signed wrongly is found by asking', async () => {
  await tellTo(null)
  await finish('lost')
  await tellTo('to-dos')
  world.apps.fault({ fault: 'wrong_signature', service: 'todoist', path: 'item:completed' })
  await finish('signed wrongly')
  await until('the operators read it', async () => (await troubles()).includes('event.refused 1'))
  expect(await runs()).not.toContain('signed wrongly')
  await askNow()
  await Promise.all([started('lost'), started('signed wrongly')])
  // somebody else's task, and one that was only changed
  await tellTo('to-dos')
  await finish('of somebody else', 'eddie')
  await world.apps.do('todoist', 'add_task', { person: 'nora', title: 'still open' })
  await askNow()
  expect(await runs()).toEqual(['between', 'by event', 'sent twice', 'lost', 'signed wrongly'])
})

test('a connection whose secret for events nobody has given yet has none, and one that is given on its page has', async () => {
  const { store, appEvents } = world.program.runtime
  const rows = await store.inArea('finance', (tx) => listConnections(tx))
  const have = (kept: string[]) => Object.fromEntries(rows.map((row) => [row.name, appEvents.hasSecret('finance', row, new Set(kept))]))
  // what the settings name is there as far as they know: that it cannot be read is a trouble of its own
  expect(have([])).toEqual({ 'to-dos': true, 'own-secret': true, 'no-secret': false, lost: true, short: true })
  expect(have(['events:no-secret'])['no-secret']).toBe(true)
})

test('nobody hears more than that their event is not proven, and a stranger starts nothing', async () => {
  const body = JSON.stringify({ event_name: 'item:completed', user_id: 'x', event_data: {} })
  const grace = await addPerson(world.program, 'Grace', { sales: ['administrator', 'operator'] })
  const answers = await Promise.all([
    post('finance.to-dos', body), post('finance.to-dos', body, signed(`${body} `)), post('finance.to-dos', body, { 'x-todoist-hmac-sha256': '' }), post('finance.to-dos', body, { 'x-todoist-hmac-sha256': 'ü'.normalize('NFD').replace(/[^a-z]/g, '') }),
    post('finance.nothing', body, signed(body)), post('sales.to-dos', body, signed(body)), post('nowhere.to-dos', body, signed(body)), post('finance', body, signed(body)), post('finance.to-dos.x', body, signed(body)), post('FINANCE.to-dos', body, signed(body)),
    post('finance.no-secret', body, signed(body)), post('finance.short', body, signed(body, 'short')), post('finance.lost', body, signed(body)),
  ])
  const texts = await Promise.all(answers.map(async (answer) => [answer.status, JSON.stringify({ ...((await answer.json()) as any).error, requestId: null })]))
  expect(new Set(texts.map((one) => one.join(' '))).size).toBe(1)
  expect(texts[0]![0]).toBe(401)
  // proven, and nothing waits for it
  for (const [address, secret] of [['finance.own-secret', OWN], ['finance.own-secret', `${OWN} before`], ['finance.to-dos', DEV_TODOIST.clientSecret]] as const) {
    const answer = await post(address, body, signed(body, secret))
    expect([address, answer.status, await answer.json()]).toEqual([address, 200, { runs: 0 }])
  }
  expect((await post('finance.to-dos', '{"half":', signed('{"half":'))).status).toBe(400)
  expect((await post('finance.to-dos', 'x'.repeat(2_000_000), signed(body))).status).toBe(413)
  expect((await fetch(`${world.address}${EVENTS}/finance.to-dos`)).status).toBe(405)
  expect((await call(world.program, grace, 'GET', `${AREA}/starts`)).status).toBe(404)
  expect((await runs()).length).toBe(5)
  // the program says at its start which secrets are not there or too short, and no secret is in its log
  const said = world.t.lines.filter(({ event }) => String(event).startsWith('event_secret_')).map(({ event, field }) => [event, field])
  expect(said).toEqual([['event_secret_missing', 'areas.finance.connections.lost.events.secret'], ['event_secret_short', 'areas.finance.connections.short.events.secret']])
  for (const secret of [OWN, DEV_TODOIST.clientSecret, 'signed wrongly']) expect(JSON.stringify(world.t.lines)).not.toContain(secret)
})

test('while nobody trusts the release, Todoist is told to send the event again', async () => {
  const { id } = (await world.ask(olivia!, 'GET', `${AREA}/connections`)).body.connections.find(({ name }: { name: string }) => name === 'to-dos').ready.look.account
  const body = JSON.stringify({ event_name: 'item:completed', user_id: id, event_data: { id: 'T1', content: 'by hand', priority: 1, completed_at: new Date().toISOString() } })
  await world.t.owner`update releases set state = 'revoked' where area_id = 'finance'`
  const later = await post('finance.to-dos', body, signed(body))
  expect([later.status, later.headers.get('retry-after')]).toEqual([503, '30'])
  await world.t.owner`update releases set state = 'installed' where area_id = 'finance'`
  for (let count = 0; count < 2; count++) expect(await (await post('finance.to-dos', body, signed(body))).json()).toEqual({ runs: 1 })
  expect((await runs()).filter((title) => title === 'by hand').length).toBe(1)
  // the same words with another account in it
  const other = body.replace(id, '1')
  expect(await (await post('finance.to-dos', other, signed(other))).json()).toEqual({ runs: 0 })
})

test('the person takes the consent back over there: the operators read it once, and the next account goes on without a gap', async () => {
  await world.apps.do('todoist', 'revoke', { person: 'nora' })
  await world.program.runtime.appAsker.hurryConnection('finance', 'to-dos')
  await until('nobody can ask', async () => (await list()).app.problem !== null)
  await world.program.runtime.appAsker.hurryConnection('finance', 'to-dos')
  await Bun.sleep(300)
  const told = (await troubles()).filter((one: string) => !one.startsWith('event.refused'))
  expect([told, (await list()).app.problem.code]).toEqual([['connection.account 1'], 'sign_in_needed'])
  await finish('while nobody was connected')
  await world.connect(olivia!, await olivia!.open(`${world.address}${pageOf()}`), 'nora')
  await started('while nobody was connected')
  expect([(await list()).app.problem, (await troubles()).filter((one: string) => !one.startsWith('event.refused'))]).toEqual([null, []])
}, 60_000)
