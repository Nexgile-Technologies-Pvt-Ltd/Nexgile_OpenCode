/**
 * A place for conversations without a Runtime: the agent is a function, and so are those who play and judge. It counts what each model call
 * costs through `RoundMoney`, as the real program does. The program tests
 * the same round with real rooms (apps/agent-runtime/src/package-tests/__tests__/simulate.integration.ts).
 */
import type { SeenCall } from '@nexgile/agent-spec/judges'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { RoundOrder, TalkReport } from '@nexgile/agent-spec/simulate'
import type { Json, JsonObject, ModelClient, ModelRequest } from '../../contracts/index.ts'
import type { AskedForm, Bench, Evidence, Look, OpenAsk, Room, RunFacts, SaidInTalk, SentInTalk } from '../../evals/index.ts'
import { ManualClock, ScriptedModel } from '../../testing/index.ts'
import { RoundMoney } from '../money.ts'
import { type RoundOptions, runRound } from '../round.ts'

/** What the agent does with one message. */
export interface AgentDoes {
  says?: string
  /** It asks for an approval, and says this after it. */
  /** A system changes, and no action of the agent did it. */
  changesAlone?: boolean
  asks?: { answered: (answer: 'yes' | 'no' | null) => string; role?: string }
  /** It asks for a form. */
  form?: Pick<AskedForm, 'form' | 'isForStarter'> & Partial<AskedForm> & { takes?: (value: JsonObject) => string | null }
  acts?: string[]
  problem?: { code: string; message: string }
  refused?: { code: string; ended: boolean; message: string }
}
export type Agent = (heard: { message: string; turn: number; wish: string }) => AgentDoes

/** Who plays a user. `heard`: what was said to it so far. */
export type PlayedBy = (request: ModelRequest, heard: string[]) => { says: string; state?: 'goes_on' | 'has_it' | 'gives_up' } | JsonObject | { fails: 'server_error' | 'rate_limited' | 'filtered' }
export type JudgedBy = (request: ModelRequest) => JsonObject | string | { fails: 'server_error' }

export const heardBy = ({ messages }: ModelRequest): string[] => messages.flatMap((one) => (one.role === 'user' ? [one.text] : []))

export interface TalkWorld {
  options: Omit<RoundOptions, 'order' | 'onTalk' | 'signal' | 'money' | 'models' | 'bench'>
  agent: Agent
  user: PlayedBy
  judge: JudgedBy
  shared?: boolean
}

/** What the agent of these tests only reads. */
const READS: ReadonlySet<string> = new Set(['get-invoice', 'find-rules'])
const NOTHING: Evidence = { steps: {}, agents: [], tools: [], models: new Set() }

class TalkRoom implements Room {
  readonly clock = new ManualClock('2026-12-01T08:00:00Z')
  readonly systems = new Map()
  readonly done: string[] = []
  readonly heard: string[] = []
  /** Every yes, no and form that somebody gave. */
  readonly answered: string[] = []
  private changesAlone = false
  private readonly calls: SeenCall[] = []
  private readonly talk: SaidInTalk[] = []
  private now: { does: AgentDoes; ask: OpenAsk | null } | null = null
  private runs = 0

  constructor(
    readonly areaId: string,
    private readonly test: PackageTest,
    private readonly world: TalkWorld,
    private readonly models: ModelClient,
    private readonly onClose: () => void,
  ) {}

  async start({ input }: PackageTest): Promise<string> {
    const { workflow } = this.test
    const sent = await this.say(String(input.letter ?? Object.values(input).at(-1) ?? workflow))
    return (sent as { runId: string }).runId
  }

  async say(text: string): Promise<SentInTalk> {
    this.heard.push(text)
    const does = this.world.agent({ message: text, turn: this.heard.length, wish: this.test.title })
    if (does.refused) return { kind: 'refused', ...does.refused }
    // an agent thinks with a model, and that costs
    const answer = await this.models.call({ areaId: this.areaId, releaseDigest: 'd', role: 'main', instructions: 'You are the agent.', messages: [{ role: 'user', text }], tools: [], maxOutputTokens: 200 })
    this.talk.push({ by: 'person', text, tools: [], sources: [], problem: null })
    const runId = `run-${++this.runs}`
    if (answer.kind === 'failed') this.now = { does: { problem: { code: answer.code === 'not_allowed' ? 'model_not_ready' : 'model_away', message: answer.message } }, ask: null }
    else {
      const kind = does.asks ? 'approval' : does.form ? 'question' : null
      const ask: OpenAsk | null = kind && { id: `${runId}-ask`, kind, step: 'ask', place: 'ask', role: does.asks?.role ?? 'finance-clerk', standInRole: null, peopleNeeded: 1, askedAt: this.clock.now(), standInAskedAt: null }
      this.now = { does, ask }
    }
    if (!this.now!.ask) this.end(this.now!.does.says ?? '')
    return { kind: 'taken', runId }
  }

  private end(says: string): void {
    const { does } = this.now!
    this.done.push(...(does.acts ?? []))
    this.calls.push(...(does.acts ?? []).map((tool): SeenCall => ({ tool, kind: READS.has(tool) ? 'read' : 'action', agent: 'help', step: 'chat', input: {}, output: null, state: 'done', message: this.talk.length })))
    this.changesAlone ||= does.changesAlone ?? false
    this.talk.push({ by: 'agent', text: does.problem ? '' : says, tools: (does.acts ?? []).map((title) => (READS.has(title) ? { title, kind: 'read', state: 'read' } : { title, kind: 'action', state: 'done' })), sources: [], problem: does.problem ?? null })
    this.now = null
  }

  said = async (): Promise<SaidInTalk[]> => this.talk
  bring = () => Promise.reject(new Error('No step waits for an event here.'))
  look = async (): Promise<Look> => (this.now?.ask ? { kind: 'waiting', asks: [this.now.ask], waits: [], next: new Date(this.clock.now().getTime() + 3_600_000), waitsFor: 'an answer' } : { kind: 'over' })
  question = async (): Promise<AskedForm> => ({ title: 'A question', text: '', options: {}, isOutside: false, ...this.now!.does.form! })

  async answer(_: OpenAsk, { answer, value }: { answer: 'yes' | 'no' | null; value: JsonObject | null }): Promise<{ kind: 'taken' } | { kind: 'refused'; message: string }> {
    const { asks, form, says } = this.now!.does
    this.answered.push(answer ?? 'a form')
    const problem = value && form?.takes?.(value)
    if (problem) return { kind: 'refused', message: problem }
    this.end(asks ? asks.answered(answer) : `${says ?? 'Thank you, noted:'} ${JSON.stringify(value)}`)
    return { kind: 'taken' }
  }

  /** The deadline of an approval that nobody gives. */
  forwardTo = async (): Promise<void> => this.end(this.now!.does.asks?.answered(null) ?? 'Nobody answered.')
  read = () => Promise.reject(new Error('No test asks a system here.'))
  facts = async (): Promise<RunFacts> => {
    const last = this.talk.at(-1)
    return {
      state: 'done', end: null, output: last?.text ?? null, shown: { input: {}, output: last?.text ?? null }, problem: null, failedSteps: [], failedAgents: [], unasked: this.changesAlone ? [{ connection: 'ledgerly', change: { kind: 'added', place: 'refunds', record: 'ref-1', before: null, after: {} } }] : [], costUsd: '0',
      attempts: this.done.filter((name) => !READS.has(name)).map((action, index) => ({ attemptId: `a${index}`, step: 'ask', action, input: {}, state: 'done' as const, changes: [] })),
    }
  }
  kept = async () => ({ asked: [], others: [] })
  judgeByProgram: Room['judgeByProgram'] = () => Promise.reject(new Error('This room has no sealed box.'))
  evidence = async (): Promise<Evidence> => ({ ...NOTHING, agents: [{ step: 'answer', agent: this.test.agent ?? 'letters', input: {}, output: 'x' }], tools: this.done.map((tool) => ({ agent: 'help', tool, input: {}, output: null })), calls: this.calls })
  readsOf = async (): Promise<[]> => []
  reveal = async (_: string, value: Json): Promise<Json> => value
  signed = async (_: string, value: Json): Promise<Json> => value
  close = async (): Promise<void> => this.onClose()
}

/** Counts how many rooms were open at the same time, and what was opened. */
export class TalkBench implements Bench {
  readonly money: RoundMoney
  readonly models: ModelClient
  readonly scripted: ScriptedModel
  readonly tests: PackageTest[] = []
  readonly rooms: TalkRoom[] = []
  open_ = 0
  mostOpen = 0

  constructor(
    private readonly world: TalkWorld,
    limitUsd: string,
    spentUsd?: string,
  ) {
    this.scripted = new ScriptedModel((request) => {
      const say = (value: object | string) => (typeof value === 'string' ? value : 'fails' in value ? (value as { fails: 'server_error' }) : JSON.stringify(value))
      if (request.role === 'main') return 'An answer.'
      if (request.role === 'simulated-user') {
        const said = world.user(request, heardBy(request))
        return say('says' in said && !('state' in said) ? { ...said, state: 'goes_on' } : said)
      }
      return say(world.judge(request))
    })
    this.money = new RoundMoney(limitUsd, spentUsd)
    this.models = this.money.around(this.scripted)
  }

  isForTests = () => true
  hasOwnSystems = () => !this.world.shared
  async open(_: AgentPackage, test: PackageTest): Promise<Room> {
    this.mostOpen = Math.max(this.mostOpen, ++this.open_)
    this.tests.push(test)
    const room = new TalkRoom(`area-${test.id}`, test, this.world, this.models, () => void this.open_--)
    this.rooms.push(room)
    return room
  }
}

/** Runs a round, and gives what it told on the way in the order of the places. */
export async function round(world: TalkWorld, order: Partial<RoundOrder> & Pick<RoundOrder, 'users' | 'wishes'>, signal = new AbortController().signal, onBench: (bench: TalkBench) => void = () => {}) {
  const full: RoundOrder = { turns: 8, usd: '100', atOnce: 5, seed: 1, ...order }
  const bench = new TalkBench(world, full.usd, full.spentUsd)
  onBench(bench)
  const talks: TalkReport[] = []
  const report = await runRound({ ...world.options, bench, money: bench.money, models: bench.models, order: full, signal, onTalk: (talk) => void talks.push(talk) })
  return { report, talks: talks.toSorted((a, b) => a.place - b.place), bench }
}
