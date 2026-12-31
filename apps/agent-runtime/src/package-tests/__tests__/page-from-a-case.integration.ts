/**
 * The tests of a package that makes a page in SharePoint from its case (ACT-3, #2137): a price becomes a page with a table and the picture of
 * the country, and everybody sees it after a yes. Each test has a Microsoft of its own, in which this picture lies.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_ENTRA } from '../../../../../infra/dev/fake-apps/microsoft/entra.ts'
import { type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import { filesOfOffice, FREE } from '../../__tests__/google-office.ts'
import { entry, MICROSOFT, OFFICE } from '../../__tests__/microsoft-office.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const SITE = 'https://fabrikam.sharepoint.com/sites/finance'
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const TEXT = { type: 'string', maxLength: 1_000 }
const FINAL = { effect: 'final', undo: null }
const once = (key: string) => ({ key: ['${run.caseId}', key], ...FREE })
const ofPage = (expects: string) => ({ check: { read: 'page', with: { site: '${input.site}', page: '${input.page}' }, expect: expects } })
const among = (field: string, value: string) => `contains(pick(\${output}, "${field}"), ${value})`
const pages = { read: 'pages', with: { site: '${input.site}' } }

const did = (picture: object): object[] => [
  { command: 'site', site: 'Finance', app: 'fullcontrol', owners: ['mia', 'olivia'], visitors: ['victor'] },
  { command: 'file', in: 'mia', path: 'Maps/Norway.png', ...picture },
]
const caseOf = (id: string, title: string, answer: object[], expected: object, picture: object = { base64: PNG }): [string, string] =>
  [`tests/${id}.yaml`, JSON.stringify({ id, title, workflow: 'prices', start: { office: { did: did(picture) } }, input: { country: 'Norway', night: '180 EUR' }, ...(answer.length > 0 && { answers: answer }), expect: expected })]
const files = packageOf(filesOfOffice({ office: OFFICE },
  entry('map', { action: 'read-file', title: 'The map of a country', takes: ['file'] }),
  entry('pages', { action: 'list-pages', title: 'Pages', takes: ['site'], limit: 100 }),
  entry('page', { action: 'read-page', title: 'One page', takes: ['site', 'page'] }),
  entry('new-page', { action: 'make-page', title: 'Make a page', takes: ['site', 'title', 'blocks'], undo: 'drop-page', decides: { ...once('${input.title}'), check: { ...pages, expect: among('title', '${input.title}') } } }),
  entry('drop-page', { action: 'delete-page', title: 'Throw it away', takes: ['site', 'page'], decides: { ...FINAL, ...once('${input.page}'), check: { ...pages, expect: `not ${among('page', '${input.page}')}` } } }),
  entry('show-page', { action: 'publish-page', title: 'Show the page', takes: ['site', 'page'], undo: 'hide-page', decides: { ...once('${input.page}'), approval: { when: 'always', by: 'role:operator', deadline: '1d', stand_in: 'role:administrator' }, ...ofPage('${output.isPublished}') } }),
  entry('hide-page', { action: 'unpublish-page', title: 'Take it back', takes: ['site', 'page'], decides: { ...FINAL, ...once('${input.page}'), ...ofPage('not ${output.isPublished}') } }),
  ['workflows/prices.yaml', JSON.stringify({
    id: 'prices', title: 'Prices become a page', time_zone: 'Europe/Berlin', case: { key: '${input.country}' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { type: 'object', properties: { country: TEXT, night: TEXT }, required: ['country', 'night'] },
    steps: [
      { id: 'map', title: 'Fetch the map', kind: 'read', read: 'map', with: { file: 'Maps/${input.country}.png' } },
      { id: 'make', title: 'Make the page', on_failure: 'stop', kind: 'action', action: 'new-page', with: { site: SITE, title: 'Hotels in ${input.country}', blocks: [
        { kind: 'heading', text: 'What a night costs' }, { kind: 'table', columns: ['Country', 'One night'], rows: [['${input.country}', '${input.night}']] },
        { kind: 'picture', picture: '${steps.map.output.content}', alt: 'Where they are' },
      ] } },
      { id: 'show', title: 'Show it', on_failure: 'stop', kind: 'action', action: 'show-page', with: { site: SITE, page: '${steps.make.output.page}' } },
      { id: 'look', title: 'Look at it', kind: 'read', read: 'page', with: { site: SITE, page: '${steps.make.output.page}' } },
      { id: 'over', title: 'It stands there', kind: 'end', result: 'shown' },
    ],
    output: { blocks: '${steps.look.output.blocks}', isPublished: '${steps.look.output.isPublished}' },
    on_failure: { steps: [{ id: 'drop', title: 'Throw the page away', kind: 'action', action: 'drop-page', when: 'not is_missing(${steps.make.output.page})', with: { site: SITE, page: '${steps.make.output.page}' }, on_failure: 'continue' }] },
    deadline: '10d',
  })],
  caseOf('shown', 'The page has the table and the picture, and everybody sees it after a yes', [{ step: 'show', by: 'role:operator', answer: 'yes' }], {
    result: 'shown', output: ['${output.isPublished}', 'len(${output.blocks}) == 3', 'contains(join(pick(${output.blocks}, "text"), " "), "180 EUR")', 'contains(pick(${output.blocks}, "text"), "Where they are")'],
    actions: [{ action: 'new-page', times: 1, with: { title: 'Hotels in Norway' } }, { action: 'show-page', times: 1 }, { action: 'drop-page', times: 0 }],
  }),
  caseOf('not-shown', 'After a no nobody sees it, and the page is thrown away', [{ step: 'show', by: 'role:operator', answer: 'no', reason: 'The price is old.' }, { step: 'drop', by: 'role:shop-lead', answer: 'yes' }], {
    state: 'failed', actions: [{ action: 'new-page', times: 1 }, { action: 'show-page', times: 0 }, { action: 'drop-page', times: 1 }],
  }),
  caseOf('no-picture', 'What came is no picture: no page is made', [], { state: 'failed', actions: [{ action: 'show-page', times: 0 }, { action: 'drop-page', times: 0 }] }, { text: 'The map is not drawn yet.' }),
))
// `packageOf` writes a test of its own for packages without one
files.delete('tests/comes-back.yaml')

let [world, apps, bench, pkg]: [BenchWorld, FakeApps, ProgramBench, AgentPackage] = [] as never
beforeAll(async () => {
  ;[world, apps] = await Promise.all([startBenchWorld(), startFakeApps({ port: 0 })])
  world.installation.env.GRAPH_SECRET = DEV_ENTRA.connections.clientSecret
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems, null, 1))
  pkg = read.package.model
  const office = JSON.stringify({ kind: 'app', settings: { app: MICROSOFT, sign_in: { area: { client_id: DEV_ENTRA.connections.clientId } }, fields: { tenant: DEV_ENTRA.tenantId, sharepoint: 'fabrikam' }, made_up: apps.url }, secret: { env: 'GRAPH_SECRET' }, test: { worlds: `${apps.url}/_dev/worlds`, system: 'microsoft', account: 'mia' } })
  bench = world.bench({}, world.settings((text) => text.replace(/ {4}connections:\n {6}ledgerly:\n(?: {8}.*\n)+/, `    features: [connections, files]\n    connections:\n      office: ${office}\n`)))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([world?.stop(), apps?.stop()])
}, 60_000)

const saysOf = ({ test: id, result, problem, failures }: TestResult) => [id, result, problem && `${problem.code}: ${problem.message}`, failures.map(({ message }) => message)]

test('each test of the package passes with a Microsoft of its own, and the one that everybody uses has no page', async () => {
  const { results } = await runTests(bench, pkg)
  expect(results.map(saysOf)).toEqual(['no-picture', 'not-shown', 'shown'].map((id) => [id, 'passed', null, []]))
  expect((apps.state('microsoft') as { pages: unknown[] }).pages).toEqual([])
  expect(await (await fetch(`${apps.url}/_dev/worlds`)).json()).toMatchObject({ worlds: [] })
}, 90_000)
