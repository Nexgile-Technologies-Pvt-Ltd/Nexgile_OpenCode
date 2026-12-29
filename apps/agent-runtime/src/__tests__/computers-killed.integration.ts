/**
 * Agents work on computers of their own (SBX-4) in the real program, as processes of their own: two of them share the runs, and they are killed at
 * moments that nobody chose. The browsers live on in the service of the boxes, as in an installation. Every run fetches 40 prices over five pages,
 * asks a person, and orders. Each run comes to its end once, no price is missing, and nothing is ordered twice or forgotten. `RUNS=50` has more runs
 * than every run of the tests does.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { serveBoxes } from '@nexgile/agent-runtime/box'
import type { BoxState } from '@nexgile/agent-runtime/contracts'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { ACCOUNT, PORTAL, PRICES } from '../../../../infra/dev/fake-web/portal.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { hasBrowser, PortalDesk, portalIn } from './portal-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(900_000)
const RUNS = Number(process.env.RUNS ?? 6)
/** So many agents work side by side, each with a browser of its own. */
const AT_ONCE = 6
const STATE: BoxState = { way: 'gvisor', why: null, limits: { seconds: 60, memory: 1e9, processes: 64, disk: 1e8, output: 1e6, files: 50 }, atWork: 0, most: 50, waiting: 0, startMs: 1, trials: [], triedAt: null }
const KEY = 'a-key-between-the-program-and-the-boxes'

describe.skipIf(!hasBrowser)('computers and programs that are killed', () => {
  const running = new Set<OwnProcess>()
  let settings = ''
  let desk: PortalDesk
  let service: ReturnType<typeof serveBoxes>
  let t: TestInstallation
  let olga: TestCaller
  let paul: TestCaller
  let line: Proxy

  beforeAll(async () => {
    desk = await PortalDesk.open()
    const boxes = { state: STATE, run: async () => ({ kind: 'refused', code: 'no_box', message: 'Only computers are here.' }) as const, stop: async () => {} }
    service = serveBoxes({ keeper: boxes, computers: { boxes, keeper: desk.computers.keeper }, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => console.error(error) })
    t = await createInstallation((text) => (settings = desk.settingsOfProcess(text)
      + `boxes: { address: "${service.url}", key: { env: BOXES_KEY } }\n`))
    Object.assign(t.env, { PORTAL_PASSWORD: ACCOUNT.password, BOXES_KEY: KEY })
    const program = await t.start({ fetch: undefined, env: t.env })
    await portalIn(program)
    olga = await addPerson(program, 'Olga', { finance: ['operator'] })
    paul = await addPerson(program, 'Paul', { finance: ['purchasing'] })
    await program.stop()
    const database = new URL(t.env.DB_URL!)
    line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
    database.host = `127.0.0.1:${line.port}`
    t.env.DB_URL = database.href
  }, 60_000)
  afterAll(async () => {
    killAll()
    await line?.close()
    await t?.drop()
    await service?.stop()
    await desk?.stop()
  }, 60_000)

  /** Asks as a browser does: the same request with the same key, until somebody answers it. */
  async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
    const key = crypto.randomUUID()
    let got = 'nobody was there'
    for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(100)) {
      const program = [...running][Math.floor(Math.random() * running.size)]
      const answer = program && (await call({ url: program.url } as Program, who, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
      if (answer && answer.status < 300) return answer.body
      if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
      if (answer && answer.status < 500) break
    }
    throw new Error(`${method} ${path}: ${got}`)
  }
  async function ended(runId: string): Promise<any> {
    for (const last = Date.now() + 480_000; ; await Bun.sleep(500)) {
      const run = await ask(olga, 'GET', `/runs/${runId}`)
      if (!['queued', 'running', 'waiting'].includes(run.state)) return run
      if (Date.now() > last) throw new Error(`No end: ${JSON.stringify(run).slice(0, 500)}`)
    }
  }

  test(`programs are killed at random places while agents work in ${RUNS} runs: nothing is lost, and nothing is ordered twice`, async () => {
    desk.portal.isClosed = true
    let isOver = false
    let kills = 0
    const loops = [0, 1].map(async (n) => {
      await Bun.sleep(n * 1_500)
      for (let program = await startProcess(t, settings); ; program = await startProcess(t, settings)) {
        running.add(program)
        await Bun.sleep(1_000 + Math.random() * 5_000)
        if (isOver || kills === RUNS * 2) return
        running.delete(program)
        await killProcess(program)
        kills++
      }
    })
    // says yes to whatever waits, as somebody who reads the inbox now and then
    const says = (async () => {
      while (!isOver) {
        const { entries } = await ask(paul, 'GET', '/inbox')
        for (const one of entries) if (one.kind === 'approval') await ask(paul, 'POST', `/approvals/${one.id}/decide`, { answer: 'yes', reason: null })
        await Bun.sleep(500)
      }
    })()
    const runs: any[] = []
    const next = Array.from({ length: RUNS }, (_, n) => n)
    await Promise.all(Array.from({ length: AT_ONCE }, async (_, lane) => {
      await Bun.sleep(lane * 2_500)
      for (let n = next.shift(); n !== undefined; n = next.shift()) {
        const { runId } = await ask(olga, 'POST', '/workflows/prices/runs', { input: { number: `K-${n}`, order: { article: PRICES[n % PRICES.length]!.article, pieces: 100 + n } } })
        runs[n] = await ended(runId)
      }
    }))
    isOver = true
    await Promise.all([...loops, says])
    expect(kills).toBeGreaterThan(Math.min(RUNS, 5) - 1)

    let times = 0
    for (const [n, run] of runs.entries()) {
      const events = (await ask(olga, 'GET', `/runs/${run.id}/events?limit=500`)).events.map(({ event }: { event: Record<string, any> }) => event) as Array<Record<string, any>>
      if (run.state !== 'done') throw new Error(`Run ${n} is ${run.state}: ${JSON.stringify(events.slice(-4)).slice(0, 3_000)}`)
      const { output } = events.at(-1)!
      if (typeof output.order !== 'string') {
        const last = events.filter(({ type }) => type.startsWith('computer.') || type.startsWith('approval.')).slice(-12)
        throw new Error(`Run ${n} did not order: ${JSON.stringify(output).slice(-200)}\n${last.map(({ type, act, on, end, says, page, decision }) => JSON.stringify({ type, act, on, end, says, page: page && [page.address, page.title, page.text?.slice(0, 200)], decision })).join('\n')}`)
      }
      expect({ n, prices: output.prices }).toEqual({ n, prices: PRICES.map(({ article, euros }) => ({ article, price: euros })) })
      const orders = desk.portal.orders.filter(({ amount }) => amount === 100 + n)
      expect({ n, orders }).toEqual({ n, orders: [{ number: output.order, article: PRICES[n % PRICES.length]!.article, amount: 100 + n, by: ACCOUNT.name }] })
      const acts = events.filter(({ type }) => type === 'computer.acted').map(({ act, on, end }) => `${act} ${on} ${end}`)
      expect(acts.filter((one) => one === 'press Order done')).toHaveLength(1)
      // each act has its number, and none is written down twice
      expect(events.filter(({ type }) => type === 'computer.acted').map(({ number }) => number)).toEqual(acts.map((_, at) => at + 1))
      const [computer] = (await ask(olga, 'GET', `/runs/${run.id}/computers`)).computers
      expect(computer).toMatchObject({ state: 'over', sites: [PORTAL] })
      times += computer.times
    }
    expect(desk.portal.orders).toHaveLength(RUNS)
    expect(desk.portal.signIns.every(({ right }) => right)).toBe(true)
    expect(desk.outside).toBe(0)
    console.log(`${kills} programs killed, ${runs.length} runs, ${times} browsers, ${desk.portal.signIns.length} sign-ins, ${desk.portal.orders.length} orders`)
  })

  test('the database is away for 30 seconds while agents work: the program stays, each run comes to its end by itself, and orders once', async () => {
    desk.portal.isClosed = true
    const before = desk.portal.orders.length
    for (const one of running) await killProcess(one)
    running.clear()
    const program = await startProcess(t, settings)
    running.add(program)
    const begun = await Promise.all([0, 1, 2, 3].map((n) => ask(olga, 'POST', '/workflows/prices/runs', { input: { number: `D-${n}`, order: { article: PRICES[n]!.article, pieces: 9_000 + n } } })))
    for (const end = Date.now() + 60_000; desk.portal.signIns.length === 0 && Date.now() < end;) await Bun.sleep(100)
    await Bun.sleep(1_500)
    await line.fault('not_reachable')
    await Bun.sleep(30_000)
    await line.fault('none')
    let isOver = false
    const says = (async () => {
      while (!isOver) {
        const { entries } = await ask(paul, 'GET', '/inbox')
        for (const one of entries) if (one.kind === 'approval') await ask(paul, 'POST', `/approvals/${one.id}/decide`, { answer: 'yes', reason: null })
        await Bun.sleep(500)
      }
    })()
    for (const [n, { runId }] of begun.entries()) {
      expect((await ended(runId)).state).toBe('done')
      const { output } = (await ask(olga, 'GET', `/runs/${runId}/events?limit=500`)).events.at(-1).event
      expect({ n, prices: output.prices.length }).toEqual({ n, prices: PRICES.length })
      expect(desk.portal.orders.filter(({ amount }) => amount === 9_000 + n)).toMatchObject([{ number: output.order }])
    }
    isOver = true
    await says
    expect(desk.portal.orders.length - before).toBe(4)
    expect(program.child.exitCode).toBeNull()
    expect(desk.outside).toBe(0)
  }, 300_000)
})
