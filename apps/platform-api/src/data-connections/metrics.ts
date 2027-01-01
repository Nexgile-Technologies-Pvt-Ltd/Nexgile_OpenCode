/**
 * PRV-4 (#2479): what whoever runs the platform sees of the questions to the databases of customers and to the company map (docs/cloud/observability.md, docs/runbooks/company-map.md).
 *
 * A label is a kind or a code out of a list: the kind of database, a state, a reason. Never a person, an organisation, the name of a source or of an entry, a question or a value. Which source it
 * is stands in the record of questions, where the rights of the product hold.
 */
import { closedNow } from '@nexgile/data-across/join'
import { DATA_ACROSS_REASONS, type DataSystem } from '@nexgile/platform-client'
import type { AcrossRow } from '../company-map/across/asked.ts'
import type { Counter, Gauge, Histogram, MetricsRegistry } from '../observability/metrics.ts'
import type { QuestionRow } from './store.ts'
import type { NoTurn } from './turns.ts'

/** Of one holder of connections: how many are open, and how many questions wait for one. */
type OpenNow = ReadonlyMap<DataSystem, { open: number; waiting: number }>

export interface DataMetrics {
  /** Questions to one source that have ended, those of a question over several sources too. */
  questions: Counter
  questionSeconds: Histogram
  readBytes: Counter
  across: Counter
  acrossSeconds: Histogram
  togetherSeconds: Histogram
  /** Sampled by the worker each minute (health.ts). */
  sources: Gauge
  clockLate: Gauge
  drafts: Gauge
  draftLate: Gauge
  clockRuns: Counter
  draftsEnded: Counter
  /** ACR-9: who stood in line at a source, by whether somebody waited for the question, and what became of it. */
  turns: Counter
  /** Of those that got their turn. */
  turnSeconds: Histogram
  workSeconds: Counter
  /** Sampled too. */
  slowSources: Gauge
  /** The open connections of this process are read there when somebody asks for its numbers. */
  reads(now: () => OpenNow): void
}

/** A warehouse that wakes up first needs a minute, and the longest limit of a connection is ten. */
const SECONDS = [0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 20, 30, 60, 120, 300, 600] as const
/** The closed process may work for 20 seconds. */
const TOGETHER_SECONDS = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20] as const

export type TurnMetrics = Pick<DataMetrics, 'turns' | 'turnSeconds' | 'workSeconds'>
/** `late`: no turn in time. `hour`: the work of the hour is used up. `gone`: the connection, or the right to it, went away while it waited. */
export type TurnOutcome = 'taken' | 'stopped' | NoTurn['why']
const TURN_OUTCOMES: readonly TurnOutcome[] = ['taken', 'late', 'away', 'hour', 'people_only', 'gone', 'stopped']
const KINDS = ['person', 'program'] as const

const made = new WeakMap<MetricsRegistry, DataMetrics>()

export function createDataMetrics(registry: MetricsRegistry): DataMetrics {
  const before = made.get(registry)
  if (before) return before
  const sessions: Array<() => OpenNow> = []
  const ofSessions = (what: 'open' | 'waiting') => () => {
    const sums = new Map<DataSystem, number>()
    for (const read of sessions) for (const [system, now] of read()) sums.set(system, (sums.get(system) ?? 0) + now[what])
    return [...sums].map(([system, value]) => ({ labels: { system }, value }))
  }
  registry.gauge('data_connections_open', 'Connections to databases of customers that this instance holds open now, by the kind of database (PRV-4).', ['system']).collectEach(ofSessions('open'))
  registry.gauge('data_connections_waiting', 'Questions that wait now because all connections to their source are in use in this instance, by the kind of database (PRV-4).', ['system']).collectEach(ofSessions('waiting'))
  const metrics: DataMetrics = {
    questions: registry.counter('data_questions_total', 'Questions to databases of customers that have ended, by the kind of database, state (ok, refused, over_limit, failed, stopped) and reason (none when there is an answer) (PRV-4).', ['system', 'state', 'reason']),
    questionSeconds: registry.histogram('data_question_seconds', 'Seconds that one question took in a database of a customer, by the kind of database; only questions that were asked there (PRV-4).', ['system'], SECONDS),
    readBytes: registry.counter('data_question_read_bytes_total', 'Bytes that questions read in databases of customers, by the kind of database, as far as it tells (PRV-4).', ['system']),
    across: registry.counter('data_across_questions_total', 'Questions in the names of the company map that have ended, over one source or several, by state and reason (none when there is an answer) (PRV-4).', ['state', 'reason']),
    acrossSeconds: registry.histogram('data_across_question_seconds', 'Seconds from the beginning to the end of a question in the names of the company map, with the time of its sources (PRV-4).', [], SECONDS),
    togetherSeconds: registry.histogram('data_across_together_seconds', 'Seconds that the closed process worked to put the rows of several sources together, for one question (PRV-4).', [], TOGETHER_SECONDS),
    sources: registry.gauge('data_sources', 'Databases that organisations have connected, by kind and by how the last check found them (ready, away, refused, choose, confirm, checking, paused), sampled every minute by the worker (PRV-4).', ['system', 'state']),
    clockLate: registry.gauge('data_clock_late_seconds', 'How long the longest waiting answer that is asked by the clock is overdue, 0 when none is; one that waits for a database that is away is not overdue; sampled every minute by the worker (PRV-4).'),
    clockRuns: registry.counter('data_clock_answers_total', 'Answers asked by the clock, by what came of a try: sent, waiting (the database is away and it is tried again), left_out or failed (PRV-4).', ['state']),
    drafts: registry.gauge('company_map_drafts', 'Drafts of the company map that are not over, by state: waiting (an agent works on them, or will) or asking (they wait for a person), sampled every minute by the worker (PRV-4).', ['state']),
    draftLate: registry.gauge('company_map_draft_late_seconds', 'How long the longest waiting draft of the company map is overdue, 0 when none is, sampled every minute by the worker (PRV-4).'),
    draftsEnded: registry.counter('company_map_drafts_ended_total', 'Drafts of the company map that have ended, by state: done, failed or stopped (PRV-4).', ['state']),
    turns: registry.counter('data_turns_total', 'Questions that stood in line at a database of a customer, over all instances, by who waited for them (person, program) and outcome: taken, late (no turn in time), away, hour (the work of the hour is used up), people_only, gone or stopped (ACR-9).', ['kind', 'outcome']),
    turnSeconds: registry.histogram('data_turn_wait_seconds', 'Seconds that a question waited until it was its turn at a database of a customer, by who waited for it (ACR-9).', ['kind'], [0.05, 0.25, 1, 3, 10, 30, 60, 120]),
    workSeconds: registry.counter('data_source_work_seconds_total', 'Seconds that databases of customers worked on our questions, added up, by who waited for them (ACR-9).', ['kind']),
    slowSources: registry.gauge('data_sources_slow', 'Databases that get fewer questions at once from us because they answer much slower than they usually do, by kind, sampled every minute by the worker (ACR-9).', ['system']),
    reads: (of) => void sessions.push(of),
  }
  registry.gauge('data_together_processes', 'Closed processes of this instance that put rows of several sources together now (PRV-4).').collect(() => closedNow().atWork)
  registry.gauge('data_together_waiting', 'Questions that wait now until a closed process of this instance is free (PRV-4).').collect(() => closedNow().waiting)
  for (const state of ['sent', 'waiting', 'left_out', 'failed']) metrics.clockRuns.inc({ state }, 0)
  for (const state of ['done', 'failed', 'stopped']) metrics.draftsEnded.inc({ state }, 0)
  for (const kind of KINDS) {
    for (const outcome of TURN_OUTCOMES) metrics.turns.inc({ kind, outcome }, 0)
    metrics.workSeconds.inc({ kind }, 0)
  }
  // a series that begins with 1 has no increase, so an alarm would not see the first one
  metrics.across.inc({ state: 'ok', reason: 'none' }, 0)
  for (const reason of ['no_room', 'lost', 'failed'] satisfies Array<(typeof DATA_ACROSS_REASONS)[number]>) metrics.across.inc({ state: reason === 'lost' ? 'stopped' : 'failed', reason }, 0)
  made.set(registry, metrics)
  return metrics
}

/** One question to one source is over. */
export function countAsked({ questions, questionSeconds, readBytes }: DataMetrics, system: DataSystem | null, question: Pick<QuestionRow, 'state' | 'reason' | 'ms' | 'readBytes'>): void {
  const of = system ?? 'gone'
  questions.inc({ system: of, state: question.state, reason: question.reason ?? 'none' })
  // one that was not asked took no time there
  if (question.ms !== null && question.state !== 'refused' && question.state !== 'over_limit') questionSeconds.observe({ system: of }, question.ms / 1000)
  if (question.readBytes !== null) readBytes.inc({ system: of }, question.readBytes)
}

/** One question in the names of the map is over. */
export function countAcross({ across, acrossSeconds, togetherSeconds }: DataMetrics, { state, reason, ms, together }: Pick<AcrossRow, 'state' | 'reason' | 'ms' | 'together'>): void {
  across.inc({ state, reason: reason ?? 'none' })
  if (ms !== null) acrossSeconds.observe(undefined, ms / 1000)
  if (together !== null) togetherSeconds.observe(undefined, together.ms / 1000)
}

export const kindOf = ({ isProgram }: { isProgram: boolean }): (typeof KINDS)[number] => (isProgram ? 'program' : 'person')

/** One question does not stand in line any more. */
export function countTurn({ turns, turnSeconds }: TurnMetrics, of: { isProgram: boolean }, outcome: TurnOutcome, waitedMs: number): void {
  const kind = kindOf(of)
  turns.inc({ kind, outcome })
  if (outcome === 'taken') turnSeconds.observe({ kind }, waitedMs / 1_000)
}
