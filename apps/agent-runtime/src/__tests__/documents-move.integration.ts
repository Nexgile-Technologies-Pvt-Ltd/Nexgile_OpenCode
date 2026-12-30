/** `nexgile-agents documents move` (packages/adk) against this program (KBS-2): the documents of a package come into a base of the area, and the next release searches there. Its own tests have a double. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { cpSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { change } from './dev-shop.ts'
import { addKey, addPerson, call as ask, type TestCaller } from './callers.ts'
import type { Program } from '../program.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const HELPDESK = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/helpdesk')
let t: TestInstallation
let program: Program
let command: string
let builder: TestCaller
let owner: TestCaller
beforeAll(async () => {
  // in Finance alone
  t = await createInstallation((text) => text.replace('    timeZone: Europe/Berlin\n', (line) => `${line}    features: [knowledge]\n`))
  const built = Bun.spawnSync(['bun', resolve(import.meta.dir, '../../../../packages/adk/scripts/build.ts'), join(t.folder, 'command')])
  command = built.stdout.toString().trim()
  if (!built.success || command === '') throw new Error(built.stderr.toString())
  program = await t.start()
  builder = await addKey(program, 'finance', 'builder')
  owner = await addPerson(program, 'Olivia', { finance: ['finance-head'] })
}, 60_000)
afterAll(() => t?.drop())

const folder = () => join(t.folder, 'helpdesk')
const fresh = () => {
  rmSync(folder(), { recursive: true, force: true })
  cpSync(HELPDESK, folder(), { recursive: true })
}
async function move(caller: TestCaller, ...args: string[]): Promise<{ exit: number; error: string; json: any }> {
  const env = { PATH: process.env.PATH!, NEXGILE_RUNTIME: program.url, NEXGILE_ACCESS_KEY: caller.headers.authorization!.replace('Bearer ', '') }
  const { stdout, stderr, exited } = Bun.spawn(['node', command, 'documents', 'move', 'helpdesk', '--base', 'shop-rules', '--json', ...args], { cwd: t.folder, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [out, error, exit] = await Promise.all([new Response(stdout).text(), new Response(stderr).text(), exited])
  return { exit, error, json: JSON.parse(out) }
}
const BASE = '/api/v1/areas/finance/knowledge-bases/shop-rules'
const find = async (question: string): Promise<string[]> => (await ask(program, owner, 'POST', `${BASE}/search`, { question })).body.parts.map(({ text }: { text: string }) => text)

test('the documents of a package answer in the base; what is there already is not brought twice, and a corrected text is not lost', async () => {
  fresh()
  const { exit, json } = await move(builder)
  expect({ exit, json }).toEqual({ exit: 0, json: { ok: true, area: 'finance', base: 'shop-rules', made: true, connection: 'handbook', reads: ['find-rules'], documents: ['returns'], unreadable: [], version: 1, answers: true, isOpen: true, written: ['helpdesk/connections.yaml'] } })
  expect((await ask(program, owner, 'GET', BASE)).body).toMatchObject({ title: 'The handbook of the shop', owner: 'finance-head', editors: ['builder'], agents: ['helpdesk'], inUse: 1, documents: 1, state: 'ready' })
  expect((await find('How long can a lamp be returned?'))[0]).toContain('within 30 days')

  // the same package from git once more: it says the same, so there is no second version
  fresh()
  expect((await move(builder)).json).toMatchObject({ ok: true, made: false, version: 1, answers: true })

  // the owner corrects a text in the base. The old one of the package does not come over it unasked
  expect((await ask(program, owner, 'POST', `${BASE}/changes?wait=20`, { put: [{ name: 'returns', title: 'Returns and refunds', text: '# Returns\n\nA lamp can be returned within 60 days.' }] })).body).toMatchObject({ version: 2 })
  fresh()
  const refused = await move(builder)
  expect(refused).toMatchObject({ exit: 1, json: { ok: false, error: { code: 'says_otherwise', documents: ['returns'] } } })
  expect((await find('How long can a lamp be returned?'))[0]).toContain('within 60 days')
  change(join(folder(), 'documents/returns.md'), 'within 30 days', 'within 90 days')
  expect((await move(builder, '--replace')).json).toMatchObject({ ok: true, version: 3 })
  expect((await find('How long can a lamp be returned?'))[0]).toContain('within 90 days')
}, 60_000)

test('with an approval, the documents wait for the owner; a base of others, and a wrong role change nothing', async () => {
  expect((await ask(program, owner, 'PATCH', BASE, { needsApproval: true })).status).toBe(200)
  fresh()
  change(join(folder(), 'documents/returns.md'), 'within 30 days', 'within 10 days')
  expect((await move(builder, '--replace')).json).toMatchObject({ ok: true, version: 4, answers: false })
  expect((await find('How long can a lamp be returned?'))[0]).toContain('within 90 days')

  fresh()
  expect(await move(await addKey(program, 'finance', 'auditor'))).toMatchObject({ exit: 3, json: { error: { code: 'forbidden' } } })
  expect((await ask(program, owner, 'PATCH', BASE, { editors: [] })).status).toBe(200)
  const others = await move(builder)
  expect(others).toMatchObject({ exit: 3, json: { error: { message: expect.stringContaining('this access key may not change its documents. Its owner is the role finance-head. Nothing was changed.') } } })
  expect((await ask(program, owner, 'GET', BASE)).body.latest).toBe(4)
  expect(await Bun.file(join(folder(), 'connections.yaml')).text()).toBe(await Bun.file(join(HELPDESK, 'connections.yaml')).text())
}, 60_000)

test('an area in which the part is off says how it is switched on', async () => {
  fresh()
  const { exit, json } = await move(await addKey(program, 'sales', 'builder'))
  expect({ exit, says: json.error.message }).toEqual({ exit: 1, says: 'Sales has no knowledge bases. An administrator of the area opens the page "New parts" in the Console and presses "Turn on" beside "Knowledge bases". Whoever runs the Runtime can do the same with "features: [knowledge]" in its settings file.' })
}, 30_000)
