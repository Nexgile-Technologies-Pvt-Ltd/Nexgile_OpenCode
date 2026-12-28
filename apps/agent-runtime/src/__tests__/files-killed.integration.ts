/**
 * Runs with files, in two copies of the real program that are killed again and again while they read (FIL-3): an archive with a letter, a table, a
 * locked and a broken file goes to an agent that books, and the rows of an Excel file say how much. Nothing is lost, nothing is booked twice, and
 * the record says once what was read. `KILLS=50 RUNS=50` say how much.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import type { Program } from '../program.ts'
import { bookingFiles, forBookings, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const KILLS = Number(process.env.KILLS ?? 6)
const RUNS = Number(process.env.RUNS ?? 12)
setDefaultTimeout(120_000 + KILLS * 15_000)

const AREA = '/api/v1/areas/finance'
const decoder = new TextDecoder()

let settings = ''
let bookings: OutsideOfBookings
let outside: Bun.Server<undefined>
let t: TestInstallation
let olga: TestCaller
const copies: OwnProcess[] = []
/** What the model was asked, and the answer of each refund by its `Idempotency-Key`: the same key again gets the same answer, and books nothing. */
const asked: string[] = []
const byKey = new Map<string, Promise<{ status: number; text: string }>>()

const claimed = (n: number): string => `${10 + n}.5`
/** The amount stands in the last row of the table, and only the step that takes its rows knows it. */
const table = (n: number): Uint8Array => excelFile({ sheets: [{ name: 'Costs', rows: [['What', 'Sum'], ['Repair', 10], ['Way', n], ['Stamps', 0.5]] }] })
const claim = (n: number): Uint8Array =>
  zipFile([
    { name: `letter ${n}.txt`, bytes: `Dear all, please pay back what stands in the table. This is letter number ${n}.` },
    { name: 'table/costs.xlsx', bytes: table(n) },
    { name: 'photos/half.docx', bytes: fixture('roadmap.pptx').subarray(0, 4000) },
    { name: 'locked.txt', bytes: 'xxxxxxxxxxxxx', hasPassword: true },
  ])

beforeAll(async () => {
  bookings = startOutsideOfBookings()
  outside = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const body = request.method === 'GET' ? null : await request.text()
      const pass = () => fetch(`${bookings.origin}${pathname}${search}`, { method: request.method, headers: { 'content-type': 'application/json' }, body })
      if (pathname.startsWith('/v1/')) {
        asked.push(body!)
        return pass()
      }
      if (request.method !== 'POST') return pass()
      const key = request.headers.get('idempotency-key')
      if (!key) return Response.json({ error: 'A refund needs an Idempotency-Key.' }, { status: 400 })
      if (!byKey.has(key)) byKey.set(key, pass().then(async (response) => ({ status: response.status, text: await response.text() })))
      const { status, text } = await byKey.get(key)!
      return new Response(text, { status, headers: { 'content-type': 'application/json' } })
    },
  })
  t = await createInstallation((text) => (settings = forBookings(outside.url.origin)(withFeatures('files')(text)).replace('https://studio.example.com', 'http://127.0.0.1:1')))
  // what an administrator does once, in a program that ends before the first run begins
  const program = await t.start({ env: t.env, parts: () => [] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  const files = bookingFiles({ limit: '{ sum_of: "${input.amount}", currency: EUR, max: "900000.00", per: day, for: agent }' })
  const change = (path: string, how: (text: string) => string) => files.set(path, new TextEncoder().encode(how(decoder.decode(files.get(path)))))
  change('agents/refund-booker.yaml', (text) => text.replace('amount: { type: string, maxLength: 40 } }', 'amount: { type: string, maxLength: 40 }, claim: { type: string, format: file } }'))
  change('workflows/mail.yaml', (text) =>
    text
      .replace('amount: { type: string, maxLength: 40 } }, required: [invoiceId, amount]', 'claim: { type: string, format: file }, table: { type: string, format: file } }, required: [invoiceId, claim, table]')
      .replace('steps:\n', `steps:
  - id: costs
    title: Add up the table
    kind: data
    results:
      rows: { rows_of: "\${input.table}", columns: { what: { heading: What }, sum: { heading: Sum, type: decimal } } }
      total: 'sum(\${steps.costs.output.rows}, "sum")'
    on_failure: stop
`)
      .replace('amount: "${input.amount}" }', 'amount: "${steps.costs.output.total}", claim: "${input.claim}" }'))
  const releaseId = await installedRelease(program, { files })
  const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })
  if (active.kind === 'refused') throw new Error(active.message)
  const ends = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect(await program.runtime.identities.put('finance', { kind: 'agent', id: 'refund-booker', package: 'bookings', sponsor: olga.id, until: ends, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: olga.id })).not.toMatchObject({ kind: 'refused' })
  await program.stop()
  copies.push(await startProcess(t, settings), await startProcess(t, settings))
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await outside?.stop(true)
  await bookings?.stop()
})

/** Asks one of the two, and the other one or the next one when it falls. A request that is sent once more has the same key. */
async function ask(method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  for (const last = Date.now() + 60_000; Date.now() < last; await Bun.sleep(100)) {
    const { url } = copies[Math.floor(Math.random() * copies.length)]!
    const answer = await callProgram({ url } as Program, olga, method, path, body, { 'idempotency-key': key }).catch(() => null)
    if (!answer || answer.status >= 500) continue
    if (answer.status >= 400) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  throw new Error(`Nobody has answered ${method} ${path}`)
}
const handIn = async (name: string, bytes: Uint8Array): Promise<string> => (await ask('POST', `${AREA}/files?name=${encodeURIComponent(name)}`, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))).id

test(`two copies are killed ${KILLS} times while ${RUNS} runs read their files: each run ends well, with one refund and one line of the record for each file`, async () => {
  let falls = 0
  let isOver = false
  const falling = [0, 1].map(async (which) => {
    await Bun.sleep(400 + which * 700)
    while (!isOver && falls < KILLS) {
      falls++
      await killProcess(copies[which]!)
      copies[which] = await startProcess(t, settings)
      await Bun.sleep(200 + Math.random() * 1_800)
    }
  })
  const started = await Promise.all(Array.from({ length: RUNS }, async (_, n) => {
    await Bun.sleep(Math.random() * KILLS * 900)
    const { runId } = await ask('POST', `${AREA}/workflows/mail/runs`, { input: { invoiceId: `INV-${n}x`, claim: await handIn('claim.zip', claim(n)), table: await handIn('costs.xlsx', table(n)) } })
    return runId as string
  }))
  await Promise.all(falling)
  isOver = true
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  const states = async () => Object.fromEntries((await t.owner`select state, count(*)::int as n from runs group by 1`).map(({ state, n }: { state: string; n: number }) => [state, n])) as Record<string, number>
  await until('the end of all runs', async () => (await states()).done === RUNS, 120_000).catch(async (error: Error) => { throw new Error(`${error.message} ${JSON.stringify(await states())}`) })

  // every refund once, with the sum that stands in its own table
  expect([bookings.booked.size, bookings.arrived]).toEqual([RUNS, RUNS])
  expect(Object.fromEntries(bookings.booked)).toEqual(Object.fromEntries(Array.from({ length: RUNS }, (_, n) => [`INV-${n}x`, claimed(n)])))
  for (const [n, run] of started.entries()) {
    const events = ((await ask('GET', `${AREA}/runs/${run}/events?limit=200`)).events as Array<{ event: Record<string, any> }>).map(({ event }) => event)
    const of = (type: string) => events.filter((event) => event.type === type)
    expect([n, of('file.rows').map(({ rows }) => rows), of('file.read').map(({ holds, noticed }) => [holds, noticed]), of('run.finished').length]).toEqual([n, [3], [[[{ what: 'files', count: 4 }], [{ code: 'files_damaged', count: 1 }, { code: 'files_password', count: 1 }]]], 1])
    // the model got the letter of this run, and heard what nobody could read
    const questions = asked.filter((question) => question.includes(`This is letter number ${n}.`))
    expect(questions.length).toBeGreaterThan(0)
    for (const question of questions) for (const words of [`INV-${n}x`, 'half.docx', 'locked.txt']) expect(question).toContain(words)
  }
  console.log(`${falls} kills, ${asked.length} questions to the model for ${RUNS * 2} answers, ${byKey.size} refunds.`)
})
