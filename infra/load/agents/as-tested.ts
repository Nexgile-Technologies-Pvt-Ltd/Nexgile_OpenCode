/**
 * The tests of a package, each played by real programs: alone, and many copies of all of them at the same time in one area. A test plays one
 * case alone, on a clock that it moves itself. In production many cases come at once, to several programs, and the systems have a bad day.
 * Every copy has to end as the test alone did, for the run, for the people, in the books and in the record.
 */
import { expect } from 'bun:test'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { type Script, type ScriptedModelServer, startScriptedModel } from '../../../apps/agent-runtime/src/package-tests/__tests__/scripted-model.ts'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness, type World } from '../../dev/fake-business.ts'
import { AREA, Installation, until, type Who } from './installation.ts'

const STARTS_AT_ONCE = 30
const MOST_COPIES = 98
const FINAL = ['done', 'failed', 'overdue', 'canceled']
const MINUTE = 60_000

type Fields = Record<string, unknown>
const BOOKS = ['customers', 'invoices', 'refunds', 'suppliers'] as const
type Books = Record<(typeof BOOKS)[number], Fields[]>
type Played = PackageTest & { workflow: string }
export interface Case {
  test: Played
  copy: number
  runId: string
}
type FaultOf = NonNullable<NonNullable<Parameters<typeof startFakeBusiness>[0]>['faultOf']>

// --- Each copy has customers, invoices, letters and a day of its own ------------------------------------------------------------------------

/** The days in the inputs of the tests. A workflow for a day has one case for each. */
const DAYS = ['2026-12-01', '2027-01-11']
const dayOf = (day: string, copy: number): string => new Date(Date.UTC(2030 + DAYS.indexOf(day) * 30, 0, copy)).toISOString().slice(0, 10)
/** The first copy of the test number 3 is 301, and its `inv-2` is `inv-30102`. */
export const copyOf = (testAt: number, nth: number): number => testAt * 100 + nth
const NAMES = /\b(inv|cus|sup|ref|letter|message|complaint|claim)-(\d+)\b/g
const changed = <T>(value: T, change: (text: string) => string): T => JSON.parse(change(JSON.stringify(value))) as T
const own = <T>(value: T, copy: number): T => changed(value, (text) => DAYS.reduce((all, day) => all.replaceAll(day, dayOf(day, copy)), text.replaceAll(NAMES, (_, kind: string, n: string) => `${kind}-${copy * 100 + Number(n)}`)))
/** The names that the test has. The number of a refund that was booked here says nothing, and neither do the letters of a sign. */
const asInTest = <T>(value: T, copy: number): T =>
  changed(value, (text) =>
    DAYS.reduce((all, day) => all.replaceAll(dayOf(day, copy), day), text.replaceAll(NAMES, (_, kind: string, n: string) => (Math.floor(Number(n) / 100) === copy ? `${kind}-${Number(n) % 100}` : kind)))
      .replaceAll(/\[iban (\d+) [a-z]+\]/g, '[iban $1]'))

/** The limit of a day holds for the whole area, so it is one that all copies together do not reach. */
function withLargeLimit(files: ReadonlyMap<string, Uint8Array>): Map<string, Uint8Array> {
  return new Map([...files].map(([path, bytes]) => {
    if (!path.startsWith('ontology/actions/')) return [path, bytes]
    const before = new TextDecoder().decode(bytes)
    const after = before.replace(/^limit: .*$/m, (line) => line.replace(/max: ("[\d.]+"|\d+)/, (_, max: string) => (max.startsWith('"') ? 'max: "50000000.00"' : 'max: 1000000')))
    if (after === before) throw new Error(`${path} has no limit in one line.`)
    return [path, new TextEncoder().encode(after)]
  }))
}

// --- How a case has ended -------------------------------------------------------------------------------------------------------------------

interface RunTold {
  workflow: string
  state: string
  error: unknown
  steps: string[]
  /** What the case was told at its end. */
  ends: Fields[]
  rules: Fields[]
  /** What changes something: how often it was asked for, and how often it was done. */
  asked: Fields[]
  done: number
  approvals: string[]
}
export interface Ended {
  run: RunTold
  /** The runs that it started. */
  inner: RunTold[]
  books: Books
  problemOfRecord: unknown
}
/** A case that ended otherwise than its test alone. */
export interface Difference {
  test: string
  runId: string
  end: Ended
  alone: Ended
}

/** What the finance system says of itself, and nothing that the test could know. */
const ITS_OWN = ['bookedAt', 'cancelledAt', 'createdAt', 'updatedAt', 'journalNumber', 'idempotencyKey']
const inOrder = <T>(list: T[]): T[] => list.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))

export interface Options {
  files: ReadonlyMap<string, Uint8Array>
  /** Of each test, in each round, beside the one that runs alone. */
  copies: number
  /** How often `playMany` may be called: 1 without it. */
  rounds?: number
  /** The model of its agents. Without it, the one that reads the letters of the example `refund`. */
  script?: (pkg: AgentPackage) => Script
  /** What goes wrong at a call of the finance system. Null: nothing. While the tests run alone, nobody asks. */
  faultOf?: FaultOf
}

/** One area with three programs and a finance system of its own. */
export class ManyAtOnce {
  /** How each test has ended alone. */
  readonly alone = new Map<string, Ended>()
  private readonly cases: Case[] = []
  private round = 0
  private isOver = false
  private people: Promise<void> = Promise.resolve()

  private constructor(
    readonly tests: readonly Played[],
    private readonly options: Options,
    private readonly model: ScriptedModelServer,
    private readonly business: FakeBusiness,
    private readonly day: { isBad: boolean },
    private readonly world: World,
    readonly all: Installation,
  ) {}

  static async open(options: Options): Promise<ManyAtOnce> {
    const { copies, rounds = 1 } = options
    if (copies * rounds > MOST_COPIES) throw new Error(`A test has at most ${MOST_COPIES} copies, all rounds together.`)
    const files = withLargeLimit(options.files)
    const read = readPackage(files)
    if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
    const { model: pkg } = read.package
    // where nobody answers, a test waits for two days, and the clock here is the real one. A test of an agent alone has no case
    const tests = Object.values(pkg.tests).filter((one): one is Played => 'workflow' in one && !one.answers?.some(({ answer }) => answer === 'none'))
    const day = { isBad: false }
    const business = await startFakeBusiness({ port: 0, faultOf: (call) => (day.isBad ? (options.faultOf?.(call) ?? null) : null) })
    const model = startScriptedModel()
    if (options.script) model.script = options.script(pkg)
    const starts = tests.flatMap((one, at) => Array.from({ length: copies * rounds + 1 }, (_, n) => own((one.start as { ledgerly?: Partial<Books> } | undefined)?.ledgerly ?? {}, copyOf(at, n + 1))))
    const world = business.openWorld({ ledgerly: Object.fromEntries(BOOKS.map((name) => [name, starts.flatMap((start) => start[name] ?? [])])) } as Parameters<FakeBusiness['openWorld']>[0])
    const connections = `      ledgerly: { kind: http, settings: { url: "${world.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n`
    const all = await Installation.open({ programs: 3, files, around: { connections, modelUrl: model.url, env: { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk } } })
    // whoever may read the record of every run
    await all.owner`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${AREA}, 'mia', 'auditor', 'hand', 'load', now())`
    const many = new ManyAtOnce(tests, options, model, business, day, world, all)
    many.people = many.answer()
    return many
  }

  async close(): Promise<void> {
    this.isOver = true
    await this.people.catch(() => undefined)
    await this.all.close()
    await this.model.stop()
    await this.business.stop()
  }

  /** Each test alone, one after the other. They end as they say, although the clock and the programs are others than in a test of the package. */
  async playAlone(): Promise<void> {
    for (const [at, one] of this.tests.entries()) {
      const [played] = await this.play([[one, copyOf(at, 1)]])
      const found = await this.ended(played!, await this.booksNow())
      this.alone.set(one.id, found)
      const { state = 'done', result } = one.expect
      expect([one.id, found.run.state, found.problemOfRecord, ...(result === undefined ? [] : found.run.ends.map((end) => end.result))]).toEqual([one.id, state, null, ...(result === undefined ? [] : [result])])
    }
  }

  /** All copies of all tests, in any order. `meanwhile` is done when they have begun. Gives the ones that ended otherwise than alone. */
  async playMany(meanwhile: () => Promise<void> = async () => {}): Promise<Difference[]> {
    const { copies, rounds = 1 } = this.options
    if (this.round === rounds) throw new Error(`There are copies for ${rounds} rounds.`)
    const before = 2 + this.round++ * copies
    const jobs = this.tests.flatMap((one, at) => Array.from({ length: copies }, (_, n) => [one, copyOf(at, before + n)] as const))
    this.day.isBad = true
    const cases = await this.play(jobs.map((job) => ({ job, at: Math.random() })).sort((a, b) => a.at - b.at).map(({ job }) => job), meanwhile)
    this.day.isBad = false
    const books = await this.booksNow()
    const ended = await Promise.all(cases.map(async (one) => ({ test: one.test.id, runId: one.runId, end: await this.ended(one, books), alone: this.alone.get(one.test.id)! })))
    expect(ended).toHaveLength(jobs.length)
    return ended.filter(({ end, alone }) => !Bun.deepEquals(end, alone, true))
  }

  /** Of all runs so far. `again`: actions that were sent more than once. `open`: those that nobody knows the end of. `waited`: calls that the system took only later. */
  async counts(): Promise<{ again: number; open: number; waited: number }> {
    const [found] = await this.all.owner<Array<{ again: number; open: number; waited: number }>>`
      select count(*) filter (where sends > 1)::int as again, count(*) filter (where state not in ('done', 'failed'))::int as open,
        (select count(*)::int from run_events where type = 'action.failed' and key like '%/failed/too_many_calls') as waited
      from action_attempts`
    return found!
  }

  private async play(jobs: ReadonlyArray<readonly [Played, number]>, meanwhile: () => Promise<void> = async () => {}): Promise<Case[]> {
    const left = [...jobs]
    const cases: Case[] = []
    await Promise.all(Array.from({ length: STARTS_AT_ONCE }, async () => {
      for (let job = left.pop(); job; job = left.pop()) {
        const [one, copy] = job
        const { runId } = await this.call('operator', 'POST', `/workflows/${one.workflow}/runs`, { input: own(one.input, copy) })
        const begun = { test: one, copy, runId }
        cases.push(begun)
        this.cases.push(begun)
      }
    }))
    await meanwhile()
    await until('the end of all cases', async () => (await Promise.all(cases.map(async ({ runId }) => FINAL.includes((await this.call('second', 'GET', `/runs/${runId}`)).state)))).every(Boolean), 8 * MINUTE)
    return cases
  }

  // --- What people and programs do ----------------------------------------------------------------------------------------------------------

  /** As a page does: while a program is gone or busy, it asks again. */
  async call(who: Who, method: string, path: string, body?: unknown): Promise<any> {
    for (let tries = 1; ; tries++) {
      const { status, body: said } = await this.all.call(who, method, path, body).catch((err: unknown) => ({ status: 0, body: String(err) }))
      if (status >= 200 && status < 300) return said
      if (tries === 50 || (status !== 0 && status !== 409 && status !== 429 && status < 500)) throw new Error(`${method} ${path}: ${status} ${JSON.stringify(said)}`)
      await Bun.sleep(200)
    }
  }

  /** Finance reads its inbox and answers as the test of the case says. */
  private async answer(): Promise<void> {
    const done = new Set<string>()
    while (!this.isOver) {
      const { entries } = (await this.call('lead', 'GET', '/inbox?limit=100')) as { entries: Array<{ id: string; kind: 'approval' | 'question'; run: string }> }
      await Promise.all(
        entries.filter(({ id }) => !done.has(id)).map(async ({ id, kind, run }) => {
          const { parentRunId } = await this.call('second', 'GET', `/runs/${run}`)
          // it can ask before whoever started it has heard its number
          const asks = this.cases.find(({ runId }) => runId === (parentRunId ?? run))
          if (!asks) return
          const { answers = [] } = asks.test
          if (kind === 'question') await this.call('lead', 'POST', `/questions/${id}/answer`, { answer: answers.find(({ value }) => value !== undefined)?.value ?? { note: 'The test expects no question here.' } })
          else {
            // where two letters of a day need a yes, the answers stand in the order of the letters
            const [first, second = first] = answers.filter((one) => one.answer !== undefined)
            const isFirst = JSON.stringify(await this.call('lead', 'GET', `/approvals/${id}`)).includes(own('inv-1', asks.copy))
            const { answer = 'no', reason = 'The test expects no approval here.' } = (isFirst ? first : second) ?? {}
            await this.call('lead', 'POST', `/approvals/${id}/decide`, { answer, reason: answer === 'yes' ? null : reason })
          }
          done.add(id)
        }),
      )
      await Bun.sleep(100)
    }
  }

  // --- How they have ended ------------------------------------------------------------------------------------------------------------------

  private async eventsOf(runId: string): Promise<any[]> {
    const events: any[] = []
    for (;;) {
      const page = await this.call('second', 'GET', `/runs/${runId}/events?limit=200&after=${events.at(-1)?.number ?? 0}`)
      events.push(...page.events)
      if (page.events.length < 200) return events.map(({ event }) => event)
    }
  }

  /**
   * What anybody can see of one run, without its numbers and times. Steps beside each other end in any order. Where two cases want the same
   * invoice, chance says how far the second one comes before it hears of the first one and goes back, so only its last way counts.
   */
  private async runTold(run: any): Promise<RunTold> {
    const events = await this.eventsOf(run.id)
    const nameOf = ({ step }: { step: string }) => step.replaceAll(/\/back-\d+/g, '')
    const lastSteps = new Map(events.filter(({ type }) => type === 'step.finished').map((event) => [nameOf(event), event.step]))
    const canceled = new Set(events.filter(({ type, result }) => type === 'step.finished' && result === 'canceled').map(({ step }) => step))
    const of = (type: string) => events.filter((event) => event.type === type && (event.step === undefined || (!canceled.has(event.step) && (lastSteps.get(nameOf(event)) ?? event.step) === event.step)))
    const steps = of('step.finished')
    const actions = of('action.asked').filter(({ tool }) => tool.kind === 'action')
    return {
      workflow: run.workflow,
      state: run.state,
      error: run.error,
      steps: steps.map((event) => `${nameOf(event)}: ${event.result}`).sort(),
      ends: steps.flatMap(({ output }) => (output?.result !== undefined && output.message !== undefined ? [output] : [])),
      rules: inOrder(of('rule.decided').map(({ rule, row, output }) => ({ rule, row, output }))),
      asked: inOrder(actions.map(({ tool, input }) => ({ action: tool.id, input }))),
      done: of('action.done').filter((event) => actions.some(({ requestKey }) => requestKey === event.requestKey)).length,
      approvals: of('approval.decided').map(({ result }) => result),
    }
  }

  private async ended({ copy, runId }: Case, books: Books): Promise<Ended> {
    const run = await this.call('second', 'GET', `/runs/${runId}`)
    const inner: any[] = await Promise.all(run.children.map(({ id }: { id: string }) => this.call('second', 'GET', `/runs/${id}`)))
    const isMine = ({ id, invoiceId }: Fields) => [id, invoiceId].some((name) => typeof name === 'string' && Math.floor(Number(/^(?:inv|cus|sup)-(\d+)$/.exec(name)?.[1]) / 100) === copy)
    const { problem } = await this.call('second', 'GET', `/runs/${runId}/check`)
    const inTest = <T>(list: T[]): T[] => inOrder(list.map((one) => asInTest(one, copy)))
    const withoutItsOwn = (record: Fields) => Object.fromEntries(Object.entries(record).filter(([field]) => !ITS_OWN.includes(field)))
    return {
      run: asInTest(await this.runTold(run), copy),
      inner: inTest(await Promise.all(inner.map((one) => this.runTold(one)))),
      books: Object.fromEntries(BOOKS.map((name) => [name, inTest(books[name].filter(isMine).map(withoutItsOwn))])) as Books,
      problemOfRecord: problem,
    }
  }

  private async booksNow(): Promise<Books> {
    const response = await fetch(`${this.world.url}/_dev/state`)
    if (!response.ok) throw new Error(await response.text())
    return ((await response.json()) as { ledgerly: Books }).ledgerly
  }
}
