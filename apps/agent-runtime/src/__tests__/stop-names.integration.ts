/** A stop with a wrong name is set, and whoever sets it hears that it holds nothing: through HTTP, and by the command on the server (#2096). */
import { writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { addRun, moveRun, takeCase } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { main } from '../main.ts'
import type { Program } from '../program.ts'
import { coveredNow } from '../stop-names.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const MORE = `releases:
  keys:
    - { name: Test, publicKey: { file: ./release-key.pem } }
models:
  connections:
    models-eu: { kind: anthropic, address: 'https://models.example.com', key: { env: MODEL_KEY } }
  areas:
    finance:
      main: { connection: models-eu, model: maker/large-5, prices: { input: "3.00", output: "15.00" } }
`
const TEXT = SOUND.replace('    roles:\n', "    connections:\n      ledgerly: { kind: http, settings: { url: 'https://ledgerly.example.com', sign_in: none } }\n      finance-books: { kind: http, settings: { url: 'https://books.example.com', sign_in: none } }\n    roles:\n") + MORE

let t: TestInstallation
let program: Program
let otto: TestCaller
let release: string
beforeAll(async () => {
  t = await createInstallation(undefined, TEXT)
  t.env.MODEL_KEY = 'made-up'
  writeFileSync(join(t.folder, 'runtime.yaml'), TEXT)
  program = await t.start({ parts: () => [], env: t.env })
  otto = await addPerson(program, 'Otto', { finance: ['operator'], sales: ['operator'] })
  release = await installedRelease(program, { models: { main: 'maker/large-5' } })
  const activated = await program.runtime.releases.activate({ areaId: 'finance', releaseId: release, actor: { kind: 'person', id: otto.id }, reason: 'New', isConfirmed: true })
  if (activated.kind !== 'active') throw new Error(JSON.stringify(activated))
}, 60_000)
afterAll(() => t?.drop())

const set = async (covers: string, id: string, area = 'finance') => (await call(program, otto, 'POST', `/api/v1/areas/${area}/stops`, { covers, id, form: 'pause', reason: 'Odd amounts.' })) as { status: number; body: Record<string, any> }
async function command(...args: string[]) {
  const [out, err]: [string[], string[]] = [[], []]
  const code = await main(['stops', 'set', '--area', 'finance', '--form', 'pause', '--reason', 'Odd amounts.', ...args, '--settings', join(t.folder, 'runtime.yaml')], { out: (line) => out.push(line), err: (line) => err.push(line) }, t.env)
  return { code, about: out.slice(2), err }
}
const nothing = (covers: string, id: string, meant: string) => `No ${covers} of this area is called "${id}" now, so this stop holds nothing yet. It holds as soon as there is one. Did you mean the ${meant}?`

test.each([
  ['agent', 'letter-reader', 'refund/letter-reader'],
  ['workflow', 'refund', 'refunds'],
  ['tool', 'book-refund', 'book-refnd'],
  ['tool', 'get-invoice', 'get-invoce'],
  ['connection', 'ledgerly', 'ledgerley'],
  ['connection', 'finance-books', 'finance_books'],
  ['connection', 'models-eu', 'model-eu'],
  ['model', 'maker/large-5', 'large-5'],
])('%s: "%s" is there, "%s" is not; the route and the command say so, and both stops hold', async (covers, right, wrong) => {
  expect(await set(covers, right)).toMatchObject({ status: 201, body: { stop: { covers, id: right }, covered: true, message: null, didYouMean: null } })
  const message = nothing(covers, wrong, `${covers} "${right}"`)
  expect(await set(covers, wrong)).toMatchObject({ status: 201, body: { stop: { covers, id: wrong }, covered: false, message, didYouMean: { covers, id: right } } })
  expect(await command(`--${covers}`, right)).toEqual({ code: 0, about: [], err: [] })
  expect(await command(`--${covers}`, wrong)).toEqual({ code: 0, about: [message], err: [] })
  const open = (await program.runtime.stops.open('finance')).filter((stop) => stop.covers === covers).map(({ id }) => id)
  expect(open).toEqual(expect.arrayContaining([right, wrong]))
}, 30_000)

test('a run, a release and the area go by no name, and another area has none of these', async () => {
  expect((await set('release', release)).body).toMatchObject({ covered: true, message: null })
  expect((await call(program, otto, 'POST', '/api/v1/areas/finance/stops', { covers: 'area', form: 'pause', reason: 'Audit.' })).body).toMatchObject({ covered: true, message: null, didYouMean: null })
  expect((await command()).about).toEqual([])
  expect((await set('agent', 'letter-reader', 'sales')).body).toMatchObject({ covered: false, didYouMean: null, message: 'No agent of this area is called "letter-reader" now, so this stop holds nothing yet. It holds as soon as there is one.' })
})

test('a package that new runs do not take any more counts while one of its runs is open', async () => {
  const { runtime } = program
  const actor = { kind: 'person', id: otto.id } as const
  const sales = await installedRelease(program, {}, 'sales')
  const at = runtime.clock.now()
  const runId = Bun.randomUUIDv7()
  expect((await set('tool', 'book-refund', 'sales')).body.covered).toBe(false)
  await runtime.store.inArea('sales', async (tx) => {
    const { caseId } = await takeCase(tx, { package: 'refund', workflow: 'refund', key: runId, caseId: Bun.randomUUIDv7(), runId, until: at, at })
    await addRun(tx, { id: runId, caseId, releaseId: sales, package: 'refund', workflow: 'refund', state: 'running', startedBy: actor, input: { inline: null }, at })
  })
  expect((await set('tool', 'book-refund', 'sales')).body.covered).toBe(true)
  // a draft that somebody tries counts, too
  await t.owner`update releases set is_draft = true where id = ${sales}`
  expect((await set('tool', 'book-refund', 'sales')).body.covered).toBe(true)
  await runtime.store.inArea('sales', (tx) => moveRun(tx, runId, { from: ['running'], to: 'done', at }))
  expect((await set('tool', 'book-refund', 'sales')).body.covered).toBe(false)
})

test('nobody can look: the stop holds, and it says only that', async () => {
  const unknown = { covered: null, message: 'Nobody can say now whether a tool of this area is called "book-refnd". If there is one, the stop holds it.', didYouMean: null }
  const { areaSettings, log } = program.runtime
  const never = { releases: { everyInUse: () => new Promise<never>(() => {}) }, areaSettings, log }
  expect(await coveredNow(never, 'finance', { covers: 'tool', id: 'book-refnd' }, 20)).toEqual(unknown)
  expect(await coveredNow({ ...never, releases: { everyInUse: () => Promise.reject(new Error('away')) } }, 'finance', { covers: 'tool', id: 'book-refnd' })).toEqual(unknown)
  // the files of the package are gone, and the command opens them anew. The names of the settings are there all the same
  await rm(join(t.folder, 'objects'), { recursive: true })
  expect((await command('--tool', 'book-refnd')).about).toEqual([unknown.message])
  expect((await command('--model', 'large-5')).about).toEqual(['Nobody can say now whether a model of this area is called "large-5". If there is one, the stop holds it. Did you mean the model "maker/large-5"?'])
  expect((await command('--connection', 'finance-books')).about).toEqual([])
}, 30_000)
