/**
 * Where the time of a run went (SEE-1): every moment from its beginning to its end belongs to exactly one part, so the parts together are the whole
 * time. It is worked out of the record alone, and reads nothing personal. `docs/agents/console.md#where-the-time-went`
 *
 * Several things can happen at once: two items of a list, or a model and a tool. Then the moment counts for the first of `PARTS_OF_TIME` that was at
 * work in it. The runs that the steps of a run have started lie on the same line of time.
 */
import type { Decimal, ModelMeasured, ModelTry } from '../contracts/index.ts'
import type { TimedEvent, TimedRun, TimesOfRecord } from '../store/run-times.ts'

/** `rest`: everything else, such as the program itself, a file that is read, and the time in which no program was there. */
export const PARTS_OF_TIME = ['model', 'tool', 'person', 'queue', 'wait', 'rule', 'rest'] as const
export type PartOfTime = (typeof PARTS_OF_TIME)[number]
type Busy = Exclude<PartOfTime, 'rest'>

/** A line of the picture: what one step did with a model, one tool, one rule or one person. All rounds and items of it stand in one line. */
export interface RowOfTime {
  part: Busy
  runId: string
  /** The step without its places in loops, such as `assess/payments`. Empty: the run itself. */
  step: string
  /** Of a tool its id, `@code` for a program that an agent has written, `@computer` for what it did on its computer, `@workbench` for what it did on its workbench. Of a rule its id, of a person the role or `person:` and an id. Null for the others. */
  name: string | null
  /** In milliseconds from the beginning of the run, in their order. */
  spans: Array<[from: number, to: number]>
  /** When the model had written its first word, each time. */
  firstWords: number[]
  /** All of its spans together. */
  ms: number
}

/** One call of a model. What nobody has measured or told is null. */
export interface TimedCall {
  runId: string
  /** The number of its event in the record of that run. */
  number: number
  /** With its places in loops. */
  step: string
  role: string
  model: { connection: string; model: string } | null
  failure: string | null
  isMeasured: boolean
  /** Since the beginning of the run. Of a call that nobody has measured: when it was over. */
  fromMs: number
  ms: number | null
  /** From the moment at which the request went out. */
  firstWordMs: number | null
  wordsInSecond: number | null
  /** `input`: all of it, with what came from the cache. */
  tokens: { input: number; cached: number | null; output: number; thinking: number | null; estimated: boolean } | null
  thinkingUsd: Decimal | null
  costUsd: Decimal | null
  stopped: string | null
  /** The requests that went out for it, the last one too. */
  tries: ModelTry[]
  /** The models of the list that did not answer before this one. */
  passedOver: Array<{ connection: string; model: string; reason: string }>
  /** The event with what the model has thought, for the areas that keep it. */
  thought: number | null
}

export interface TimesOfRun {
  /** From its beginning to its end, or until now. */
  ms: number
  isOver: boolean
  /** The record is too long, and what is behind its last event here is missing. */
  isCut: boolean
  parts: Record<PartOfTime, number>
  /** Until the first word that a person could read. `shown`: it was an answer in a chat, and this is when they saw it. */
  firstWord: { ms: number; of: 'shown' | 'model' } | null
  /** How many calls of a model there were, and how many of them nobody has measured: their time is in `rest`. */
  models: { calls: number; notMeasured: number }
  /** Those that began first stand first. */
  rows: RowOfTime[]
  calls: TimedCall[]
}

type Span = [from: number, to: number]
interface Piece {
  part: Busy
  runId: string
  step: string
  name: string | null
  span: Span
}
interface FirstWord {
  runId: string
  step: string
  at: number
}

/** What a key says beside the names: the item or the round, the attempt of an agent, and which part of a step it was for the engine. */
const PLACE = /^(?:\d+|(?:attempt|back|plan|look|together)-\d+)$/
/** The step in its workflow, whichever time it was: `pay/2/look/1` is the first call of `look` in the second item of `pay`. */
export const withoutPlaces = (key: string): string => key.split('/').filter((part, index) => index === 0 || !PLACE.test(part)).join('/').replace(/(?<=.)@[^/]*$/, '')
const tenth = (ms: number): number => Math.round(ms * 10) / 10

/** What an event says without a value of the case. The record has checked its form, and a newer one can have another. */
type Said = Record<string, unknown>
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const numberOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const objectOf = (value: unknown): Said => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Said) : {})
const measuredOf = ({ measured }: Said): ModelMeasured | null => (numberOf(objectOf(measured).ms) === null ? null : (measured as ModelMeasured))

/** The details of a very large event lie in the object store, and nobody reads them for this. The name of the event says what it is about. */
function aboutOf(type: string, key: string): Said {
  if (type.startsWith('action.')) return { requestKey: key.replace(/\/[^/]*\/[^/]*$/, '') }
  const [, id = ''] = /^[a-z_.]+:(.*?)(?::[^:]*)?$/.exec(key) ?? []
  return { step: id, approvalId: id, questionId: id }
}

/** Something that has begun, and of which no event has said yet that it is over. */
interface Open {
  part: Busy
  at: number
  step: string
  name: string | null
  /** Of a tool: the waits for people within it, which are no time of the tool. */
  waits: Span[]
}

/** Reads the record of one run. `until`: when it was over, or now. */
class RunReader {
  readonly pieces: Piece[] = []
  readonly calls: TimedCall[] = []
  readonly firstWords: FirstWord[] = []
  /** By their keys, such as `tool pay/1`. */
  private readonly open = new Map<string, Open>()
  /** The request of a tool for which an approval was asked. */
  private readonly requests = new Map<string, string>()
  /** Of an action that waits for the morning, until when. */
  private readonly mornings = new Map<string, number>()
  /** Of each step, when its last call of a model had failed: the pause before the next one is time that the model took. */
  private readonly failedAt = new Map<string, number>()

  constructor(
    private readonly run: TimedRun,
    private readonly zero: number,
    private readonly until: number,
  ) {}

  read(events: readonly TimedEvent[]): this {
    const { createdAt, startedAt } = this.run
    this.put({ part: 'queue', step: '', name: null }, [createdAt.getTime(), startedAt?.getTime() ?? this.until])
    for (const event of events) this.take(event)
    // people first: the tool that waits for one goes on without that time
    for (const key of [...this.open.keys()].sort((a, b) => Number(a.startsWith('tool')) - Number(b.startsWith('tool')))) this.end(key, this.until)
    return this
  }

  private put({ part, step, name }: Pick<Open, 'part' | 'step' | 'name'>, [from, to]: Span): void {
    if (to > from) this.pieces.push({ part, runId: this.run.id, step: withoutPlaces(step), name, span: [from, to] })
  }

  private begin(key: string, one: Omit<Open, 'waits'>): void {
    if (!this.open.has(key)) this.open.set(key, { ...one, waits: [] })
  }

  private end(key: string, to: number): void {
    const one = this.open.get(key)
    if (!one) return
    this.open.delete(key)
    let from = one.at
    for (const [since, over] of one.waits.toSorted(([a], [b]) => a - b)) {
      this.put(one, [from, Math.min(since, to)])
      from = Math.max(from, over)
    }
    this.put(one, [from, to])
    const request = this.requests.get(key)
    if (request !== undefined) this.open.get(request)?.waits.push([one.at, to])
  }

  private take({ at: written, number, key, type, details }: TimedEvent): void {
    const at = written.getTime()
    const said = details === null ? aboutOf(type, key) : objectOf(details)
    const step = textOf(said.step)
    const tool = `tool ${textOf(said.requestKey)}`
    switch (type) {
      case 'step.started':
        if (said.kind === 'wait' || said.kind === 'rule') this.begin(`step ${step}`, { part: said.kind, at, step, name: null })
        break
      case 'rule.decided': {
        const one = this.open.get(`step ${step}`)
        if (one) one.name = textOf(said.rule)
        break
      }
      case 'step.finished':
        this.end(`step ${step}`, at)
        break
      case 'model.called':
        this.call(at, number, step, said)
        break
      case 'model.thought': {
        const call = this.calls.findLast((one) => one.step === step)
        if (call) call.thought = number
        break
      }
      case 'action.asked':
        this.begin(tool, { part: 'tool', at, step, name: textOf(objectOf(said.tool).id) })
        break
      case 'code.asked':
        this.begin(tool, { part: 'tool', at, step, name: '@code' })
        break
      case 'code.ended': {
        // it waited for a free box before it began
        const one = this.open.get(tool)
        const queued = numberOf(objectOf(said.times).waitedMs) ?? 0
        if (one && queued > 0) {
          this.put({ ...one, part: 'queue' }, [one.at, Math.min(one.at + queued, at)])
          one.waits.push([one.at, one.at + queued])
        }
        this.end(tool, at)
        break
      }
      case 'action.put_off': {
        // it goes out at that time, or earlier when somebody has changed the rule
        const until = Date.parse(textOf(said.until))
        this.mornings.set(tool, Number.isNaN(until) ? at : until)
        this.requests.set(`morning ${tool}`, tool)
        this.begin(`morning ${tool}`, { part: 'wait', at, step: this.open.get(tool)?.step ?? step, name: null })
        break
      }
      case 'action.done':
      case 'action.refused':
      case 'action.failed':
      case 'action.unknown':
        this.end(`morning ${tool}`, Math.min(at, this.mornings.get(tool) ?? at))
        this.end(tool, at)
        break
      case 'computer.acted':
        this.put({ part: 'tool', step, name: '@computer' }, [at - (numberOf(said.ms) ?? 0), at])
        break
      case 'workbench.did':
        // what a person does there is no work of the step
        if (!this.open.has(`person computer ${step}`)) this.put({ part: 'tool', step, name: '@workbench' }, [at - (numberOf(said.ms) ?? 0), at])
        break
      case 'approval.asked': {
        const key = `person approval ${textOf(said.approvalId)}`
        this.requests.set(key, tool)
        this.begin(key, { part: 'person', at, step: this.open.get(tool)?.step ?? textOf(said.requestKey), name: textOf(said.role) })
        break
      }
      case 'approval.decided':
        this.end(`person approval ${textOf(said.approvalId)}`, at)
        break
      case 'question.asked':
        this.begin(`person question ${textOf(said.questionId)}`, { part: 'person', at, step, name: textOf(said.role) })
        break
      case 'question.answered':
        this.end(`person question ${textOf(said.questionId)}`, at)
        break
      case 'computer.taken':
      case 'workbench.taken':
        this.begin(`person computer ${step}`, { part: 'person', at, step, name: `person:${textOf(said.person)}` })
        break
      case 'computer.given_back':
      case 'workbench.given_back':
        this.end(`person computer ${step}`, at)
        break
      case 'run.stopped':
        if (said.form === 'pause') this.begin(`stop ${textOf(said.stopId)}`, { part: 'wait', at, step: '', name: null })
        break
      case 'run.continued':
        this.end(`stop ${textOf(said.stopId)}`, at)
        break
    }
  }

  private call(at: number, number: number, step: string, said: Said): void {
    const measured = measuredOf(said)
    const [model, usage] = [said.model, said.usage].map(objectOf) as [Said, Said]
    // the clock of the machine can have been set in between. A call never ends after its event, and how long it took is always right
    const began = measured ? Date.parse(measured.beganAt) : at
    const from = measured ? (began >= this.run.createdAt.getTime() && began + measured.ms <= at + 1 ? began : at - measured.ms) : at
    const to = measured ? from + measured.ms : at
    const failure = textOf(said.failure) || null
    this.calls.push({
      runId: this.run.id, number, step, role: textOf(said.role), failure, isMeasured: measured !== null,
      model: said.model ? { connection: textOf(model.connection), model: textOf(model.model) } : null,
      fromMs: tenth(Math.max(0, from - this.zero)),
      ms: measured?.ms ?? null,
      firstWordMs: measured?.firstWordMs ?? null,
      wordsInSecond: measured?.writingMs ? tenth((measured.words / measured.writingMs) * 1000) : null,
      tokens: said.usage
        ? {
            input: (numberOf(usage.input) ?? 0) + (numberOf(usage.cacheRead) ?? 0) + (numberOf(usage.cacheWrite) ?? 0),
            cached: measured?.cached ?? null, output: numberOf(usage.output) ?? 0, thinking: measured?.thinking ?? null, estimated: usage.estimated === true,
          }
        : null,
      thinkingUsd: measured?.thinkingUsd ?? null,
      costUsd: textOf(said.costUsd) || null,
      stopped: measured?.stopped ?? null,
      tries: measured?.tries ?? [],
      passedOver: Array.isArray(said.passedOver) ? said.passedOver.map(objectOf).map((one) => ({ connection: textOf(one.connection), model: textOf(one.model), reason: textOf(one.reason) })) : [],
      thought: null,
    })
    if (!measured) return
    const before = this.failedAt.get(step)
    if (before !== undefined) this.put({ part: 'model', step, name: null }, [before, from])
    if (failure === null) this.failedAt.delete(step)
    else this.failedAt.set(step, to)
    this.put({ part: 'model', step, name: null }, [from, to])
    if (measured.firstWordMs !== null) this.firstWords.push({ runId: this.run.id, step: withoutPlaces(step), at: Math.min(to, from + (measured.sentMs ?? 0) + measured.firstWordMs) })
  }
}

/** Every moment belongs to the first part that was at work in it. */
function partsOf(spans: ReadonlyArray<{ part: Busy; span: Span }>, whole: number): Record<PartOfTime, number> {
  const parts = Object.fromEntries(PARTS_OF_TIME.map((part) => [part, 0])) as Record<PartOfTime, number>
  const changes = spans.flatMap(({ part, span: [from, to] }) => [{ at: from, part, by: 1 }, { at: to, part, by: -1 }]).sort((a, b) => a.at - b.at)
  const atWork = Object.fromEntries(PARTS_OF_TIME.map((part) => [part, 0])) as Record<PartOfTime, number>
  let since = 0
  for (const { at, part, by } of [...changes, { at: whole, part: 'rest' as const, by: 0 }]) {
    if (at > since) parts[PARTS_OF_TIME.find((one) => atWork[one] > 0) ?? 'rest'] += at - since
    since = Math.max(since, at)
    atWork[part] += by
  }
  for (const part of PARTS_OF_TIME) parts[part] = tenth(parts[part])
  return parts
}

/** Spans that touch each other are one. */
function joined(spans: readonly Span[]): Span[] {
  const all: Span[] = []
  for (const [from, to] of spans.toSorted(([a], [b]) => a - b)) {
    const last = all.at(-1)
    if (last && from <= last[1]) last[1] = Math.max(last[1], to)
    else all.push([from, to])
  }
  return all
}

function rowsOf(pieces: readonly Piece[], firstWords: readonly FirstWord[]): RowOfTime[] {
  const keyOf = (part: Busy, { runId, step, name = null }: Pick<Piece, 'runId' | 'step'> & { name?: string | null }): string => JSON.stringify([part, runId, step, name])
  const words = Map.groupBy(firstWords, (one) => keyOf('model', one))
  return [...Map.groupBy(pieces, (piece) => keyOf(piece.part, piece))].map(([key, [first, ...others]]): RowOfTime => {
    const { part, runId, step, name } = first!
    const spans = joined([first!, ...others].map(({ span }) => span)).map(([from, to]): Span => [tenth(from), tenth(to)])
    return { part, runId, step, name, spans, firstWords: (words.get(key) ?? []).map(({ at }) => tenth(at)).sort((a, b) => a - b), ms: tenth(spans.reduce((sum, [from, to]) => sum + to - from, 0)) }
  }).sort((a, b) => a.spans[0]![0] - b.spans[0]![0] || PARTS_OF_TIME.indexOf(a.part) - PARTS_OF_TIME.indexOf(b.part))
}

/** What `readTimesOfRun` has read, as everybody understands it. A record that is cut is told until its last event. */
export function timesOfRun({ runs, events, isCut, shownMs }: TimesOfRecord, now: Date): TimesOfRun {
  const [run] = runs
  if (!run) throw new Error('There is no run')
  const zero = run.createdAt.getTime()
  const end = Math.max(zero, (isCut ? (events.at(-1)?.at ?? run.createdAt) : (run.endedAt ?? now)).getTime())
  const eventsOf = Map.groupBy(events, ({ runId }) => runId)
  const readers = runs.map((one) => new RunReader(one, zero, Math.min(end, (one.endedAt ?? now).getTime())).read((eventsOf.get(one.id) ?? []).sort((a, b) => a.number - b.number)))
  const place = (at: number): number => Math.min(Math.max(at, zero), end) - zero
  const pieces = readers.flatMap((reader) => reader.pieces).flatMap((piece): Piece[] => {
    const span: Span = [place(piece.span[0]), place(piece.span[1])]
    return span[1] > span[0] ? [{ ...piece, span }] : []
  })
  const calls = readers.flatMap((reader) => reader.calls).sort((a, b) => a.fromMs - b.fromMs)
  const firstWords = readers.flatMap((reader) => reader.firstWords).map((one) => ({ ...one, at: place(one.at) }))
  const first = firstWords.reduce((least, { at }) => Math.min(least, at), Infinity)
  return {
    ms: end - zero,
    isOver: run.endedAt !== null,
    isCut,
    parts: partsOf(pieces, end - zero),
    firstWord: shownMs !== null ? { ms: tenth(shownMs), of: 'shown' } : first < Infinity ? { ms: tenth(first), of: 'model' } : null,
    models: { calls: calls.length, notMeasured: calls.filter(({ isMeasured }) => !isMeasured).length },
    rows: rowsOf(pieces, firstWords),
    calls,
  }
}

/** What of it goes to a page: a run can have thousands of calls, and a picture has no room for them. `more…`: how many are not here. */
export interface TimesInShort extends TimesOfRun {
  moreRows: number
  moreCalls: number
}

/** Spans with less between them than this share of the whole time look like one. */
const LEAST_GAP = 1 / 1000

/** Without what nobody can see: spans that nearly touch each other become one, of too many lines the longest stay, and of too many calls the first. The sums stay as they are. */
export function shortened(times: TimesOfRun, { rows: mostRows = 200, calls: mostCalls = 1000, spans: mostSpans = 5000 } = {}): TimesInShort {
  const longest = times.rows.length <= mostRows ? times.rows : [...times.rows].sort((a, b) => b.ms - a.ms).slice(0, mostRows).sort((a, b) => a.spans[0]![0] - b.spans[0]![0])
  const signsOf = ({ spans, firstWords }: RowOfTime): number => spans.length + firstWords.length
  let rows = longest
  for (let gap = times.ms * LEAST_GAP; rows.reduce((sum, row) => sum + signsOf(row), 0) > Math.max(mostSpans, 2 * rows.length); gap *= 2)
    rows = longest.map((row) => ({ ...row, spans: withoutGaps(row.spans, gap), firstWords: apart(row.firstWords, gap) }))
  return { ...times, rows, moreRows: times.rows.length - rows.length, calls: times.calls.slice(0, mostCalls), moreCalls: Math.max(0, times.calls.length - mostCalls) }
}

function withoutGaps(spans: readonly Span[], gap: number): Span[] {
  const all: Span[] = []
  for (const [from, to] of spans) {
    const last = all.at(-1)
    if (last && from - last[1] <= gap) last[1] = Math.max(last[1], to)
    else all.push([from, to])
  }
  return all
}
const apart = (moments: readonly number[], gap: number): number[] => {
  const all: number[] = []
  for (const at of moments) if (all.length === 0 || at - all.at(-1)! > gap) all.push(at)
  return all
}
