/**
 * An agent leaves while settings still name it, in the running program: a new version of the package has given it another name, or somebody retires the
 * package. Nothing fails then: the budget stops nobody, the alert never comes, nobody judges, and nobody answers in the chat program. So it is said.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { listTroubles } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { letterFiles, lettersIn, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const world = new QualityWorld()
let t: TestInstallation
let program: Program
let ada: TestCaller

const FEATURES = ['alerts', 'budgets', 'channels', 'chat', 'quality', 'settings']
const OF_WRITER = { per: 'month', runs: 10, atEnd: 'warn' }
const LINES = `    budgets: ${JSON.stringify({ area: { for: 'area', ...OF_WRITER }, letters: { for: 'agent', package: 'letters', agent: 'writer', ...OF_WRITER }, later: { for: 'package', package: 'orders', ...OF_WRITER } })}
    alerts: ${JSON.stringify({ fails: { on: true, when: { kind: 'runs_failed', percent: 5, package: 'letters', agent: 'writer' }, forMinutes: 5, tell: [{ by: 'webhook', address: 'https://on-call.example.com/hook' }] } })}
    channels: { telegram: { agents: [letters.writer], botToken: { file: ./bot-token } } }
`

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(undefined, FEATURES)(text).replace('  sales:\n', `${LINES}  sales:\n`))
  await writeFile(join(t.folder, 'bot-token'), 'made-up')
  // nobody asks the chat program itself
  const { fetch: real } = globalThis
  program = await t.start({ fetch: (input, init) => (new URL(input instanceof Request ? input.url : input).hostname === '127.0.0.1' ? real(input, init) : Promise.reject(new TypeError('nobody is there'))) })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})

const gone = async (area = 'finance') => (await program.runtime.store.inArea(area, (tx) => listTroubles(tx))).filter(({ code }) => code.endsWith('.agent_gone')).map(({ code, about }) => [code, about]).sort()
const ask = (method: string, path: string, body?: unknown) => call(program, ada, method, `/api/v1/areas/finance${path}`, body)
async function until(wanted: unknown[]): Promise<void> {
  for (const last = Date.now() + 20_000; Date.now() < last && !Bun.deepEquals(await gone(), wanted); await Bun.sleep(50));
  expect(await gone()).toEqual(wanted as never)
}
/** The next version, in which the agent has another name. */
const renamed = () => {
  const files = letterFiles()
  const text = (path: string) => new TextDecoder().decode(files.get(path)!)
  const [agent, workflow] = [text('agents/writer.yaml').replace('id: writer', 'id: author'), text('workflows/letter.yaml').replace('agent: writer', 'agent: author')]
  files.delete('agents/writer.yaml')
  return files.set('agents/author.yaml', new TextEncoder().encode(agent)).set('workflows/letter.yaml', new TextEncoder().encode(workflow))
}
const WRITER = { package: 'letters', agent: 'writer' }
const ALL = [
  ['alert.agent_gone', { alert: 'fails', ...WRITER }],
  ['budget.agent_gone', { budget: 'letters', ...WRITER }],
  ['channel.agent_gone', { channel: 'telegram', ...WRITER }],
  ['quality.agent_gone', WRITER],
]

test('the operators read it as soon as the release changes, and no more when somebody has changed the setting or the agent is back', async () => {
  const isGone = async () => (await ask('GET', '/alerts')).body.alerts[0].isGone
  const first = await lettersIn(program)
  await until([])
  expect(await isGone()).toBe(false)

  const second = await lettersIn(program, renamed())
  await until(ALL)
  expect(await gone('sales')).toEqual([])
  expect(await isGone()).toBe(true)

  // whoever looks after the area names the new one
  const saved = await ask('PUT', '/settings/budgets.letters', { value: { for: 'agent', package: 'letters', agent: 'author', ...OF_WRITER }, replaces: null, reason: 'It has another name now' })
  expect(saved.status).toBe(200)
  await until(ALL.filter(([code]) => code !== 'budget.agent_gone'))

  // back to the version before: now the budget names one that is not there
  const by = { areaId: 'finance', actor: { kind: 'person', id: 'test' }, reason: 'For a test' } as const
  expect((await program.runtime.releases.activate({ ...by, releaseId: first })).kind).toBe('active')
  await until([['budget.agent_gone', { budget: 'letters', package: 'letters', agent: 'author' }]])

  expect((await program.runtime.releases.retire({ ...by, releaseId: first, isConfirmed: true })).kind).toBe('retired')
  await until(ALL.map(([code, about]) => (code === 'budget.agent_gone' ? [code, { budget: 'letters', package: 'letters', agent: 'author' }] : [code, about])))
  expect(second).not.toBe(first)
})
