/** `nexgile-agents` (packages/adk), built as somebody has it and started in Node.js, against this program. Its own tests have a double. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join, resolve } from 'node:path'
import type { Program } from '../program.ts'
import { addKey, addPerson, type TestCaller } from './callers.ts'
import { recordedRun, refundEvents } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let program: Program
let command: string
let auditor: TestCaller
let done: string
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ parts: () => [] })
  auditor = await addKey(program, 'finance', 'auditor')
  const person = await addPerson(program, 'Olivia', { finance: ['operator'] })
  done = await recordedRun(program, { caseKey: 'INV-1', startedBy: { kind: 'person', id: person.id }, events: refundEvents({ kind: 'person', id: person.id }, person.id) })
  const built = Bun.spawnSync(['bun', resolve(import.meta.dir, '../../../../packages/adk/scripts/build.ts'), join(t.folder, 'command')])
  command = built.stdout.toString().trim()
  if (!built.success || command === '') throw new Error(built.stderr.toString())
}, 30_000)
afterAll(() => t?.drop())

async function call(caller: TestCaller, ...args: string[]): Promise<{ exit: number; out: string; error: string }> {
  const env = { PATH: process.env.PATH!, NEXGILE_RUNTIME: program.url, NEXGILE_ACCESS_KEY: caller.headers.authorization!.replace('Bearer ', '') }
  const { stdout, stderr, exited } = Bun.spawn(['node', command, ...args], { env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [out, error, exit] = await Promise.all([new Response(stdout).text(), new Response(stderr).text(), exited])
  return { exit, out, error }
}

test('runs: the list, with a search, a state and a limit', async () => {
  await recordedRun(program, { caseKey: 'INV-2', isOver: false })
  const { exit, out, error } = await call(auditor, 'runs')
  expect({ exit, error }).toEqual({ exit: 0, error: '2 in Finance.\n' })
  expect(out.split('\n')[1]).toMatch(new RegExp(`^${done}  done     INV-1  refunds/refund  \\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ$`))
  expect((await call(auditor, 'runs', '--search', 'inv-1')).out).toContain(done)
  expect(await call(auditor, 'runs', '--state', 'failed,overdue')).toEqual({ exit: 0, out: '', error: 'No runs in Finance that fit.\n' })
  expect((await call(auditor, 'runs', '--limit', '1')).error).toStartWith('The newest 1 in Finance. There are more')
  expect(await call(auditor, 'runs', '--state', 'over')).toMatchObject({ exit: 1, out: '', error: expect.stringContaining('The query of the request is wrong: state') })
})

test('runs <id>: what happened, without the values; with --json as the role of the key may see it', async () => {
  const text = await call(auditor, 'runs', done)
  expect(text.exit).toBe(0)
  expect(text.out).toContain('began     ')
  expect(text.out).toMatch(/, by person Olivia\n/)
  expect(text.out).toMatch(/^ 6 {2}\S+ {2}action\.asked step=book tool="action book-refund" requestKey=book\/1$/m)
  expect(text.out).toMatch(/^11 {2}\S+ {2}run\.finished result=done costUsd=0\.01$/m)
  expect(text.out).not.toContain('Ada Example')

  const forAuditor = JSON.parse((await call(auditor, 'runs', done, '--json')).out)
  expect(forAuditor.events).toHaveLength(11)
  expect(forAuditor.events[0].event.input).toEqual({ invoiceId: 'INV-1', customer: 'Ada Example' })
  const builder = await addKey(program, 'finance', 'builder')
  expect((await call(builder, 'runs', done, '--json')).out).not.toContain('Ada Example')
})

test('what is not there, a key that does not hold', async () => {
  expect(await call(auditor, 'runs', '01900000-0000-7000-8000-000000000000')).toEqual({ exit: 1, out: '', error: 'There is no such run in this area.\n' })
  const revoked = await addKey(program, 'finance', 'auditor', { revoked: true })
  expect(await call(revoked, 'runs')).toEqual({ exit: 3, out: '', error: 'This access key is not known here, or it has ended.\n' })
})
