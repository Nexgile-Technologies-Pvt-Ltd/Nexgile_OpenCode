/** The command that holds three ways to draft a map against each other (ONT-8): how it starts programs of others, and what it refuses. */
import { afterAll, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { cleanEnvironment, runProgram } from '../../scripts/measure-map/program.ts'
import { moneyIn } from '../../scripts/measure-map/ways.ts'

setDefaultTimeout(60_000)
const folder = mkdtempSync(join(tmpdir(), 'measure map '))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const env = cleanEnvironment(folder, {})
const node = (code: string, more: { input?: string; seconds?: number; signal?: AbortSignal } = {}) => runProgram(['node', '-e', code], { cwd: folder, env, seconds: 30, ...more })

test('a program gets its task, and what it says is kept with its exit code and its time', async () => {
  const ended = await node(`process.stdin.on('data', (text) => { console.log('got ' + text); console.error(process.cwd()); process.exitCode = 3 })`, { input: 'the task' })
  expect(ended).toMatchObject({ exit: 3, out: 'got the task\n', late: false })
  expect(ended.error).toContain('measure map ')
  expect(ended.seconds).toBeGreaterThan(0)
})

test('it sees a home of its own and no secret of the developer', () => {
  const seen = cleanEnvironment('/tmp/home', { COMPANY: 'postgres://reader@db.test/x' }, { PATH: '/bin', HOME: '/home/mia', HTTPS_PROXY: 'http://proxy.test', ANTHROPIC_API_KEY: 'made-up', DATABASE_URL: 'made-up', GITHUB_TOKEN: 'made-up' })
  expect(seen).toEqual({ PATH: '/bin', HTTPS_PROXY: 'http://proxy.test', HOME: '/tmp/home', USERPROFILE: '/tmp/home', COMPANY: 'postgres://reader@db.test/x' })
})

test('one that takes too long is ended with everything that it has started', async () => {
  const beat = join(folder, 'beat')
  const child = `setInterval(() => require('node:fs').writeFileSync(${JSON.stringify(beat)}, String(Date.now())), 20)`
  const ended = await node(`require('node:child_process').spawn('node', ['-e', ${JSON.stringify(child)}], { stdio: 'ignore' }); setInterval(() => {}, 1000)`, { seconds: 2 })
  expect(ended).toMatchObject({ late: true })
  expect(ended.seconds).toBeGreaterThanOrEqual(2)
  const last = readFileSync(beat, 'utf8')
  await Bun.sleep(200)
  expect(readFileSync(beat, 'utf8')).toBe(last)
})

test('one that leaves a program behind, and one that reads nothing, end too', async () => {
  const beat = join(folder, 'left behind')
  const child = `setInterval(() => require('node:fs').writeFileSync(${JSON.stringify(beat)}, String(Date.now())), 20)`
  const ended = await node(`const { spawn } = require('node:child_process'); spawn('node', ['-e', ${JSON.stringify(child)}], { stdio: 'inherit' }); const { existsSync } = require('node:fs'); setInterval(() => { if (existsSync(${JSON.stringify(beat)})) process.exit(0) }, 20)`, { input: 'x'.repeat(1_000_000) })
  expect(ended).toMatchObject({ exit: 0, late: false })
  const last = readFileSync(beat, 'utf8')
  await Bun.sleep(200)
  expect(readFileSync(beat, 'utf8')).toBe(last)
})

test('Ctrl+C ends it, and nothing starts after that', async () => {
  const stop = new AbortController()
  const running = node('setInterval(() => {}, 1000)', { signal: stop.signal })
  setTimeout(() => stop.abort(new Error('Stopped.')), 100)
  await expect(running).rejects.toThrow('Stopped.')
  await running.catch(() => {})
  const begun = join(folder, 'begun')
  expect(() => node(`require('node:fs').writeFileSync(${JSON.stringify(begun)}, '')`, { signal: stop.signal })).toThrow('Stopped.')
  await Bun.sleep(300)
  expect(existsSync(begun)).toBe(false)
})

test('a program that is not there is an error, and no run', async () => {
  await expect(runProgram([join(folder, 'nothing')], { cwd: folder, env, seconds: 5 })).rejects.toThrow(/ENOENT|not found/)
})

test('the money of a coding agent is what it says at its end', () => {
  expect(moneyIn('Working …\n{"type":"result","total_cost_usd":0.123456}\n')).toEqual({ amount: '0.1235', currency: 'USD' })
  for (const out of ['', 'Done.', '{"total_cost_usd":"free"}', '[]', 'null']) expect(moneyIn(out)).toBeNull()
})

const SCRIPT = resolve(import.meta.dir, '../../scripts/measure-map.ts')
/** Calls it with a database that nobody can reach, so that a call that is not refused fails loudly. */
function call(args: string[], more: Record<string, string> = {}): { exit: number; out: string; error: string } {
  const { exitCode, stdout, stderr } = Bun.spawnSync(['bun', '--no-env-file', SCRIPT, '--out', join(folder, 'measured'), ...args], { env: { ...env, TEST_DATABASE_URL: 'postgres://postgres@127.0.0.1:1/postgres', ...more } })
  return { exit: exitCode, out: stdout.toString(), error: stderr.toString() }
}

test.each([
  ['no way', [], 'Usage:'],
  ['a way that there is not', ['--way', 'magic'], 'Usage:'],
  ['a way and --compare', ['--way', 'ours', '--compare'], 'Usage:'],
  ['an option that there is not', ['--way', 'ours', '--database', 'x'], 'Usage:'],
  ['no run', ['--way', 'ours', '--runs', '0'], '--runs is a whole number'],
  ['--compare before anything was measured', ['--compare'], 'No way was measured'],
  ['a model without its address', ['--way', 'ours', '--model', 'm'], '--model-service'],
  ['the address of a model without the model', ['--way', 'ours', '--model-service', 'http://127.0.0.1:1/v1'], 'needs --model and'],
  ['the key of a model without the model', ['--way', 'ours', '--model-key', 'MADE_UP_KEY'], 'needs --model and'],
  ['a price without a model', ['--way', 'ours', '--price', '1,2,EUR'], 'needs --model and'],
  ['a price that nobody can read', ['--way', 'ours', '--model', 'm', '--model-service', 'http://127.0.0.1:1/v1', '--price', 'cheap'], '--price is what a million tokens cost'],
  ['a model for the library', ['--way', 'library', '--model', 'm'], '--model is for --way ours'],
  ['a command for our own way', ['--way', 'ours', '--', 'node'], 'Only --way agent'],
  ['an agent without a command', ['--way', 'agent', '--key', 'MADE_UP_KEY'], 'needs --key'],
  ['an agent without a key', ['--way', 'agent', '--', 'node'], 'needs --key'],
  ['an agent whose key is not set', ['--way', 'agent', '--key', 'NOT_SET', '--', 'node'], 'NOT_SET is not set'],
  ['the key itself', ['--way', 'agent', '--key', 'made-up-key-1', '--', 'node'], 'never the key itself'],
  ['the key in the command', ['--way', 'agent', '--key', 'MADE_UP_KEY', '--', 'node', '--token=made-up-key-1'], 'The key stands in the command'],
  ['an agent that is not installed', ['--way', 'agent', '--key', 'MADE_UP_KEY', '--', 'no-such-agent'], 'no program “no-such-agent”'],
] satisfies [string, string[], string][])('it refuses %s', (_, args, says) => {
  const { exit, out, error } = call(args, { MADE_UP_KEY: 'made-up-key-1' })
  expect({ exit, error }).toEqual({ exit: 2, error: expect.stringContaining(says) })
  expect(out + error).not.toContain('made-up-key-1')
})

test('it needs a database for the made-up company', () => {
  expect(call(['--way', 'ours'], { TEST_DATABASE_URL: '' })).toMatchObject({ exit: 2, error: expect.stringContaining('TEST_DATABASE_URL') })
})

test('--compare counts again what earlier runs left behind', () => {
  const out = join(folder, 'earlier')
  mkdirSync(out)
  const map = { objects: [{ at: 'public.returns', key: [] }], links: [], rules: [], operations: [] }
  for (const [name, runs] of [['good', [{ seconds: 1, money: null, map }]], ['stuck', [{ seconds: 9, money: null, map: null, why: 'too late.' }]]] as const) writeFileSync(join(out, `${name}.json`), JSON.stringify({ name, day: '2026-12-25T10:00:00.000Z', versions: {}, runs }))
  const { exit, out: said } = call(['--compare', '--out', out])
  expect(said).toMatch(/\*\*In order:\*\* good \(.*stuck/)
  // one of them did not finish
  expect(exit).toBe(1)
  expect(existsSync(join(out, 'compared.md'))).toBe(true)
})
