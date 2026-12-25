/** What people have said about two approved sources that disagree (KDL-5). Nobody is asked again as long as both stay the same. */
import type { Clock, Json, RunScope } from '../contracts/index.ts'
import { listSourceAnswers, markDecided, passOn, putSourceAnswer, type Store } from '../store/index.ts'
import { passedOnBy } from '../observations/passed-on.ts'
import type { SourceAnswer } from './compare.ts'

/** Whose field it is: two agents can have a field of the same name for something else. */
export interface AnswerPlace {
  package: string
  agent: string
}

/** One of the two, as the person has seen it. */
export interface SaidOfSource {
  title: string
  address: string | null
  owner: string
  quote: string
  /** What it says for the field, and for which cases it holds: a draft of a rule is made of it. */
  value?: Json
  holdsFor?: Record<string, string[]>
}

export interface KeptAnswer extends SourceAnswer {
  person: string
  note: string | null
  /** In the order of `between`. */
  said: [SaidOfSource, SaidOfSource]
  runId: string
}

export interface SourceAnswers {
  /** Those about two of these sources, in these versions. */
  about(areaId: string, place: AnswerPlace, sources: ReadonlyArray<{ key: string; version: string }>): Promise<SourceAnswer[]>
  /** Takes the place of what was said about the same two before. The same once more changes nothing. */
  keep(areaId: string, place: AnswerPlace, answer: KeptAnswer): Promise<void>
  /** The answer of a step was held to what the pages of these reads say. An action that rests on other reads of documents waits for a person. */
  decided(scope: RunScope, step: string, observationIds: readonly string[]): Promise<void>
  /**
   * The model of this step has heard of decisions that rest on some of these reads, and has said something else itself. Gives the numbers that
   * its answer rests on beside them: with these, an action waits for a person.
   */
  passedOn(scope: RunScope, step: string, observationIds: readonly string[]): Promise<string[]>
}

export class StoredSourceAnswers implements SourceAnswers {
  constructor(private readonly deps: { store: Store; clock: Pick<Clock, 'now'> }) {}

  async about(areaId: string, place: AnswerPlace, sources: ReadonlyArray<{ key: string; version: string }>): Promise<SourceAnswer[]> {
    if (sources.length < 2) return []
    const rows = await this.deps.store.inArea(areaId, (tx) => listSourceAnswers(tx, { ...place, sources: sources.map(({ key }) => key) }), 'pages.answers')
    const isNow = ({ key, version }: { key: string; version: string }) => sources.some((one) => one.key === key && one.version === version)
    return rows.filter(({ between }) => between.every(isNow)).map(({ field, between, right }) => ({ field, between, right }))
  }

  async keep(areaId: string, place: AnswerPlace, answer: KeptAnswer): Promise<void> {
    await this.deps.store.inArea(areaId, (tx) => putSourceAnswer(tx, { ...place, ...inOrder(answer), at: this.deps.clock.now() }), 'pages.answer')
  }

  async decided({ areaId, runId }: RunScope, step: string, observationIds: readonly string[]): Promise<void> {
    await this.deps.store.inArea(areaId, (tx) => markDecided(tx, runId, observationIds, step), 'pages.decided')
  }

  async passedOn({ areaId, runId }: RunScope, step: string, observationIds: readonly string[]): Promise<string[]> {
    return this.deps.store.inArea(areaId, (tx) => passOn(tx, runId, observationIds, passedOnBy(step)), 'pages.passed_on')
  }
}

/** The same two are one row, whichever stood first. */
function inOrder(answer: KeptAnswer): KeptAnswer {
  const { between: [a, b], said: [ofA, ofB] } = answer
  return a.key <= b.key ? answer : { ...answer, between: [b, a], said: [ofB, ofA] }
}
