/** `nexgile-agents map draft --from-document` as somebody has it, with a made-up vendor of models that answers and fails as real ones do. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { read, REFUNDS } from '@nexgile/agent-ontology/bench'
import type { BusinessMap } from '@nexgile/agent-ontology/entry'
import { MADE_UP_VERSION, startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { atTerminal } from '../../../../infra/dev/terminal.ts'
import { main } from '../main.ts'
import { buildMapCommand, entriesOf, type MapCommand } from './map-command.ts'

const KEY = 'made-up-key-of-a-model'
const NOTHING_COMPARED = { same: [], against: [], exceptions: [] }
let vendors: MadeUpVendors
let command: MapCommand
let root: string
beforeAll(async () => {
  ;[vendors, command] = await Promise.all([startVendors(), buildMapCommand()])
  root = join(command.folder, '..')
  writeFileSync(join(root, 'refunds.txt'), read('refunds.txt').text)
}, 30_000)
afterAll(async () => {
  command?.remove()
  await vendors?.close()
})
beforeEach(async () => {
  vendors.reset()
  rmSync(command.folder, { recursive: true })
  expect((await command.call(['init', command.folder], {})).exit).toBe(0)
})
const says = (answer: unknown) => ({ kind: 'text' as const, text: JSON.stringify(answer).match(/[\s\S]{1,700}/g)! })
const model = () => ['--model', 'made-up-1', '--model-service', `${vendors.address}/v1/`, '--model-key', 'MODEL_KEY']
const args = (...more: string[]) => ['map', 'draft', command.folder, '--from-document', 'refunds.txt', ...more]
const draft = (...more: string[]) => command.call(args(...more), { MODEL_KEY: KEY })
const map = () => JSON.parse(command.files()['.nexgile-map.json']!) as BusinessMap
const KEPT = '.nexgile/documents.json'
/** Asked again at once, and not after some seconds. */
const NOW = { 'retry-after': '0' }

test('without a model it says how long the documents are. Without a yes it says what a model would read, and nothing is sent', async () => {
  const before = command.files()
  const looked = await draft()
  expect(looked).toEqual({ exit: 0, out: expect.stringMatching(/^refunds\.txt {2}4 pages, \d+ paragraphs\n$/), error: expect.stringContaining('1 document. Nothing was sent and nothing was written. A model has to read them') })
  const asked = await draft(...model())
  expect(asked).toEqual({ exit: 2, out: '', error: expect.stringMatching(/^The model "made-up-1" would get 2 questions, with about [\d,]+ tokens in and [\d,]+ out\..* Nothing was sent\. .* 127\.0\.0\.1:\d+, add --yes\.\n$/) })
  expect(vendors.seen).toEqual([])
  expect(command.files()).toEqual(before)
})

test('the same drafts as the Runtime makes with the same answers. The second time no model is asked and no file changes', async () => {
  vendors.plan(says(REFUNDS), says({ ...NOTHING_COMPARED, against: [{ rules: [4, 15], about: 'from which amount the head of finance approves' }] }))
  const { exit, out, error } = await draft(...model(), '--yes')
  expect(exit).toBe(0)
  expect(out.split('\n')).toContain('shop/ontology/rules/who-approves-a-refund.yaml')
  for (const part of ['Reading the documents: 0 of 1\n', '16 rules: 12 can be computed, and 4 are decided by a person.\n- ', '- Who approves a refund (refunds.txt, page 2)\n    “', '\n    = ', 'Who is responsible for what the map says about this document?', 'answered 2 questions with 2,000 tokens in and 50 out.']) expect(error).toContain(part)
  const [first] = vendors.seen
  expect(first).toMatchObject({ path: '/v1/chat/completions', body: { model: 'made-up-1', stream: true, max_tokens: 32_384 } })
  expect(first!.headers.authorization).toBe(`Bearer ${KEY}`)
  expect(Object.values(command.files()).join('\n') + out + error).not.toContain(KEY)
  if (process.platform !== 'win32') expect(statSync(join(command.folder, KEPT)).mode & 0o777).toBe(0o600)

  const files = command.files()
  const again = await draft(...model(), '--yes')
  expect(again).toEqual({ exit: 0, out: '', error: expect.stringMatching(/\n0 new drafts, 0 changed, \d+ as before\.\n[\s\S]*Everything was answered before, so no model was asked\./) })
  // nothing would be sent, so nobody has to say yes
  expect(await draft(...model())).toEqual(again)
  expect(vendors.seen).toHaveLength(2)
  expect(command.files()).toEqual(files)

  // the program of the Runtime, with the same answers
  vendors.plan(says(REFUNDS), says({ ...NOTHING_COMPARED, against: [{ rules: [4, 15], about: 'from which amount the head of finance approves' }] }))
  writeFileSync(join(root, 'models.yaml'), `models:\n  connections:\n    own: { kind: openai-compatible, address: "${vendors.address}/v1", key: { env: MODEL_KEY } }\n  areas:\n    finance:\n      main: { connection: own, model: made-up-1 }\n`)
  const said: string[] = []
  const theirs = join(root, 'theirs.json')
  expect(await main(['draft-map', '--document', join(root, 'refunds.txt'), '--models', join(root, 'models.yaml'), '--area', 'finance', '--out', theirs, '--yes'], { out: (text) => said.push(text), err: (text) => said.push(text) }, { MODEL_KEY: KEY })).toBe(0)
  expect(entriesOf(map())).toEqual(entriesOf(JSON.parse(readFileSync(theirs, 'utf8')) as BusinessMap))
  expect(map().entries.length).toBeGreaterThanOrEqual(16)
  expect(JSON.stringify(map())).toContain(MADE_UP_VERSION)
}, 30_000)

test('--owner and --from-day fill what the text leaves open, and the rules pass the check', async () => {
  vendors.plan(says(REFUNDS), says(NOTHING_COMPARED))
  const { exit, error } = await draft(...model(), '--yes', '--owner', 'role:finance-head', '--from-day', '2027-01-01')
  expect(exit).toBe(0)
  expect(error).not.toContain('--owner')
  const { entries } = map()
  for (const { content, open } of entries) {
    expect(content).toMatchObject({ owner: 'role:finance-head', valid: { from: expect.stringMatching(/^20\d\d-/) } })
    expect((open ?? []).filter(({ code }) => code === 'from_when')).toEqual([])
  }
  const check = await command.call(['check', command.folder], {})
  const wrong = check.out.split('\n').filter((line) => line.includes('ontology/rules/') && !line.includes(' warning '))
  expect(wrong).toEqual([])
})

test('the service stops in the middle: what was answered is kept, and the same command goes on from there', async () => {
  const before = Object.keys(command.files())
  vendors.plan(says(REFUNDS), ...Array.from({ length: 4 }, () => ({ kind: 'error' as const, status: 529, message: 'Overloaded', headers: NOW })))
  const broken = await draft(...model(), '--yes')
  expect(broken).toEqual({ exit: 4, out: '', error: expect.stringMatching(/127\.0\.0\.1:\d+ cannot answer now, with the status 529: Overloaded\. No entry was written\. What was answered so far is in shop\/\.nexgile\/documents\.json: the same command goes on from there\.\n$/) })
  expect(vendors.seen).toHaveLength(5)
  expect(Object.keys(command.files())).toEqual([KEPT, ...before].sort())
  vendors.reset()
  vendors.plan(says(NOTHING_COMPARED))
  expect((await draft(...model(), '--yes')).exit).toBe(0)
  expect(vendors.seen).toHaveLength(1)
  // another model has not said this
  vendors.plan(says(REFUNDS), says(NOTHING_COMPARED))
  const other = model()
  other[1] = 'made-up-2'
  expect((await draft(...other, '--yes')).exit).toBe(0)
  expect(vendors.seen).toHaveLength(3)
}, 30_000)

test('an answer that broke off, one that was too long and one that nobody can read are asked for again', async () => {
  vendors.plan({ kind: 'broken' }, { kind: 'error_in_stream', code: 'server_error', message: 'made up' }, says(REFUNDS), { kind: 'text', text: ['no JSON'] }, says(NOTHING_COMPARED))
  const { exit, error } = await draft(...model(), '--yes')
  expect([exit, error]).toEqual([0, expect.stringContaining('16 rules: ')])
  expect(vendors.seen).toHaveLength(5)
}, 40_000)

test.each([
  [401, 3, 'made-up-key-of-a-model is not known', /does not let this key use the model "made-up-1": … is not known/],
  [404, 1, 'The model made-up-1 does not exist', /answers with the status 404: The model made-up-1 does not exist/],
  [400, 1, '\u001b[2J\u202ehidden', /answers with the status 400: \\u001b\[2J\\u202ehidden/],
  [503, 4, 'busy', /cannot answer now, with the status 503: busy/],
] as const)('the status %d ends with %d, in the words of the service and without the key', async (status, exit, message, words) => {
  vendors.plan(...Array.from({ length: 4 }, () => ({ kind: 'error' as const, status, message, headers: NOW })))
  const ended = await draft(...model(), '--yes')
  expect(ended).toEqual({ exit, out: '', error: expect.stringMatching(words) })
  expect(ended.error).not.toContain(KEY)
  expect(vendors.seen).toHaveLength(status === 503 ? 4 : 1)
})

test('wrong use is said in one sentence, a key is never repeated, and nothing is sent', async () => {
  const service = ['--model-service', `${vendors.address}/v1`]
  const cases: Array<[string[], string]> = [
    [['--model', 'm'], '--model and --model-service belong together'],
    [['--model', 'm', ...service, '--model-key', 'sk-secret-word'], '--model-key takes the name of a variable'],
    [['--model', 'm', ...service, '--model-key', 'NOT_SET'], 'The variable NOT_SET is empty or not set.'],
    [['--model', 'm', '--model-service', 'http://models.example.com/v1'], '--model-service begins with http://, and others in the network could read the key and your documents.'],
    [['--model', 'm', '--model-service', 'https://mia:secret-word@models.example.com/v1'], '--model-service has more than an address in it.'],
    [['--choose', '*'], '--choose is for a service or a database.'],
    [['--from-document', 'other.txt', '--name', 'Handbook'], '--name is for one document.'],
    [['--from-document', 'https://example.com/a.txt'], 'Nothing is loaded from the network here.'],
  ]
  for (const [more, says] of cases) {
    const { exit, out, error } = await draft(...more, '--yes')
    expect({ more, exit, out }).toEqual({ more, exit: 2, out: '' })
    expect(error).toContain(says)
    expect(error).not.toContain('secret-word')
  }
  expect(vendors.seen).toEqual([])
  // nothing listens there: said at once
  const nobody = await draft('--model', 'm', '--model-service', 'http://127.0.0.1:9/v1', '--yes')
  expect([nobody.exit, nobody.error]).toEqual([4, expect.stringContaining('Cannot reach 127.0.0.1:9: nothing listens there (ECONNREFUSED). No entry was written.\n')])
}, 30_000)

test.skipIf(process.platform === 'win32')('at a terminal it asks before a word is sent', async () => {
  const typed = (answer: string) => atTerminal(['node', command.program, ...args(...model())], { cwd: root, env: { MODEL_KEY: KEY }, asks: /Type yes:$/, answers: [answer] })
  const no = await typed('no')
  expect(no).toEqual({ exit: 0, said: expect.stringMatching(/refunds\.txt {2}4 pages, .*\nThe model "made-up-1" would get 2 questions[\s\S]*Send the words of this document to 127\.0\.0\.1:\d+\? Type yes: no\nNothing was sent and nothing was written\.\n$/) })
  expect(vendors.seen).toEqual([])
  vendors.plan(says(REFUNDS), says(NOTHING_COMPARED))
  expect(await typed('yes')).toEqual({ exit: 0, said: expect.stringContaining('16 rules: ') })
  expect(vendors.seen).toHaveLength(2)
}, 30_000)
