/**
 * Contentful, Algolia and n8n (APP-3, #2148) with the real program as processes of its own, which are killed again and again while they work: each page is made, changed and public
 * once, each picture lies there once, each record of the search is there once and as it was written last, what was deleted is gone, and each workflow of n8n was started once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type FakeApps, DEV_N8N, jpegOf, n8nKey, n8nPassphrase, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { algoliaKey, DEV_ALGOLIA } from '../../../../infra/dev/fake-apps/algolia.ts'
import { contentfulToken, DEV_CONTENTFUL } from '../../../../infra/dev/fake-apps/contentful.ts'
import { names } from './falling-programs.ts'
import { filesOfOffice, FREE } from './google-office.ts'
import { LESS_THAN_A_MINUTE, ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'
import { at, flow, step } from './social-office.ts'

setDefaultTimeout(1_500_000)

const FILE = { type: 'string', format: 'file' }
const KINDS = ['page', 'picture', 'record', 'nameless', 'gone', 'automation'] as const
type Kind = (typeof KINDS)[number]
/**
 * Each of these systems can be asked itself whether it has done a call. So the look of the package is never asked, and it would say that nothing has happened. `late`: when the system
 * still does not know of a call after this time, it has not come through, and the step may do it again. Without it, that takes five minutes.
 */
const NEVER_ASKED = { read: 'flows-there', with: {}, expect: '1 == 2', late: '30s' }
const decides = (undo: string | null = null, effect = undo === null ? 'final' : 'reversible') => ({ key: ['${run.caseId}'], effect, undo, ...FREE, check: NEVER_ASKED })
/** When a look proves that nothing has happened, the step does it again. */
const act = (id: string, action: string, given: object) => step(id, action, { kind: 'action', action, with: given, retry: { attempts: 5, wait: '1s' } })
const RECORD = { takes: ['index', 'records'] }
const page = (name: string) => [{ field: 'title', value: name }, { field: 'title', language: 'de-DE', value: name }, { field: 'slug', value: name }]
const FILES = filesOfOffice(
  Object.fromEntries(Object.entries({ contentful: 'Contentful', algolia: 'Algolia', n8n: 'n8n' }).map(([app, title]) => [app, { kind: 'app', app, title, access: 'itself' }])),
  at('n8n', 'flows-there', 'list-workflows', 'Which workflows there are', { takes: [] }),
  at('contentful', 'make-page', 'make-entry', 'Make a page', { takes: ['kind', 'values'], decides: decides('archive-page') }),
  at('contentful', 'archive-page', 'archive-entry', 'Put a page away', { takes: ['entry'], decides: decides() }),
  at('contentful', 'change-page', 'change-entry', 'Change a page', { takes: ['entry', 'values'], decides: decides('archive-page', 'compensated') }),
  at('contentful', 'publish-page', 'publish-entry', 'Publish a page', { takes: ['entry'], decides: decides() }),
  at('contentful', 'put-picture', 'put-asset', 'Put a picture there', { takes: ['file', 'title', 'about'], decides: decides() }),
  at('algolia', 'put-in-search', 'add-records', 'Put it into the search', { ...RECORD, decides: decides('out-of-search') }),
  at('algolia', 'change-in-search', 'change-records', 'Change it in the search', { ...RECORD, decides: decides('out-of-search', 'compensated') }),
  at('algolia', 'out-of-search', 'delete-records', 'Take it out of the search', { ...RECORD, decides: decides() }),
  at('n8n', 'start-there', 'start-workflow', 'Start a workflow of n8n', { takes: ['workflow', 'values'], decides: decides() }),
  flow('page', 'A page', {}, [
    act('make', 'make-page', { kind: 'page', values: page('${input.name}') }),
    act('change', 'change-page', { entry: '${steps.make.output.entry}', values: [{ field: 'summary', value: 'Changed: ${input.name}' }] }),
    act('publish', 'publish-page', { entry: '${steps.make.output.entry}' }),
  ]),
  flow('picture', 'A picture', { file: FILE }, [act('put', 'put-picture', { file: '${input.file}', title: '${input.name}', about: 'A lamp on a table' })]),
  flow('record', 'A record', {}, [
    act('put', 'put-in-search', { index: 'products', records: [{ record: '${input.name}', values: [{ field: 'name', value: '${input.name}' }, { field: 'price', value: '10' }] }] }),
    act('change', 'change-in-search', { index: 'products', records: [{ record: '${input.name}', values: [{ field: 'price', value: '20' }] }] }),
  ]),
  flow('nameless', 'A record without a number', {}, [act('put', 'put-in-search', { index: 'products', records: [{ values: [{ field: 'name', value: '${input.name}' }] }] })]),
  flow('gone', 'A record that goes again', {}, [
    act('put', 'put-in-search', { index: 'products', records: [{ record: '${input.name}', values: [{ field: 'name', value: '${input.name}' }] }] }),
    act('delete', 'out-of-search', { index: 'products', records: ['${input.name}'] }),
  ]),
  flow('automation', 'A workflow of n8n', {}, [act('start', 'start-there', { workflow: 'Check an order', values: [{ name: 'order', value: '${input.name}' }] })]),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A record is there', workflow: 'nameless', input: { name: 'one' }, must: true, expect: { actions: [{ action: 'put-in-search', times: 1 }] } })],
)

let apps: FakeApps
let line: SlowLine
let programs: ProgramsWithSystems
const [entries, products, runs] = [
  (): any[] => (apps.state('contentful') as any).spaces.fabrikam.environments.master,
  (): any => (apps.state('algolia') as any).apps.fabrikam.indexes.products,
  (): any[] => (apps.state('n8n') as any).sites.fabrikam.runs.filter((one: any) => one.workflow === 'check-order'),
]

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  programs = await ProgramsWithSystems.open(line, {
    contentful: { settings: { sign_in: 'key', fields: { host: 'contentful.com', space: DEV_CONTENTFUL.fabrikam, environments: 'master' }, asks_nobody: ['publish-entry'] }, key: contentfulToken(), workflows: ['page', 'picture'] },
    algolia: { settings: { sign_in: 'key', fields: { app: DEV_ALGOLIA.fabrikam, region: 'us' }, asks_nobody: ['add-records', 'change-records', 'delete-records'] }, key: algoliaKey('fabrikam', 'work'), workflows: ['record', 'nameless', 'gone'] },
    n8n: { settings: { sign_in: 'key', fields: { host: DEV_N8N.host }, asks_nobody: ['start-workflow'] }, key: JSON.stringify({ key: n8nKey(), signing_key: n8nPassphrase() }), workflows: ['automation'] },
  }, FILES, ['connections', 'files'])
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

interface Work { name: string; workflow: Kind }
const worksOf = (sign: string, count: number): Work[] => KINDS.flatMap((workflow) => names(`${sign}${workflow}`, count).map((name) => ({ name, workflow })))
const begin = async ({ name, workflow }: Work): Promise<unknown> =>
  programs.post(`/workflows/${workflow}/runs`, { input: { name, ...(workflow === 'picture' && { file: await programs.give('lamp.jpg', jpegOf(1080, 1080)) }) } })
const text = (one: any, field: string): unknown => one[field]?.['en-US']
/** How it stands over there: once, and as the last step has left it. */
const there: Record<Kind, (name: string) => unknown> = {
  page: (name) => entries().filter(({ fields }) => text(fields, 'title') === name).map(({ fields, seen }) => [text(fields, 'summary'), text(seen ?? {}, 'summary')]),
  picture: (name) => entries().filter(({ fields }) => text(fields, 'title') === name).length,
  record: (name) => products().newest.filter((one: any) => one.name === name).map(({ objectID, price }: any) => [objectID, price]),
  nameless: (name) => products().newest.filter((one: any) => one.name === name).length,
  gone: (name) => products().newest.filter((one: any) => one.name === name).length,
  automation: (name) => runs().filter((one) => JSON.stringify(one).includes(`"${name}"`)).length,
}
const wanted: Record<Kind, (name: string) => unknown> = {
  page: (name) => [[`Changed: ${name}`, `Changed: ${name}`]], picture: () => 1, record: (name) => [[name, 20]], nameless: () => 1, gone: () => 0, automation: () => 1,
}
async function whenDone(all: readonly Work[], before: { entries: number; records: number; runs: number }): Promise<void> {
  const states = await programs.whenOver(all.map(({ name }) => name), 240_000)
  expect(all.flatMap(({ name }) => (states[name] === 'done' ? [] : [[name, states[name]]]))).toEqual([])
  expect(await programs.unknown()).toEqual([])
  expect(all.map(({ name, workflow }) => [name, there[workflow](name)])).toEqual(all.map(({ name, workflow }) => [name, wanted[workflow](name)]))
  // and nothing else has come
  const each = all.length / KINDS.length
  expect(counted()).toEqual({ entries: before.entries + 2 * each, records: before.records + 2 * each, runs: before.runs + each })
}
const counted = () => ({ entries: entries().length, records: products().records, runs: runs().length })

test('three programs are killed more than 50 times while they work in the three systems: each thing is there once, and as it was written last', async () => {
  let [falls, count] = [0, 0]
  // for less than a minute at a time: a call that was killed goes again after 70 seconds, and after its third time a run asks a person to look
  for (const sign of ['k', 'l', 'm', 'n', 'o', 'p']) {
    if (falls > 50) break
    const [works, before] = [worksOf(sign, 6), counted()]
    count += works.length
    falls += await programs.fallWhile(26, () => Promise.all(works.map(async (one) => (await Bun.sleep(Math.random() * 35_000), begin(one)))), LESS_THAN_A_MINUTE)
    await whenDone(works, before)
  }
  expect(falls).toBeGreaterThan(50)
  // else nothing was tried
  expect(line.cut.before + line.cut.after).toBeGreaterThan(10)
  console.log(`${falls} falls, ${count} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  await programs.stopAll()
})

test('the database is away for 30 seconds while they work: each thing is there once afterwards, and the program has not ended', async () => {
  const [works, before] = [worksOf('d', 2), counted()]
  const { child } = await programs.withoutDatabase(30_000, () => works.map(begin))
  await whenDone(works, before)
  expect(child.exitCode).toBeNull()
})

test('no key and no token of the three stands in the log or in a table', async () => {
  expect(await programs.keysSeen()).toEqual([])
})
