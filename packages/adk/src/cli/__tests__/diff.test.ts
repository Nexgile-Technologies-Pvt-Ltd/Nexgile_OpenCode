import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { difference } from '../text.ts'
import { buildCli, type TestCli } from './cli.ts'
import { edit, FIXTURES, refund } from './exit-codes.ts'

// the command line starts anew for each command, and a machine can be busy
setDefaultTimeout(60_000)

let cli: TestCli
let cwd: string
let n = 0
beforeAll(async () => {
  cli = await buildCli()
})
afterAll(() => cli.remove())
beforeEach(() => {
  cwd = join(cli.folder, `test ${++n}`)
  mkdirSync(cwd)
  refund(join(cwd, 'a'))
  refund(join(cwd, 'b'))
})
const call = (...args: string[]) => cli.call(['diff', ...args], { cwd })
const LIMIT = 'riskier action.limit changed in book-refund: max "5000.00" -> "8000.00"'
const action = () => join(cwd, 'b/ontology/actions/book-refund.yaml')

test('two that mean the same: another form is no change', async () => {
  expect(await call('a', 'b')).toMatchObject({ exit: 0, out: '', error: 'refund 1.0.0 to refund 1.0.0: nothing means anything else.\n' })
  edit(join(cwd, 'b/connections.yaml'), '', '# our systems\r\n')
  expect((await call('a', 'b', '--refuse-riskier')).error).toEndWith('nothing means anything else. Only the form is different in connections.yaml.\n')
})

test('archives of build and sign, folders, and the folder where somebody stands, in any mix', async () => {
  edit(action(), '5000.00', '8000.00')
  const made = async (...args: string[]) => expect((await cli.call(args, { cwd })).exit).toBe(0)
  await made('keygen', 'k.pem')
  await made('build', 'a', '--out', 'a.tar.gz')
  await made('sign', 'b', '--out', 'b.release.tar.gz', '--released-by', 'person:mia@acme.test', '--key-file', 'k.pem')
  expect((await call('a.tar.gz', 'b.release.tar.gz')).out).toBe(`b.release.tar.gz/ontology/actions/book-refund.yaml:22:8 ${LIMIT}\n`)
  expect((await cli.call(['diff', '../a.tar.gz'], { cwd: join(cwd, 'b') })).out).toBe(`ontology/actions/book-refund.yaml:22:8 ${LIMIT}\n`)
  expect((await call('b.release.tar.gz', 'a')).out).toBe(`a/ontology/actions/book-refund.yaml:22:8 ${LIMIT.replace('riskier', 'safer').replace('"5000.00" -> "8000.00"', '"8000.00" -> "5000.00"')}\n`)
})

test('the riskier ones come first; JSON has every value whole, and numbers for a script', async () => {
  edit(action(), '5000.00', '8000.00')
  edit(join(cwd, 'b/agents/letter-reader.yaml'), 'never decide', 'always decide')
  const { json, exit } = await call('a', 'b', '--json')
  expect(exit).toBe(0)
  expect(json.changes.map(({ key, risk, shown, line }: Record<string, unknown>) => ({ key, risk, shown, line }))).toEqual([
    { key: 'action.limit', risk: 'riskier', shown: 'b/ontology/actions/book-refund.yaml', line: 22 },
    { key: 'agent.role', risk: 'neutral', shown: 'b/agents/letter-reader.yaml', line: 3 },
  ])
  expect(json.changes[0]).toMatchObject({ file: 'ontology/actions/book-refund.yaml', before: { max: '5000.00', per: 'day' }, after: { max: '8000.00', per: 'day' } })
  expect(json.counts).toEqual({ riskier: 1, unclear: 0, neutral: 1, safer: 0 })
  // a long text shows the words around the place, and a person finds them
  expect((await call('a', 'b')).out.split('\n')[1]).toBe('b/agents/letter-reader.yaml:3:7 neutral agent.role changed in letter-reader: "... refunds, and you never decide about them." -> "... refunds, and you always decide about them."')
})

test('what was added, removed, renamed and moved, each with its place', async () => {
  const workflow = join(cwd, 'b/workflows/refund.yaml')
  edit(workflow, '  - id: decide\n', '  - { id: again, title: Look once more, kind: read, read: get-invoice, with: { invoiceId: "${input.invoiceId}" } }\n\n  - id: decide\n')
  rmSync(join(cwd, 'b/tests/small-refund.yaml'))
  const { out } = await call('a', 'b')
  expect(out).toContain('a/tests/small-refund.yaml:1:1 riskier test removed: small-refund\n')
  expect(out).toMatch(/^b\/workflows\/refund\.yaml:37:\d+ \w+ step added in refund: again$/m)

  refund(join(cwd, 'c'))
  renameSync(join(cwd, 'c/ontology/rules/refund-allowed.yaml'), join(cwd, 'c/ontology/rules/may-refund.yaml'))
  edit(join(cwd, 'c/ontology/rules/may-refund.yaml'), 'refund-allowed', 'may-refund')
  edit(join(cwd, 'c/workflows/refund.yaml'), 'rule: refund-allowed', 'rule: may-refund')
  expect((await call('a', 'c')).out).toMatch(/^c\/ontology\/rules\/may-refund\.yaml:1:\d+ neutral rule renamed: "refund-allowed" -> "may-refund"\n$/)
})

test('an action with another name is no harmless change: the line and a sentence say it, and a build server stops', async () => {
  const names = [['ontology/actions/book-refund.yaml', 'ontology/actions/pay-back.yaml']] as const
  for (const [from, to] of names) renameSync(join(cwd, 'b', from), join(cwd, 'b', to))
  for (const file of ['ontology/actions/pay-back.yaml', 'workflows/refund.yaml', 'policies/refund.cedar']) writeFileSync(join(cwd, 'b', file), readFileSync(join(cwd, 'b', file), 'utf8').replaceAll('book-refund', 'pay-back'))
  const { exit, out, error } = await call('a', 'b', '--refuse-riskier')
  expect(exit).toBe(1)
  expect(out).toContain('b/ontology/actions/pay-back.yaml:1:1 unclear action renamed: "book-refund" -> "pay-back"\n')
  expect(error).toContain('An action, an agent or a workflow with another name is a new one for the Runtime: what was done under the old name counts no more, limits begin anew, and a stop for the old name does not hold.\n')
  // another name of a rule says none of it
  refund(join(cwd, 'c'))
  edit(join(cwd, 'c/ontology/rules/refund-allowed.yaml'), 'id: not-paid', 'id: unpaid')
  expect((await call('a', 'c', '--refuse-riskier')).error).toBe('refund 1.0.0 to refund 1.0.0: 1 neutral.\n')
})

test('a side with an error is not compared: its mistakes are named, on the error output', async () => {
  edit(action(), 'per: day', 'per: fortnight')
  const { exit, out, error } = await call('a', 'b')
  expect({ exit, out }).toEqual({ exit: 1, out: '' })
  expect(error).toStartWith('b/ontology/actions/book-refund.yaml:22:')
  writeFileSync(join(cwd, 'x.tar.gz'), 'no archive')
  const broken = await call('x.tar.gz', 'a')
  expect(broken.exit).toBe(1)
  expect(broken.error).toStartWith('x.tar.gz ')
})

test('the example with every field of the format, in both directions: each line has the same form', async () => {
  cpSync(join(FIXTURES, 'everything'), join(cwd, 'e'), { recursive: true })
  for (const [from, to] of [['a', 'e'], ['e', 'a']] as const) {
    const { exit, out } = await call(from, to)
    expect(exit).toBe(0)
    for (const line of out.trimEnd().split('\n')) expect(line).toMatch(/^[ae]\/[\w./-]+(?::\d+:\d+)? (?:riskier|unclear|neutral|safer) [a-z_.]+ (?:added|removed|changed|moved|renamed)(?: in [^:]+)?(?:: .+)?$/)
  }
})

test('more changes than anybody reads: the riskier one is there, the numbers count all, and it takes seconds', async () => {
  const list = (first: number) => Array.from({ length: 160 }, (_, field) => `    f${field}: { type: string, enum: [${Array.from({ length: 100 }, (_, value) => `v${2 * value + first}`).join(', ')}] }`).join('\n')
  for (const [side, first] of [['a', 0], ['b', 1]] as const) edit(join(cwd, side, 'ontology/reads/get-invoice.yaml'), 'output:\n  type: object\n  properties:\n', `output:\n  type: object\n  properties:\n${list(first)}\n`)
  edit(action(), '5000.00', '8000.00')
  const began = performance.now()
  const { exit, out, error } = await call('a', 'b')
  expect(performance.now() - began).toBeLessThan(10_000)
  const lines = out.trimEnd().split('\n')
  expect({ exit, count: lines.length, first: lines[0] }).toEqual({ exit: 0, count: 20_001, first: `b/ontology/actions/book-refund.yaml:22:8 ${LIMIT}` })
  expect(error).toBe('refund 1.0.0 to refund 1.0.0: 1 riskier, 32000 unclear.\n12000 more changes are counted here and have no line of their own.\n')
})

test('the words of a difference', () => {
  expect(difference({ a: 1, b: { c: 'x', d: 2 } }, { a: 1, b: { c: 'y', d: 2 }, e: true }, 40)).toBe('b c "x" -> "y", e nothing -> true')
  const long = Array.from({ length: 4000 }, (_, i) => `word${i}`).join(' ')
  expect(difference(long, long.replace('word2000 ', 'other '), 100)).toBe('"... word1997 word1998 word1999 word2000 word2001 word2002 word2003 ..." -> "... word1997 word1998 word1999 other word2001 word2002 word2003 ..."')
  expect(difference(long, `${long} more`, 100)).toBe('"... word3996 word3997 word3998 word3999" -> "... word3996 word3997 word3998 word3999 more"')
  expect(difference('a'.repeat(5000), 'b'.repeat(5000), 20).length).toBeLessThan(50)
})
