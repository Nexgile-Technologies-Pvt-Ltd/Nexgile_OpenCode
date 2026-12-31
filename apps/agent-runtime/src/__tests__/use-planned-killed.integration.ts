/**
 * Reports of the use that go out by themselves (SEE-4, #2197) with the real program as processes of its own: three of them send fifty reports and are killed
 * again and again in the middle of it. Each one arrives, and whoever gets one twice sees the same number twice.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Receiver } from '@nexgile/agent-runtime/programs/testing'
import { testCertificates } from '@nexgile/agent-runtime/telemetry/testing'
import { addPerson, call, type TestCaller } from './callers.ts'
import { mailsOf } from './alerts-world.ts'
import { killAll, killProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)

const REPORTS = 50
const SECRET = `whsec_${Buffer.from('a secret of the tests, long enough').toString('base64')}`
let t: TestInstallation
let text = ''
let receiver: Receiver
let ada: TestCaller

beforeAll(async () => {
  const { ca, server } = await testCertificates()
  receiver = new Receiver(server)
  t = await createInstallation((sound) => (text = `${sound.replace('    name: Finance\n', '    name: Finance\n    features: [connections, settings, usage]\n')}network: { insideHosts: [localhost], certificates: [./ca.pem] }\n`))
  await writeFile(join(t.folder, 'ca.pem'), ca)
  const program = await t.start({ fetch: undefined })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] }, { email: 'ada@acme.test' })
  await addPerson(program, 'Otto', { finance: ['operator'] }, { email: 'otto@acme.test' })
  const ask = async (method: string, path: string, body?: unknown) => await call(program, ada, method, `/api/v1/areas/finance${path}`, body)
  await until('the area is counted', async () => (await ask('GET', '/usage/report')).status === 200)
  expect((await ask('POST', '/secrets', { name: 'bi', value: SECRET, reason: 'For a test' })).status).toBe(201)
  for (let i = 0; i < REPORTS; i++) {
    // each fifth one goes to two people by email, and each other one to a program
    const to = i % 5 === 4 ? { by: 'email', roles: ['administrator', 'operator'], as: 'csv' } : { by: 'webhook', address: receiver.address(`use-${i}`), secret: { named: 'bi' } }
    const value = { what: { time: 'last_week', by: 'agent' }, each: 'monday', to }
    expect((await ask('PUT', `/settings/reports.report-${i}`, { value, replaces: null, reason: 'For a test' })).status).toBe(200)
  }
  await until('each is planned', async () => ((await t.owner`select 1 from use_report_times`) as unknown[]).length === REPORTS, 60_000)
  await program.stop()
}, 120_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await receiver?.stop()
})

test('three programs are killed fifty times in the middle of fifty reports: each is sent, none is lost, and each has one number', async () => {
  // it takes long enough to be killed while it waits for the answer
  receiver.says = async () => (await Bun.sleep(200), 200)
  // the Monday of this week came while nobody was there
  await t.owner`update use_report_times set next_at = next_at - interval '7 days'`
  let falls = 0
  const left = async (): Promise<number> => ((await t.owner`select count(*)::int as n from use_report_sends where state = 'waits'`) as Array<{ n: number }>)[0]!.n
  const isOver = async (): Promise<boolean> => ((await t.owner`select count(*)::int as n from use_report_sends`) as Array<{ n: number }>)[0]!.n === REPORTS + REPORTS / 5 && (await left()) === 0
  while (falls < 50 || !(await isOver())) {
    const programs = await Promise.all(Array.from({ length: 3 }, () => startProcess(t, text)))
    // each lives long enough for at least one, or the first one would be given up. After fifty falls they end gently, so that the rest is sent
    await Bun.sleep(falls < 50 ? 250 + Math.random() * 400 : 3_000)
    for (const program of programs) await killProcess(program, falls++ < 50 ? 'SIGKILL' : 'SIGTERM')
    // as if the quarter of an hour were over for which the reports belonged to the programs that are dead
    await t.owner`update use_report_sends set taken_until = now() where taken_until is not null`
    if (falls >= 50) await t.owner`update use_report_sends set next_at = now() where state = 'waits'`
  }
  const rows = (await t.owner`select id, report, by, state, tries from use_report_sends`) as Array<{ id: string; report: string; by: string; state: string; tries: number }>
  expect(rows.map(({ report, state }) => [report, state]).toSorted()).toEqual(Array.from({ length: REPORTS }, (_, i) => Array<[string, string]>(i % 5 === 4 ? 2 : 1).fill([`report-${i}`, 'sent'])).flat().toSorted())
  // whoever is called hears of each one, always with the number of its row
  const numbers = new Map(rows.filter(({ by }) => by === 'webhook').map(({ id, report }) => [id, report]))
  expect(new Set(receiver.got.map(({ id }) => id))).toEqual(new Set(numbers.keys()))
  for (const { id, body } of receiver.got) expect((body.data as { report: string }).report).toBe(numbers.get(id)!)
  // the file of an email has the number of its row as its name, so a second one lies over the first one
  expect((await mailsOf(t)).filter((mail) => mail.startsWith('To: '))).toHaveLength((REPORTS / 5) * 2)
  const events = (await t.owner`select count(*)::int as n from area_events where type = 'report.sent'`) as Array<{ n: number }>
  expect(events[0]!.n).toBe(REPORTS + REPORTS / 5)
  expect((await t.owner`select 1 from troubles where code = 'report.not_sent'`) as unknown[]).toHaveLength(0)
  console.log(`${falls} falls, ${receiver.got.length - numbers.size} of ${numbers.size} calls came twice, at most ${Math.max(...rows.map(({ tries }) => tries))} tries`)
})
