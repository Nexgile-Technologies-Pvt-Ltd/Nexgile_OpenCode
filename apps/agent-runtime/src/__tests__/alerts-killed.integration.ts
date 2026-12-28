/**
 * Alerts (OBS-4) with the real program as processes of its own: three of them ask and tell at once and are killed again and again, and their database
 * goes away. Whoever has to be told is told, within two minutes, and not again and again.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { type AlertsInstallation, alertsInstallation, endRuns, releaseForRuns, SECRET } from './alerts-world.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'

setDefaultTimeout(240_000)

const ALERTS = 20
const PAGE = '/api/v1/areas/finance'
let w: AlertsInstallation
let line: Proxy
let ada: TestCaller
const running = new Set<OwnProcess>()
const names = Array.from({ length: ALERTS }, (_, n) => `fails-${n}`)

const ruleOf = (name: string, more: object = {}) => ({ when: { kind: 'runs_failed', package: 'refunds', percent: 5 + Number(name.split('-')[1]) }, tell: [{ by: 'webhook', address: w.receiver.address(name) }], ...more })

beforeAll(async () => {
  w = await alertsInstallation()
  const program = await w.t.start({ fetch: undefined })
  await releaseForRuns(program)
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  await program.stop()
  const database = new URL(w.t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  w.t.env.DB_URL = database.href
}, 60_000)
beforeEach(() => void (w.receiver.got.length = 0))
afterAll(async () => {
  killAll()
  await line?.close()
  await w?.t.drop()
  await w?.receiver.stop()
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(w.t, w.text)
  running.add(program)
  return program
}
async function end(program: OwnProcess, signal: 'SIGKILL' | 'SIGTERM'): Promise<void> {
  running.delete(program)
  await killProcess(program, signal)
}
/** Asks as somebody at a page does who presses again when nothing came back. */
async function ask(method: string, path: string, body?: unknown): Promise<any> {
  for (const last = Date.now() + 60_000; Date.now() < last; await Bun.sleep(50)) {
    const [program] = [...running]
    const answer = program && (await call({ url: program.url } as Program, ada, method, `${PAGE}${path}`, body).catch(() => null))
    if (!answer || answer.status >= 500) continue
    if (answer.status >= 400) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  throw new Error(`Nobody has answered ${method} ${path}`)
}
async function save(name: string, more: object = {}): Promise<void> {
  const { alerts } = await ask('GET', '/alerts')
  await ask('PUT', `/alerts/${name}`, { rule: ruleOf(name, more), secrets: { 0: SECRET }, replaces: alerts.find(({ alert }: { alert: string }) => alert === name)?.change ?? null, reason: 'For a test' })
}
const kinds = (name: string) => w.receiver.got.filter(({ path }) => path === `/${name}`).map(({ id, body }) => ({ id, kind: body.type }))
async function untilAll(what: string, missing: () => string[], withinMs = 120_000): Promise<number> {
  const began = Date.now()
  for (; missing().length > 0; await Bun.sleep(50)) if (Date.now() - began > withinMs) throw new Error(`${what}: ${missing().join()}`)
  return Date.now() - began
}

test('three programs are killed more than 50 times while twenty alerts begin and end: whoever is called hears each of them, and nothing is there twice', async () => {
  let falls = 0
  let isDone = false
  const loops = Array.from({ length: 3 }, async (_, n) => {
    await Bun.sleep(n * 500)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(100 + Math.random() * 1_200)
      if (isDone && falls >= 55) return program
      await end(program, falls++ % 4 === 3 ? 'SIGTERM' : 'SIGKILL')
    }
  })
  try {
    for (const name of names) await save(name)
    await endRuns(w.t, 'failed', 20)
    await untilAll('each is told', () => names.filter((name) => !kinds(name).some(({ kind }) => kind === 'alert.open')))
    await Promise.all(names.slice(0, 10).map((name) => save(name, { on: false })))
    await untilAll('ten are over', () => names.slice(0, 10).filter((name) => !kinds(name).some(({ kind }) => kind === 'alert.over')))
  } finally {
    isDone = true
    for (const program of await Promise.all(loops)) await end(program, 'SIGTERM')
  }
  expect(falls).toBeGreaterThanOrEqual(50)
  // one time of each, and one message for each telling, however often it went out
  const times = (await w.t.owner`select t.alert, t.over_why as why, (select jsonb_agg(m.kind order by m.kind desc) from alert_messages m where m.area_id = t.area_id and m.time_id = t.id) as told from alert_times t where t.area_id = 'finance' order by t.alert`) as Array<{ alert: string; why: string | null; told: string[] }>
  expect(times).toEqual(names.toSorted().map((alert) => (Number(alert.split('-')[1]) < 10 ? { alert, why: 'off', told: ['over', 'open'] } : { alert, why: null, told: ['open'] })))
  for (const name of names) expect(new Set(kinds(name).map(({ id }) => id)).size).toBe(Number(name.split('-')[1]) < 10 ? 2 : 1)
  console.log(`${falls} falls, ${w.receiver.got.length - 30} of 30 calls came twice`)
})

test('the database is away for 30 seconds while something begins to fail: it is told as soon as the database is back, and the program goes on', async () => {
  await w.t.owner`delete from alert_messages`
  await w.t.owner`delete from alert_times`
  const program = await start()
  for (const name of names) await save(name, { on: name === 'fails-19' })
  await untilAll('it works', () => (program.lines.some(({ event }) => event === 'listening') ? [] : ['the program']))
  w.receiver.got.length = 0
  await w.t.owner`delete from alert_messages`
  await w.t.owner`delete from alert_times`
  await line.fault('not_reachable')
  await endRuns(w.t, 'failed', 10)
  await Bun.sleep(30_000)
  expect(w.receiver.got).toEqual([])
  await line.fault('none')
  expect(await untilAll('it is told', () => (kinds('fails-19').length > 0 ? [] : ['fails-19']))).toBeLessThan(40_000)
  await Bun.sleep(3_000)
  expect(kinds('fails-19').map(({ kind }) => kind)).toEqual(['alert.open'])
  await end(program, 'SIGTERM')
})
