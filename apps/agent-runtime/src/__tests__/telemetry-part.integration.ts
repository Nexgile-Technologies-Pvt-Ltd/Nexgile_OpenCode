/** The whole program with a customer's system beside it (CNS-5): it hears everything, and holds nothing up when it is away. */
import { countUnsent, listAreaEvents, listTroubles } from '@nexgile/agent-runtime/store'
import { startReceiver, type TestReceiver } from '@nexgile/agent-runtime/telemetry/testing'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { addPerson, call } from './callers.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

let t: TestInstallation
let receiver: TestReceiver
beforeAll(async () => {
  receiver = startReceiver()
  t = await createInstallation((text) => text.replace('areas:\n', `telemetry:\n  record: { url: '${receiver.url}', headers: { Authorization: { env: CLIENT_SECRET } } }\nareas:\n`))
})
afterAll(async () => {
  await t?.drop()
  await receiver?.stop()
})

const numbersOf = (runId: string) => receiver.lines().filter((line) => line.runId === runId).map((line) => line.number as number)
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

test('the record goes out while runs work, waits while the receiver is away, and a restart loses nothing', async () => {
  const program = await t.start()
  const first = await recordedRun(program)
  await until('the first run is there', () => numbersOf(first).length === 11)
  expect(numbersOf(first)).toEqual(upTo(11))
  expect(receiver.got.every(({ headers }) => headers.authorization === 'hidden-word')).toBe(true)
  expect(JSON.stringify(receiver.lines())).not.toContain('Ada Example')

  receiver.does.answer = 503
  const second = await recordedRun(program)
  await until('the log says that it is away', () => t.lines.some((line) => line.event === 'receiver_away'))
  expect(t.lines.find((line) => line.event === 'receiver_away')).toMatchObject({ level: 'warn', receiver: 'record', code: 'http_503' })
  const { store } = program.runtime
  await until('an operator sees it', async () => (await store.inArea('finance', (tx) => listTroubles(tx))).some((trouble) => trouble.code === 'telemetry.away'))
  expect(await store.inArea('finance', (tx) => listTroubles(tx))).toMatchObject([{ code: 'telemetry.away', about: { receiver: 'record' }, message: expect.stringContaining('(http_503)'), times: 1 }])
  expect(await store.inArea('sales', (tx) => listTroubles(tx))).toEqual([])
  // runs go on, and so does the program
  expect((await fetch(`${program.url}/health/ready`)).status).toBe(200)
  await program.stop()
  expect(numbersOf(second)).toEqual([])

  receiver.does.answer = 200
  await t.start({ parts: undefined }).then(async (next) => {
    await until('the second run is there', () => numbersOf(second).length === 11)
    expect(numbersOf(second)).toEqual(upTo(11))
    // another program had said that it is away, and this one finds it well
    await until('the operators read no more of it', async () => !(await next.runtime.store.inArea('finance', (tx) => listTroubles(tx))).some(({ code }) => code === 'telemetry.away'))
    await next.stop()
  })
  expect(t.lines.some((line) => line.event === 'telemetry_failed')).toBe(false)
  expect(JSON.stringify(t.lines)).not.toContain('hidden-word')
}, 60_000)

test('traces go to a collector, with what goes in and out only while an administrator lets them', async () => {
  const collector = startReceiver()
  try {
    const program = await t.start({}, t.settings((text) => text.replace(/  record: \{.*\n/, `  openTelemetry: { url: '${collector.url}' }\n`)))
    const administrator = await addPerson(program, 'administrator', { finance: ['administrator'] })
    const path = '/api/v1/areas/finance/telemetry/content'
    const content = (method: string, body?: unknown) => call(program, administrator, method, path, body)
    const spansOf = (runId: string) => collector.lines().filter((body) => body.resourceSpans).flatMap((body) => body.resourceSpans[0].scopeSpans[0].spans as Array<{ name: string }>).filter((span) => JSON.stringify(span).includes(runId))
    const sent = async () => {
      const runId = await recordedRun(program)
      await until('the run is in a trace', () => spansOf(runId).some(({ name }) => name === 'run refund'))
      return JSON.stringify(spansOf(runId))
    }
    expect((await content('GET')).body).toEqual({ tracesGoOut: true, from: null, until: null })
    expect(await sent()).not.toContain('Ada')

    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
    for (const until of [inDays(-1), inDays(32)]) expect(await content('PUT', { until, reason: 'x' })).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'until' }] } } })
    expect((await content('PUT', { until: inDays(1), reason: ' ' })).status).toBe(400)
    const end = inDays(1)
    expect((await content('PUT', { until: end, reason: 'The booking is slow' })).status).toBe(204)
    expect((await content('GET')).body).toEqual({ tracesGoOut: true, from: expect.any(String), until: end })
    expect(await sent()).toContain('Ada Example')

    expect((await content('DELETE')).status).toBe(204)
    expect((await content('DELETE')).status).toBe(204)
    expect((await content('GET')).body).toEqual({ tracesGoOut: true, from: null, until: null })
    expect(await sent()).not.toContain('Ada')
    const events = await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx))
    expect(events.filter(({ type }) => type.startsWith('telemetry.')).map(({ type, actor, details }) => [type, actor, details])).toEqual([
      ['telemetry.content_off', { kind: 'person', id: administrator.id }, {}],
      ['telemetry.content_on', { kind: 'person', id: administrator.id }, { from: expect.any(String), until: end, reason: 'The booking is slow' }],
    ])
    await program.stop()
  } finally {
    await collector.stop()
  }
}, 60_000)

test('numbers and the log go to a collector, each only where it is asked for', async () => {
  const collector = startReceiver()
  const told = (path: string) => collector.got.filter((one) => one.path.endsWith(path)).map(({ body }) => JSON.parse(body))
  const withTelemetry = (more: string) => t.settings((text) => text.replace(/  record: \{.*\n/, `  openTelemetry: { url: '${collector.url}'${more} }\n`))
  try {
    const before = t.lines.length
    let program = await t.start({}, withTelemetry(''))
    await recordedRun(program)
    await recordedRun(program)
    await until('both are counted', async () => (await program.runtime.store.asAdministrator((tx) => countUnsent(tx))).every(({ events }) => events === 0))
    await program.stop()

    // The next program goes on where the first one stopped, and sends at once
    program = await t.start({}, withTelemetry(''))
    const numbers = () => told('/v1/metrics').at(-1)?.resourceMetrics[0].scopeMetrics[0].metrics as Array<{ name: string; sum?: { dataPoints: Array<{ asDouble: number; attributes: Array<{ value: object }> }> } }> | undefined
    await until('the numbers are there', () => numbers()?.some(({ name }) => name === 'nexgile.runs.finished') ?? false)
    const finished = numbers()!.find(({ name }) => name === 'nexgile.runs.finished')!.sum!.dataPoints
    expect(finished.reduce((sum, { asDouble }) => sum + asDouble, 0)).toBeGreaterThanOrEqual(2)
    expect(JSON.stringify(finished)).toContain('"finance"')
    await program.stop()

    // Every line of the standard output is there, also those of the start and the last one
    const logged = told('/v1/logs').flatMap((body) => body.resourceLogs[0].scopeLogs[0].logRecords as Array<{ body: { stringValue: string }; severityText: string }>).map((line) => `${line.severityText} ${line.body.stringValue}`)
    expect(logged.sort()).toEqual(t.lines.slice(before).map((line) => `${line.level} ${line.event}`).sort())
    expect(logged).toContain('info stopped')
    expect(JSON.stringify(collector.got)).not.toContain('Ada')

    collector.got.length = 0
    program = await t.start({}, withTelemetry(', metrics: false, logs: false'))
    const runId = await recordedRun(program)
    await until('the trace is there', () => JSON.stringify(told('/v1/traces')).includes(runId))
    await program.stop()
    expect(new Set(collector.got.map(({ path }) => path))).toEqual(new Set(['/in/v1/traces']))
  } finally {
    await collector.stop()
  }
}, 60_000)

test('without the setting nothing is noted for anybody, and Studio has a setting of its own', async () => {
  const program = await t.start({}, t.settings((text) => text.replace(/telemetry:\n.*\n/, '').replace(/studio:\n.*\n/, '')))
  await recordedRun(program)
  expect(await t.owner`select 1 from unsent_events`).toHaveLength(0)
  await program.stop()
}, 60_000)
