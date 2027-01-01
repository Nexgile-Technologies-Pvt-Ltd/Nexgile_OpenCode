/**
 * Agents work on computers of their own (SBX-4) in the real program, as processes of their own: two of them share the runs, and they are killed at
 * moments that nobody chose. `here`: the browsers live on in the service of the boxes, as in an installation. `there`: they run in an account at
 * Browserbase (APP-4, #2149), where each belongs to the program that has begun it and ends with it, and none may stay open. Every run fetches 40 prices over five pages,
 * asks a person, and orders. Each run comes to its end once, no price is missing, and nothing is ordered twice or forgotten. `RUNS=50` has more runs
 * than every run of the tests does.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serveBoxes } from '@nexgile/agent-runtime/box'
import type { BoxState } from '@nexgile/agent-runtime/contracts'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { ACCOUNT, PORTAL, PRICES } from '../../../../infra/dev/fake-web/portal.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { hasBrowser, PortalDesk, portalIn, WHERE } from './portal-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(900_000)
const RUNS = Number(process.env.RUNS ?? 6)
/** So many agents work side by side, each with a browser of its own. */
const AT_ONCE = 6
const STATE: BoxState = { way: 'gvisor', why: null, limits: { seconds: 60, memory: 1e9, processes: 64, disk: 1e8, output: 1e6, files: 50 }, atWork: 0, most: 50, waiting: 0, startMs: 1, trials: [], triedAt: null }
const KEY = 'a-key-between-the-program-and-the-boxes'

for (const where of WHERE) describe.skipIf(!hasBrowser)(`computers and programs that are killed, ${where}`, () => {
  const running = new Set<OwnProcess>()
  let settings = ''
  /** The folder for the temporary files of the programs. */
  let temporary = ''
  let desk: PortalDesk
  let service: ReturnType<typeof serveBoxes> | null = null
  let t: TestInstallation
  let olga: TestCaller
  let paul: TestCaller
  let line: Proxy

  beforeAll(async () => {
    desk = await PortalDesk.open(where)
    const boxes = { state: STATE, run: async () => ({ kind: 'refused', code: 'no_box', message: 'Only computers are here.' }) as const, stop: async () => {} }
    if (desk.own) service = serveBoxes({ keeper: boxes, computers: { boxes, keeper: desk.own.keeper }, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => console.error(error) })
    t = await createInstallation((text) => (settings = desk.settingsOfProcess(text)
      + (service ? `boxes: { address: "${service.url}", key: { env: BOXES_KEY } }\n` : '')))
    temporary = mkdtempSync(join(tmpdir(), 'killed-browsers-'))
    Object.assign(t.env, { PORTAL_PASSWORD: ACCOUNT.password, BOXES_KEY: KEY, TMPDIR: temporary })
    const program = await t.start({ fetch: undefined, env: t.env })
    await desk.connect(program)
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
    if (temporary) rmSync(temporary, { recursive: true, force: true })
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

  const foldersOfBrowsers = (): string[] => readdirSync(temporary).filter((name) => name.startsWith('nexgile-browser-'))
  /** Over there each costs money. An entry belongs to a program for a minute after it was renewed last, and one whose answer was lost is looked for for two. */
  async function nothingIsOpen(): Promise<void> {
    const { places } = desk
    if (places === null) return
    let left: unknown[] = []
    for (const last = Date.now() + 240_000; ; await Bun.sleep(500)) {
      left = await t.owner`select id from outside_sessions`
      if (places.browserbase.open.length === 0 && left.length === 0) break
      if (Date.now() > last) throw new Error(`Still open: ${places.browserbase.open.length} browsers, ${left.length} in the list`)
    }
    // and the programs that drove them have gone, with their folders
    for (const last = Date.now() + 10_000; foldersOfBrowsers().length > 0 && Date.now() < last; ) await Bun.sleep(100)
    expect(foldersOfBrowsers()).toEqual([])
    expect({ timedOut: places.browserbase.timedOut, notEnded: places.browserbase.made - places.browserbase.ended }).toEqual({ timedOut: 0, notEnded: 0 })
  }

  test(`programs are killed at random places while agents work in ${RUNS} runs: nothing is lost, and nothing is ordered twice`, async () => {
    // a password of the vault goes into no browser over there, and nobody is here to sign in
    desk.portal.isClosed = where === 'here'
    let isOver = false
    let kills = 0
    const loops = [0, 1].map(async (n) => {
      await Bun.sleep(n * 1_500)
      for (let program = await startProcess(t, settings); ; program = await startProcess(t, settings)) {
        running.add(program)
        await Bun.sleep(1_000 + Math.random() * 5_000)
        if (isOver || kills === RUNS * 2) return
        running.delete(program)
        // now and then one that is ended as whoever runs it ends one
        await killProcess(program, kills++ % 5 === 4 ? 'SIGTERM' : 'SIGKILL')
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
      expect({ n, orders }).toEqual({ n, orders: [{ number: output.order, article: PRICES[n % PRICES.length]!.article, amount: 100 + n, by: desk.portal.isClosed ? ACCOUNT.name : null }] })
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
    await nothingIsOpen()
    console.log(`${kills} programs killed, ${runs.length} runs, ${times} browsers, ${desk.portal.signIns.length} sign-ins, ${desk.portal.orders.length} orders`)
  })

  test('the database is away for 30 seconds while agents work: the program stays, each run comes to its end by itself, and orders once', async () => {
    desk.portal.isClosed = where === 'here'
    const [before, seen] = [desk.portal.orders.length, desk.web.web.seen.length]
    for (const one of running) await killProcess(one)
    running.clear()
    const program = await startProcess(t, settings)
    running.add(program)
    const begun = await Promise.all([0, 1, 2, 3].map((n) => ask(olga, 'POST', '/workflows/prices/runs', { input: { number: `D-${n}`, order: { article: PRICES[n]!.article, pieces: 9_000 + n } } })))
    for (const end = Date.now() + 60_000; desk.web.web.seen.length === seen && Date.now() < end;) await Bun.sleep(100)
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
    await nothingIsOpen()
  }, 300_000)
})
