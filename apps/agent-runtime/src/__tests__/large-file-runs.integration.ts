/**
 * Files of 100 MB from their way in to the agent that reads them (STP-7), with the real program as a process of its own: in all three ways, five at once,
 * and while the program is killed. `KILLS=50` says how often, and `FILES=10` how many at once.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { largeArchive, largePdf, largeWorkbook, MB, writeLarge } from '@nexgile/agent-runtime/files/testing'
import { type Asked, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(180_000)
const [KILLS, FILES] = [Number(process.env.KILLS ?? 5), Number(process.env.FILES ?? 5)]
const AREA = '/api/v1/areas/finance'
/** What a page and the four libraries send at once. */
const PIECE = MB
/** What the guide says: 350 MB for the program and 1 GB for those that read (docs/agents/files.md, docs/agents/sizing.md). */
const [MOST_OF_READER, MOST_OF_ALL] = [400, 350 + 1024]

/** Each kind with its size, what the record says about it, and a word that stands far behind in it. */
const KINDS = {
  'plans.pdf': { make: () => largePdf({ pages: 2_000, bytes: 100 * MB - 2_000_000 }), least: 97, record: { what: 'pages', count: 2_000 } },
  // an agent gets the first 100,000 cells of a table, and hears that it is not all
  'bookings.xlsx': { make: () => largeWorkbook({ rows: 1_000_000 }), least: 25, record: { what: 'rows', count: 16_666 } },
  'binder.zip': { make: () => largeArchive({ files: 40, bytes: 99 * MB }), least: 97, record: { what: 'files', count: 40 } },
}
type Name = keyof typeof KINDS

const PACKAGE = {
  'workflows/take-in.yaml': `id: take-in
title: Read a large file
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers:
  - { id: by-hand, kind: manual, open_to: [role:clerk] }
  - { id: from-shop, kind: api }
  - { id: archived, kind: event, proof: access_key }
input: { type: object, properties: { order: { type: string, maxLength: 100 }, paper: { type: string, format: file, max_bytes: 104857600 } }, required: [order, paper] }
steps:
  - { id: read, title: Read it, kind: agent, agent: reader, with: { paper: "\${input.paper}" } }
  - { id: over, title: It is read, kind: end, result: taken }
deadline: 2d
`,
  // a step takes the rows that it needs, wherever they stand
  'workflows/take-rows.yaml': `id: take-rows
title: Look up a booking
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: rows-from-shop, kind: api }]
input: { type: object, properties: { order: { type: string, maxLength: 100 }, paper: { type: string, format: file, max_bytes: 104857600 }, numbers: { type: array, maxItems: 10, items: { type: integer } } }, required: [order, paper, numbers] }
steps:
  - id: look
    title: Look it up
    kind: data
    results:
      rows: { rows_of: "\${input.paper}", columns: { number: { heading: Number, type: whole }, amount: { heading: Amount, type: decimal }, side: { heading: Side } }, where: { number: "\${input.numbers}" } }
    on_failure: stop
output: { rows: "\${steps.look.output.rows}" }
deadline: 2d
`,
  'agents/reader.yaml': `id: reader
title: Reads the paper
role: You work in an office.
instructions: Say what stands in the paper.
model: main
mode: read
tools: []
input: { type: object, properties: { paper: { type: string, format: file } }, required: [paper] }
output: { type: object, properties: { says: { type: string } }, required: [says] }
budget: { money: { amount: "5.00", currency: EUR } }
max_model_calls: 8
`,
  'models.yaml': 'models:\n  main: { description: Reads. }\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: Somebody hands it in\nworkflow: take-in\ninput: { order: A-1, paper: { name: a.txt, text: "Dear all" } }\nmust: true\nexpect: { result: taken }\n',
}

let folder: string
let t: TestInstallation
let settings = ''
let model: ScriptedModelServer
let archive: ReturnType<typeof Bun.serve>
let own: OwnProcess
let [olga, clara, shop] = [NOBODY, NOBODY, NOBODY] as TestCaller[]
const heard: Asked[] = []

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'large-runs-'))
  for (const [name, { make, least }] of Object.entries(KINDS)) expect(await writeLarge(join(folder, name), make())).toBeGreaterThan(least * MB)
  archive = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => new Response(Bun.file(join(folder, new URL(request.url).pathname.slice(1)))) })
  model = startScriptedModel()
  model.script = (asked) => {
    heard.push(asked)
    return { says: { says: 'I have read it' } }
  }
  t = await createInstallation((text) => (settings = `${text.replace('    timeZone: Europe/Berlin\n', `    timeZone: Europe/Berlin
    features: [files]
    files: { from: [archive] }
    fileSizes: { file: 100, start: 500 }
    connections:
      archive: { kind: http, settings: { url: "http://127.0.0.1:${archive.port}", sign_in: none } }
`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "0.10", output: "0.10" } } }
`))
  // what an administrator does once, in a program that ends before the first run begins
  const program = await t.start({ env: t.env, parts: () => [] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  clara = await addPerson(program, 'Clara', { finance: ['clerk'] })
  shop = await addKey(program, 'finance', 'builder')
  await activate(program, PACKAGE)
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'take-in'], ['agent', 'reader']] as const)
    expect(await program.runtime.identities.put('finance', { kind, package: 'orders', id, sponsor: olga.id, until: last, connections: {} }, { kind: 'person', id: olga.id })).not.toMatchObject({ kind: 'refused' })
  await program.stop()
  own = await startProcess(t, settings)
}, 120_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await model?.stop()
  await archive?.stop(true)
  if (folder) await rm(folder, { recursive: true, force: true })
})

const ask = (who: TestCaller, method: string, path: string, body?: unknown, headers?: Record<string, string>) => call({ url: own.url } as Program, who, method, path, body, headers)
/** As the form of the Console and the libraries send it: piece after piece. */
async function handIn(name: Name, who: TestCaller): Promise<string> {
  const file = Bun.file(join(folder, name))
  const begun = await ask(who, 'POST', `${AREA}/files?${new URLSearchParams({ name, size: String(file.size) })}`, new Blob([]))
  expect([begun.status, begun.body.state]).toEqual([201, 'coming'])
  let now = begun.body
  for (let from = 0; from < file.size; from += PIECE) {
    const { status, body } = await ask(who, 'PATCH', `${AREA}/files/${begun.body.id}?from=${from}`, new Blob([await file.slice(from, from + PIECE).arrayBuffer()], { type: 'application/octet-stream' }))
    if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`)
    now = body
  }
  await until(`${name} is ready`, async () => (now = (await ask(who, 'GET', `${AREA}/files/${begun.body.id}`)).body).state === 'ready', 60_000)
  expect(now).toMatchObject({ size: file.size, received: file.size, problem: null })
  return now.id
}
const begin = async (paper: string, who = shop): Promise<string> => {
  const order = crypto.randomUUID()
  const { status, body } = await ask(who, 'POST', `${AREA}/workflows/take-in/runs`, { input: { order, paper } })
  if (status !== 201) throw new Error(`${status} ${JSON.stringify(body)}`)
  return body.runId
}
const WAYS: Record<string, (name: Name) => Promise<string>> = {
  'the form': async (name) => begin(await handIn(name, clara), clara),
  'a program': async (name) => begin(await handIn(name, shop)),
  'an event': async (name) => {
    const { status, body } = await ask(shop, 'POST', '/api/v1/events/finance.orders.take-in.archived', { order: crypto.randomUUID(), paper: `http://127.0.0.1:${archive.port}/${name}` })
    if (status !== 202) throw new Error(`${status} ${JSON.stringify(body)}`)
    return body.runId
  },
}
const stateOf = async (run: string): Promise<string> => (await ask(olga, 'GET', `${AREA}/runs/${run}`)).body.state
const eventsOf = async (run: string): Promise<Array<Record<string, any>>> => (await ask(olga, 'GET', `${AREA}/runs/${run}/events`)).body.events.map(({ event }: any) => event)
async function isRead(run: string, name: Name): Promise<void> {
  await until(`the end of ${run}`, async () => ['done', 'failed', 'canceled'].includes(await stateOf(run)), 120_000)
  const events = await eventsOf(run)
  expect([await stateOf(run), events.find(({ type }) => type === 'step.finished')?.problem ?? null]).toEqual(['done', null])
  expect(events.filter(({ type }) => type === 'file.read')).toEqual([expect.objectContaining({ why: null, holds: expect.arrayContaining([KINDS[name].record]) })])
}

/** In MB, what the kernel says: the program, and every process that it has beside it. `isShared`: a page that several of them have counts once, as for a container. */
async function memory(isShared = false): Promise<{ program: number; readers: number[] }> {
  const of = async (pid: number | string): Promise<{ mb: number; parent: number }> => {
    const status = await Bun.file(`/proc/${pid}/status`).text().catch(() => '')
    const parent = Number(/^PPid:\s+(\d+)$/m.exec(status)?.[1] ?? 0)
    const isOurs = pid === own.child.pid || parent === own.child.pid
    const together = isShared && isOurs ? await Bun.file(`/proc/${pid}/smaps_rollup`).text().catch(() => '') : status
    return { mb: Number(/^(?:VmRSS|Pss):\s+(\d+) kB$/m.exec(together)?.[1] ?? 0) / 1024, parent }
  }
  // a child that has only begun still is the program itself, with all of its memory, until it becomes another one
  const commandOf = (pid: number | string) => Bun.file(`/proc/${pid}/cmdline`).text().catch(() => '')
  const itself = await commandOf(own.child.pid)
  const all = await Promise.all((await readdir('/proc')).filter((name) => /^\d+$/.test(name)).map(async (pid) => {
    const one = await of(pid)
    return one.parent === own.child.pid && (await commandOf(pid)) === itself ? { ...one, parent: 0 } : one
  }))
  return { program: (await of(own.child.pid)).mb, readers: all.filter(({ parent }) => parent === own.child.pid).map(({ mb }) => mb) }
}
/** Looks at the memory while this works. */
async function measured<T>(work: () => Promise<T>, isShared = false): Promise<{ program: number; reader: number; all: number; at: number }> {
  const most = { program: 0, reader: 0, all: 0, at: 0 }
  let isOver = false
  const looks = (async () => {
    for (; !isOver; await Bun.sleep(50)) {
      const { program, readers } = await memory(isShared)
      most.program = Math.max(most.program, program)
      most.reader = Math.max(most.reader, ...readers)
      most.all = Math.max(most.all, readers.reduce((sum, one) => sum + one, program))
      most.at = Math.max(most.at, readers.filter((mb) => mb > 60).length)
    }
  })()
  await work().finally(() => (isOver = true))
  await looks
  return most
}

test('a step takes three rows out of a million, with little memory', async () => {
  const paper = await handIn('bookings.xlsx', shop)
  let run = ''
  const most = await measured(async () => {
    const { status, body } = await ask(shop, 'POST', `${AREA}/workflows/take-rows/runs`, { input: { order: crypto.randomUUID(), paper, numbers: [2, 999_999, 1_000_000, 1_000_001] } })
    expect([status, body.error]).toEqual([201, undefined])
    run = body.runId
    await until('its end', async () => ['done', 'failed'].includes(await stateOf(run)), 90_000)
  })
  const events = await eventsOf(run)
  expect(events.find(({ type }) => type === 'step.finished')?.problem ?? null).toBeNull()
  // as the made-up file has them: row n + 1 holds the booking n
  const booking = (number: number) => ({ number, amount: String((((number + 1) * 7_919) % 1_000_000) / 100), side: (number + 1) % 2 === 0 ? 'debit' : 'credit' })
  expect(events.find(({ type }) => type === 'run.finished')?.output).toEqual({ rows: [2, 999_999, 1_000_000].map(booking) })
  expect(events.filter(({ type }) => type === 'file.rows')).toEqual([expect.objectContaining({ step: 'look', result: 'rows', rows: 3 })])
  expect(most.reader).toBeLessThan(MOST_OF_READER)
})

describe('a file of 100 MB starts a run and is read', () => {
  for (const name of Object.keys(KINDS) as Name[])
    for (const [way, start] of Object.entries(WAYS))
      test(`${name} by ${way}`, async () => {
        const before = heard.length
        const most = await measured(async () => isRead(await start(name), name))
        expect(most.reader).toBeLessThan(MOST_OF_READER)
        // the agent has the beginning, and hears that it is not all
        expect(heard).toHaveLength(before + 1)
        expect(heard.at(-1)!.asked.join('\n')).toContain('parts are left out, because it is too long')
      })
})

test(`${FILES} at once: no more memory than the guide says, and somebody else gets an answer meanwhile`, async () => {
  const names = Array.from({ length: FILES }, (_, at) => (['plans.pdf', 'bookings.xlsx', 'binder.zip', 'plans.pdf', 'binder.zip'] as const)[at % 5]!)
  const atRest = (await memory(true)).program
  const [before, slow] = [heard.length, [] as number[]]
  let isOver = false
  const somebodyElse = (async () => {
    for (; !isOver; await Bun.sleep(200)) {
      const began = performance.now()
      expect((await ask(olga, 'GET', `${AREA}/runs`)).status).toBe(200)
      slow.push(performance.now() - began)
    }
  })()
  const most = await measured(async () => {
    const files = await Promise.all(names.map((name, at) => handIn(name, at % 2 === 0 ? shop : clara)))
    await Promise.all(files.map(async (file, at) => isRead(await begin(file, at % 2 === 0 ? shop : clara), names[at]!)))
  }, true).finally(() => (isOver = true))
  await somebodyElse
  console.log(`[memory] ${FILES} files at once: ${most.all.toFixed(0)} MB at most, the program ${most.program.toFixed(0)} of it (${atRest.toFixed(0)} before) and one reader ${most.reader.toFixed(0)}`)
  expect(heard).toHaveLength(before + FILES)
  // all of them have more than 25 MB, and of those two are read at the same time
  expect(most.at).toBeLessThanOrEqual(2)
  expect(most.all).toBeLessThan(MOST_OF_ALL)
  expect(most.all - atRest).toBeLessThan(700)
  expect(Math.max(...slow)).toBeLessThan(3_000)
})

test(`${KILLS} kills while files come and are read: nothing is lost, and every run ends once`, async () => {
  const names = Object.keys(KINDS) as Name[]
  const rounds = Math.max(1, Math.ceil(KILLS / 10))
  let kills = 0
  let isOver = false
  const killer = (async () => {
    while (!isOver && kills < KILLS) {
      // Every second life is long enough to read a table with a million rows, so that the kills fall into every part of the work.
      await Bun.sleep(300 + Math.random() * (kills % 2 === 0 ? 3_000 : 30_000))
      if (isOver) return
      await killProcess(own)
      kills++
      own = await startProcess(t, settings)
    }
  })()
  /** Asks again when the program was away, as the Console and the libraries do. */
  const again = async (who: TestCaller, method: string, path: string, body?: unknown, key?: string): Promise<any> => {
    for (const last = Date.now() + 60_000; Date.now() < last; await Bun.sleep(100)) {
      const answer = await ask(who, method, path, body, key === undefined ? {} : { 'idempotency-key': key }).catch(() => null)
      if (answer && answer.status < 500) return answer
    }
    throw new Error(`${method} ${path}: no answer`)
  }
  const runs: Array<{ run: string; name: Name }> = []
  let twice = 0
  for (let round = 0; round < rounds; round++) {
    await Promise.all(names.map(async (name) => {
      const file = Bun.file(join(folder, name))
      const { body: { id } } = await again(shop, 'POST', `${AREA}/files?${new URLSearchParams({ name, size: String(file.size) })}`, new Blob([]))
      for (let from = 0; from < file.size; ) {
        const piece = new Blob([await file.slice(from, from + PIECE).arrayBuffer()], { type: 'application/octet-stream' })
        const answer = await ask(shop, 'PATCH', `${AREA}/files/${id}?from=${from}`, piece).catch(() => null)
        if (answer?.status === 200) from = answer.body.received
        else {
          // what has arrived stays, so no more than this piece is sent once more
          const there = (await again(shop, 'GET', `${AREA}/files/${id}`)).body.received as number
          expect(there).toBeGreaterThanOrEqual(from)
          expect(there).toBeLessThanOrEqual(from + piece.size)
          if (there === from) twice += piece.size
          from = there
        }
      }
      await until(`${name} is ready`, async () => (await again(shop, 'GET', `${AREA}/files/${id}`)).body.state === 'ready', 90_000)
      const { status, body } = await again(shop, 'POST', `${AREA}/workflows/take-in/runs`, { input: { order: crypto.randomUUID(), paper: id } }, crypto.randomUUID())
      // 200: the run had begun, and the answer went down with the program
      expect([status === 200 ? 201 : status, body.error]).toEqual([201, undefined])
      runs.push({ run: body.runId, name })
    }))
  }
  for (const { run } of runs) await until(`the end of ${run}`, async () => ['done', 'failed'].includes((await again(olga, 'GET', `${AREA}/runs/${run}`)).body.state), 120_000 + KILLS * 20_000)
  isOver = true
  await killer
  for (const { run, name } of runs) await isRead(run, name)
  expect(twice).toBeLessThanOrEqual((kills + 1) * names.length * PIECE)
}, 240_000 + KILLS * 30_000)
