/**
 * Agents work on workbenches (TOL-4) in the real program, as processes of their own: two of them share the runs, and they are killed at moments that
 * nobody chose. The boxes live on in their service, as in an installation. Every run writes six lines into a file, tells each of them to a site outside,
 * asks a person for a package in the middle, and hands the file out. Each run comes to its end once, and no command is done twice or left out. `RUNS=50`
 * has more runs than every run of the tests does.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { serveBoxes } from '@nexgile/agent-runtime/box'
import type { BoxState } from '@nexgile/agent-runtime/contracts'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { filesOfDelivery, zipOf } from '../../../../infra/dev/made-up-data-clerk.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { DeliveryDesk, deliveriesWith, deliveryFilesWith, deliveryIn, hasOwnBenches, shell, uses } from './delivery-desk.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(900_000)
const RUNS = Number(process.env.RUNS ?? 8)
/** So many agents work side by side, each with a box of its own. */
const AT_ONCE = 6
const LINES = 6
const STATE: BoxState = { way: 'gvisor', why: null, limits: { seconds: 60, memory: 1e9, processes: 64, disk: 1e8, output: 1e6, files: 50 }, atWork: 0, most: 50, waiting: 0, startMs: 1, trials: [], triedAt: null }
const KEY = 'a-key-between-the-program-and-the-boxes'
const NETWORK = '      network:\n        connection: computers\n'

describe.skipIf(!hasOwnBenches)('workbenches and programs that are killed', () => {
  const running = new Set<OwnProcess>()
  let settings = ''
  let desk: DeliveryDesk
  let service: ReturnType<typeof serveBoxes>
  let t: TestInstallation
  let olga: TestCaller
  let dora: TestCaller
  let line: Proxy
  const archives: string[] = []

  beforeAll(async () => {
    desk = DeliveryDesk.open()
    const boxes = { state: STATE, run: async () => ({ kind: 'refused', code: 'no_box', message: 'Only workbenches are here.' }) as const, stop: async () => {} }
    service = serveBoxes({ keeper: boxes, benches: { boxes, keeper: desk.benches.keeper }, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => console.error(error) })
    t = await createInstallation((text) => (settings = desk.settingsOfProcess(text) + `boxes: { address: "${service.url}", key: { env: BOXES_KEY } }\n`))
    Object.assign(t.env, { BOXES_KEY: KEY })
    const program = await t.start({ fetch: undefined, env: t.env })
    await deliveryIn(program, deliveryFilesWith([NETWORK, `${NETWORK}        sites: [files.example.test]\n`]))
    olga = await addPerson(program, 'Olga', { finance: ['operator'] })
    dora = await addPerson(program, 'Dora', { finance: ['data-team'] })
    const { give } = deliveriesWith(() => program, () => olga)
    for (let n = 0; n < RUNS + 4; n++) archives.push(await give(`few-${n}.zip`, zipOf(filesOfDelivery(3, {}))))
    await program.stop()
    const database = new URL(t.env.DB_URL!)
    line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
    database.host = `127.0.0.1:${line.port}`
    t.env.DB_URL = database.href
    desk.clerk(({ asked, answers }) => {
      const name = /(few-\d+)\.zip/.exec(asked.join('\n'))![1]!
      const nth = answers.length
      if (nth === 3) return uses('ask_for_package', { from: 'pypi', name: 'tabulate', why: 'The table looks better with it.' })
      const number = nth < 3 ? nth + 1 : nth
      if (number <= LINES) return shell(`echo ${number} >> lines.txt; curl -ksS -d ${number} ${desk.site}/${name}; sleep 0.${Math.floor(Math.random() * 9)}`)
      if (number === LINES + 1) return uses('hand_out', { paths: ['lines.txt'] })
      const file = /file-[0-9a-f-]+/.exec(answers.at(-1)!)![0]
      return JSON.stringify({ files: 3, repaired: 0, table: file, script: file })
    })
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
  /** Says yes to whatever waits, as somebody who reads the inbox now and then. */
  const says = async (isOver: () => boolean) => {
    while (!isOver()) {
      const { entries } = await ask(dora, 'GET', '/inbox')
      for (const one of entries) if (one.kind === 'approval') await ask(dora, 'POST', `/approvals/${one.id}/decide`, { answer: 'yes', reason: null })
      await Bun.sleep(500)
    }
  }
  const eventsOf = async (runId: string) => (await ask(olga, 'GET', `/runs/${runId}/events?limit=500`)).events.map(({ event }: { event: Record<string, any> }) => event) as Array<Record<string, any>>
  /** Six lines in the file and at the site, each once and in this order. */
  async function isWhole(name: string, runId: string): Promise<number> {
    const run = await ended(runId)
    const events = await eventsOf(runId)
    if (run.state !== 'done') throw new Error(`Run ${name} is ${run.state}: ${JSON.stringify(events.slice(-4)).slice(0, 3_000)}`)
    const { output } = events.at(-1)!
    const [program] = running
    const file = await fetch(`${program!.url}/api/v1/areas/finance/files/${output.table}/content`, { headers: olga.headers })
    const all = Array.from({ length: LINES }, (_, nth) => String(nth + 1))
    expect({ name, lines: (await file.text()).trim().split('\n'), sent: desk.sent.filter((one) => one.startsWith(`POST /${name} `)) }).toEqual({ name, lines: all, sent: all.map((one) => `POST /${name} ${one}`) })
    const acts = events.filter(({ type, step }) => type === 'workbench.did' && step === 'repair')
    expect(acts.map(({ act, end }) => `${act} ${end}`)).toEqual([...Array(3).fill('run done'), 'ask_for_package asks', 'ask_for_package done', ...Array(3).fill('run done'), 'hand_out done'])
    // each act has its number, and none is written down twice
    expect(acts.map(({ number }) => number)).toEqual(acts.map((_, at) => at + 1))
    const { workbenches } = await ask(olga, 'GET', `/runs/${runId}/workbenches`)
    expect(workbenches.map(({ step, state, commands }: Record<string, unknown>) => [step, state, commands])).toEqual([['repair', 'over', LINES], ['count', 'over', 1]])
    return workbenches[0].times
  }

  test(`programs are killed at random places while agents work in ${RUNS} runs: nothing is lost, and nothing is done twice`, async () => {
    let isOver = false
    let kills = 0
    const loops = [0, 1].map(async (n) => {
      await Bun.sleep(n * 1_500)
      for (let program = await startProcess(t, settings); ; program = await startProcess(t, settings)) {
        running.add(program)
        await Bun.sleep(1_000 + Math.random() * 4_000)
        if (isOver || kills === RUNS * 2) return
        running.delete(program)
        await killProcess(program)
        kills++
      }
    })
    const yes = says(() => isOver)
    const runs: string[] = []
    const next = Array.from({ length: RUNS }, (_, n) => n)
    await Promise.all(Array.from({ length: AT_ONCE }, async (_, lane) => {
      await Bun.sleep(lane * 1_000)
      for (let n = next.shift(); n !== undefined; n = next.shift()) {
        const { runId } = await ask(olga, 'POST', '/workflows/check-delivery/runs', { input: { number: `K-${n}`, archive: archives[n] } })
        runs[n] = runId
        await ended(runId)
      }
    }))
    isOver = true
    await Promise.all([...loops, yes])
    expect(kills).toBeGreaterThan(Math.min(RUNS, 5) - 1)
    let times = 0
    for (const [n, runId] of runs.entries()) times += await isWhole(`few-${n}`, runId)
    expect(desk.sent).toHaveLength(RUNS * LINES)
    // no box is left, whoever was killed in which moment
    expect(desk.benches.count()).toBe(0)
    console.log(`${kills} programs killed, ${runs.length} runs, ${times} boxes for them, ${desk.sent.length} commands`)
  })

  test('the database is away for 30 seconds while agents work: the program stays, each run comes to its end by itself, and nothing is done twice', async () => {
    for (const one of running) await killProcess(one)
    running.clear()
    const program = await startProcess(t, settings)
    running.add(program)
    const begun = await Promise.all([0, 1, 2, 3].map((n) => ask(olga, 'POST', '/workflows/check-delivery/runs', { input: { number: `D-${n}`, archive: archives[RUNS + n] } })))
    for (const end = Date.now() + 60_000; !desk.sent.some((one) => one.startsWith(`POST /few-${RUNS}`)) && Date.now() < end;) await Bun.sleep(100)
    await line.fault('not_reachable')
    await Bun.sleep(30_000)
    await line.fault('none')
    let isOver = false
    const yes = says(() => isOver)
    for (const [n, { runId }] of begun.entries()) await isWhole(`few-${RUNS + n}`, runId)
    isOver = true
    await yes
    expect(program.child.exitCode).toBeNull()
    expect(desk.benches.count()).toBe(0)
  }, 300_000)
})
