/** `tests make` on the example "refund". Which tests are made: `packages/agent-spec/src/make-tests/__tests__`. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildCli, type Ended, type TestCli } from './cli.ts'
import { edit, refund } from './exit-codes.ts'

// each test starts the command several times, and it reads a whole package each time
setDefaultTimeout(30_000)
const RULE = 'ontology/rules/refund-allowed.yaml'
let cli: TestCli
let at = 0
beforeAll(async () => {
  cli = await buildCli()
})
afterAll(() => cli.remove())

function example() {
  const cwd = join(cli.folder, `package ${++at}`)
  mkdirSync(cwd, { recursive: true })
  refund(cwd)
  const path = (file: string) => join(cwd, file)
  return {
    path,
    read: (file: string) => readFileSync(path(file), 'utf8'),
    tests: () => Object.fromEntries(readdirSync(path('tests')).sort().map((name) => [`tests/${name}`, readFileSync(path(`tests/${name}`), 'utf8')])),
    make: (...args: string[]): Promise<Ended> => cli.call(['tests', 'make', ...args], { cwd }),
    check: () => cli.call(['check'], { cwd }),
  }
}
const lines = ({ out }: Ended) => out.split('\n').filter(Boolean)
/** The file of the made test with this title. */
const fileOf = (tests: Record<string, string>, title: string): string => Object.entries(tests).find(([, text]) => text.includes(`\ntitle: "${title}"\n`))![0]

test('writes the tests, a second time changes nothing, and "check" finds no mistake in them', async () => {
  const { make, tests, check } = example()
  const byHand = tests()
  const first = await make()
  expect([first.exit, lines(first).length]).toEqual([0, Object.keys(tests()).length - Object.keys(byHand).length])
  expect(first.error).toMatch(/^rule:refund-allowed: \d+ tests\.\n/)
  expect(first.error).toMatch(/\n0 changed, 0 removed, \d+ new\.\n$/)
  expect(tests()).toMatchObject(byHand)
  expect((await check()).out).toEndWith(' files, no findings.\n')

  const before = tests()
  const again = await make('--json')
  expect([again.exit, again.json.written, again.json.removed, again.json.news]).toEqual([0, [], [], []])
  expect(tests()).toEqual(before)
  expect((await make('--check')).exit).toBe(0)
})

test('a rule changes: --check ends with 1 and names the test that expects something else, and nothing is written before somebody says so', async () => {
  const { make, tests, path } = example()
  await make()
  const before = tests()
  edit(path(RULE), 'at_most: "5000.00"', 'less: "5000.00"')
  const checked = await make('--check')
  const file = fileOf(before, 'refund-allowed: amount 5000.00, status paid')
  expect(checked.exit).toBe(1)
  expect(lines(checked)[0]).toStartWith(`${file} changed refund-allowed: amount 5000.00, status paid: state "done" -> "failed"`)
  expect(tests()).toEqual(before)

  const written = await make('--json')
  expect([written.exit, written.json.written.includes(file)]).toEqual([0, true])
  expect(tests()[file]).toContain('state: failed')
  expect((await make('--check')).exit).toBe(0)
})

test('a test by hand, and a made one that a person has changed, stay byte for byte', async () => {
  const { make, tests, path } = example()
  await make()
  const file = fileOf(tests(), 'refund-allowed: amount 5000.01, status paid')
  writeFileSync(path(file), `# Finance asked for this one.\n${tests()[file]!.replace('\nexpect:', '\nmust: false\nexpect:')}`)
  const mine = tests()[file]
  edit(path(RULE), 'reason: Finance decides', 'reason: The head of finance decides')
  const made = await make()
  expect(made.exit).toBe(0)
  expect(tests()[file]).toBe(mine)
  expect(made.error).toContain('1 made test changed by hand: left as they are.')
  expect(made.error).toContain(`${file} was made from something that has changed.`)
})

test('the tests of a rule that waits for its approval stay', async () => {
  const { make, tests, path } = example()
  await make('--only', 'rule:refund-allowed')
  const before = tests()
  edit(path(RULE), 'state: approved', 'state: draft')
  const waiting = await make('--only', 'rule:refund-allowed')
  expect(waiting.error).toContain('of a rule or an action that is not approved now: left as they are.')
  expect(tests()).toEqual(before)
})

test('only one entry, and fewer of them', async () => {
  const { make } = example()
  const made = await make('--only', 'rule:refund-allowed', '--most', '10', '--json')
  expect(made.json.entries.map(({ entry }: { entry: string }) => entry)).toEqual(['rule:refund-allowed'])
  expect(made.json.entries[0].tests).toBeLessThanOrEqual(10)
  expect(made.json.entries[0].notes.join(' ')).toContain('10')
  expect((await make('--most', '0')).exit).toBe(2)
})

test('an output of the rule gets another name: old tests that do not fit any more do not stop the command', async () => {
  const { make, path, read, check } = example()
  await make()
  writeFileSync(path(RULE), read(RULE).replaceAll('reason', 'because'))
  const wrongTests = async () => lines(await check()).filter((line) => line.startsWith('tests/refund-allowed-')).length
  expect(await wrongTests()).toBeGreaterThan(10)
  expect((await make()).exit).toBe(0)
  expect(await wrongTests()).toBe(0)
})

test('a mistake in the rule itself stops the command, and nothing is written', async () => {
  const { make, tests, path } = example()
  const before = tests()
  edit(path(RULE), 'at_most: "5000.00"', 'at_most: soon')
  const made = await make()
  expect([made.exit, tests()]).toEqual([1, before])
  expect(made.out + made.error).toContain(`${RULE}:20:`)
})

test('more tests than a package can have: nothing is written, and it says which number fits', async () => {
  const { make, tests, path, check } = example()
  const table = (id: string, rows: number) => `id: ${id}
title: Who decides
description: Each country has its own office.
input: { type: object, properties: { country: { type: string } }, required: [country] }
output: { type: object, properties: { office: { type: string } }, required: [office] }
table:
  fits: first
  rows:
${Array.from({ length: rows }, (_, row) => `    - { id: row-${row}, when: { country: C${row} }, then: { office: O${row} } }`).join('\n')}
    - { id: others, when: {}, then: { office: none } }
source: { kind: person, ref: "person:mia@acme.test" }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
state: approved
`
  const sizes = [450, 450, 100]
  sizes.forEach((rows, index) => writeFileSync(path(`ontology/rules/office-${index}.yaml`), table(`office-${index}`, rows)))
  const before = tests()
  const all = await make('--most', '1000')
  expect(all.out).toBe('')
  const [, would, room, most] = /The package would have (\d+) tests, and there is room for (\d+)\. Nothing was written\. They fit with --most (\d+)\. Or name the most important rules and actions with --only\.\n$/.exec(all.error) ?? []
  expect([all.exit, Number(would) > 1_000, room]).toEqual([1, true, '1000'])
  expect(tests()).toEqual(before)
  expect((await make('--most', '1000', '--json')).json.error.code).toBe('too_many_tests')
  expect((await make('--most', '1000', '--check')).exit).toBe(1)
  // one more is too many, and what it says fits
  expect((await make('--most', String(Number(most) + 1))).exit).toBe(1)
  expect((await make('--most', most!)).exit).toBe(0)
  expect(Object.keys(tests()).length).toBeGreaterThan(900)
  expect(Object.keys(tests()).length).toBeLessThanOrEqual(1_000)
  expect((await check()).error).not.toContain('At most')
}, 60_000)
