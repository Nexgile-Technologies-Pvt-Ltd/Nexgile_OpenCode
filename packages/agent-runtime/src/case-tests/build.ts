/**
 * A test out of a real case (QUA-3), before anything in it is made up: the input of the run, what the systems answered, what people said, what was
 * remembered, and what came out. `data` has everything that can be of a person, and `shape` the rest: the names of reads, steps and roles, which
 * have to stay what they are in the package.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { evaluate } from '@nexgile/agent-spec/expr'
import { inTestOrder, lateFor, SaidByOthers, type WaitInTime } from '@nexgile/agent-spec/make-tests'
import { askedAgentOf, type CalledKind } from '@nexgile/agent-spec/others'
import { type AgentPackage, agentOfStep, answeringConnectionsOf, DOCUMENT_KINDS, type EventInTest, HELD_KINDS, inputWithoutPerson, type Judged, PACKAGE_LIMITS, type PackageTest, type RecordedKind, type Step, TestPageSchema, walkSteps } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, RunEvent } from '../contracts/index.ts'
import { withoutAttempt } from '../evals/evidence.ts'
import { type JudgedAgent, placesOfJudges } from '../evals/judged-in-test.ts'
import { checkedWorkflow } from '../interpreter/checked.ts'
import { nameOfCase } from '../interpreter/case-name.ts'
import { canonicalJson } from '../ledger/key.ts'
import type { SeenAsk, SeenCase, SeenFile, SeenRun, SeenStep } from './seen.ts'

type Expect = PackageTest['expect']
type Answer = NonNullable<PackageTest['answers']>[number]

/** What is no data of a person, and is not looked through. */
export interface CaseShape {
  workflow: string
  /** When the run began. It moves with the other dates. */
  at: string
  /** The run worked for a person, with these roles. */
  person: { roles: string[] } | null
  recorded: Array<{ kind: RecordedKind; id: string; code?: string; after?: string }>
  /** What flows and agents of other packages answered. Missing in a draft from before there were any. */
  others?: Array<{ package: string; kind: CalledKind; id: string; code?: string; takes?: string }>
  answers: Array<Pick<Answer, 'step' | 'by' | 'answer' | 'after'>>
  /** The events that came from outside. Missing in a draft from before a test could have any. */
  events?: Array<Pick<EventInTest, 'step' | 'after'>>
  memory: Array<{ agent: string }>
  kept: Array<{ name: string; workflow?: string }>
  start: Array<{ connection: string; documents: Array<{ version?: string; owner?: string }> }>
  expect: Pick<Expect, 'result' | 'state'> & {
    actions: Array<{ action: string; times: number }>
    kept: Array<{ name: string; workflow?: string }>
    /** Where the judges of every test look. Missing: at the end of the workflow. */
    judges?: Judged[]
  }
}

/** Everything that can be of a person. Its lists stand beside those of `CaseShape`. A type and not an interface: it is JSON, and is looked through as that. */
export type CaseData = {
  input: JsonObject
  recorded: Array<{ with?: JsonObject; gave?: Json; message?: string }>
  others?: Array<{ with?: JsonObject; gave?: Json; message?: string }>
  answers: Array<{ value?: Json; reason?: string }>
  events?: Array<{ brings?: JsonObject }>
  memory: Array<{ about?: string; text: string }>
  kept: KeptData[]
  start: Array<Array<{ address?: string; key?: string; title: string; text: string; changed_at?: string; until?: string; for?: Json }>>
  expect: { actions: Array<{ with?: JsonObject }>; kept: Array<KeptData & { has_not?: Named<Json[]> }> }
  /** What people have written beside the case, and judges who did not find it good, in a set of tests (EVA-6). It goes along as a note. */
  said?: string[]
}

/** Where a page of the web is, when a test can have it there. */
const addressIn = ({ address }: JsonObject): string | undefined => (typeof address === 'string' && TestPageSchema.shape.address.safeParse(address).success ? address : undefined)

/** Below the name of what is kept, so that `last-letter: 107` is seen to be the number of a letter. */
type Named<Value extends Json> = { [name: string]: Value }
type KeptData = { key?: string; is?: Named<Json>; has?: Named<Json[]> }

/** What a test cannot hold. A person reads a sentence about each. */
export const NOT_IN_TEST = ['waited_for_event', 'no_known_end', 'file_without_text', 'long_file', 'not_kept', 'encrypted'] as const
/** What a person has to know who looks for data of people that nobody has found. */
export const NOTES_OF_TEST = [...NOT_IN_TEST, 'names_not_found'] as const
export type NoteOfTest = (typeof NOTES_OF_TEST)[number]
export type NotInTest = (typeof NOT_IN_TEST)[number]
/** Why the knowledge base did not take a document of a step `keep-in-knowledge`. In a test it does, because each test has a base of its own whose owner says yes. */
const NOT_KEPT: ReadonlySet<string> = new Set(['refused_by_owner', 'not_in_time', 'taken_out', 'base_deleted', 'base_not_open', 'person_not_allowed', 'kept_of_a_person', 'not_its_document', 'stands_outside', 'no_knowledge'])
/** Why there can be no test of a run at all. */
export const NO_TEST_OF = ['not_over', 'canceled', 'conversation', 'asked', 'no_workflow', 'too_much'] as const
export type NoTestOf = (typeof NO_TEST_OF)[number]

export interface BuiltCase {
  shape: CaseShape
  data: CaseData
  notes: NotInTest[]
}

/** A file in the data: only its name without the ending and its text can be of a person. */
export const FILE = '$file'
const fileIn = ({ name, text }: SeenFile): JsonObject => {
  const [, base = name, ending = ''] = /^(.*?)(\.[A-Za-z0-9]{1,10})?$/s.exec(name)!
  return { [FILE]: base === '' ? 'file' : base, ending, ...(text !== null && { text: startOf(text, PACKAGE_LIMITS.documentText) }) }
}

const STATES = { done: 'done', failed: 'failed', overdue: 'overdue' } as const
/** Whether a test can be made of a run in this state. */
export const canBeTest = ({ state, workflow }: Pick<SeenRun, 'state' | 'workflow'>): NoTestOf | null =>
  workflow.startsWith('chat:') ? 'conversation' : askedAgentOf(workflow) !== null ? 'asked' : Object.hasOwn(STATES, state) ? null : state === 'canceled' ? 'canceled' : 'not_over'

export interface BuildOptions {
  /** The roles of the one who started the run. */
  rolesOfStarter: readonly string[]
  /** Which judges of the package have judged the work of its agents. Without them, the judges of every test look at the end of the workflow. */
  judged?: readonly JudgedAgent[]
}

export function buildCase(pkg: AgentPackage, seen: SeenCase, options: BuildOptions): BuiltCase | { problem: NoTestOf } {
  const [first] = seen.runs
  const problem = canBeTest(first) ?? (Object.hasOwn(pkg.workflows, first.workflow) ? null : 'no_workflow')
  return problem ? { problem } : new Builder(pkg, seen, options).build()
}

/**
 * A conversation up to one of its answers (QUA-5): its runs, the oldest first, and what the person wrote in each. Nobody makes a test of the package
 * out of it. It is only talked through again, in the Runtime.
 */
export function buildTalk(pkg: AgentPackage, seen: SeenCase, messages: readonly string[], options: BuildOptions): BuiltCase | { problem: NoTestOf } {
  const built = new Builder(pkg, seen, options).build()
  return 'problem' in built ? built : { ...built, data: { ...built.data, input: { messages: [...messages] } } }
}

interface FoundDocument {
  shape: CaseShape['start'][number]['documents'][number]
  data: CaseData['start'][number][number]
}

interface Both<Part extends 'kept' | 'memory' | 'answers' | 'events' | 'recorded' | 'others'> {
  shape: NonNullable<CaseShape[Part]>[number]
  data: NonNullable<CaseData[Part]>[number]
}

/** A look at what a workflow keeps, or a change of it. */
interface KeptTouch {
  run: SeenRun
  name: string
  key: string | null
  way: 'look' | 'set' | 'add' | 'put' | 'forget'
  /** True: the whole value, and not one entry of a list. */
  given: Json
  output: { value?: Json; wasThere?: Json }
  change: Pick<SeenRun['kept'][number], 'before' | 'after'> | null
}
interface KeptOfCase {
  shape: CaseShape['kept'][number]
  key: string | null
  /** How many there are, and not which one. */
  isCount: boolean
  /** Before this case touched it. Undefined: nobody has seen all of it. */
  begun: { is: Json } | undefined
  /** Of a list that nobody has seen as a whole: what this case found in it. */
  had: Json[]
  after: { is: Json } | undefined
  has: Json[]
  hasNot: Json[]
}

/** A question to a system, and how it ended. */
interface Call {
  at: Date
  event: Extract<RunEvent, { type: 'action.asked' }>
  end: { gave: Json; documents: Extract<RunEvent, { type: 'action.done'; v: 3 }>['documents'] } | { refused: { code: string; message: string }; isOfSystem: boolean } | null
}

/** A call of a flow or of an agent of another package, and what came back. */
interface Heard {
  /** Of the step that asked. */
  place: string
  of: { package: string; kind: CalledKind; id: string }
  input: JsonObject
  isByAgent: boolean
  from: Date
  to: Date
  gave?: Json
  refused?: { code: string; message: string }
}

const objectOf = (value: Json): JsonObject => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})

class Builder {
  private readonly notes = new Set<NotInTest>()
  private readonly steps = new Map<string, Step>()
  /** What it was given, and what systems and people said. */
  private readonly given = new SaidByOthers()
  private readonly ids: ReadonlySet<string>
  private readonly clock: TestClock
  private readonly heard: readonly Heard[]
  private readonly came: ReadonlyMap<SeenAsk, Came>
  private readonly inOrder: readonly Stop[]
  private readonly waited: readonly WaitedFor[]

  constructor(
    private readonly pkg: AgentPackage,
    private readonly seen: SeenCase,
    private readonly options: BuildOptions,
  ) {
    for (const { workflow } of seen.runs) if (Object.hasOwn(pkg.workflows, workflow)) walkSteps(pkg.workflows[workflow]!, (step) => void this.steps.set(`${workflow}\n${step.id}`, step))
    this.ids = new Set(seen.runs.map(({ id }) => id))
    this.heard = this.hear()
    this.came = cameOf(seen.runs)
    this.clock = new TestClock(seen.runs, this.heard, this.came)
    this.inOrder = this.stops()
    this.waited = this.waitedFor()
  }

  build(): BuiltCase | { problem: NoTestOf } {
    const { seen } = this
    const [first] = seen.runs
    const calls = this.calls()
    this.given.add(first.input)
    for (const { end } of calls) if (end && 'gave' in end) this.given.add(end.gave)
    for (const { asks } of seen.runs) for (const { answer } of asks) this.given.add(answer)
    for (const { gave } of this.heard) if (gave !== undefined) this.given.add(gave)
    for (const { output } of this.waited) this.given.add(output)
    for (const { text } of seen.files.values()) if (text !== null) this.given.add(text)

    const recorded = this.recorded(calls)
    const others = this.others()
    const answers = this.answers()
    const events = this.events()
    const memory = this.memory()
    const kept = this.kept()
    const start = this.documents(calls)
    const done = this.done(calls)
    const judges = placesOfJudges(this.pkg, { ran: this.pkg, workflow: first.workflow, steps: first.steps }, this.options.judged ?? [])
    if (recorded.length > PACKAGE_LIMITS.recorded || others.length > PACKAGE_LIMITS.expectations || answers.length > PACKAGE_LIMITS.expectations || events.length > PACKAGE_LIMITS.expectations || memory.length > PACKAGE_LIMITS.expectations) return { problem: 'too_much' }
    return {
      shape: {
        workflow: first.workflow, at: first.startedAt.toISOString(), person: this.person(calls), expect: { ...this.end(), actions: done.map(({ shape }) => shape), kept: kept.after.map(({ shape }) => shape), ...(judges.length > 0 && { judges }) },
        recorded: recorded.map(({ shape }) => shape), others: others.map(({ shape }) => shape), answers: answers.map(({ shape }) => shape), events: events.map(({ shape }) => shape), memory: memory.map(({ shape }) => shape), kept: kept.before.map(({ shape }) => shape), start: start.map(({ shape }) => shape),
      },
      data: {
        input: this.withFiles(first.input) as JsonObject, expect: { actions: done.map(({ data }) => data), kept: kept.after.map(({ data }) => data) },
        recorded: recorded.map(({ data }) => data), others: others.map(({ data }) => data), answers: answers.map(({ data }) => data), events: events.map(({ data }) => data), memory: memory.map(({ data }) => data), kept: kept.before.map(({ data }) => data), start: start.map(({ data }) => data),
      },
      notes: [...this.notes],
    }
  }

  private stepOf(run: SeenRun, key: string): Step | undefined {
    return this.steps.get(`${run.workflow}\n${key.split('/')[0]!}`)
  }

  /** The value as a test has it: with the name and the text of a file in place of its number. */
  private withFiles(value: Json): Json {
    if (typeof value === 'string') {
      const file = this.seen.files.get(value)
      if (!file) return value
      if (file.text === null) this.notes.add('file_without_text')
      if ((file.text?.length ?? 0) > PACKAGE_LIMITS.documentText) this.notes.add('long_file')
      return fileIn(file)
    }
    if (Array.isArray(value)) return value.map((one) => this.withFiles(one))
    return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, this.withFiles(one)])) : value
  }

  // ── the systems ───────────────────────────────────────────────────────────

  /** Each request to a system in the order of time, with the last thing that became of it. */
  private calls(): Call[] {
    const calls: Call[] = []
    for (const { events } of this.seen.runs) {
      const byKey = new Map<string, Call>()
      for (const { at, event } of events) {
        if (event.type === 'action.asked') {
          const call: Call = { at, event, end: null }
          byKey.set(event.requestKey, call)
          calls.push(call)
          continue
        }
        if (event.type !== 'action.done' && event.type !== 'action.refused' && event.type !== 'action.failed') continue
        const call = byKey.get(event.requestKey)
        // a request that was refused and then done is done
        if (!call || (call.end && 'gave' in call.end)) continue
        if (event.type === 'action.done') call.end = { gave: event.output, documents: 'documents' in event ? event.documents : [] }
        else call.end = { refused: { code: event.problem.code, message: event.problem.message }, isOfSystem: event.type === 'action.failed' || !('by' in event.problem) || event.problem.by === 'system' || event.problem.by === null }
      }
    }
    return calls.sort((a, b) => a.at.getTime() - b.at.getTime())
  }

  private recorded(calls: readonly Call[]): Array<Both<'recorded'>> {
    interface Entry { at: Date; question: string; answer: string; isFailed: boolean; shape: CaseShape['recorded'][number]; data: CaseData['recorded'][number] }
    const all: Entry[] = []
    for (const { at, event, end } of calls) {
      const { kind, id } = event.tool
      const tool = kind === 'read' ? this.pkg.reads[id] : this.pkg.actions[id]
      const connections = tool ? answeringConnectionsOf(tool).flatMap((name) => this.pkg.connections?.connections[name] ?? []) : []
      if (connections.every((one) => HELD_KINDS.has(one.kind))) continue
      if (!end) {
        if (kind === 'action') this.notes.add('no_known_end')
        continue
      }
      // the Runtime itself said no, and will say it again
      if ('refused' in end && !end.isOfSystem) continue
      const asked = this.asked(tool ? inputWithoutPerson(tool.input, event.input) : event.input, event.agentId !== null)
      const data = { ...(Object.keys(asked).length > 0 && { with: asked }), ...('refused' in end ? { message: startOf(end.refused.message, PACKAGE_LIMITS.reason) || end.refused.code } : kind === 'read' || end.gave !== null ? { gave: end.gave } : {}) }
      all.push({ at, question: canonicalJson([kind, id, asked]), answer: canonicalJson(data), isFailed: 'refused' in end, shape: { kind, id, ...('refused' in end && { code: startOf(end.refused.code, PACKAGE_LIMITS.title) }) }, data })
    }
    for (const run of this.seen.runs) {
      for (const { step, kind, state, input, output, startedAt } of run.steps) {
        const found = kind === 'code' ? this.stepOf(run, step) : undefined
        if (found?.kind !== 'code' || state !== 'done') continue
        const asked = typeof input === 'object' && input !== null && !Array.isArray(input) ? this.asked(input, false) : {}
        const data = { ...(Object.keys(asked).length > 0 && { with: asked }), gave: output }
        all.push({ at: startedAt, question: canonicalJson(['function', found.function, asked]), answer: canonicalJson(data), isFailed: false, shape: { kind: 'function', id: found.function }, data })
      }
    }
    all.sort((a, b) => a.at.getTime() - b.at.getTime())
    const worked = new Set(all.filter(({ isFailed }) => !isFailed).map(({ question }) => question))
    /** By the question: the answer that was last, and when it came. */
    const before = new Map<string, { answer: string; actions: number }>()
    let actions = 0
    return all.flatMap(({ at, question, answer, isFailed, shape, data }) => {
      // a system that was away for a moment is not what the case is about
      if (isFailed && worked.has(question)) return []
      const last = before.get(question)
      const isAction = shape.kind === 'action'
      if (!isAction && last?.answer === answer && last.actions === actions) return []
      before.set(question, { answer, actions })
      if (isAction && !isFailed) actions++
      const after = last && last.answer !== answer ? durationText(this.clock.at(at)) : null
      return [{ shape: { ...shape, ...(after && { after }) }, data }]
    })
  }

  /** With what a system was asked, without what another run asks in another way: its own numbers, files, and words that a model did not find in the case. */
  private asked(input: JsonObject, isByAgent: boolean): JsonObject {
    return this.given.sameAgain(input, (text) => this.ids.has(text) || this.seen.files.has(text) || (isByAgent && this.given.isOwn(text)))
  }

  /** The documents that were found, each with the parts of it that somebody has read. */
  private documents(calls: readonly Call[]): Array<{ shape: CaseShape['start'][number]; data: CaseData['start'][number] }> {
    const byConnection = new Map<string, Map<string, FoundDocument>>()
    for (const { event, end } of calls) {
      const read = event.tool.kind === 'read' ? this.pkg.reads[event.tool.id] : undefined
      const kind = read && this.pkg.connections?.connections[read.connection]?.kind
      if (!read || !kind || kind === 'documents' || !DOCUMENT_KINDS.has(kind) || !end || !('gave' in end)) continue
      const found = byConnection.get(read.connection) ?? new Map<string, FoundDocument>()
      byConnection.set(read.connection, found)
      // a browser gives one page, and everything else a list
      for (const one of Array.isArray(end.gave) ? end.gave : [end.gave]) {
        if (typeof one !== 'object' || one === null || Array.isArray(one) || typeof one.title !== 'string' || typeof one.text !== 'string' || one.is_read === false) continue
        // two pages of the web may have one title, and only their address tells them apart
        const address = kind === 'web' ? addressIn(one) : undefined
        if (kind === 'web' && address === undefined) continue
        const known = found.get(address ?? one.title)
        const text = typeof one.place === 'string' && one.place !== '' ? `# ${one.place.split(' > ').at(-1)}\n${one.text}` : one.text
        if (known) {
          if (!known.data.text.includes(one.text)) known.data.text = startOf(`${known.data.text}\n\n${text}`, PACKAGE_LIMITS.documentText)
          continue
        }
        const about = end.documents.find(({ title }) => title === one.title)
        const approval = kind === 'sharepoint' ? about?.approval : undefined
        const changedAt = typeof one.changed_at === 'string' ? one.changed_at : about?.changedAt
        found.set(address ?? one.title, {
          shape: { ...(kind === 'sharepoint' && typeof one.version === 'string' && { version: one.version }), ...(approval && { owner: `role:${approval.owner.replace(/^role:/, '')}` }) },
          data: { ...(address !== undefined && { address }), title: one.title, text: startOf(text, PACKAGE_LIMITS.documentText), ...(changedAt && { changed_at: changedAt }), ...(approval && { until: approval.until, ...(Object.keys(approval.holdsFor).length > 0 && { for: approval.holdsFor }) }) },
        })
      }
    }
    this.broughtBefore(byConnection)
    return [...byConnection].flatMap(([connection, found]) => (found.size === 0 ? [] : [{ shape: { connection, documents: [...found.values()].map(({ shape }) => shape) }, data: [...found.values()].map(({ data }) => data) }]))
  }

  /**
   * Documents that steps `keep-in-knowledge` of this case met in a base because an earlier case had brought them: a test begins with them, under their
   * keys. What this case has brought itself is not there at the beginning. Of one that nobody has read, the title is all that is known.
   */
  private broughtBefore(byConnection: Map<string, Map<string, FoundDocument>>): void {
    const met: Array<{ at: number; connection: string; key: string; wasThere: boolean; title: string | null }> = []
    for (const run of this.seen.runs) {
      const connectionOf = (key: string): string | null => {
        const step = this.stepOf(run, key)
        return step?.kind === 'keep-in-knowledge' ? step.connection : null
      }
      for (const { key, state, output, problem, startedAt } of run.steps) {
        const protect = this.stepOf(run, key)
        // the keys of a test are made up, so nothing that came locked or signed fits to them
        if (protect?.kind === 'protect' && (protect.do === 'decrypt' || protect.do === 'check') && state !== 'skipped') this.notes.add('encrypted')
        const connection = connectionOf(key)
        if (connection === null) continue
        if (state === 'failed' && problem && NOT_KEPT.has(problem.code)) this.notes.add('not_kept')
        if (state !== 'done' || typeof output !== 'object' || output === null || Array.isArray(output)) continue
        const all = Array.isArray(output.documents) ? (output.documents as JsonObject[]) : [output]
        // only a look says this
        for (const one of all) if (typeof one.isThere === 'boolean') met.push({ at: startedAt.getTime(), connection, key: String(one.key), wasThere: one.isThere, title: typeof one.title === 'string' ? one.title : null })
      }
      for (const { at, event } of run.events) {
        const connection = event.type === 'knowledge.kept' ? connectionOf(event.step) : null
        if (event.type !== 'knowledge.kept' || connection === null) continue
        for (const { key, title, wasThere } of event.documents) met.push({ at: at.getTime(), connection, key, wasThere, title })
      }
    }
    const first = new Set<string>()
    for (const { connection, key, wasThere, title } of met.sort((a, b) => a.at - b.at)) {
      if (first.has(canonicalJson([connection, key]))) continue
      first.add(canonicalJson([connection, key]))
      const found = byConnection.get(connection) ?? new Map<string, FoundDocument>()
      byConnection.set(connection, found)
      const called = [title, ...met.filter((other) => other.connection === connection && other.key === key).map((other) => other.title)].filter((one) => one !== null)
      // two documents may have one title, and only their keys tell them apart
      const read = called.find((one) => found.has(one) && found.get(one)!.data.key === undefined)
      if (!wasThere) {
        if (read !== undefined) found.delete(read)
        continue
      }
      const known = read === undefined ? { shape: {}, data: { title: called[0] ?? key, text: called[0] ?? key } } : found.get(read)!
      found.set(read ?? canonicalJson([key]), { ...known, data: { key, ...known.data } })
    }
  }

  // ── other packages ────────────────────────────────────────────────────────

  /** Each call of a flow or of an agent of another package that has come to an end, in the order of time. */
  private hear(): Heard[] {
    const all = this.seen.runs.flatMap((run): Heard[] => {
      const steps = run.steps.flatMap(({ key, step, state, input, output, problem, startedAt, endedAt }): Heard[] => {
        const found = this.stepOf(run, step)
        if (found?.kind !== 'workflow' || found.package === undefined || !endedAt || (state !== 'done' && state !== 'failed')) return []
        const end = state === 'done' ? { ...(found.expects.output && { gave: output }) } : { refused: problem ?? { code: 'run_failed', message: '' } }
        return [{ place: `${run.place}${key}`, of: { package: found.package, kind: 'workflow', id: found.workflow }, input: objectOf(input), isByAgent: false, from: startedAt, to: endedAt, ...end }]
      })
      const asked = new Map<string, Pick<Heard, 'place' | 'of' | 'input' | 'isByAgent' | 'from'>>()
      const agents = run.events.flatMap(({ at, event }): Heard[] => {
        const [name, id] = event.type === 'helper.asked' ? event.helper.split('/') : []
        if (event.type === 'helper.asked' && name !== undefined && id !== undefined) asked.set(event.step, { place: `${run.place}${event.step}`, of: { package: name, kind: 'agent', id }, input: event.input, isByAgent: true, from: at })
        const call = event.type === 'step.finished' ? asked.get(event.step) : undefined
        if (event.type !== 'step.finished' || !call || event.result === 'canceled') return []
        asked.delete(event.step)
        return [{ ...call, to: at, ...(event.result === 'done' ? { gave: event.output } : { refused: { code: event.problem?.code ?? 'run_failed', message: event.problem?.message ?? '' } }) }]
      })
      return [...steps, ...agents]
    })
    return all.sort((a, b) => a.from.getTime() - b.from.getTime())
  }

  /** The answer of each of them in a test: the first entry that fits counts, so the one that asks for more comes first. */
  private others(): Array<Both<'others'>> {
    const byQuestion = new Map<string, Both<'others'> & { isFailed: boolean }>()
    for (const { of, input, isByAgent, from, to, gave, refused } of this.heard) {
      const asked = this.asked(input, isByAgent)
      const question = canonicalJson([of, asked])
      const takes = durationText(to.getTime() - from.getTime())
      // an answer counts more than a failure, which was tried again
      if (refused && byQuestion.get(question)?.isFailed === false) continue
      byQuestion.set(question, {
        isFailed: refused !== undefined,
        shape: { ...of, ...(refused && { code: startOf(refused.code, PACKAGE_LIMITS.title) }), ...(takes && { takes }) },
        data: { ...(Object.keys(asked).length > 0 && { with: asked }), ...(refused ? { message: startOf(refused.message, PACKAGE_LIMITS.reason) || refused.code } : gave !== undefined && gave !== null ? { gave: this.withFiles(gave) } : {}) },
      })
    }
    return [...byQuestion.values()].map(({ shape, data }) => ({ shape, data })).sort((a, b) => Object.keys(b.data.with ?? {}).length - Object.keys(a.data.with ?? {}).length)
  }

  // ── the people ────────────────────────────────────────────────────────────

  /** All for which this case waited, in the order in which a test comes to it: a person can answer one item after the other, and a test answers all that wait at one time. */
  private stops(): Stop[] {
    const from = (place: string, begun: Date, ended: Date | null): WaitInTime => {
      const [at, to] = [begun.getTime(), ended?.getTime() ?? null]
      return { place, from: at, to, ms: to === null ? 0 : Math.floor((to - at) / MINUTE) * MINUTE }
    }
    const { runs } = this.seen
    const stops = runs.flatMap((run): Stop[] => [
      ...run.asks.flatMap((ask) => (this.came.get(ask) === 'nothing' ? [] : [{ of: ask, ...from(`${run.place}${ask.requestKey}`, ask.askedAt, ask.endedAt) }])),
      ...run.steps.flatMap((step) => (step.kind === 'wait' && step.state !== 'skipped' ? [{ of: step, run, ...from(`${run.place}${step.key}`, step.startedAt, step.endedAt) }] : [])),
    ])
    const others = this.heard.map((one): Stop => ({ of: one, ...from(one.place, one.from, one.to) }))
    return inTestOrder(this.pkg.workflows, runs[0].workflow, runs.flatMap((run) => run.steps.map(({ key, startedAt, endedAt }) => from(`${run.place}${key}`, startedAt, endedAt))), [...stops, ...others])
  }

  private answers(): Array<Both<'answers'>> {
    const stepOf = ({ requestKey }: SeenAsk): string => requestKey.split('/')[0]!
    const inOrder = new Map([...Map.groupBy(this.inOrder.flatMap(({ of }) => ('requestKey' in of ? [of] : [])), stepOf)].map(([step, asks]) => [step, asks.values()]))
    // only the questions of one step change places among themselves
    return this.seen.runs.flatMap(({ asks }) => asks).filter((ask) => this.came.get(ask) !== 'nothing').sort((a, b) => a.askedAt.getTime() - b.askedAt.getTime()).flatMap((ask) => {
      const step = stepOf(ask)
      const next = inOrder.get(step)!.next().value!
      return this.saidTo({ ...next, came: this.came.get(next)! }, step)
    })
  }

  private saidTo(ask: SeenAsk & { came: Came }, step: string): Array<Both<'answers'>> {
    const role = (id: string | null): Pick<Answer, 'by'> => (id === null ? {} : { by: `role:${id.replace(/^role:/, '')}` })
    const none = (id: string | null) => ({ shape: { step, ...role(id), answer: 'none' as const }, data: {} })
    if (ask.end === 'over') return [none(ask.role), ...(ask.standIn !== null && ask.standInAskedAt ? [none(ask.standIn)] : [])]
    const said = ask.said.filter(({ answer }) => answer !== 'ask_back')
    const out: Array<Both<'answers'>> = []
    for (const one of said) {
      const isStandIn = one.asStandIn && ask.standIn !== null && ask.standInAskedAt !== null && one.at >= ask.standInAskedAt
      // the first one was asked, and has said nothing until the deadline
      if (isStandIn && out.length === 0 && ask.role !== null) out.push(none(ask.role))
      const after = durationText(one.at.getTime() - (isStandIn ? ask.standInAskedAt! : ask.askedAt).getTime())
      const shape = { step, ...(one.person.startsWith('outside:') ? { by: 'outside' } : role(isStandIn ? ask.standIn : (one.role ?? ask.role))), ...(ask.kind === 'approval' && { answer: one.answer === 'yes' ? ('yes' as const) : ('no' as const) }), ...(after && { after }) }
      const wanted = one.wanted === null ? '' : ` (${JSON.stringify(one.wanted)})`
      const reason = startOf(`${one.reason ?? ''}${wanted}`.trim(), PACKAGE_LIMITS.reason)
      out.push({ shape, data: { ...(ask.kind === 'question' && { value: this.withFiles(ask.answer ?? {}) }), ...(reason !== '' && { reason }) } })
    }
    // the time of the run was over first
    if (ask.came === 'in_vain') out.push(none(ask.role), ...(ask.standIn !== null && ask.standInAskedAt ? [none(ask.standIn)] : []))
    return out
  }

  // ── what came from outside ────────────────────────────────────────────────

  /** Each step that waited for an event. */
  private waitedFor(): WaitedFor[] {
    return this.inOrder.flatMap(({ of, run }): WaitedFor[] => {
      const step = run && 'key' in of ? this.stepOf(run, of.key) : undefined
      if (!('key' in of) || step?.kind !== 'wait' || step.event === undefined) return []
      const { state, problem, output, startedAt, endedAt } = of
      return [{ step: step.id, deadline: step.deadline!, isThere: state === 'done', isWrong: problem?.code === 'output', output: state === 'done' ? output : null, tookMs: (endedAt ?? startedAt).getTime() - startedAt.getTime() }]
    })
  }

  private events(): Array<Both<'events'>> {
    if (this.waited.some(({ isWrong }) => isWrong)) this.notes.add('waited_for_event')
    return this.waited.flatMap(({ step, deadline, isThere, output, tookMs }, at) => {
      if (isThere) {
        const after = durationText(tookMs)
        const brings = this.withFiles(output ?? {}) as JsonObject
        return [{ shape: { step, ...(after && { after }) }, data: Object.keys(brings).length > 0 ? { brings } : {} }]
      }
      // An event that never came has no entry. Before another one of the same step it needs one, or that one would come in its place: it comes too late
      const isBeforeAnother = this.waited.slice(at + 1).some((later) => later.step === step && later.isThere)
      return isBeforeAnother ? [{ shape: { step, after: lateFor(deadline) }, data: {} }] : []
    })
  }

  /** The one for whom the run worked, when a system was asked in their name or a policy asks for their role. */
  private person(calls: readonly Call[]): CaseShape['person'] {
    const policies = Object.values(this.pkg.policies).join('\n')
    const roles = this.options.rolesOfStarter.map((role) => role.replace(/^role:/, '')).filter((role) => policies.includes(`Role::"${role}"`)).map((role) => `role:${role}`)
    return this.seen.runs[0].startedBy.kind === 'person' && (calls.some(({ event }) => event.forPerson !== null) || roles.length > 0) ? { roles } : null
  }

  // ── what was remembered ───────────────────────────────────────────────────

  private memory(): Array<Both<'memory'>> {
    const found = new Map<string, Both<'memory'>>()
    for (const run of this.seen.runs) {
      const helpers = new Map(run.events.flatMap(({ event }) => (event.type === 'helper.asked' ? [[withoutAttempt(event.step), event] as const] : [])))
      const written = new Set<string>()
      for (const { event } of run.events) {
        if (event.type === 'memory.proposed') {
          const facts = Array.isArray(event.output.facts) ? event.output.facts : []
          for (const [at, { as }] of event.facts.entries()) if (as === 'kept' && typeof (facts[at] as JsonObject | undefined)?.text === 'string') written.add(((facts[at] as JsonObject).text as string).trim())
          continue
        }
        if (event.type !== 'memory.used') continue
        // what this case itself has kept was not there at its start
        if (event.does === 'remember') {
          if (typeof event.input.text === 'string') written.add(event.input.text.trim())
          continue
        }
        const key = withoutAttempt(event.step)
        const helper = helpers.get(key)
        const step = this.stepOf(run, key)
        const agent = helper?.helper ?? (step ? agentOfStep(step) : null)
        const is = agent === null || !Object.hasOwn(this.pkg.agents, agent) ? undefined : this.pkg.agents[agent]!.memory
        if (agent === null || !is) continue
        // the planner and the workers of a plan remember with what their step was given
        const input = helper?.input ?? run.steps.find((one) => one.key === key.replace(/\/(plan|workers|together)[-/]\d+$/, ''))?.input
        const about = is.about === undefined || typeof input !== 'object' || input === null || Array.isArray(input) ? undefined : input[is.about]
        for (const text of Array.isArray(event.output.texts) ? event.output.texts : []) {
          if (typeof text !== 'string' || written.has(text.trim())) continue
          found.set(canonicalJson([agent, about ?? null, text]), { shape: { agent }, data: { ...(about !== undefined && about !== null && { about: nameOfCase(about) }), text } })
        }
      }
    }
    return [...found.values()]
  }

  /** What the workflows had kept when this case began, and what it has changed: whatever a test does not name may not change. */
  private kept(): { before: Array<Both<'kept'>>; after: Array<{ shape: CaseShape['expect']['kept'][number]; data: CaseData['expect']['kept'][number] }> } {
    const values = new Map<string, KeptOfCase>()
    const valueOf = (run: SeenRun, name: string, key: string | null): KeptOfCase => {
      const id = canonicalJson([run.workflow, name, key])
      const known = values.get(id) ?? { shape: { name, ...(run.workflow !== this.seen.runs[0].workflow && { workflow: run.workflow }) }, key, isCount: this.pkg.workflows[run.workflow]?.kept?.[name]?.begin !== undefined, begun: undefined, had: [], after: undefined, has: [], hasNot: [] }
      values.set(id, known)
      return known
    }
    for (const { run, name, key, way, given, output, change } of this.touches()) {
      const of = valueOf(run, name, key)
      of.isCount ||= way === 'add'
      const isEntry = way === 'put' || ((way === 'look' || way === 'forget') && given !== true)
      if (!isEntry) {
        of.begun ??= { is: change?.before ?? output.value ?? null }
        if (change) Object.assign(of, { after: { is: change.after }, has: [], hasNot: [] })
        continue
      }
      const isIn = (list: readonly Json[]) => list.some((one) => canonicalJson(one) === canonicalJson(given))
      if (Array.isArray(output.value)) of.begun ??= { is: output.wasThere === true ? output.value : output.value.filter((one) => canonicalJson(one) !== canonicalJson(given)) }
      else if (output.wasThere === true && !isIn(of.has) && !isIn(of.had)) of.had.push(given)
      if (way === 'look' || (output.wasThere === true) === (way === 'put')) continue
      const without = (list: readonly Json[]) => list.filter((one) => canonicalJson(one) !== canonicalJson(given))
      Object.assign(of, way === 'put' ? { has: [...without(of.has), given], hasNot: without(of.hasNot) } : { has: without(of.has), hasNot: [...without(of.hasNot), given] })
    }
    const named = <Value extends Json>({ shape: { name }, isCount }: KeptOfCase, value: Value): Named<Value> => ({ [isCount ? 'count' : name]: value })
    const isNothing = (value: Json): boolean => value === null || (Array.isArray(value) && value.length === 0)
    const all = [...values.values()]
    return {
      before: all.flatMap((of) => {
        const { shape, key, begun, had } = of
        const value = begun && !isNothing(begun.is) ? { is: named(of, begun.is) } : had.length > 0 ? { has: named(of, had) } : null
        return value ? [{ shape, data: { ...(key !== null && { key }), ...value } }] : []
      }),
      after: all.flatMap((of) => {
        const { shape, key, after, has, hasNot } = of
        const which = key !== null && { key }
        if (has.length + hasNot.length > 0) return [{ shape, data: { ...which, ...(has.length > 0 && { has: named(of, has) }), ...(hasNot.length > 0 && { has_not: named(of, hasNot) }) } }]
        return after ? [{ shape, data: { ...which, is: named(of, after.is) } }] : []
      }),
    }
  }

  /** Each time that this case looked at a value or changed it, in the order of time. */
  private touches(): KeptTouch[] {
    const all: Array<KeptTouch & { at: number; version: number }> = []
    for (const run of this.seen.runs) {
      const { input, startedAt, steps, events } = run
      for (const { event } of events) {
        if (event.type !== 'kept.found') continue
        for (const name of event.names) {
          const part = checkedWorkflow(this.pkg, run.workflow).keyOfKept(name)
          const key = part && evaluate(part.checked, { input: input as JsonObject, run: { id: run.id, caseId: run.id, startedAt: startedAt.toISOString(), timeZone: this.pkg.workflows[run.workflow]!.time_zone } })
          if (key && !key.ok) continue
          all.push({ run, name, key: key && nameOfCase(key.value), way: 'look', given: true, output: { value: event.values[name] ?? null }, change: null, at: startedAt.getTime(), version: 0 })
        }
      }
      for (const step of steps) {
        if (step.kind !== 'remember' || step.state !== 'done') continue
        const { name, key = null, only_if: _, ...ways } = step.input as { name: string; key?: string; [way: string]: Json | undefined }
        const [way] = Object.keys(ways) as [KeptTouch['way']]
        const change = run.kept.find(({ requestKey }) => requestKey.split(' ')[0] === withoutAttempt(step.key)) ?? null
        all.push({ run, name, key, way, given: ways[way]!, output: (step.output ?? {}) as KeptTouch['output'], change, at: (change?.at ?? step.endedAt ?? step.startedAt).getTime(), version: change?.version ?? 0 })
      }
    }
    return all.sort((a, b) => a.at - b.at || a.version - b.version)
  }

  // ── the end ───────────────────────────────────────────────────────────────

  private end(): Pick<CaseShape['expect'], 'result' | 'state'> {
    const [first] = this.seen.runs
    const end = first.steps.findLast(({ kind, state }) => kind === 'end' && state === 'done')
    const step = end && this.stepOf(first, end.step)
    return { ...(step?.kind === 'end' && { result: step.result }), state: STATES[first.state as keyof typeof STATES] }
  }

  /** Each action that was done, with what it was given, and how often it was done like this. */
  private done(calls: readonly Call[]): Array<{ shape: CaseShape['expect']['actions'][number]; data: CaseData['expect']['actions'][number] }> {
    const byAgents = new Set(calls.filter(({ event }) => event.agentId !== null).map(({ event }) => event.requestKey))
    const all = this.seen.runs.flatMap(({ done }) => done).map(({ action, requestKey, input }) => ({ action, with: this.asked(Object.hasOwn(this.pkg.actions, action) ? inputWithoutPerson(this.pkg.actions[action]!.input, input) : input, byAgents.has(requestKey)) }))
    return [...Map.groupBy(all, (one) => canonicalJson(one)).values()].map((same) => ({ shape: { action: same[0]!.action, times: same.length }, data: { ...(Object.keys(same[0]!.with).length > 0 && { with: same[0]!.with }) } }))
  }
}

/** A step that stood still until an event came from outside, or in vain. */
interface WaitedFor {
  step: string
  /** So long it waits at most. */
  deadline: string
  isThere: boolean
  /** Something came that the step could not use. */
  isWrong: boolean
  output: Json
  tookMs: number
}

/** What a case waited for: somebody who was asked, a time or an event, or a flow or an agent of another package. */
interface Stop extends WaitInTime {
  of: SeenAsk | SeenStep | Heard
  /** Of a step. */
  run?: SeenRun
}

const MINUTE = 60_000
/** As a test writes how long something takes, never longer than it did. Null: less than a minute, which nobody waits for. */
export function durationText(ms: number): string | null {
  const minutes = Math.min(Math.floor(ms / MINUTE), PACKAGE_LIMITS.days * 1_440)
  if (minutes < 1) return null
  return minutes % 1_440 === 0 ? `${minutes / 1_440}d` : minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`
}

/** What came of a question: an answer, nothing until some time was over, or nothing that a test comes to. */
type Came = 'answer' | 'in_vain' | 'nothing'

/**
 * A question that was taken back counts too when the run stood still for it: until its whole time was over, or until something else came that it waited
 * for. A test stands still there as well, and says that nobody answers. What was taken back without a halt, or was asked once more because it had
 * changed, nobody had to answer.
 */
function cameOf(runs: readonly SeenRun[]): Map<SeenAsk, Came> {
  const ends = runs.flatMap(({ asks, steps }) => [...asks.filter(({ end }) => end !== 'withdrawn'), ...steps.filter(({ kind }) => kind === 'wait')].map(({ endedAt }) => endedAt))
  const came = (run: SeenRun, ask: SeenAsk): Came => {
    if (ask.end !== 'withdrawn') return ask.end === 'over' ? 'in_vain' : 'answer'
    if (run.asks.some((other) => other !== ask && other.requestKey === ask.requestKey && other.askedAt >= ask.askedAt)) return 'nothing'
    if (ask.said.filter(({ answer }) => answer === 'yes').length >= (ask.peopleNeeded ?? Infinity)) return 'answer'
    const wasStill = [...ends, ...(run.state === 'overdue' ? [ask.endedAt] : [])].some((at) => at !== null && at > ask.askedAt && (ask.endedAt === null || at <= ask.endedAt))
    return wasStill ? 'in_vain' : 'nothing'
  }
  return new Map(runs.flatMap((run) => run.asks.map((ask) => [ask, came(run, ask)] as const)))
}

/**
 * How late it is in the test at a moment of the real case. In a test only the waiting takes time: for the answers of people, which it gives after
 * whole minutes, for days, and for flows of other packages.
 */
class TestClock {
  private readonly waits: Array<{ from: number; to: number; ms: number }>
  private readonly known = new Map<number, number>()

  constructor(runs: readonly SeenRun[], heard: readonly Heard[], came: ReadonlyMap<SeenAsk, Came>) {
    const wait = (from: Date, to: Date | null) => (to === null ? [] : [{ from: from.getTime(), to: to.getTime(), ms: Math.floor((to.getTime() - from.getTime()) / MINUTE) * MINUTE }])
    this.waits = [...heard.flatMap(({ from, to }) => wait(from, to)), ...runs.flatMap(({ asks, steps }) => [...asks.flatMap((ask) => (came.get(ask) === 'nothing' ? [] : wait(ask.askedAt, ask.endedAt))), ...steps.flatMap(({ kind, startedAt, endedAt }: SeenStep) => (kind === 'wait' ? wait(startedAt, endedAt) : []))])]
      .filter(({ ms }) => ms > 0).sort((a, b) => a.from - b.from)
  }

  at(moment: Date): number {
    return this.msAt(moment.getTime())
  }
  private msAt(moment: number): number {
    const known = this.known.get(moment)
    if (known !== undefined) return known
    // whatever ended before began before, so this comes to an end
    const ms = Math.max(0, ...this.waits.filter(({ to }) => to <= moment).map((one) => this.msAt(one.from) + one.ms))
    this.known.set(moment, ms)
    return ms
  }
}
