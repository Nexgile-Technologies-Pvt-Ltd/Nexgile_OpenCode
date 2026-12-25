/**
 * The run with faults (GTW-8): agents give orders through real Runtimes on a real PostgreSQL, while calls get lost, Runtimes lose their power and
 * the database is away. Afterwards the clock goes on for days, until nothing is due any more, and then the three lists are compared.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AREA, Installation, ownDatabase, until } from '../installation.ts'
import { fastClock } from './clock.ts'
import { type Booking, compare, type Comparison, type LedgerLine } from './compare.ts'
import { Door } from './door.ts'
import { OutsideAgents, type OutsideCounts } from './outside.ts'
import { filesOf } from './package.ts'
import { isTicket, type Plan, planOf } from './plan.ts'
import type { Protection } from './protections.ts'
import { type Readable, readableIn } from './readable.ts'
import { World } from './world.ts'

export interface RunOptions {
  seed: number
  /** How many orders. */
  actions: number
  /** The share of the calls that a fault hits. */
  share?: number
  /** Hard stops of a Runtime, in the middle of its work. */
  stops?: number
  databaseStops?: number
  systemStops?: number
  runtimes?: number
  /** How many cases are open at once, and how many agents work in each. */
  casesAtOnce?: number
  agentsAtOnce?: number
  /** How many seconds of the clock pass in one. */
  speed?: number
  /** Without this protection. */
  off?: Protection
  /**
   * Who gives the orders. `workflow`: agents of the Runtime, in runs of the workflow. `door`: agents of another kit, which call the same
   * actions through the open door (ADK-7). Without it: `workflow`.
   */
  through?: 'workflow' | 'door'
  /** Restarts PostgreSQL while the door before it is shut. */
  restartDatabase?: () => Promise<unknown>
  /** In place of an outage: does something to PostgreSQL and undoes it, such as filling its disk. The way to it stays open. */
  troubleDatabase?: () => Promise<unknown>
  /** After the comparison somebody books one order a second time by hand, and the lists are compared again: does the run find a single silent duplicate? */
  plant?: boolean
  /** Called at the end, also at a bad one, before everything is taken away: to find out how something went wrong. */
  look?: (installation: Installation, world: World) => Promise<unknown>
  log?: (line: string) => void
}

export interface RunResult {
  options: Omit<RunOptions, 'log' | 'look' | 'restartDatabase' | 'troubleDatabase'>
  seconds: number
  /** Orders that a business system heard of or that the ledger holds. */
  tried: number
  calls: World['calls']
  faults: World['faults']
  hardStops: number
  databaseStops: number
  systemStops: number
  /** How long the clock went on after the last agent was done, in hours. */
  hoursAfter: number
  comparison: Comparison
  /** Where the accounts of the orders can be read or guessed, although the area hides them. An agent of the Runtime that read one counts too. */
  readable: Readable
  /** Of the tried orders: those that were unknown for a time, and those that were not done although nothing was against it. */
  shares: { onceUnknown: number; notDoneForNothing: number }
  /** What the second comparison found, after `plant`. */
  planted?: Pick<Comparison, 'silentDuplicates' | 'examples'>
  /** With `through: 'door'`: how often the agents of another kit asked again, and why. */
  outside?: OutsideCounts
}

const HOUR = 3_600_000
const share3 = (part: number): number => Math.round(part * 1000) / 1000
const FINAL = ['done', 'failed', 'canceled']

export async function runWithFaults(options: RunOptions): Promise<RunResult> {
  const { seed, actions, share = 0.25, stops = 0, databaseStops = 0, systemStops = 0, runtimes = 2, casesAtOnce = 5, agentsAtOnce = 4, speed = 30, off, through = 'workflow', restartDatabase, troubleDatabase, plant = false, log = () => {} } = options
  const began = performance.now()
  const plan = planOf({ seed, actions, stops, databaseStops, systemStops })
  const time = { from: Date.now(), speed }
  const clock = fastClock(time)
  const after: Array<() => Promise<unknown>> = []
  try {
    const upsets = new Upsets(plan)
    const world = await World.open({ plan, share, speed, clock, onWrite: (nth) => upsets.onWrite(nth) })
    after.unshift(() => world.close())
    const door = await Door.before(ownDatabase())
    after.unshift(() => door.close())
    const envOf = (ahead: number) => ({ BENCH_CLOCK: JSON.stringify({ ...time, ahead }), ...(off && { BENCH_OFF: off }) })
    const installation = await Installation.open({
      programs: runtimes,
      files: filesOf(agentsAtOnce),
      around: { connections: world.connections, modelUrl: world.modelUrl, env: { ...world.secrets, ...envOf(0) } },
      main: join(import.meta.dir, 'runtime.ts'),
      databaseAt: door.address,
      // the database can go away in the middle of a start
      startsAgain: 5,
      log,
    })
    after.unshift(() => installation.close())
    const outside = through === 'door' ? await OutsideAgents.open(installation, plan, speed) : null
    upsets.start({ installation, door, world, restartDatabase, troubleDatabase, log })

    try {
      if (outside) await outside.giveCases(casesAtOnce, agentsAtOnce, log)
      else await giveCases(plan, installation, casesAtOnce, log)
      await upsets.settled()
    } catch (err) {
      log(`it did not come to its end. The logs of the programs are in ${installation.keepLogs()}`)
      await Promise.resolve(options.look?.(installation, world)).catch(() => {})
      throw err
    }
    log(`all agents are done after ${Math.round((performance.now() - began) / 1000)} s; ${upsets.hardStops} hard stops`)

    world.calm()
    await until('the late work of the systems', async () => world.lateWork === 0)
    const end = clock.now().getTime()
    const lastly = await letTimePass(installation, () => clock.now().getTime(), envOf, log)

    const { owner } = installation
    const notWritten = resultsNotWritten(installation.folder)
    const ledger = (await asked(() => owner<Array<LedgerLine & { id: string }>>`
      select a.id, a.input ->> 'order' as "order", a.state, a.contradiction ->> 'kind' as contradiction, a.error ->> 'code' as code,
        (select e.details -> 'problem' ->> 'code' from run_events e where e.area_id = a.area_id and e.type = 'action.unknown' and e.details ->> 'attemptId' = a.id limit 1) as "wasUnknown"
      from action_attempts a where a.area_id = ${AREA} order by a.claimed_at`)).map(({ id, ...line }): LedgerLine => ({ ...line, wasUnknown: line.wasUnknown ?? (notWritten.has(id) ? 'not_written' : null) }))
    const books: Booking[] = world.books()
    const told = outside ? outside.told() : world.told(await stoppedWorks(installation))
    const comparison = compare(plan, { books, ledger, told })
    const tried = new Set([...ledger, ...books].map(({ order }) => order)).size
    const sum = (all: Record<string, number>) => Object.values(all).reduce((so, one) => so + one, 0)
    const readable = await readableIn(owner, installation.folder, plan)
    if (world.shownToModel.size > 0) readable.places.push(`the model of the agents: ${world.shownToModel.size} orders`)
    await options.look?.(installation, world)
    let planted: RunResult['planted']
    if (plant) {
      const once = ledger.find(({ order, state, contradiction }) => state === 'done' && contradiction === null && !isTicket(plan.orders.get(order)!.action))!
      await world.bookByHand(plan.orders.get(once.order)!)
      const { silentDuplicates, examples } = compare(plan, { books: world.books(), ledger, told })
      planted = { silentDuplicates, examples }
    }
    return {
      options: { seed, actions, share, stops, databaseStops, systemStops, runtimes, casesAtOnce, agentsAtOnce, speed, ...(off && { off }), ...(outside && { through }) },
      seconds: Math.round((performance.now() - began) / 1000),
      tried,
      calls: world.calls,
      faults: world.faults,
      hardStops: upsets.hardStops,
      databaseStops: upsets.databaseStops,
      systemStops: upsets.systemStops,
      hoursAfter: Math.round((lastly - end) / HOUR),
      comparison,
      readable,
      shares: { onceUnknown: share3(sum(comparison.onceUnknownBecause) / tried), notDoneForNothing: share3(sum(comparison.notDoneBecause) / tried) },
      ...(planted && { planted }),
      ...(outside && { outside: outside.counts }),
    }
  } finally {
    for (const one of after) await one()
  }
}

/** The connection of the bench itself is cut too when PostgreSQL starts again. It waits three minutes for it. */
async function asked<T>(question: () => Promise<T>): Promise<T> {
  for (let left = 720; ; left--) {
    try {
      return await question()
    } catch (err) {
      if (left === 0) throw err
      await Bun.sleep(250)
    }
  }
}

/** Gives each case, and the next one as soon as one is over. */
async function giveCases(plan: Plan, installation: Installation, atOnce: number, log: (line: string) => void): Promise<void> {
  const waiting = [...plan.cases]
  const open = new Set<string>()
  let given = 0
  const give = async ({ key, works }: Plan['cases'][number]) => {
    const id = await until(`the start of ${key}`, async () => {
      const { status, body } = await installation.call('program', 'POST', '/workflows/orders/runs', { input: { case: key, works: works.map(({ id, orders }) => ({ work: id, accounts: orders.map((order) => `${order}: ${plan.orders.get(order)!.account}`).join('; ') })) } }).catch(() => ({ status: 0, body: null }))
      if (status === 200 || status === 201) return (body as { runId: string }).runId
      if (status !== 0 && status !== 429 && status < 500) throw new Error(`${key} was refused with ${status}: ${JSON.stringify(body)}`)
      return null
    })
    open.add(id)
    if (++given % 25 === 0) log(`${given} of ${plan.cases.length} cases were given`)
  }
  // a run that hangs is a finding too, and the bench must not wait for it for ever
  let lastEnd = performance.now()
  while (waiting.length > 0 || open.size > 0) {
    while (waiting.length > 0 && open.size < atOnce) await give(waiting.shift()!)
    await Bun.sleep(200)
    const over = await asked(() => installation.owner<Array<{ id: string; state: string }>>`select id, state from runs where area_id = ${AREA} and state = any(string_to_array(${FINAL.join(',')}, ','))`)
    for (const { id } of over) if (open.delete(id)) lastEnd = performance.now()
    if (performance.now() - lastEnd > 180_000) throw new Error(`No run ended for three minutes. Open: ${[...open].join(', ')}.`)
  }
}

/** What is due within this time is looked at together. A look may be late, as after a night in which the machine was off. */
const TOGETHER = HOUR

/** Stops the programs, and starts one whose clock is ahead, just after the next looks are due, until there are none. Returns its last time. */
async function letTimePass(installation: Installation, now: () => number, envOf: (ahead: number) => Record<string, string>, log: (line: string) => void): Promise<number> {
  const nextDue = async () => {
    const all = await asked(() => installation.owner<Array<{ due: Date }>>`
      select coalesce(look_at, claimed_at + interval '11 minutes') as due from action_attempts where area_id = ${AREA} and (look_at is not null or state in ('claimed', 'sent')) order by 1`)
    const times = all.map(({ due }) => due.getTime())
    return times.length === 0 ? null : { due: times.findLast((one) => one <= times[0]! + TOGETHER)!, open: times.length }
  }
  let ahead = 0
  for (let next = await nextDue(); next; next = await nextDue()) {
    const wait = next.due - (now() + ahead)
    if (wait > 60_000 || installation.programs.length === 0) {
      ahead += Math.max(0, wait) + 60_000
      while (installation.programs.length > 0) await installation.kill(0)
      await installation.addProgram(envOf(ahead))
      log(`the clock is ${(ahead / HOUR).toFixed(1)} hours ahead: ${next.open} are due`)
    }
    await Bun.sleep(100)
  }
  return now() + ahead
}

/** While the database is away the record cannot say that nobody knows. The agent hears it, and the log of the program says for which attempt. */
function resultsNotWritten(folder: string): Set<string> {
  const logs = readdirSync(folder).filter((name) => name.endsWith('.log'))
  return new Set(logs.flatMap((name) => [...readFileSync(join(folder, name), 'utf8').matchAll(/"action_result_not_written".*?"attempt":"([\w-]+)"/g)].map(([, id]) => id!)))
}

/** Which agents were stopped before the end of their work, and why. */
async function stoppedWorks(installation: Installation): Promise<Map<string, string>> {
  const steps = await asked(() => installation.owner<Array<{ work: string; code: string }>>`
    select input ->> 'work' as work, error ->> 'code' as code from run_steps where area_id = ${AREA} and kind = 'agent' and state = 'failed' order by attempt`)
  return new Map(steps.map(({ work, code }) => [work, code]))
}

interface Around {
  installation: Installation
  door: Door
  world: World
  restartDatabase?: () => Promise<unknown>
  troubleDatabase?: () => Promise<unknown>
  log: (line: string) => void
}

/** The hard stops and the times without a database or without the systems, each at its call. */
class Upsets {
  hardStops = 0
  databaseStops = 0
  systemStops = 0
  private around: Around | null = null
  private readonly left: { stops: Plan['stops']; outages: Plan['outages'] }
  /** One after the other, so that a Runtime is up again before the next stop. */
  private work: Promise<unknown> = Promise.resolve()
  private failure: unknown = null

  constructor(plan: Plan) {
    this.left = { stops: [...plan.stops], outages: [...plan.outages] }
  }

  start(around: Around): void {
    this.around = around
  }

  onWrite(nth: number): void {
    if (!this.around) return
    for (; this.left.stops[0] && this.left.stops[0].atWrite <= nth; ) this.stop(this.left.stops.shift()!)
    for (; this.left.outages[0] && this.left.outages[0].atWrite <= nth; ) this.outage(this.left.outages.shift()!)
  }

  private then(what: () => Promise<unknown>): void {
    this.work = this.work.then(what).catch((err: unknown) => (this.failure ??= err))
  }

  private stop({ afterMs, which }: Plan['stops'][number]): void {
    const { installation } = this.around!
    const due = performance.now() + afterMs
    this.then(async () => {
      await Bun.sleep(Math.max(0, due - performance.now()))
      const all = installation.programs.length
      const gone = which === 'both' ? all : 1
      this.hardStops += gone
      await (which === 'both' ? Promise.all(Array.from({ length: all }, () => installation.kill(0))) : installation.kill(Math.floor(which * all)))
      for (let n = 0; n < gone; n++) await installation.addProgram()
    })
  }

  private outage({ of, forMs }: Plan['outages'][number]): void {
    const { door, world, restartDatabase, troubleDatabase, log } = this.around!
    this.then(async () => {
      if (of === 'database' && troubleDatabase) {
        this.databaseStops++
        log('trouble for the database')
        await troubleDatabase()
        return log('no more trouble for the database')
      }
      log(`${of} away for ${forMs} ms`)
      if (of === 'systems') {
        this.systemStops++
        await world.away(forMs)
      } else {
        this.databaseStops++
        await door.shutFor(forMs, restartDatabase)
      }
    })
  }

  async settled(): Promise<void> {
    await this.work
    if (this.failure) throw this.failure
  }
}
