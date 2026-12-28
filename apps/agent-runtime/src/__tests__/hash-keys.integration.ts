/** A step `data` that signs with a hash key of its area, in the running program: the right signature, a new key without a restart, and the key itself nowhere (FLW-3). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startReceiver, type TestReceiver } from '@nexgile/agent-runtime/telemetry/testing'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const KEY = 'made up for these tests and nothing else'
const FILES = workflow()
const signs = (step: string) => ({ 'workflows/returns.yaml': FILES['workflows/returns.yaml']!.replace('steps:\n', `steps:\n  - { id: signed, title: Sign the order, kind: data, results: ${step} }\n`) })
const right = (text: string, key: string) => createHmac('sha256', key).update(text).digest('hex')

let t: TestInstallation
let program: Program
let collector: TestReceiver
const people: Record<string, TestCaller> = {}
beforeAll(async () => {
  collector = startReceiver()
  t = await createInstallation((text) => text.replace('areas:\n', `telemetry:\n  openTelemetry: { url: '${collector.url}' }\nareas:\n`).replace('  sales:\n', '    hashKeys:\n      partner: { file: ./partner-key }\n  sales:\n    hashKeys:\n      partner: { file: ./sales-key }\n      lost: { env: LOST }\n'))
  await writeFile(join(t.folder, 'partner-key'), `${KEY}\n`)
  await writeFile(join(t.folder, 'sales-key'), 'the key of the other area 1234')
  program = await t.start()
  // the traces hold what goes in and out of each step: a key in one of them would be seen
  const administrator = await addPerson(program, 'administrator', { finance: ['administrator'], sales: ['administrator'] })
  for (const area of ['finance', 'sales']) {
    expect((await call(program, administrator, 'PUT', `/api/v1/areas/${area}/telemetry/content`, { until: new Date(Date.now() + 3_600_000).toISOString(), reason: 'A look at the steps' })).status).toBe(204)
    people[area] = await addPerson(program, area, { [area]: ['operator', 'auditor'] })
    await activate(program, signs(`{ signature: 'hash(\${input.order}, "partner")', plain: 'hash(\${input.order})', short: 'hash(\${input.order}, "partner", "base64")' }`), area)
  }
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await collector?.stop()
})

async function done(order: string, area = 'finance'): Promise<{ state: string; output: any; problem: any; events: string }> {
  const { status, body } = await call(program, people[area]!, 'POST', `/api/v1/areas/${area}/workflows/returns/runs`, { input: { order } })
  if (status >= 300) throw new Error(JSON.stringify(body))
  const read = async (more = '') => (await call(program, people[area]!, 'GET', `/api/v1/areas/${area}/runs/${body.runId}${more}`)).body
  await until('the end of the run', async () => ['done', 'failed'].includes((await read()).state))
  const { events } = await read('/events')
  const finished = events.map(({ event }: any) => event).find(({ type, step }: any) => type === 'step.finished' && step === 'signed')
  return { state: (await read()).state, output: finished.output, problem: finished.problem, events: JSON.stringify(events) }
}

test('a text is signed with the key of its own area, as every other program does it', async () => {
  const { output } = await done('A-1')
  expect(output).toEqual({ signature: right('A-1', KEY), plain: new Bun.CryptoHasher('sha256').update('A-1').digest('hex'), short: Buffer.from(right('A-1', KEY), 'hex').toString('base64') })
  expect((await done('A-1', 'sales')).output.signature).toBe(right('A-1', 'the key of the other area 1234'))
})

test('a new key in the file holds for the next run, without a restart', async () => {
  await writeFile(join(t.folder, 'partner-key'), 'another one that is long enough for this')
  expect((await done('A-2')).output.signature).toBe(right('A-2', 'another one that is long enough for this'))
  await writeFile(join(t.folder, 'partner-key'), KEY)
  expect((await done('A-3')).output.signature).toBe(right('A-3', KEY))
})

test('a key that is gone or too short fails the step, and the operators hear why', async () => {
  await rm(join(t.folder, 'partner-key'))
  expect(await done('A-4')).toMatchObject({ state: 'failed', problem: { code: 'hash_key', message: 'The hash key "partner" of the area cannot be read. An operator of the area finds the reason there.' } })
  const { troubles } = (await call(program, people.finance!, 'GET', '/api/v1/areas/finance/troubles')).body
  expect(troubles.filter(({ code }: any) => code === 'secret.unreadable')).toMatchObject([{ message: expect.stringContaining('The secret "hashKeys.partner" cannot be read, so steps that need it fail.') }])
  await writeFile(join(t.folder, 'partner-key'), 'too short')
  const short = await done('A-5')
  expect(short).toMatchObject({ state: 'failed', problem: { code: 'hash_key', message: expect.stringContaining('It has fewer than 24 bytes') } })
  await writeFile(join(t.folder, 'partner-key'), KEY)
})

test('a name that the area does not have fails the step with the name', async () => {
  await activate(program, signs(`{ signature: 'hash(\${input.order}, "nobody")' }`))
  const { state, problem } = await done('A-6')
  expect([state, problem.code]).toEqual(['failed', 'expression'])
  expect(problem.message).toContain('"nobody"')
  expect(problem.message).toContain('"hashKeys"')
})

test('the start says which key is not there, and no key stands in a log, a trace or the database', async () => {
  expect(t.lines.filter(({ event }) => event === 'hash_key_missing')).toMatchObject([{ field: 'areas.sales.hashKeys.lost', why: 'The variable "LOST" is not set.' }])
  const tables = (await t.owner`select table_schema as schema, table_name as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`) as Array<{ schema: string; name: string }>
  const traces = () => JSON.stringify(collector.lines().filter((body) => body.resourceSpans))
  await until('the last run is in a trace', () => traces().includes(right('A-1', KEY)))
  const all = [JSON.stringify(t.lines), traces()]
  for (const { schema, name } of tables) all.push(JSON.stringify(await t.owner.unsafe(`select row_to_json(one)::text as row from "${schema}"."${name}" one`)))
  expect(tables.length).toBeGreaterThan(50)
  for (const key of [KEY, 'another one that is long enough for this', 'the key of the other area 1234']) {
    for (const written of [key, Buffer.from(key).toString('hex'), Buffer.from(key).toString('base64').slice(0, 30)]) expect(all.filter((text) => text.includes(written)).length).toBe(0)
  }
})
