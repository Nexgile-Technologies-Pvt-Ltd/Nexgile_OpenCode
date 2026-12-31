/**
 * The tests of a package that changes the price of a contract in Google Docs (ACT-9, #2143): the new price stands at all three places, in a new row and in
 * a comment, and the contract comes into the case as a PDF. Each test has a Google of its own, with this contract in it.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_GOOGLE, type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import { entry, FREE, GOOGLE, officeFiles } from '../../__tests__/google-office.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const CONTRACT = '1Contract_of_the_test_0123456789abcd'
const TEXT = { type: 'string', maxLength: 1_000 }
const [FINAL, FINDS_IT] = [{ effect: 'final', undo: null }, { object: 'document', depends_on: ['document'] }]
const IN = { document: '${input.document}' }
const once = (...key: string[]) => ({ key: ['${run.caseId}', ...key], ...FREE })
const YES = { approval: { when: 'always', by: 'role:operator', deadline: '1d', stand_in: 'role:administrator' } }
const says = (words: string) => ({ check: { read: 'words', with: { ...IN, find: words }, expect: '${output.count} > 0' } })

const contract = (price: string): string => `# Contract 🎉\n\nWe deliver for **${price}** until Friday.\n\n| Piece | Price |\n| --- | --- |\n| Bolt | ${price} |\n\nThe price of ${price} holds for a year.`
/** `more`: what has happened in the document before the run. */
const caseOf = (id: string, title: string, answers: object[], expected: object, { price = '9,400 EUR', more = [] as object[] } = {}): [string, string] => [`tests/${id}.yaml`, JSON.stringify({
  id, title, workflow: 'price', start: { office: { did: [{ command: 'file', id: CONTRACT, in: 'mia', name: 'Contract', type: 'document', text: contract(price) }, ...more] } },
  input: { order: 'A-1', old: '9,400 EUR', new: '9,900 EUR' }, ...(answers.length > 0 && { answers }), expect: expected,
})]
const files = packageOf(officeFiles(
  ['ontology/objects/document.yaml', JSON.stringify({ id: 'document', title: 'Document', description: 'A document of the office.', key: ['document'], fields: { document: { type: 'string' }, state: { type: 'string' }, text: { type: 'string' } }, source: { kind: 'service', ref: GOOGLE }, valid: { from: '2026-01-01', until: null }, state: 'approved', owner: 'role:shop-lead' })],
  entry('words', { action: 'find-in-document', title: 'Where it says so', takes: ['document', 'find'], values: {}, decides: { object: 'document' } }),
  entry('paper', { action: 'read-document', title: 'What the contract says', takes: ['document', 'comments'], values: {}, decides: { object: 'document' } }),
  entry('as-file', { action: 'save-as', title: 'The contract as a file', takes: ['document', 'format'], values: {} }),
  entry('reword', { action: 'replace-text', title: 'Write the new price', takes: ['document', 'find', 'text'], values: {}, undo: 'back', decides: { ...FINDS_IT, ...once('${input.text}'), ...YES, ...says('${input.text}') } }),
  entry('row', { action: 'add-table-row', title: 'Write a row', takes: ['document', 'block', 'rows'], values: {}, undo: 'back', decides: { ...FINDS_IT, ...once('${input.block}'), ...YES, check: { read: 'paper', with: IN, expect: 'true' } } }),
  entry('say', { action: 'write-comment', title: 'Write a comment', takes: ['document', 'block', 'text'], values: {}, undo: 'unsay', decides: { ...FINDS_IT, ...once('${input.block}'), check: { read: 'paper', with: IN, expect: 'true' } } }),
  entry('unsay', { action: 'take-comment-back', title: 'Take the comment away', takes: ['document', 'comment'], values: {}, decides: { ...FINAL, ...once('${input.comment}'), check: { read: 'paper', with: IN, expect: 'true' } } }),
  entry('back', { action: 'put-text-back', title: 'As it was', takes: ['document', 'before'], values: {}, decides: { ...FINAL, ...once('${input.before.steps}'), check: { read: 'paper', with: IN, expect: 'true' } } }),
  ['workflows/price.yaml', JSON.stringify({
    id: 'price', title: 'A new price', time_zone: 'Europe/Berlin', case: { key: '${input.order}' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { type: 'object', properties: { order: TEXT, old: TEXT, new: TEXT }, required: ['order', 'old', 'new'] },
    steps: [
      { id: 'reword', title: 'Write the new price', kind: 'action', action: 'reword', with: { document: CONTRACT, find: '${input.old}', text: '${input.new}' }, on_failure: 'stop' },
      { id: 'table', title: 'Look for the table', kind: 'read', read: 'words', with: { document: CONTRACT, find: 'Bolt' } },
      { id: 'rows', title: 'Below this row', kind: 'each', items: '${steps.table.output.places}', at_once: 1, max: 5, steps: [
        { id: 'row', title: 'Write a row', kind: 'action', action: 'row', with: { document: CONTRACT, block: '${item.block}', rows: [{ cells: [{ column: 'Piece', text: 'Nut' }, { column: 'Price', text: '7 EUR' }] }] }, on_failure: 'stop' },
      ] },
      { id: 'sentence', title: 'Look for the sentence', kind: 'read', read: 'words', with: { document: CONTRACT, find: 'We deliver' } },
      { id: 'comments', title: 'Beside the sentence', kind: 'each', items: '${steps.sentence.output.places}', at_once: 1, max: 5, steps: [
        { id: 'say', title: 'Say why', kind: 'action', action: 'say', with: { document: CONTRACT, block: '${item.block}', text: 'New for ${input.order}: ${input.new}' }, on_failure: 'stop' },
      ] },
      { id: 'look', title: 'Look at it', kind: 'read', read: 'paper', with: { document: CONTRACT, comments: 'all' } },
      { id: 'pdf', title: 'As a PDF', kind: 'read', read: 'as-file', with: { document: CONTRACT, format: 'pdf' } },
      { id: 'over', title: 'It stands there', kind: 'end', result: 'written' },
    ],
    output: { text: '${steps.look.output.text}', comments: '${steps.look.output.comments}', count: '${steps.reword.output.count}', name: '${steps.pdf.output.name}' },
    on_failure: { steps: [{ id: 'back', title: 'Put the price back', kind: 'action', action: 'back', when: 'not is_missing(${steps.reword.output.before})', with: { document: CONTRACT, before: '${steps.reword.output.before}' }, on_failure: 'continue' }] },
    deadline: '10d',
  })],
  caseOf('written', 'The price stands at three places, in the new row and in a comment, and the rest is as it was', [{ step: 'reword', by: 'role:operator', answer: 'yes' }, { step: 'row', by: 'role:operator', answer: 'yes' }], {
    result: 'written',
    output: ['${output.count} == 3', 'not contains(${output.text}, "9,400 EUR")', 'contains(${output.text}, "We deliver for **9,900 EUR** until Friday.")', 'contains(${output.text}, "| Bolt | 9,900 EUR |")', 'contains(${output.text}, "| Nut | 7 EUR |")',
      'contains(${output.text}, "# Contract 🎉")', 'len(${output.comments}) == 1', '${output.name} == "Contract.pdf"'],
    actions: [{ action: 'reword', times: 1 }, { action: 'row', times: 1 }, { action: 'say', times: 1, with: { text: 'New for A-1: 9,900 EUR' } }, { action: 'back', times: 0 }],
  }),
  caseOf('said-no', 'After a no nothing is written', [{ step: 'reword', by: 'role:operator', answer: 'no', reason: 'The price is wrong.' }], { state: 'failed', actions: [{ action: 'reword', times: 0 }, { action: 'row', times: 0 }, { action: 'back', times: 0 }] }),
  caseOf('no-row', 'When somebody says no to the row, the price of before comes back', [{ step: 'reword', by: 'role:operator', answer: 'yes' }, { step: 'row', by: 'role:operator', answer: 'no', reason: 'No nuts.' }], { state: 'failed', actions: [{ action: 'reword', times: 1 }, { action: 'row', times: 0 }, { action: 'say', times: 0 }, { action: 'back', times: 1 }] }),
  caseOf('other-price', 'A contract with another price is left alone', [], { state: 'failed', actions: [{ action: 'reword', times: 0 }, { action: 'row', times: 0 }] }, { price: '8,000 EUR' }),
))
// `packageOf` writes a test of its own for packages without one
files.delete('tests/comes-back.yaml')

let [world, apps, bench, pkg]: [BenchWorld, FakeApps, ProgramBench, AgentPackage] = [] as never
beforeAll(async () => {
  ;[world, apps] = await Promise.all([startBenchWorld(), startFakeApps({ port: 0 })])
  world.installation.env.GOOGLE_CLIENT = DEV_GOOGLE.client.clientSecret
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems, null, 1))
  pkg = read.package.model
  const actions = ['find-in-document', 'read-document', 'save-as', 'replace-text', 'add-table-row', 'write-comment', 'take-comment-back', 'put-text-back']
  const office = JSON.stringify({ kind: 'app', settings: { app: GOOGLE, sign_in: { area: { client_id: DEV_GOOGLE.client.clientId } }, actions, made_up: apps.url }, secret: { env: 'GOOGLE_CLIENT' }, test: { worlds: `${apps.url}/_dev/worlds`, system: 'google', account: 'mia' } })
  bench = world.bench({}, world.settings((text) => text.replace(/ {4}connections:\n {6}ledgerly:\n(?: {8}.*\n)+/, `    features: [connections, files]\n    connections:\n      office: ${office}\n`)))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([world?.stop(), apps?.stop()])
}, 60_000)

const saysOf = ({ test: id, result, problem, failures }: TestResult) => [id, result, problem && `${problem.code}: ${problem.message}`, failures.map(({ message }) => message)]

test('each test of the package passes with a Google of its own, and the one that everybody uses has no contract', async () => {
  const { results } = await runTests(bench, pkg)
  expect(results.map(saysOf)).toEqual(['no-row', 'other-price', 'said-no', 'written'].map((id) => [id, 'passed', null, []]))
  expect((apps.state('google') as { documents: Array<{ id: string }> }).documents.filter(({ id }) => id === CONTRACT)).toEqual([])
  expect(await (await fetch(`${apps.url}/_dev/worlds`)).json()).toMatchObject({ worlds: [] })
}, 90_000)
