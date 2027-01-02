/**
 * The numbers for the customer's own system (CNS-5). What happened is counted from the events of the record, once each, and kept in the
 * database; how things stand is read when it is sent, once a minute. Of several programs one sends, so the numbers are of all together.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { addEventCounts, countUnsent, listAreas, listEventCounts, listRunEventsBefore, readAreaStanding, type AreaStanding, type EventCount, type Store } from '../store/index.ts'
import { Away, type Follower, type FollowerOptions, type Receiver } from './follow.ts'
import { AI, ERROR_TYPE, isInSeconds, LABELS, NUMBERS, OUR } from './names.ts'
import { attributesOf, nanos, postOtlp, resourceOf, SCOPE, type Attributes, type Service, type Span } from './otlp.ts'
import { byRun, StoredPast } from './past.ts'
import { NotSent, type Post, type Target } from './post.ts'
import { spanOf } from './spans.ts'

/** The ends of the ranges of a duration, in seconds: from a rule that needs a moment to an approval that takes days. */
export const RANGES = [0.01, 0.05, 0.1, 0.5, 1, 2.5, 5, 10, 30, 60, 300, 900, 3600, 14_400, 86_400, 604_800] as const
/** Those that the standard names for how long a model is silent, so that the numbers of several programs can be added. */
const OF_FIRST_PIECE = [0.01, 0.02, 0.04, 0.08, 0.16, 0.32, 0.64, 1.28, 2.56, 5.12, 10.24, 20.48, 40.96, 81.92] as const
export const rangesOf = (name: string): readonly number[] => (name === NUMBERS.modelFirstPiece || name === NUMBERS.modelFirstWord ? OF_FIRST_PIECE : RANGES)

/** Counts what a span says. */
export function countsOf(span: Span, count: (name: string, labels: Attributes, value: number, isDuration?: boolean) => void): void {
  const { attributes: has, name } = span
  const pick = (...names: string[]): Attributes => Object.fromEntries(names.map((one) => [one, has[one]]))
  const seconds = (span.end.getTime() - span.start.getTime()) / 1000
  const ofWork = pick(OUR.package, OUR.workflow)
  if (name.startsWith('run ')) {
    count(NUMBERS.runsFinished, { ...ofWork, ...pick(OUR.result) }, 1)
    count(NUMBERS.runDuration, ofWork, seconds, true)
  } else if (name.startsWith('step ')) {
    count(NUMBERS.stepsFinished, { ...ofWork, ...pick(OUR.stepKind, OUR.result) }, 1)
  } else if (AI.tool in has) {
    const ofTool = pick(OUR.package, AI.tool, OUR.toolKind)
    count(NUMBERS.toolCalls, { ...ofTool, ...pick(OUR.result) }, 1)
    if (has[OUR.result] === 'refused') count(NUMBERS.refusals, { ...ofTool, [LABELS.code]: has[ERROR_TYPE] }, 1)
    else count(NUMBERS.toolDuration, ofTool, Math.max(0, seconds - Number(has[OUR.waited] ?? 0)), true)
  } else if (OUR.codeLanguage in has) {
    const ofCode = pick(OUR.package, OUR.codeLanguage)
    count(NUMBERS.codeCalls, { ...ofCode, ...pick(OUR.result, ERROR_TYPE) }, 1)
    // a program that was refused has no times
    if (has[OUR.codeTook] !== null) {
      count(NUMBERS.codeDuration, ofCode, Number(has[OUR.codeTook]), true)
      count(NUMBERS.codeStart, ofCode, Number(has[OUR.codeWaited]) + Number(has[OUR.codeStarted]), true)
    }
  } else if (OUR.acrossSources in has) {
    const ofQuestion = pick(OUR.package)
    count(NUMBERS.acrossQuestions, { ...ofQuestion, ...pick(OUR.result) }, 1)
    if (has[OUR.result] === 'done') count(NUMBERS.acrossDuration, ofQuestion, seconds, true)
    else count(NUMBERS.acrossRefusals, { ...ofQuestion, [LABELS.code]: has[ERROR_TYPE] }, 1)
  } else if (AI.requestModel in has) {
    const ofModel = pick(OUR.package, AI.provider, AI.requestModel)
    count(NUMBERS.modelCalls, { ...ofModel, ...pick(ERROR_TYPE) }, 1)
    count(NUMBERS.modelDuration, ofModel, seconds, true)
    for (const [type, tokens] of [['input', has[AI.inputTokens]], ['output', has[AI.outputTokens]]] as const) if (tokens) count(NUMBERS.modelTokens, { ...ofModel, [LABELS.tokenType]: type }, Number(tokens))
    if (has[AI.thinkingTokens]) count(NUMBERS.modelThinking, ofModel, Number(has[AI.thinkingTokens]))
    const [firstWord, firstPiece] = [has[OUR.firstWord], has[AI.firstPiece]]
    if (typeof firstWord === 'number') count(NUMBERS.modelFirstWord, ofModel, firstWord, true)
    if (typeof firstPiece === 'number') count(NUMBERS.modelFirstPiece, { ...ofModel, ...pick(AI.operation) }, firstPiece, true)
    if (has[OUR.costUsd]) count(NUMBERS.modelCost, { ...ofModel, ...pick(OUR.workflow) }, Number(has[OUR.costUsd]))
  } else if (name === 'approval') {
    count(NUMBERS.approvals, pick(OUR.package, OUR.result), 1)
    count(NUMBERS.approvalDuration, pick(OUR.package), seconds, true)
  }
}

/** Counts each event once. Nothing goes out here, so nothing has to wait. */
export function eventCounter(store: Store): Receiver {
  return {
    name: 'metrics',
    async send(areaId, events, had) {
      const counts = new Map<string, EventCount>()
      const count = (name: string, attributes: Attributes, value: number, isDuration = false) => {
        const labels = Object.fromEntries(Object.entries(attributes).flatMap(([key, given]) => (given === null || given === undefined ? [] : [[key, String(given)]])))
        const key = JSON.stringify([name, labels])
        const ranges = rangesOf(name)
        const known = counts.get(key) ?? { name, labels, value: 0, times: 0, buckets: isDuration ? Array.from({ length: ranges.length + 1 }, () => 0) : null }
        known.value += value
        known.times++
        if (known.buckets) {
          const range = ranges.findIndex((end) => value <= end)
          known.buckets[range === -1 ? ranges.length : range]!++
        }
        counts.set(key, known)
      }
      for (const { run, events: ofRun } of byRun(events)) {
        // What people try out is no work
        if (run.isTest) continue
        const past = new StoredPast(ofRun, (number) => store.inArea(areaId, (tx) => listRunEventsBefore(tx, run.runId, number), 'telemetry.metrics'))
        for (const event of ofRun) {
          const span = await spanOf(run, event, { areaId, salt: new Uint8Array(32), past, content: null })
          if (span) countsOf(span, count)
        }
      }
      await had(events, (tx) => addEventCounts(tx, [...counts.values()]))
    },
  }
}

export interface MetricsSenderOptions extends Pick<FollowerOptions, 'store' | 'clock' | 'onAway' | 'onBack' | 'onWorks' | 'onError'> {
  target: Target
  version: string
  /** The one that counts: the program that has it sends. */
  counter: Pick<Follower, 'isTaken'>
  /** Since when is counted. */
  since: Date
  everyMs?: number
  send?: Post
}

const EVERY_MS = 60_000
/** Another program sends. When it ends, this one goes on, so it looks often. */
const LOOK_MS = 1000

/** Sends all numbers once a minute. When a receiver does not take them, those of the next minute say it all again, so none wait. */
export class MetricsSender {
  private readonly over = new AbortController()
  private readonly away: Away
  private working: Promise<void> = Promise.resolve()

  constructor(private readonly options: MetricsSenderOptions) {
    this.away = new Away(options)
  }

  start(): void {
    this.working = this.run()
  }

  async stop(): Promise<void> {
    this.over.abort()
    await this.working
  }

  async sendOnce(): Promise<void> {
    const { store, clock, target, version, since, send = fetch } = this.options
    const now = clock.now()
    const [areas, unsent] = await store.asAdministrator(async (tx) => [await listAreas(tx), await countUnsent(tx)] as const, 'telemetry.areas')
    const numbers = new Numbers(since, now)
    for (const { id, closedAt } of areas) {
      const [counts, standing] = await store.inArea(id, async (tx) => [await listEventCounts(tx), await readAreaStanding(tx, now)] as const, 'telemetry.numbers')
      for (const count of counts) numbers.count(id, count)
      if (closedAt === null) numbers.standing(id, standing)
    }
    for (const { receiver, events, oldestAt } of unsent) {
      numbers.now(NUMBERS.unsent, { [LABELS.receiver]: receiver }, events)
      numbers.now(NUMBERS.unsentAge, { [LABELS.receiver]: receiver }, oldestAt ? Math.max(0, (now.getTime() - oldestAt.getTime()) / 1000) : 0)
    }
    // One name for all programs: whoever sends, it is the same number that goes on
    const service: Service = { version, instance: 'all' }
    try {
      await postOtlp(send, target, 'metrics', { resourceMetrics: [{ resource: resourceOf(service), scopeMetrics: [{ scope: SCOPE, metrics: numbers.all() }] }] }, this.over.signal)
    } catch (err) {
      if (err instanceof NotSent) this.away.isAway('metrics', err.code, [])
      throw err
    }
    this.away.isBack('metrics')
  }

  private async run(): Promise<void> {
    const { clock, counter, onError, everyMs = EVERY_MS } = this.options
    const { signal } = this.over
    while (!signal.aborted) {
      const wait = counter.isTaken ? everyMs : LOOK_MS
      try {
        if (counter.isTaken) await this.sendOnce()
      } catch (err) {
        if (signal.aborted) return
        if (!(err instanceof NotSent)) onError(err)
      }
      await pause(clock, wait, signal).catch(() => {})
    }
  }
}

/** Collects the numbers by their names, as the protocol wants them. */
class Numbers {
  private readonly metrics = new Map<string, { name: string; unit?: string; sum?: object; histogram?: object; gauge?: object; points: object[] }>()

  constructor(
    private readonly since: Date,
    private readonly at: Date,
  ) {}

  count(areaId: string, { name, labels, value, times, buckets }: EventCount): void {
    const point = { attributes: attributesOf({ [OUR.area]: areaId, ...labels }), startTimeUnixNano: nanos(this.since), timeUnixNano: nanos(this.at) }
    if (buckets) this.add(name, 'histogram', { ...point, count: String(times), sum: value, bucketCounts: buckets.map(String), explicitBounds: rangesOf(name) })
    else this.add(name, 'sum', { ...point, asDouble: value })
  }

  now(name: string, labels: Attributes, value: number): void {
    this.add(name, 'gauge', { attributes: attributesOf(labels), timeUnixNano: nanos(this.at), asDouble: value })
  }

  standing(areaId: string, { runs, approvals, questions, unknownActions, troubles, scheduleLate, sinceWatch }: AreaStanding): void {
    const area = { [OUR.area]: areaId }
    for (const state of ['queued', 'running', 'waiting']) this.now(NUMBERS.runsOpen, { ...area, [LABELS.state]: state }, runs[state] ?? 0)
    // A clock that was set back makes no age below nothing
    const age = (seconds: number | null) => Math.max(0, seconds ?? 0)
    this.now(NUMBERS.approvalsWaiting, area, approvals.waiting)
    this.now(NUMBERS.approvalsAge, area, age(approvals.oldest))
    this.now(NUMBERS.questionsWaiting, area, questions.waiting)
    this.now(NUMBERS.questionsAge, area, age(questions.oldest))
    this.now(NUMBERS.unknownOpen, area, unknownActions.open)
    this.now(NUMBERS.unknownAge, area, age(unknownActions.oldest))
    this.now(NUMBERS.scheduleLate, area, age(scheduleLate))
    // An area without a system to watch has no such number
    if (sinceWatch !== null) this.now(NUMBERS.watchAge, area, age(sinceWatch))
    for (const [code, open] of Object.entries(troubles)) this.now(NUMBERS.troubles, { ...area, [LABELS.code]: code }, open)
  }

  all(): object[] {
    return [...this.metrics.values()].map(({ points, sum, histogram, gauge, ...metric }) => ({
      ...metric,
      ...(sum ? { sum: { ...sum, dataPoints: points } } : {}),
      ...(histogram ? { histogram: { ...histogram, dataPoints: points } } : {}),
      ...(gauge ? { gauge: { ...gauge, dataPoints: points } } : {}),
    }))
  }

  private add(name: string, kind: 'sum' | 'histogram' | 'gauge', point: object): void {
    const CUMULATIVE = 2
    const known = this.metrics.get(name) ?? { name, ...(isInSeconds(name) ? { unit: 's' } : {}), [kind]: kind === 'gauge' ? {} : { aggregationTemporality: CUMULATIVE, ...(kind === 'sum' ? { isMonotonic: true } : {}) }, points: [] }
    known.points.push(point)
    this.metrics.set(name, known)
  }
}
