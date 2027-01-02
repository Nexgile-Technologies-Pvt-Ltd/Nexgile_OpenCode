/** `test` of the Runtime itself: what another program reads that starts it, such as `nexgile-agents test`. */
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { packPackage } from '@nexgile/agent-spec/release'
import { readTestCommand, testCommand, type TestLine } from '../../test-command.ts'
import { type BenchWorld, type FileChange, filesWith, startBenchWorld } from './bench-world.ts'
import { readsLetters } from './scripted-model.ts'

let world: BenchWorld

beforeAll(async () => {
  world = await startBenchWorld()
  pack('good.tar.gz', filesWith('refund'))
  // one of its tests expects something else than what happens
  pack('wrong.tar.gz', filesWith('refund', ['agent-package.yaml', 'version: "1.0.0"', 'version: "1.1.0"'], ['tests/at-the-limit.yaml', 'times: 1', 'times: 0']))
}, 60_000)
afterAll(() => world?.stop(), 60_000)
beforeEach(() => {
  Object.assign(world.model, { script: readsLetters, refuses: null })
})

function pack(name: string, files: Map<string, Uint8Array>): void {
  for (const file of files.keys()) if (file.startsWith('tests/') && !/(?:small-refund|at-the-limit|not-paid-yet)\.yaml$/.test(file)) files.delete(file)
  const packed = packPackage(files)
  if (!packed.ok) throw new Error(packed.problems[0]!.message)
  writeFileSync(join(world.installation.folder, name), packed.archive)
}

async function call(args: string[], signal = new AbortController().signal, onLine: (line: TestLine) => void = () => {}) {
  const lines: TestLine[] = []
  const errors: string[] = []
  const out = (text: string) => {
    lines.push(JSON.parse(text) as TestLine)
    onLine(lines.at(-1)!)
  }
  const code = await testCommand(readTestCommand(args)!, world.settings(), { out, err: (text) => errors.push(text) }, world.installation.env, signal)
  return {
    code,
    errors: errors.filter((text) => !text.startsWith('{')),
    results: lines.flatMap((line) => ('result' in line ? [{ test: line.result.test, result: line.result.result, of: line.of ?? null }] : [])),
    // the last line, and only it
    end: lines.flatMap((line, index) => ('end' in line ? [[index === lines.length - 1, line.end] as const] : [])),
  }
}

test('each run is one line and the end is the last one: 0 when every test passed, 1 when one failed or could not run', async () => {
  const good = await call(['--package', 'good.tar.gz', '--runs', '2'])
  expect({ ...good, results: good.results.map(({ test, result, of }) => `${test} ${result} ${of}`).sort() }).toEqual({
    code: 0, errors: [],
    results: ['at-the-limit', 'not-paid-yet', 'small-refund'].flatMap((id) => [`${id} passed null`, `${id} passed null`]),
    end: [[true, { costUsd: expect.stringMatching(/^0\.\d+$/), report: null }]],
  })
  const wrong = await call(['--package', 'wrong.tar.gz'])
  expect([wrong.code, wrong.results.filter(({ result }) => result !== 'passed')]).toEqual([1, [{ test: 'at-the-limit', result: 'failed', of: null }]])
  world.model.refuses = 401
  const away = await call(['--package', 'good.tar.gz', '--only', 'small-refund'])
  expect([away.code, away.results]).toEqual([1, [{ test: 'small-refund', result: 'could_not_run', of: null }]])
}, 60_000)

test('as on another day: the last one on which the rule holds, and the day after it. A test that says what day it is keeps its own', async () => {
  const on = async (archive: string, day: string) => {
    const { code, results } = await call(['--package', archive, '--at', `${day}T12:00:00Z`])
    return [code, ...results.filter(({ result }) => result === 'failed').map(({ test }) => test).sort()]
  }
  const ends: FileChange = ['ontology/rules/refund-allowed.yaml', 'until: null', 'until: 2027-12-31']
  pack('ends.tar.gz', filesWith('refund', ends))
  expect(await on('ends.tar.gz', '2027-12-31')).toEqual([0])
  expect(await on('ends.tar.gz', '2028-01-01')).toEqual([1, 'at-the-limit', 'not-paid-yet', 'small-refund'])
  pack('dated.tar.gz', filesWith('refund', ends, ['tests/at-the-limit.yaml', 'workflow: refund\n', 'workflow: refund\nat: 2027-06-01T12:00:00Z\n']))
  expect(await on('dated.tar.gz', '2028-01-01')).toEqual([1, 'not-paid-yet', 'small-refund'])
}, 60_000)

test('for a release: each line says of which version it is and with which model, and the report comes at the end', async () => {
  const { code, results, end: [last] } = await call(['--package', 'wrong.tar.gz', '--release', '--before', 'good.tar.gz', '--runs', '1', '--by', 'person:mia@acme.test'])
  expect(code).toBe(1)
  // the tests are those of the new version, for both
  expect(results.filter(({ result }) => result === 'failed').map(({ test, of }) => [test, of!.version, of!.isBefore, of!.reserveFor])).toEqual([
    ['at-the-limit', '1.1.0', false, null], ['at-the-limit', '1.0.0', true, null], ['at-the-limit', '1.1.0', false, 'main'], ['at-the-limit', '1.0.0', true, 'main'],
  ])
  expect(last![1].report).toMatchObject({ package: { name: 'refund', version: '1.1.0' }, result: 'failed', made_by: 'person:mia@acme.test', parts: [{ reserve_for: null, models: { main: { name: 'made-up-1' } } }, { reserve_for: 'main', models: { main: { name: 'made-up-2' } } }] })
}, 60_000)

test('whoever stops it gets 130, no end, and nothing stays open', async () => {
  const stop = new AbortController()
  const { code, end } = await call(['--package', 'good.tar.gz', '--runs', '5'], stop.signal, () => stop.abort(new Error('Stopped')))
  expect([code, end, await world.worldsOpen()]).toEqual([130, [], 0])
}, 60_000)

test('what it cannot begin with ends with 2 and a sentence, or names the setting', async () => {
  expect(await call(['--package', 'good.tar.gz', '--only', 'nothing'])).toEqual({ code: 2, errors: ['The package has no test "nothing".'], results: [], end: [] })
  expect(await call(['--package', 'good.tar.gz', '--release', '--before', 'gone.tar.gz'])).toMatchObject({ code: 2, errors: ['gone.tar.gz: cannot be read (ENOENT)'] })
  // a Runtime with real work: it would get test areas, and the tests its connections
  const production = { ...world.settings(), development: null }
  await expect(testCommand(readTestCommand(['--package', 'good.tar.gz'])!, production, { out: () => {}, err: () => {} }, {}, new AbortController().signal)).rejects.toThrow('development: is missing')
  rmSync(join(world.installation.folder, 'good.tar.gz'))
  expect(await call(['--package', 'good.tar.gz'])).toMatchObject({ code: 2, errors: ['good.tar.gz: cannot be read (ENOENT)'] })
}, 60_000)
