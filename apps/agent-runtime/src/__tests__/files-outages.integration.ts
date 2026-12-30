/**
 * Files on their way while something fails, in the real program as a process of its own (FIL-5, #2026): the line breaks after 80 MB, the other side says
 * that it is too much, PostgreSQL is away for 30 seconds, and somebody presses Stop. The other system takes a form in two ways: with our key, by which it
 * knows one that came before, and without one, where a form that is sent once more lies there twice.
 */
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { sha256 } from '@nexgile/agent-runtime/store'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)

const MB = 1_000_000
/** So long PostgreSQL is away. */
const AWAY = Number(process.env.AWAY_MS ?? 30_000)

/** The bytes of a paper by its name. The large ones have 45 MB each, so that two of them in one form are more than 80. */
function bytesOf(name: string): Buffer {
  const head = Buffer.from(`Paper ${name}\n`)
  const line = Buffer.from(`Of the paper ${name} nobody hides anything: ${'0123456789'.repeat(8)}\n`)
  return Buffer.concat([head, Buffer.alloc((name.startsWith('large') ? 45 * MB : 3 * MB) - head.length, line)])
}
const digests = new Map<string, string>()
const digestOf = (name: string): string => digests.get(name) ?? digests.set(name, sha256(bytesOf(name))).get(name)!

/** What the test does with a call before it goes on. `gone`: how many bytes went over the line until now. */
type Hold = (call: { what: string; id: string; gone: number; break(): void }) => Promise<void> | void
const office = {
  /** Every form that came as a whole, with the digests of its two papers. */
  put: [] as Array<{ id: string; a: string; b: string }>,
  keys: new Set<string>(),
  /** How often somebody began to send a form. */
  begun: [] as string[],
  asked: [] as string[],
  inside: (() => {}) as Hold,
  before: (() => {}) as Hold,
  tooMuch: Infinity,
}
const server = createServer((request, answer) => void serve(request, answer).catch(() => answer.destroy()))
async function serve(request: IncomingMessage, answer: ServerResponse): Promise<void> {
  const [, what, id] = decodeURIComponent(request.url!).split('/') as [string, string, string]
  const about = (gone: number) => ({ what, id, gone, break: () => void request.socket.destroy() })
  const say = (status: number, body: object, more = {}) => answer.writeHead(status, { 'content-type': 'application/json', ...more }).end(JSON.stringify(body))
  office.asked.push(`${what} ${id}`)
  if (what === 'found') return void say(200, { found: office.put.some((one) => one.id === id) })
  if (what === 'paper') {
    const bytes = bytesOf(id)
    answer.writeHead(200, { 'content-type': 'text/plain', 'content-length': String(bytes.length), 'content-disposition': `attachment; filename="${id}.txt"` })
    for (let at = 0; at < bytes.length; at += MB) {
      if (!answer.write(bytes.subarray(at, at + MB))) await new Promise((resolve) => answer.once('drain', resolve))
      await office.inside(about(at + MB))
    }
    return void answer.end()
  }
  office.begun.push(id)
  const parts: Buffer[] = []
  let gone = 0
  for await (const part of request as AsyncIterable<Buffer>) {
    parts.push(part)
    gone += part.length
    if (gone > office.tooMuch) return void say(413, { message: 'A form has at most 5 MB here.' }, { connection: 'close' })
    await office.inside(about(gone))
  }
  const form = await new Response(Buffer.concat(parts), { headers: { 'content-type': request.headers['content-type']! } }).formData()
  const key = request.headers['idempotency-key'] as string | undefined
  if (key !== undefined && office.keys.has(key)) return void say(200, { id })
  const digest = async (name: string): Promise<string> => sha256(new Uint8Array(await (form.get(name) as unknown as Blob).arrayBuffer()))
  office.put.push({ id, a: await digest('a'), b: await digest('b') })
  if (key !== undefined) office.keys.add(key)
  await office.before(about(gone))
  say(200, { id })
}

type Way = 'with-key' | 'without'
const COMMON = 'state: approved\nsource: { kind: person, ref: "role:operator" }\nowner: role:operator\nvalid: { from: 2026-01-01, until: null }\n'
const read = (id: string, field: string, path: string, output: string) => `id: ${id}
title: ${id}
object: paper
connection: office
call: { method: GET, path: "${path}"${field === 'file' ? ', answer: { kind: file }' : ''} }
input: { type: object, properties: { id: { type: string } }, required: [id] }
output: { type: object, properties: { ${field}: ${output} }, required: [${field}] }
${COMMON}`
const inWay = (way: Way, sentAs: string): Record<string, string> => ({
  [`ontology/actions/send-${way}.yaml`]: `id: send-${way}
title: Send both papers
object: paper
connection: office
call: { method: POST, path: "/form/{id}", as: multipart, body: { a: { file: "\${input.a}" }, b: { file: "\${input.b}" } } }
input:
  type: object
  properties: { id: { type: string }, a: { type: string, format: file, max_bytes: 50000000 }, b: { type: string, format: file, max_bytes: 50000000 } }
  required: [id, a, b]
output: { type: object, properties: { id: { type: string } }, required: [id] }
effect: final
undo: null
key: ["\${input.id}"]
key_sent_as: ${sentAs}
check: { read: find-form, with: { id: "\${input.id}" }, expect: "\${output.found}", late: 2s }
limit: { count_of: actions, max: 1000, per: day, for: area }
approval: { when: never, reason: It is made up. }
${COMMON}`,
  [`workflows/bring-${way}.yaml`]: `id: bring-${way}
title: Bring both papers
time_zone: Europe/Berlin
case: { key: "\${input.id}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { id: { type: string, maxLength: 40 } }, required: [id] }
steps:
  - { id: first, title: Fetch the first, kind: read, read: get-paper, with: { id: "\${input.id}-a" } }
  - { id: second, title: Fetch the second, kind: read, read: get-paper, with: { id: "\${input.id}-b" } }
  - { id: send, title: Send both, kind: action, action: send-${way}, with: { id: "\${input.id}", a: "\${steps.first.output.file}", b: "\${steps.second.output.file}" }, on_failure: stop }
  - { id: done, title: Done, kind: end, result: brought }
deadline: 1d
`,
})
const FILES: Record<string, string> = {
  'connections.yaml': 'connections:\n  office: { kind: http, title: Office, access: itself }\n',
  'policies/all.cedar': 'permit (principal, action, resource);\n',
  'ontology/objects/paper.yaml': `id: paper\ntitle: Paper\nkey: [id]\nfields:\n  id: { type: string, title: Number }\n${COMMON}`,
  'ontology/reads/get-paper.yaml': read('get-paper', 'file', '/paper/{id}', '{ type: string, format: file, max_bytes: 50000000 }'),
  'ontology/reads/find-form.yaml': read('find-form', 'found', '/found/{id}', '{ type: boolean }'),
  ...inWay('with-key', '{ header: Idempotency-Key }'),
  ...inWay('without', 'none'),
  'tests/comes-back.yaml': 'id: comes-back\ntitle: Both are brought\nworkflow: bring-with-key\ninput: { id: "1" }\nmust: true\nexpect: { result: brought }\n',
}

let t: TestInstallation
let line: Proxy
let copy: OwnProcess
let olga: TestCaller
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  let settings = ''
  t = await createInstallation((text) => (settings = `${withFeatures('files')(text)
    .replace('    roles:\n', `    connectionHosts: [127.0.0.1]\n    connections:\n      office: { kind: http, settings: { url: "http://127.0.0.1:${(server.address() as AddressInfo).port}", sign_in: none } }\n    roles:\n`)
    .replace('https://studio.example.com', 'http://127.0.0.1:1')}\nnetwork: { noProxy: [127.0.0.1] }\n`))
  const first = await t.start({ env: t.env, parts: () => [] })
  olga = await addPerson(first, 'Olga', { finance: ['operator'] })
  const releaseId = await installedRelease(first, { files: packageOf(FILES) })
  const [{ digest }] = (await t.owner`select digest from releases where id = ${releaseId}`) as [{ digest: string }]
  await openConnections(first.runtime.store, 'finance', (await first.runtime.releases.load('finance', digest))!)
  expect(await first.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })).toMatchObject({ kind: 'active' })
  await first.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
  copy = await startProcess(t, settings)
})
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
})
afterEach(() => {
  Object.assign(office, { inside: () => {}, before: () => {}, tooMuch: Infinity })
  office.keys.clear()
  office.put.length = office.begun.length = office.asked.length = 0
})

async function ask(method: string, path: string, body?: unknown): Promise<any> {
  const answer = await call({ url: copy.url } as Program, olga, method, `/api/v1/areas/finance${path}`, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const begin = async (id: string, way: Way = 'without'): Promise<string> => (await ask('POST', `/workflows/bring-${way}/runs`, { input: { id } })).runId
async function toTheEnd(runId: string): Promise<{ state: string; types: string[]; said: string }> {
  for (const last = Date.now() + 180_000; ; await Bun.sleep(100)) {
    const run = await ask('GET', `/runs/${runId}`)
    const events: any[] = (await ask('GET', `/runs/${runId}/events?limit=200`)).events.map(({ event }: any) => event)
    if (run.endedAt !== null) return { state: run.state, types: events.map(({ type }) => type), said: events.flatMap(({ problem }) => (problem ? [`${problem.code}: ${problem.message}`] : [])).join('\n') }
    if (Date.now() > last) throw new Error(`It does not end: ${JSON.stringify([run, events.slice(-4)])}`)
  }
}
const of = (id: string) => office.put.filter((one) => one.id === id)
const both = (id: string) => [{ id, a: digestOf(`${id}-a`), b: digestOf(`${id}-b`) }]
/** Resolves as soon as somebody calls it. */
function moment(): { come: Promise<void>; now(): void } {
  let now = (): void => {}
  const come = new Promise<void>((resolve) => (now = resolve))
  return { come, now: () => now() }
}

test.each(['with-key', 'without'] as const)('the line breaks after 80 of 90 MB, %s: only a system that knows our key gets both papers once more, and they lie there once', async (way) => {
  const id = `large-${way}`
  let breaks = 0
  office.inside = ({ what, gone, break: cut }) => {
    if (what !== 'form' || gone < 80 * MB || breaks > 0) return
    breaks++
    cut()
  }
  const { state, said } = await toTheEnd(await begin(id, way))
  const [forms, looks] = ['form', 'found'].map((what) => office.asked.filter((one) => one === `${what} ${id}`).length)
  expect([state, breaks, forms, of(id)]).toEqual(way === 'without' ? ['failed', 1, 1, []] : ['done', 1, 2, both(id)])
  expect(looks).toBeGreaterThan(0)
  if (way === 'without') expect(said).toContain('The read "find-form" does not show it.')
})

test('the other side says 413 in the middle: it is not sent again, and the run says why', async () => {
  office.tooMuch = 5 * MB
  const { state, said } = await toTheEnd(await begin('too-much'))
  expect(state).toBe('failed')
  expect(said).toContain('413')
  expect(said).toContain('A form has at most 5 MB here.')
  expect([office.begun, office.put]).toEqual([['too-much'], []])
})

test(`PostgreSQL is away for ${AWAY / 1000} seconds while a paper comes, while a form leaves, and before its answer: each run ends, and each form is there once`, async () => {
  const [comes, leaves, answered, back] = [moment(), moment(), moment(), moment()]
  office.inside = async ({ what, id, gone }) => {
    if (id === 'comes-a' && gone === 2 * MB) (comes.now(), await back.come)
    if (what === 'form' && id === 'leaves' && gone > 2 * MB && gone < 3 * MB) (leaves.now(), await back.come)
  }
  office.before = async ({ id }) => { if (id === 'answered') (answered.now(), await back.come) }
  const ids = ['comes', 'leaves', 'answered']
  // what is cut off on its way out is sent again only with our key
  const runs = await Promise.all(ids.map((id) => begin(id, id === 'leaves' ? 'with-key' : 'without')))
  await Promise.all([comes.come, leaves.come, answered.come])
  await line.fault('not_reachable')
  // the other system goes on in the middle of it
  await Bun.sleep(AWAY / 3)
  back.now()
  await Bun.sleep((AWAY * 2) / 3)
  await line.fault('none')
  const ends = await Promise.all(runs.map(toTheEnd))
  expect(ends.map(({ state, said }) => [state, said])).toEqual(ids.map(() => ['done', expect.any(String)]))
  for (const id of ids) expect(of(id)).toEqual(both(id))
})

test('Stop for the area while a form leaves, as a pause: what was on its way arrives, nothing new begins, and afterwards the run goes on and sends nothing twice', async () => {
  const [leaves, back] = [moment(), moment()]
  office.inside = async ({ what, id, gone }) => { if (what === 'form' && id === 'paused' && gone > 2 * MB) (leaves.now(), await back.come) }
  const runId = await begin('paused')
  await leaves.come
  const { stop } = await ask('POST', '/stops', { covers: 'area', form: 'pause', reason: 'We look at it' })
  const later = await begin('later')
  await Bun.sleep(1_500)
  back.now()
  await Bun.sleep(1_500)
  expect(office.asked.filter((one) => one.includes('later'))).toEqual([])
  expect(await ask('GET', `/runs/${runId}`)).toMatchObject({ endedAt: null })
  await ask('DELETE', `/stops/${stop.stopId}`, { reason: 'It is fine' })
  for (const [id, run] of [['paused', runId], ['later', later]] as const) {
    expect((await toTheEnd(run)).state).toBe('done')
    expect(of(id)).toEqual(both(id))
  }
})

test('Stop for the run while a form leaves, for good: the run ends, nothing is sent again, and the record says what became of the form', async () => {
  const [leaves, back] = [moment(), moment()]
  office.inside = async ({ what, id, gone }) => { if (what === 'form' && id === 'ended' && gone > 2 * MB) (leaves.now(), await back.come) }
  const runId = await begin('ended')
  await leaves.come
  await ask('POST', '/stops', { covers: 'run', id: runId, form: 'end', reason: 'A mistake' })
  await Bun.sleep(500)
  back.now()
  const over = await toTheEnd(runId)
  expect(over.state).toBe('canceled')
  expect([office.begun, of('ended')]).toEqual([['ended'], both('ended')])
  // somebody looked what became of it, and a moment later the ledger says that it is there
  expect(office.asked.at(-1)).toBe('found ended')
  const attempts = async () => (await t.owner`select state, sends from action_attempts where run_id = ${runId}`).map(({ state, sends }: any) => [state, sends])
  await until('the ledger says what became of it', async () => (await attempts())[0]?.[0] !== 'sent')
  expect(await attempts()).toEqual([['done', 1]])
})
