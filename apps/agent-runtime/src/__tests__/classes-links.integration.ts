/** A class such as PROTECTED in files that somebody hands in as a link, also in one that stays in the system in which it lies (GRD-3, STP-7). */
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { type FakeLargeFiles, type LargeFile, manyRows, ofBytes, startFakeLargeFiles } from '../../../../infra/dev/fake-large-files.ts'
import type { Program } from '../program.ts'
import { addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { protectedLetter } from './classes-world.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const RULES = { scheme: 'pspf', rules: [{ from: 'protected', roles: ['case-officer'] }] }
const GB = 1024 ** 3
const AREA = '/api/v1/areas/finance'
const FIELDS = '    paper: { type: string, format: file, title: Paper, max_bytes: 104857600 }\n'
const START = '- { id: by-hand, kind: manual, open_to: [role:operator] }'
/** A table with a marking in its first row. */
const marked = (rows: LargeFile, words: string): LargeFile => ({
  ...rows,
  part(from, to) {
    const bytes = rows.part(from, to).slice()
    const head = new TextEncoder().encode(words.padEnd(31))
    if (from < head.length) bytes.set(head.subarray(from, to))
    return bytes
  },
})

let t: TestInstallation
let program: Program
let away: FakeLargeFiles
let [otto, cara] = [NOBODY, NOBODY] as TestCaller[]

beforeAll(async () => {
  away = startFakeLargeFiles()
  const inArea = `    features: [files, settings, runs, organization_rules]
    content: ${JSON.stringify({ classes: [RULES] })}
    linkPlaces: { plans: { title: "Store · Plans", connection: store, below: plans } }
    connections:
      store: { kind: http, settings: { url: "${away.url}", sign_in: bearer }, secret: { env: STORE_KEY } }
`
  t = await createInstallation((text) => text.replace('    timeZone: Europe/Berlin\n', `    timeZone: Europe/Berlin\n${inArea}`))
  program = await t.start({ env: { ...t.env, STORE_KEY: away.key.replace('Bearer ', '') } })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  cara = await addPerson(program, 'Cara', { finance: ['operator', 'case-officer'] })
  await activate(program, workflow({ more: FIELDS, triggers: START }))
})
afterAll(async () => {
  await t?.drop()
  await away?.stop()
})
beforeEach(() => {
  away.files.clear()
  away.fail([])
  away.files.set('plans/letter.txt', ofBytes(new TextEncoder().encode(protectedLetter()), 'text/plain'))
  away.files.set('plans/visits.csv', marked(manyRows(3 * GB), 'PROTECTED;;'))
  away.files.set('plans/parts.csv', manyRows(3 * GB, 'parts'))
})

const ask = (method: string, path: string, body?: unknown, who = otto) => call(program, who, method, `${AREA}${path}`, body)
const link = async (path: string, more: { class?: string } = {}) => {
  const { status, body } = await ask('POST', '/files/links', { place: 'plans', path, ...more })
  expect([status, body.error]).toEqual([201, undefined])
  return body as { id: string; state: string; linked: { stays: boolean } }
}
const start = async (paper: string) => {
  const { status, body } = await ask('POST', '/workflows/returns/runs', { input: { order: crypto.randomUUID(), paper } })
  expect([status, body.error]).toEqual([201, undefined])
  return body as { runId: string; isSeen: boolean }
}
const classOf = async (run: string) => (await ask('GET', `/runs/${run}/class`, undefined, cara)).body

test('a copy has the class that stands in it', async () => {
  const file = await link('letter.txt')
  expect(file).toMatchObject({ state: 'ready', linked: { stays: false } })
  const run = await start(file.id)
  expect(run.isSeen).toBe(false)
  expect(await classOf(run.runId)).toMatchObject({ class: { id: 'protected' }, files: [{ id: file.id, class: { id: 'protected' }, from: 'text' }] })
})

test('one that stays where it is has it too, and where it lies is as closed as the file', async () => {
  const before = away.bytesSent()
  const file = await link('visits.csv')
  expect(file).toMatchObject({ state: 'ready', linked: { stays: true, path: 'visits.csv' } })
  // as much as a case can read of a long text, and not all of it
  expect(away.bytesSent() - before).toBeLessThan(40 * 1024 * 1024)
  const { runId, isSeen } = await start(file.id)
  expect(isSeen).toBe(false)
  expect(await classOf(runId)).toMatchObject({ class: { id: 'protected' }, files: [{ id: file.id, class: { id: 'protected' }, from: 'text' }] })
  for (const path of ['', '/table', '/lines']) expect([path, (await ask('GET', `/files/${file.id}${path}`)).status]).toEqual([path, 404])
  expect((await ask('GET', `/files/${file.id}`, undefined, cara)).body).toMatchObject({ linked: { place: 'Store · Plans', path: 'visits.csv' } })
  // the same file a second time is known again
  const again = await link('visits.csv')
  expect(again.id).not.toBe(file.id)
  expect(await classOf((await start(again.id)).runId)).toMatchObject({ class: { id: 'protected' } })
})

test('one without a marking has none, or the one that whoever hands it in says', async () => {
  const run = await start((await link('parts.csv')).id)
  expect(run.isSeen).not.toBe(false)
  expect(await classOf(run.runId)).toMatchObject({ class: null, files: [] })
  const said = await start((await link('parts.csv', { class: 'protected' })).id)
  expect(said.isSeen).toBe(false)
  expect(await classOf(said.runId)).toMatchObject({ class: { id: 'protected' }, files: [{ from: 'person' }] })
  expect((await ask('POST', '/files/links', { place: 'plans', path: 'parts.csv', class: 'very-secret' })).status).toBe(400)
})

test('while its system gives no answer nobody has read it, so it waits and has no other class', async () => {
  // it says what the file is, and then nothing more for a while
  const { runtime } = program
  const read = runtime.files.linked.read
  let isAway = true
  runtime.files.linked.read = async (...asked) => {
    if (isAway) throw Object.assign(new (await import('@nexgile/agent-runtime/contracts')).LinkedRefused('away', 'The store gives no answer.'))
    return read.apply(runtime.files.linked, asked)
  }
  try {
    const { body } = await ask('POST', '/files/links', { place: 'plans', path: 'visits.csv' })
    expect(body.state).toBe('waiting')
    isAway = false
    await until('the file is ready', async () => (await ask('GET', `/files/${body.id}`)).body.state === 'ready', 90_000)
    expect(await classOf((await start(body.id)).runId)).toMatchObject({ files: [{ from: 'text' }] })
  } finally {
    runtime.files.linked.read = read
  }
}, 120_000)
