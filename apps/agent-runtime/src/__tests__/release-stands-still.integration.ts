/**
 * Before somebody activates or retires a release they read what of the area stands still with it, in the running program: a schedule, an address for events, a
 * limit, an alert, the judging, a chat program and what agents of other platforms ask. What they read is what the page Problems says afterwards.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { listTroubles } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { letterFiles, lettersIn, QualityWorld } from './quality-world.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const world = new QualityWorld()
let t: TestInstallation
let program: Program
let [ada, otto, eve, sam]: TestCaller[] = []

const FEATURES = ['a2a', 'alerts', 'budgets', 'channels', 'chat', 'connections', 'event_addresses', 'quality', 'schedules', 'settings']
const BUDGET = { per: 'month', runs: 10, atEnd: 'warn' }
const ALERT = { on: true, forMinutes: 5, tell: [{ by: 'webhook', address: 'https://on-call.example/hook' }] }
const LINES = `    budgets: ${JSON.stringify({ area: { for: 'area', ...BUDGET }, letters: { for: 'agent', package: 'letters', agent: 'writer', ...BUDGET }, whole: { for: 'package', package: 'letters', ...BUDGET } })}
    alerts: ${JSON.stringify({ fails: { ...ALERT, when: { kind: 'runs_failed', percent: 5, package: 'letters', agent: 'writer' } }, away: { ...ALERT, when: { kind: 'connection_away', connection: 'nowhere' } } })}
    channels: { telegram: { agents: [letters.writer], botToken: { file: ./bot-token } } }
`
const SCHEDULE = 'letters_letter__k3f9a2xy'
const ADDRESS = 'letters_letter__k3f9a2xz'

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(undefined, FEATURES)(text).replace('  sales:\n', `${LINES}  sales:\n`))
  await writeFile(join(t.folder, 'bot-token'), 'made-up')
  // nobody asks the chat program itself
  const { fetch: real } = globalThis
  program = await t.start({ fetch: (input, init) => (new URL(input).hostname === '127.0.0.1' ? real(input, init) : Promise.reject(new TypeError('nobody is there'))) })
  ;[ada, otto, eve, sam] = await Promise.all([
    addPerson(program, 'Ada', { finance: ['administrator', 'operator'] }), addPerson(program, 'Otto', { finance: ['operator'] }), addPerson(program, 'Eve', { finance: ['employee'] }), addPerson(program, 'Sam', { sales: ['administrator', 'operator'] }),
  ])
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

const ask = (method: string, path: string, body?: unknown, who = ada!) => call(program, who, method, `/api/v1/areas/finance${path}`, body)
const still = async (release: string, by: string, who = otto!) => (await ask('GET', `/releases/${release}/stands-still?by=${by}`, undefined, who)).body
const named = async (release: string, by: string) => (await still(release, by)).things.map(({ kind, id, title }: { kind: string; id: string; title: string | null }) => [kind, id, title])
/** What the page Problems says of such things now. */
const said = async () => (await program.runtime.store.inArea('finance', (tx) => listTroubles(tx))).map(({ code }) => code).filter((code) => /_gone$/.test(code)).sort()
async function until(wanted: readonly string[]): Promise<void> {
  for (const last = Date.now() + 20_000; Date.now() < last && !Bun.deepEquals(await said(), wanted); await Bun.sleep(50));
  expect(await said()).toEqual([...wanted])
}
const change = (files: Map<string, Uint8Array>, from: string, to: string, edit: (text: string) => string) => {
  const text = edit(new TextDecoder().decode(files.get(from)!))
  files.delete(from)
  return files.set(to, new TextEncoder().encode(text))
}
/** Its agent has another name. */
const otherAgent = () => change(change(letterFiles(), 'agents/writer.yaml', 'agents/author.yaml', (text) => text.replace('id: writer', 'id: author')), 'workflows/letter.yaml', 'workflows/letter.yaml', (text) => text.replace('agent: writer', 'agent: author'))
/** Its workflow has another name. */
const otherWorkflow = () => change(change(letterFiles(), 'workflows/letter.yaml', 'workflows/post.yaml', (text) => text.replace('id: letter\n', 'id: post\n')), 'tests/friendly.yaml', 'tests/friendly.yaml', (text) => text.replace('workflow: letter', 'workflow: post'))
const install = (files: Map<string, Uint8Array>) => installedRelease(program, { files, models: { main: 'made-up', judge: 'made-up-judge' }, tested: { madeAt: new Date(program.runtime.clock.now().getTime() - 3_600_000) }, signedAt: new Date(program.runtime.clock.now().getTime() - 3_600_000) }, 'finance')
const activate = async (release: string, instead: string | null) => expect((await ask('POST', `/releases/${release}/activate`, { reason: 'For a test', instead }, otto)).status).toBe(200)

const OF_AGENT = [
  ['budget', 'letters', 'Answers letters'], ['alert', 'fails', 'Answers letters'], ['quality', 'letters', 'Answers letters'], ['channel', 'telegram', 'Answers letters'],
]
const OF_WORKFLOW = [['schedule', 'letters.letter._k3f9a2xy', 'Each morning'], ['event_address', 'letters.letter._k3f9a2xz', 'From the shop'], ['offer', 'letter', 'Answer a letter']]
const byKind = (all: readonly unknown[][]) => [...all].sort((a, b) => (`${a[0]} ${a[1]}` < `${b[0]} ${b[1]}` ? -1 : 1))
const AWAY = 'alert.subject_gone'

test('it says what would stand still, and that is what the page Problems says afterwards', async () => {
  const first = await lettersIn(program)
  // one that names a connection which this area never had is wrong today already, and nothing that a release changes
  await until([AWAY])
  const input = { number: { value: 'morning' }, letter: { value: 'Good morning' } }
  const saved = await ask('PUT', `/settings/schedules.${SCHEDULE}`, { value: { title: 'Each morning', at: ['0 7 * * *'], timeZone: 'Europe/Berlin', input, case: 'each_time' }, replaces: null, reason: 'Each morning' })
  expect([saved.status, saved.body.error ?? null]).toEqual([200, null])
  const address = await ask('PUT', `/settings/eventAddresses.${ADDRESS}`, {
    value: { title: 'From the shop', sign: { form: 'hmac', header: 'x-shop-signature', before: 'sha256=' }, event: 'body.type', id: 'headers.x-shop-id', input: { number: { from: 'body.id' }, letter: { from: 'body.note' } } }, replaces: null, reason: 'The shop tells us',
  })
  expect([address.status, address.body.error ?? null]).toEqual([200, null])
  const offers = (await ask('GET', '/asked')).body
  expect((await ask('POST', '/asked/switch', { on: true, seen: offers.version ?? 0, reason: 'For a partner' })).status).toBe(200)
  expect((await ask('POST', '/asked/offers', { kind: 'workflow', package: 'letters', name: 'letter', on: true, callers: [], seen: 0, reason: 'For a partner' })).status).toBe(200)

  const [agent, workflow] = [await install(otherAgent()), await install(otherWorkflow())]
  expect(byKind(await named(agent, 'activate'))).toEqual(byKind(OF_AGENT))
  expect(byKind(await named(workflow, 'activate'))).toEqual(byKind(OF_WORKFLOW))
  expect(byKind(await named(first, 'retire'))).toEqual(byKind([...OF_AGENT, ...OF_WORKFLOW, ['budget', 'whole', 'Letters']]))
  expect((await still(agent, 'activate')).things.find(({ kind }: { kind: string }) => kind === 'channel')).toMatchObject({ program: 'Telegram', agent: 'writer', package: 'letters' })
  // the one that is active already, and one that no new run takes
  expect([await still(first, 'activate'), await still(agent, 'retire')]).toEqual([{ things: [], total: 0 }, { things: [], total: 0 }])
  // nothing was changed by asking
  await until([AWAY])

  await activate(agent, first)
  await until(['alert.agent_gone', AWAY, 'budget.agent_gone', 'channel.agent_gone', 'quality.agent_gone'])
  // what stands still already is not said again: only what comes with the next one
  expect(byKind(await named(workflow, 'activate'))).toEqual(byKind(OF_WORKFLOW))
  // and the one before brings all of it back
  expect(await still(first, 'activate')).toEqual({ things: [], total: 0 })
  await activate(workflow, agent)
  await until(['a2a.agent_gone', AWAY, 'event_address.workflow_gone', 'schedule.workflow_gone'])
  await activate(first, workflow)
  await until([AWAY])
  expect((await ask('POST', `/releases/${first}/retire`, { reason: 'For a test' }, otto)).status).toBe(200)
  await until(['a2a.agent_gone', 'alert.agent_gone', AWAY, 'budget.agent_gone', 'budget.agent_gone', 'channel.agent_gone', 'event_address.workflow_gone', 'quality.agent_gone', 'schedule.workflow_gone'])
  // whoever lets nobody ask any more has looked after it
  const { offers: all } = (await ask('GET', '/asked')).body
  expect((await ask('POST', '/asked/offers', { kind: 'workflow', package: 'letters', name: 'letter', on: false, callers: [], seen: all[0].version, reason: 'It is over' })).status).toBe(200)
  await until(['alert.agent_gone', AWAY, 'budget.agent_gone', 'budget.agent_gone', 'channel.agent_gone', 'event_address.workflow_gone', 'quality.agent_gone', 'schedule.workflow_gone'])
})

test('whoever may not see releases, or is of another area, reads nothing, and a release that is not there is not found', async () => {
  const release = await install(otherAgent())
  const at = (who: TestCaller, path = `/releases/${release}/stands-still?by=activate`) => ask('GET', path, undefined, who).then(({ status }) => status)
  expect(await Promise.all([at(otto!), at(ada!), at(eve!), at(sam!)])).toEqual([200, 200, 403, 404])
  expect(await Promise.all([at(otto!, '/releases/no-such-release/stands-still?by=retire'), at(otto!, `/releases/${release}/stands-still`), at(otto!, `/releases/${release}/stands-still?by=delete`)])).toEqual([404, 400, 400])
})
