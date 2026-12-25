/**
 * Runs of one agent that decides by approved pages (KDL-5), with the real parts around it: SharePoint's connector, the gateway, the record,
 * the questions to the owners and what they said before, on PostgreSQL. Only the model, Microsoft and the engine are made up.
 */
import { jsonSchemaOf, type ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, ModelClient, RunEvent, RunScope } from '../../contracts/index.ts'
import { book } from '../../gateway/__tests__/world.ts'
import type { Company } from '../../knowledge/__tests__/company.ts'
import { StoredSourceAnswers } from '../../knowledge/index.ts'
import { PostgresQuestions } from '../../people/index.ts'
import { StoredBudgets, StoredRights } from '../../teams/index.ts'
import { until } from '../../testing/cases.ts'
import { ManualClock, MemoryEngine, MemoryRules } from '../../testing/index.ts'
import { type AgentStepRequest, runAgentStep } from '../index.ts'
import { PlayedStops, stepRequest } from './support.ts'

const FIND_RULES = {
  ref: { kind: 'read' as const, id: 'find-rules' }, name: 'find-rules', description: 'Searches the handbook of the company. It finds approved documents only.', documents: { use: 'decide' as const, connection: 'handbook' },
  input: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'], additionalProperties: false },
}

export interface DecideOptions {
  model: ModelClient
  output: ObjectData
  /** The input of the step. The gateway holds the cases of an approval against it. */
  input?: Json
  agent?: Partial<AgentStepRequest['agent']>
}

export interface Deciding {
  scope: RunScope
  /** Starts the program again, with nothing but what was kept. */
  again(): void
  isOver(): boolean
  /** The answer as JSON, or why there is none: `not_known: I do not know. …` */
  end(): Promise<string>
  /** The next step of the workflow books something that needs no person by itself. What comes of it, and how often it was booked. */
  thenBooks(): Promise<[string, number]>
  /** The agent itself books it, while it decides, on nothing but what it has found. */
  agentBooks(): Promise<[string, number]>
  events(): Promise<Array<Extract<RunEvent, { type: 'sources.compared' }>>>
  question(): Promise<{ id: string; state: string } | null>
  /** The number of the question that waits for an answer, as soon as there is one. */
  asked(): Promise<string>
}

export class Decisions {
  private readonly engines: MemoryEngine[] = []
  private readonly questions: PostgresQuestions
  private booked = 0

  constructor(private readonly w: Company) {
    // one program answers for all runs, as `answer` tells every run that waits
    const signal: MemoryEngine['signal'] = async (one) => {
      const engine = this.engines.find(({ store }) => store.runs.has(one.runId))
      if (!engine) throw new Error('no such run')
      return engine.signal(one)
    }
    this.questions = new PostgresQuestions({ ...w.people.deps, engine: { signal } as never })
  }

  async decide({ model, output, input = {}, agent = {} }: DecideOptions): Promise<Deciding> {
    const { w, engines, questions } = this
    const { store } = w.people.t
    const { clock } = w.people
    const scope = await w.newRun()
    const request: AgentStepRequest = { ...stepRequest({ tools: [FIND_RULES], output, outputSchema: jsonSchemaOf(output), ...agent }), scope, forPerson: 'ada', input, about: input as never, observationIds: [] }
    const start = (kept?: MemoryEngine) => {
      const engine = new MemoryEngine({ clock: kept?.clock ?? new ManualClock(clock.now()), ...(kept && { store: kept.store }) })
      const services = {
        models: model, gateway: w.gateway, record: w.record, stops: new PlayedStops(), content: w.parts.content, questions, rules: new MemoryRules(clock),
        rights: new StoredRights({ store, clock }), budgets: new StoredBudgets({ store, clock }), sources: new StoredSourceAnswers({ store, clock }),
      }
      engine.register('step', async (ctx) => JSON.parse(JSON.stringify(await runAgentStep(request, { ctx, ...services }))) as Json)
      return engine
    }
    let engine = start()
    engines.push(engine)
    await engine.start({ runId: scope.runId, program: 'step', input: null })
    const run = () => engine.store.runs.get(scope.runId)
    const books = async (agentId: string | null, observationIds: string[]): Promise<[string, number]> => {
      w.finance.writes.length = 0
      const number = `${++this.booked}`
      const result = await w.gateway.act(book(scope, { tool: { kind: 'action', id: 'book-small-refund' }, agentId, observationIds, requestKey: `book/${number}` }))
      return ['code' in result ? `${result.kind} ${result.code}` : result.kind, w.finance.writes.length]
    }
    const question = async () => ((await w.people.sql`select id, state from questions where run_id = ${scope.runId} order by state = 'open' desc`) as Array<{ id: string; state: string }>)[0] ?? null
    const end = async (): Promise<string> => {
      await until('the run ends', () => run()?.end != null)
      const { output: said, reason } = run()!.end! as { output: { kind: string; output?: Json; code?: string; message?: string } | null; reason: unknown }
      return said === null ? `${reason}` : said.kind === 'done' ? JSON.stringify(said.output) : `${said.code}: ${said.message}`
    }
    return {
      scope, question, end,
      again() {
        engine.stop()
        engines.splice(engines.indexOf(engine), 1)
        engine = start(engine)
        engines.push(engine)
      },
      isOver: () => run()?.end != null,
      thenBooks: () => books(null, (run()!.end!.output as { observationIds?: string[] }).observationIds ?? []),
      async agentBooks() {
        const seen = (await w.people.sql`select id from observations where run_id = ${scope.runId}`) as Array<{ id: string }>
        return books('refund-agent', seen.map(({ id }) => id))
      },
      events: async () => (await w.events(scope.runId)).filter((event) => event.type === 'sources.compared'),
      async asked() {
        await until('the question is there, or the run is over', async () => run()?.end != null || (await question())?.state === 'open')
        const one = await question()
        if (one?.state !== 'open') throw new Error(`Nobody was asked: ${await end()}`)
        return one.id
      },
    }
  }

  /** The two documents of a question, A first. Which one is A depends on the numbers that SharePoint gives them. */
  async titlesOf(questionId: string): Promise<string[]> {
    const { a, b } = (await this.questions.get('finance', questionId))!.request.details!.right!.options!
    return [a!, b!].map((words) => words.slice('A: '.length))
  }

  /** `right`: the title of a document, or null when none of the two is right. */
  async answer(questionId: string, person: string, right: string | null) {
    const at = right === null ? 'none' : ['a', 'b'][(await this.titlesOf(questionId)).indexOf(right)]!
    return this.questions.answer({ areaId: 'finance', questionId, person, answer: { right: at } })
  }
}
