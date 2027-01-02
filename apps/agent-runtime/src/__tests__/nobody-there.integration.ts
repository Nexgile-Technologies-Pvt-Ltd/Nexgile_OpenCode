/**
 * Nobody sits in front of the program: a timer at night starts a command, and a service runs without a screen. So what is not written has to be told by the number at the
 * end, half a file never has the name of a whole one, and no agent stands still because a disk with the log is full.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { textWithPartsHere } from './all-parts.ts'
import { addPerson } from './callers.ts'
import { recordedRun, refundEvents } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

// each test starts the program as a process of its own
setDefaultTimeout(60_000)

let t: TestInstallation
let port: number
const children: Bun.Subprocess[] = []
beforeAll(async () => {
  let yaml = ''
  t = await createInstallation((text) => (yaml = text))
  const program = await t.start({ parts: () => [], env: {} })
  const { id } = await addPerson(program, 'Olivia', { finance: ['operator'] })
  for (const caseKey of ['INV-1', 'INV-2', 'INV-3']) await recordedRun(program, { caseKey, startedBy: { kind: 'person', id }, events: refundEvents({ kind: 'person', id }, id) })
  await program.stop()
  const free = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  port = free.port
  free.stop(true)
  writeFileSync(join(t.folder, 'runtime.yaml'), `${textWithPartsHere(yaml).replace(/^listen:.*$/m, `listen: 127.0.0.1:${port}`)}releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem } }\n`)
})
afterAll(async () => {
  for (const child of children) child.kill('SIGKILL')
  await t?.drop()
})

/** Starts it as a shell does. `into`: what stands after the command, such as `> /dev/full`. */
function start(args: string, into = '') {
  const child = Bun.spawn(['bash', '-c', `exec "$bun" "$main" ${args} ${into}`], { cwd: t.folder, env: { ...process.env, ...t.env, bun: process.execPath, main: resolve(import.meta.dir, '../main.ts'), NEXGILE_AGENTS_SETTINGS: join(t.folder, 'runtime.yaml') }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  children.push(child)
  return { child, end: Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]).then(([exit, out, err]) => ({ exit, out, err })) }
}
const written = (name: string): string[] => readdirSync(t.folder).filter((one) => one.startsWith(name))
const LOST = 'The answer could not be written (ENOSPC). What the command had to do is done.\n'

// on Windows nobody can send these signals to another program
test.skipIf(process.platform === 'win32').each([['SIGINT', true], ['SIGTERM', true], ['SIGKILL', false]] as const)('record export: %s in the middle of it leaves nothing that looks like a whole export', async (signal, canTidy) => {
  // the database holds it in the middle, as long as this is open
  const hold = await t.owner.reserve()
  await hold.unsafe('begin; lock table run_events in access exclusive mode')
  const { child, end } = start('record export --area finance --out night.jsonl')
  await until('the export begins', () => written('night').length === 1, 30_000)
  expect(written('night')).toEqual([expect.stringMatching(/^night\.jsonl\.unfinished-[0-9a-f]{8}$/)])
  child.kill(signal)
  await Bun.sleep(200)
  await hold.unsafe('rollback')
  hold.release()
  if (canTidy) {
    expect(await end).toEqual({ exit: 1, out: '', err: 'Stopped. night.jsonl was not written.\n' })
    expect(written('night')).toEqual([])
  } else {
    expect((await end).exit).not.toBe(0)
    // nobody can take it away any more, and its name says what it is
    expect(written('night')).toEqual([expect.stringMatching(/^night\.jsonl\.unfinished-/)])
  }
})

test('record export: a whole one has its name, and the next one does not touch it', async () => {
  expect(await start('record export --area finance --out whole.jsonl').end).toMatchObject({ exit: 0, err: '' })
  expect(written('whole')).toEqual(['whole.jsonl'])
  const text = readFileSync(join(t.folder, 'whole.jsonl'), 'utf8')
  expect(text.trimEnd().split('\n').map((line) => (JSON.parse(line) as { kind: string }).kind).filter((kind) => kind === 'run')).toHaveLength(3)
  expect(await start('record export --area finance --out whole.jsonl').end).toEqual({ exit: 1, out: '', err: 'whole.jsonl: is there already\n' })
  expect(written('whole')).toEqual(['whole.jsonl'])
  expect(readFileSync(join(t.folder, 'whole.jsonl'), 'utf8')).toBe(text)
})

// Linux has a file that is always full
test.skipIf(process.platform !== 'linux')('an answer that a full disk does not take ends with 1, and one for a reader who has seen enough as always', async () => {
  await Promise.all(['settings write', 'record key', 'record find --text Ada', 'help'].map(async (args) => expect([args, await start(args, '> /dev/full').end]).toEqual([args, { exit: 1, out: '', err: LOST }])))
  // another number than 0 says more
  expect(await start('recovery check', '> /dev/full').end).toMatchObject({ exit: 1, err: expect.not.stringContaining('What the command had to do is done') })
  expect(await start('record find --text Ada', '> >(true)').end).toEqual({ exit: 0, out: '', err: '' })
})

test.skipIf(process.platform !== 'linux').each([
  ['its disk is full', '> /dev/full', 'The log cannot be written (ENOSPC). The program goes on, and says how many lines are missing when it can write again.\n'],
  ['nobody reads it', '> >(head -1 > /dev/null)', 'Nobody reads the log any more (EPIPE). The program goes on without it, until it is started again.\n'],
])('run: the Runtime works without its log when %s', async (_, into, says) => {
  const { child, end } = start('run', into)
  const ready = () => fetch(`http://127.0.0.1:${port}/health/ready`).then(({ status }) => status === 200, () => false)
  await until('the Runtime is ready', async () => child.exitCode !== null || (await ready()), 45_000)
  // and a second later too
  await Bun.sleep(1_000)
  expect(await ready()).toBe(true)
  child.kill('SIGTERM')
  expect(await end).toEqual({ exit: 0, out: '', err: says })
})
