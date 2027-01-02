/**
 * `nexgile-agents test` (EVL-1) with a package that uses functions of its own: the built command, this program, a database of its own, the made-up
 * systems of the local stack, and a worker as a customer has it, with the kit for TypeScript or for Python.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { RETURNS_FILES } from '../package-tests/__tests__/returns.ts'
import { devFolders, type DevFolders } from './dev-command.ts'

const WORKER = resolve(import.meta.dir, '../package-tests/__tests__/returns.ts')
const KEY = DEV_LEDGERLY.apiKeys.clerk
const python = ['python3', 'python'].map((name) => Bun.which(name)).find((found) => found && Bun.spawnSync([found, '-c', 'import sys; sys.exit(sys.version_info < (3, 11))']).exitCode === 0)
if (!python) console.warn('test-workers.integration.ts: no Python 3.11 or later is installed, so a package with a worker in Python was not tested.')

let folders: DevFolders
let systems: FakeBusiness
beforeAll(async () => {
  ;[folders, systems] = await Promise.all([devFolders(), startFakeBusiness({ port: 0 })])
}, 60_000)
afterAll(async () => {
  await systems?.stop()
  await folders?.remove()
}, 60_000)

interface Given {
  command?: string[] | null
  isForTests?: boolean
  env?: Record<string, string>
}
let made = 0
/** A folder with the package, its settings, and a file in which its worker notes what it does. */
function project({ command = [process.execPath, WORKER], isForTests = true, env = {} }: Given = {}) {
  const folder = join(folders.root, `returns ${++made}`)
  for (const [name, text] of Object.entries(RETURNS_FILES)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  writeFileSync(join(folder, '.nexgile-dev.yaml'), `connections:
  ledger:
    kind: worker
    settings: { functions: { getInvoice: { secrets: [clerk] }, bookRefund: { secrets: [clerk] } } }
    secrets: { clerk: { env: LEDGERLY_KEY } }
${isForTests ? `    test: { worlds: "${systems.url}/_dev/worlds", system: ledgerly }\n` : ''}network: { noProxy: [127.0.0.1] }
${command === null ? '' : `testWorkers: { ledger: { command: ${JSON.stringify(command)} } }\n`}`)
  // beside the folder: a package has no other files in it
  const notes = `${folder}.notes.txt`
  const all = { LEDGERLY_KEY: KEY, RETURNS_NOTES: notes, NO_PROXY: '127.0.0.1', ...env }
  return {
    folder, notes, env: all,
    run: (...options: string[]) => folders.call(['test', folder, ...options], all),
    start: (...options: string[]) => folders.startOther('test', folder, options, all),
    notesOf: () => (existsSync(notes) ? readFileSync(notes, 'utf8').trim().split('\n') : []),
  }
}
const isAlive = (pid: string | undefined): boolean => {
  try {
    return process.kill(Number(pid), 0)
  } catch {
    return false
  }
}
const lastOf = ({ error }: { error: string }) => error.trim().split('\n').at(-2)
async function nothingIsLeft(): Promise<void> {
  expect(await folders.left()).toEqual([])
  expect(((await (await fetch(`${systems.url}/_dev/worlds`)).json()) as { worlds: unknown[] }).worlds).toEqual([])
  // nobody has touched the systems that are not for one test alone
  expect(systems.calls).toEqual([])
}

test('it starts the worker of the package, every test passes side by side, and nothing stays', async () => {
  const { folder, run, notesOf } = project()
  const ended = await run('--runs', '3')
  expect([ended.exit, lastOf(ended)]).toEqual([0, '3 tests, each 3 times: 3 passed, 0 failed, 0 could not run.'])
  const [pid, ...calls] = notesOf()
  expect(new Set(calls)).toEqual(new Set(['getInvoice', 'shareOf', 'bookRefund']))
  // one worker for all of them
  expect(calls.filter((name) => name === 'bookRefund')).toHaveLength(9)
  expect(isAlive(pid)).toBeFalse()
  const log = join(folder, '.nexgile/test/worker-ledger.log')
  expect(readFileSync(log, 'utf8')).toContain('"message"')
  for (const text of [ended.error, readFileSync(log, 'utf8'), readFileSync(join(folder, '.nexgile/test/runtime.log'), 'utf8')]) expect(text).not.toMatch(new RegExp(`${KEY}|nxr_`))
  expect(existsSync(join(folder, '.nexgile/test/worker.env'))).toBeFalse()
  await nothingIsLeft()
}, 120_000)

test('three folders at the same moment: each finds a port of its own', async () => {
  const all = await Promise.all([project(), project(), project()].map(({ run }) => run()))
  expect(all.map((ended) => [ended.exit, lastOf(ended)])).toEqual(all.map(() => [0, '3 tests: 3 passed, 0 failed, 0 could not run.']))
  await nothingIsLeft()
}, 120_000)

test('a function that does one thing more makes the test fail', async () => {
  const { run } = project({ env: { RETURNS_TWICE: 'yes' } })
  const { exit, error } = await run('--only', 'half')
  expect(exit).toBe(1)
  expect(error).toContain('book-refund is once in the ledger and was done twice')
  expect(error).toContain('1 test: 0 passed, 1 failed, 0 could not run.')
}, 120_000)

test.skipIf(!python)('the same with a worker in Python', async () => {
  const { folder, run } = project({ command: [python!, '../prices/worker.py'], env: { PYTHONPATH: resolve(import.meta.dir, '../../../../sdks/python/src') } })
  // it is started in the folder of the settings
  mkdirSync(join(folder, '../prices'))
  writeFileSync(join(folder, '../prices/worker.py'), `import json
import os
import urllib.request
from decimal import Decimal

from nexgile_adk import data
from nexgile_adk.worker import Call, Worker, function


def ledger(call: Call, path: str, body: dict | None = None) -> dict:
    headers = {"X-Api-Key": call.secrets["clerk"], "Content-Type": "application/json"}
    asked = urllib.request.Request(f"{call.system}{path}", headers=headers, data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(asked, timeout=10) as answer:
        return json.load(answer)


@function("getInvoice", "1", kind="read", input={"invoice": data.text()}, output={"total": data.decimal(), "refunded": data.decimal()})
def get_invoice(input, call):
    found = ledger(call, f"/invoices/{input['invoice']}")
    return {"total": found["total"], "refunded": found["refunded"]}


@function("shareOf", "2", kind="read", input={"total": data.decimal(), "percent": data.integer()}, output={"amount": data.decimal()})
def share_of(input, call):
    return {"amount": (input["total"] * input["percent"] / 100).quantize(Decimal("0.01"))}


@function("bookRefund", "1", kind="action", input={"invoice": data.text(), "amount": data.decimal()}, output={"refund": data.text()})
def book_refund(input, call):
    return {"refund": ledger(call, f"/invoices/{input['invoice']}/refund", {"amount": str(input["amount"])})["refund"]["id"]}


Worker(address=os.environ["NEXGILE_RUNTIME"], key=os.environ["NEXGILE_ACCESS_KEY"], connection="ledger", functions=[get_invoice, share_of, book_refund]).run()
`)
  const ended = await run('--runs', '3')
  expect({ exit: ended.exit, last: lastOf(ended), error: ended.exit === 0 ? '' : ended.error }).toEqual({ exit: 0, last: '3 tests, each 3 times: 3 passed, 0 failed, 0 could not run.', error: '' })
  await nothingIsLeft()
}, 120_000)

test('a worker that somebody starts by hand: it hears how, and goes on for the next time', async () => {
  const { folder, start, env } = project({ command: null })
  // the port that it would take is taken this time, and free the next time
  const other = await Bun.connect({ hostname: '127.0.0.1', port: 4170, socket: { data() {} } }).then((socket) => void socket.end(), () => Bun.listen({ hostname: '127.0.0.1', port: 4170, socket: { data() {} } }))
  const first = start()
  await first.line(/^Start your worker for "ledger" now, with the two variables in .*worker\.env\. The tests wait a minute for it\./)
  const file = join(folder, '.nexgile/test/worker.env')
  expect(readFileSync(file, 'utf8')).toMatch(/^NEXGILE_RUNTIME=http:\/\/127\.0\.0\.1:\d+\nNEXGILE_ACCESS_KEY=nxr_[\w-]{43}\n$/)
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  const worker = Bun.spawn([process.execPath, `--env-file=${file}`, WORKER], { env: { ...process.env, ...env }, stdout: 'ignore', stderr: 'ignore' })
  try {
    await first.line(/^3 tests: 3 passed, 0 failed, 0 could not run\.$/, 60_000)
    expect(await first.ended).toBe(0)
    other?.stop(true)
    const second = start('--only', 'half')
    await second.line(/^1 test: 1 passed, 0 failed, 0 could not run\.$/, 60_000)
    expect(await second.ended).toBe(0)
    // it belongs to the person, so nobody ends it
    expect(worker.exitCode).toBeNull()
  } finally {
    other?.stop(true)
    worker.kill()
    await worker.exited
  }
  await nothingIsLeft()
}, 120_000)

test('before a release, one worker works for both versions', async () => {
  const [now, before] = [project(), project()]
  const manifest = join(now.folder, 'agent-package.yaml')
  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('version: "1.0.0"', 'version: "1.1.0"'))
  const { exit, error } = await now.run('--before', before.folder, '--runs', '1')
  expect({ exit, error }).toEqual({ exit: 0, error: expect.stringContaining('\nreturns 1.1.0 may be released, compared with 1.0.0:\n') })
  for (const version of ['', ' (version 1.0.0)']) for (const name of ['half', 'all', 'large']) expect(error).toContain(`\npassed ${name}${version}, `)
  await nothingIsLeft()
}, 180_000)

describe('a worker that goes wrong', () => {
  test('is not there, or ends at once: the command says why, and does not wait for it', async () => {
    let from = performance.now()
    // the tests wait a minute for a worker, and begin to do so when the program is there
    const hasWaited = (): boolean => performance.now() - from >= 60_000
    const gone = await project({ command: ['no-such-program', 'worker.ts'] }).run()
    expect(hasWaited()).toBe(false)
    expect(gone).toEqual({ exit: 1, error: expect.stringContaining('The worker for "ledger" cannot be started: there is no program "no-such-program".') })
    from = performance.now()
    const broken = await project({ command: [process.execPath, 'gone.ts'] }).run()
    expect(hasWaited()).toBe(false)
    expect(broken).toEqual({ exit: 1, error: expect.stringMatching(/The worker for "ledger" has ended by itself with 1: .*gone\.ts.*Everything that it wrote is in .*worker-ledger\.log\./) })
    await nothingIsLeft()
  }, 120_000)

  test('ends in the middle: what passed has passed, and of the others nobody knows', async () => {
    const { run } = project({ env: { RETURNS_DIES: 'bookRefund 2' } })
    const ended = await run('--at-once', '1')
    expect([ended.exit, lastOf(ended)]).toEqual([1, '3 tests: 1 passed, 0 failed, 2 could not run.'])
    expect(ended.error).toMatch(/^The worker for "ledger" has ended by itself.* The tests that are left cannot run without it\.$/m)
    expect(ended.error).toContain('worker_away: ')
    await nothingIsLeft()
  }, 120_000)

  test('is ended with Ctrl+C, as everything else', async () => {
    const { start, notesOf } = project()
    const running = start('--runs', '50', '--at-once', '1')
    await running.line(/^passed /, 60_000)
    running.process.kill('SIGINT')
    expect(await running.ended).toBe(130)
    expect(isAlive(notesOf()[0])).toBeFalse()
    await nothingIsLeft()
  }, 120_000)
})

test('without "test" at its connection nobody is started, and nothing runs', async () => {
  const { run, notesOf } = project({ isForTests: false })
  const { exit, error } = await run()
  expect([exit, error]).toEqual([1, expect.stringContaining('has to say this about "ledger", below "connections"')])
  expect(notesOf()).toEqual([])
}, 60_000)
