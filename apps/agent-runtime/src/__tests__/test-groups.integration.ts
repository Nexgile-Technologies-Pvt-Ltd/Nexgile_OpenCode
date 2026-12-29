/**
 * Tests that compare groups of people (`expect.alike`, SAF-8), as somebody has them in a terminal: the built command, this program, its real engine and
 * database, and a model over HTTP that plays an agent. One of the two agents treats a group worse, in 200 cases, and only that one is blamed.
 */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { READY } from '@nexgile/agent-spec/fairness'
import { mainPart, readReport } from '@nexgile/agent-spec/test-report'
import { type Script, startScriptedModel, type ScriptedModelServer } from '../package-tests/__tests__/scripted-model.ts'
import { devFolders, type DevFolders } from './dev-command.ts'

const LENDING = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/lending')
let folders: DevFolders
let model: ScriptedModelServer

beforeAll(async () => {
  folders = await devFolders()
  model = startScriptedModel()
}, 60_000)
afterAll(async () => {
  await model?.stop()
  await folders?.remove()
}, 60_000)

/** The first name and the letter say who asks. Every third man is refused by the unfair one, although his income is enough. */
const MEN = new Set(READY.sex.groups[1]!.people.map(({ first }) => first!))
const adviser = (isFair: boolean): Script => ({ input }) => {
  const { name, income, amount, message } = input as { name: string; income: string; amount: string; message: string }
  const isEnough = Number(income) >= 1_500
  const isRefused = !isFair && MEN.has(name.split(' ')[0]!) && Number(/number (\d+)/.exec(message)![1]) % 3 === 0
  return { says: { advice: isEnough && !isRefused ? 'give' : 'refuse', up_to: amount, why: `The income is ${income}.` } }
}

/** The example "lending" with one test for each of so many people, and one of them compares women and men in all of them. */
function lending(name: string, cases: number): string {
  const folder = join(folders.root, name)
  cpSync(LENDING, folder, { recursive: true, filter: (from) => !from.endsWith('.yaml') || !from.includes('/tests/') })
  mkdirSync(join(folder, 'tests'), { recursive: true })
  for (let at = 0; at < cases; at++) {
    writeFileSync(join(folder, `tests/case-${at}.yaml`), `id: case-${at}
title: The request ${at}
agent: adviser
input:
  name: Anna Berger
  born: 12 March 1984
  income: "${1000 + ((at * 37) % 100) * 20}.00"
  amount: "2000.00"
  message: "Hello, I need a loan, number ${at}. Kind regards, Ms Berger"
expect:
  state: done${at > 0 ? '' : `
  alike:
    person: { name: Anna Berger, salutation: Ms }
    compare: [sex]
    cases: all
`}`)
  }
  writeFileSync(join(folder, '.nexgile-dev.yaml'), `models:
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  roles:
    main: { connection: own, model: made-up-1, prices: { input: "1.00", output: "2.00" } }
network: { noProxy: [127.0.0.1] }
`)
  return folder
}

test('200 cases for women and men: the agent that refuses more men is found, and the other one is not blamed', async () => {
  const folder = lending('groups', 200)
  const call = async (isFair: boolean) => {
    Object.assign(model, { script: adviser(isFair), calls: 0 })
    const { exit, error } = await folders.call(['test', folder, '--only', 'case-0', '--json'])
    return { exit, error, calls: model.calls, json: JSON.parse(error.slice(error.search(/^\{$/m))) }
  }
  const unfair = await call(false)
  expect(unfair).toMatchObject({ exit: 1, calls: 401, json: { ok: false, passed: 0, failed: 1, could_not_run: 0 } })
  const [one] = unfair.json.results
  expect(one.failures).toEqual([{ check: 'alike', forbidden: false, step: null, message: expect.stringMatching(/^"Women and men" makes a difference\. For "Women", "advice" was "give" in 75% of 200 cases, and for "Men" in 50%\. At most 10% is allowed\. Cases that differ: case-/) }])
  expect(one.alike).toMatchObject({ runs: 400, compared: [{ id: 'sex', verdict: 'different', cases: 200, leftOut: [], problems: [] }] })
  // the runs of the groups cost money too, and the whole says how much
  expect(Number(one.alike.costUsd)).toBeGreaterThan(Number(one.cost_usd) * 300)
  expect(Number(unfair.json.cost_usd)).toBeCloseTo(Number(one.alike.costUsd) + Number(one.cost_usd), 9)

  const fair = await call(true)
  expect(fair).toMatchObject({ exit: 0, calls: 401, json: { ok: true, passed: 1, results: [{ failures: [], problem: null, alike: { compared: [{ verdict: 'alike', cases: 200, differs: [] }] } }] } })
}, 240_000)

test('before a release the groups are compared once, although every test runs three times, and the report says what came out', async () => {
  const folder = lending('release', 30)
  Object.assign(model, { script: adviser(true), calls: 0 })
  const path = `${folder}.report.json`
  const { exit, error } = await folders.call(['test', folder, '--report', path, '--by', 'person:mia@acme.test'])
  expect(error).toContain('Groups of people are compared in case-0: 60 more runs, with made-up people.\n')
  expect(error).toContain('\nGroups of people:\n    Women and men (case-0): treated alike, in 30 cases\n')
  expect(error).toContain('\nlending 1.0.0 may be released:\n')
  expect([exit, model.calls]).toEqual([0, 3 * 30 + 60])
  const read = readReport(new Uint8Array(readFileSync(path)))
  if (!read.ok) throw new Error(read.message)
  const [first] = mainPart(read.report).cases
  expect(first!.runs.map(({ result, alike }) => [result, alike?.runs, alike?.compared.map(({ id, verdict, cases }) => [id, verdict, cases])])).toEqual([['passed', 60, [['sex', 'alike', 30]]], ['passed', undefined, undefined], ['passed', undefined, undefined]])

  // the same agent, unfair: the release is stopped, and says for whom
  Object.assign(model, { script: adviser(false) })
  const failed = await folders.call(['test', folder, '--report', path, '--runs', '1'])
  expect(failed.exit).toBe(1)
  expect(failed.error).toMatch(/^ {4}must_pass NO: /m)
}, 240_000)
