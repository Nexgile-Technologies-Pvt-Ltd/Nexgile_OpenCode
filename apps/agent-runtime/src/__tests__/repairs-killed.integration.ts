/**
 * Agents repair repositories (TOL-5) in the real program, as processes of their own, and these are killed. First at moments that nobody chose, while two of
 * them share the runs: each run opens one pull request, repairs what its checks find, and has two commits on its branch. Then at the moments that matter
 * most: right before the server does what it was asked, and right after, when nobody has heard yet that it is done. The database goes away in the middle,
 * too. `RUNS=50 BREAKS=30` has more of them than every run of the tests does.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { serveBoxes } from '@nexgile/agent-runtime/box'
import { hasGitServer } from '@nexgile/agent-runtime/box/testing'
import type { BoxState } from '@nexgile/agent-runtime/contracts'
import type { RepositoryOnHost } from '@nexgile/agent-runtime/git-in-tests'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { TestRepository } from '@nexgile/agent-spec/schema'
import { DEV_REPOSITORIES } from '../../../../infra/dev/fake-git-host.ts'
import { folderOfFirst } from '../../../../infra/dev/made-up-repairer.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { hasOwnBenches } from './delivery-desk.ts'
import type { Says } from './helpdesk.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { DONE, filesOfPackage, RepairDesk, repairs, repairsIn, REQUEST, shell, uses } from './repair-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(1_800_000)
const RUNS = Number(process.env.RUNS ?? 6)
const BREAKS = Number(process.env.BREAKS ?? 6)
/** So many agents work side by side, each with a box of its own. */
const AT_ONCE = 5
const STATE: BoxState = { way: 'gvisor', why: null, limits: { seconds: 60, memory: 1e9, processes: 64, disk: 1e8, output: 1e6, files: 50 }, atWork: 0, most: 50, waiting: 0, startMs: 1, trials: [], triedAt: null }
const KEY = 'a-key-between-the-program-and-the-boxes'
const SHOP = DEV_REPOSITORIES[0]!
const OVER = ['done', 'failed', 'canceled']

describe.skipIf(!hasOwnBenches || !hasGitServer)('agents in repositories and programs that are killed', () => {
  const running = new Set<OwnProcess>()
  let settings = ''
  let desk: RepairDesk
  let service: ReturnType<typeof serveBoxes>
  let t: TestInstallation
  let olga: TestCaller
  let sam: TestCaller
  let line: Proxy
  let count = 0

  beforeAll(async () => {
    desk = new RepairDesk()
    const boxes = { state: STATE, run: async () => ({ kind: 'refused', code: 'no_box', message: 'Only workbenches are here.' }) as const, stop: async () => {} }
    service = serveBoxes({ keeper: boxes, benches: { boxes, keeper: desk.benches.keeper }, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => console.error(error) })
    t = await createInstallation((text) => (settings = desk.settingsOfProcess(text, `boxes: { address: "${service.url}", key: { env: BOXES_KEY } }\n`)))
    Object.assign(t.env, { BOXES_KEY: KEY, ...desk.env })
    const program = await t.start({ fetch: undefined, env: t.env })
    await repairsIn(program, filesOfPackage('small-repair', ['max: 20, per: day', 'max: 200, per: day']))
    olga = await addPerson(program, 'Olga', { finance: ['operator'] })
    sam = await addPerson(program, 'Sam', { finance: ['shop-team'] })
    await program.stop()
    const database = new URL(t.env.DB_URL!)
    line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
    database.host = `127.0.0.1:${line.port}`
    t.env.DB_URL = database.href
    desk.world.script = ({ told, answers }) => {
      const folder = folderOfFirst(told)
      const waits = `sleep 0.${Number(folder.split('-')[1]) % 9}`
      const first: Says[] = [...repairs(folder), shell(waits), uses('open_pull_request', REQUEST)]
      const second: Says[] = [uses('read_checks'), shell(`echo "A lamp for 100.00 net costs 119.00." >> README.md && ${waits}`, { folder }), uses('commit', { message: 'The page says the new price' }), uses('push'), uses('read_checks')]
      return [...first, ...(folder.startsWith('shop') ? second : [])][answers.length] ?? DONE
    }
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
      if (OVER.includes(run.state)) return run
      if (Date.now() <= last) continue
      const { events } = await ask(olga, 'GET', `/runs/${runId}/events?limit=500`)
      throw new Error(`No end: ${JSON.stringify(run).slice(0, 300)}\n${events.slice(-12).map((one: any) => `${one.at} ${JSON.stringify(one.event).slice(0, 200)}`).join('\n')}`)
    }
  }
  /** Says yes to whatever waits, as somebody who reads the inbox now and then. */
  const says = async (isOver: () => boolean) => {
    while (!isOver()) {
      const { entries } = await ask(sam, 'GET', '/inbox')
      for (const one of entries) if (one.kind === 'approval') await ask(sam, 'POST', `/approvals/${one.id}/decide`, { answer: 'yes', reason: null })
      await Bun.sleep(500)
    }
  }
  /** A repository of its own, and a run in it. */
  async function begin(kind: 'shop' | 'quick', checks: TestRepository['checks']): Promise<{ at: RepositoryOnHost; runId: string }> {
    const number = String(300 + ++count)
    const at = desk.git.host.add({ ...SHOP, name: `acme/${kind}-${count}`, issues: [{ ...SHOP.issues![0]!, number }], ...(checks && { checks }) })
    const { runId } = await ask(olga, 'POST', '/workflows/repair-issue/runs', { input: { repository: at.spec.name, issue: number } })
    return { at, runId }
  }
  /** The branch has these commits of the run and nothing else, and there is one pull request. */
  async function isWhole({ at, runId }: { at: RepositoryOnHost; runId: string }, titles: string[]): Promise<void> {
    const run = await ended(runId)
    const events = (await ask(olga, 'GET', `/runs/${runId}/events?limit=500`)).events.map(({ event }: { event: Record<string, any> }) => event) as Array<Record<string, any>>
    if (run.state !== 'done') throw new Error(`The run in ${at.spec.name} is ${run.state}: ${JSON.stringify(events.slice(-4)).slice(0, 3_000)}`)
    const [pull] = at.pulls
    const tip = at.tipOf(pull!.branch)!
    const commits: string[] = []
    for (let id = tip; id !== at.tipOf('main'); id = at.git.commit(id).parents[0]!) commits.unshift(at.git.commit(id).message)
    expect([at.spec.name, at.pulls.length, commits]).toEqual([at.spec.name, 1, titles.map((title) => `${title}\n\nNexgile-Run: ${runId}\n`)])
    const files = at.git.filesOf(tip)
    expect([files['src/price.js']!.match(/1\.19/g)?.length, files['test/price.test.js']!.match(/a lamp for 100/g)?.length, files['README.md']!.match(/costs 119/g)?.length ?? 0]).toEqual([1, 1, titles.length - 1])
    // each push went out once, and the record has each action once
    expect(at.pushes).toHaveLength(titles.length)
    const asked = events.filter(({ type, tool }) => type === 'action.asked' && tool.kind === 'action').map(({ tool }) => tool.id)
    expect(asked).toEqual(['open-pull-request', ...titles.slice(1).map(() => 'push-repair')])
    const acts = events.filter(({ type, step }) => type === 'workbench.did' && step === 'repair')
    expect(acts.map(({ number }) => number)).toEqual(acts.map((_, nth) => nth + 1))
    expect(events.filter(({ type }) => type === 'action.done')).toHaveLength(asked.length + 1)
    const { workbenches } = await ask(olga, 'GET', `/runs/${runId}/workbenches`)
    expect(workbenches[0].repositories).toEqual([expect.objectContaining({ state: 'open', pullRequest: pull!.number, tries: titles.length - 1, waitsSince: null })])
  }
  /** Starts the next program as soon as one has gone, as whatever keeps it running does. */
  async function keepsRunning(isOver: () => boolean): Promise<void> {
    while (!isOver()) {
      const program = await startProcess(t, settings)
      running.add(program)
      while (program.child.exitCode === null && program.child.signalCode === null && !isOver()) await Bun.sleep(20)
      running.delete(program)
    }
  }
  const stopsAll = async () => {
    for (const one of running) await killProcess(one)
    running.clear()
  }

  test(`programs are killed at random places while agents repair ${RUNS} repositories: no commit is lost, and nothing goes out twice`, async () => {
    let isOver = false
    let kills = 0
    const loops = [0, 1].map(async (n) => {
      await Bun.sleep(n * 1_500)
      for (let program = await startProcess(t, settings); ; program = await startProcess(t, settings)) {
        running.add(program)
        // another program takes the runs over after 10 seconds, so some have to live longer than that
        await Bun.sleep(1_000 + Math.random() * 19_000)
        if (isOver || kills === RUNS * 3) return
        running.delete(program)
        await killProcess(program)
        kills++
      }
    })
    const yes = says(() => isOver)
    const all: Array<{ at: RepositoryOnHost; runId: string }> = []
    let left = RUNS
    await Promise.all(Array.from({ length: AT_ONCE }, async (_, lane) => {
      await Bun.sleep(lane * 1_000)
      while (left-- > 0) {
        const one = await begin('shop', [{ name: 'tests', takes: '3s' }, { name: 'documents', red_first: 1, words: 'README.md: it still says 190.00.', takes: '3s' }])
        all.push(one)
        await ended(one.runId)
      }
    }))
    isOver = true
    await Promise.all([...loops, yes])
    expect(kills).toBeGreaterThan(Math.min(RUNS, 5) - 1)
    for (const one of all) await isWhole(one, [REQUEST.title as string, 'The page says the new price'])
    // no box is left, whoever was killed in which moment
    expect(desk.benches.count()).toBe(0)
    await stopsAll()
    console.log(`${kills} programs killed, ${all.length} runs, ${all.reduce((sum, { at }) => sum + at.pushes.length, 0)} pushes, ${all.reduce((sum, { at }) => sum + at.pulls.length, 0)} pull requests`)
  })

  test(`the program is killed ${BREAKS} times while the server takes a push or opens a pull request: each is there once`, async () => {
    let isOver = false
    const moments: string[] = []
    /** What each repository breaks at, once: before the server does it, or after it. */
    const breaks = new Map<string, { what: RegExp; isDone: boolean }>()
    desk.git.hears = ({ method, path, isDone }) => {
      const [name, one] = [...breaks].find(([each]) => path.startsWith(`/acme/${each}.git/`) || path.includes(`/acme/${each}/`)) ?? []
      if (!name || !one || method !== 'POST' || !one.what.test(path) || one.isDone !== isDone) return
      breaks.delete(name)
      moments.push(`${path.split('/').at(-1)} ${isDone ? 'after' : 'before'}`)
      for (const program of running) program.child.kill('SIGKILL')
    }
    const keeps = keepsRunning(() => isOver)
    const yes = says(() => isOver)
    const all: Array<{ at: RepositoryOnHost; runId: string }> = []
    // a program that finds an open attempt first waits as long as the one before it might still have sent something
    let next = 0
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let n = next++; n < BREAKS; n = next++) {
        breaks.set(`quick-${count + 1}`, { what: n % 3 === 2 ? /git-receive-pack$/ : /\/pulls$/, isDone: n % 2 === 0 })
        const one = await begin('quick', [])
        all.push(one)
        await ended(one.runId)
      }
    }))
    for (const one of all) await isWhole(one, [REQUEST.title as string])
    isOver = true
    desk.git.hears = null
    await Promise.all([keeps, yes])
    expect(moments).toHaveLength(BREAKS)
    await stopsAll()
    console.log(`killed ${moments.toSorted().join(', ')}`)
  })

  test('the database is away for 30 seconds while agents repair: the program stays, and each run comes to its end by itself', async () => {
    const program = await startProcess(t, settings)
    running.add(program)
    let isOver = false
    const yes = says(() => isOver)
    const all = await Promise.all([0, 1, 2].map(() => begin('shop', [{ name: 'documents', red_first: 1, words: 'README.md: it still says 190.00.', takes: '3s' }])))
    for (const end = Date.now() + 60_000; all.every(({ at }) => at.pulls.length === 0) && Date.now() < end;) await Bun.sleep(100)
    await line.fault('not_reachable')
    await Bun.sleep(30_000)
    await line.fault('none')
    for (const one of all) await isWhole(one, [REQUEST.title as string, 'The page says the new price'])
    isOver = true
    await yes
    expect(program.child.exitCode).toBeNull()
    expect(desk.benches.count()).toBe(0)
    await stopsAll()
  })
})
