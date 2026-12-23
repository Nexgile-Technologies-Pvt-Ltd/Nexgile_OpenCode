/**
 * What an agent has to know before it proposes questions (SCP-6, `propose_question_sets`): what people were asked already
 * and what came of it, and what is still open and nobody was asked about. A question that somebody answered, that a
 * person settled, or that waits for somebody is refused here, whatever the agent makes of the list. It may ask again
 * what nobody knew: another role may know it.
 */
import type { OrgTx } from '@nexgile/db'
import { openPointKey, openQuestionKey, type OpenPointKind, type OpenPointState } from '@nexgile/platform-client'
import { projectTopics } from '../topics/project.ts'
import { readMerged, toSettle, type Merged } from './merge.ts'
import { answerWords } from './same.ts'

/**
 * `not_sent`: it stands in a set that a person has not sent yet. `waiting`: people are asked. `answered`: they say the
 * same. `differ`: they do not, or a person compares their words. `settled`: a person said that nothing more is to do.
 */
export const KNOWN_QUESTION_STATES = ['not_sent', 'waiting', 'answered', 'differ', 'nobody', 'settled'] as const
export type KnownQuestionState = (typeof KNOWN_QUESTION_STATES)[number]
export interface KnownQuestion {
  text: string
  state: KnownQuestionState
  /** The set it stands in, the newest one. */
  set: string
  /** What was said, each different answer once. */
  answers: string[]
  /** The open point it is about, or that its answers became. */
  point: number | null
}
export interface KnownPoint {
  number: number
  kind: OpenPointKind
  title: string
  state: OpenPointState
  decision: string | null
}
export interface KnownTopicGap {
  topic: string
  question: string
}
export interface KnownQuestions {
  questions: KnownQuestion[]
  points: KnownPoint[]
  topics: KnownTopicGap[]
}

const ANSWERS = 3
const QUESTIONS_READ = 200
const POINTS_READ = 1_000

export function knownFrom(m: Pick<Merged, 'rows' | 'given' | 'verdict' | 'outcome' | 'answersKey'>): KnownQuestion {
  const first = m.rows[0]!
  const answers = new Map(m.given.map((r) => [r.valueKey!, answerWords(first, r)]))
  const state = m.outcome && !toSettle(m) && m.outcome.kind === 'settled' ? 'settled' : m.verdict === 'same' ? 'answered' : m.verdict === 'compare' ? 'differ' : m.verdict
  return {
    text: first.text,
    state,
    set: first.setTitle,
    answers: [...answers.values(), ...(state === 'settled' && m.outcome?.note ? [m.outcome.note] : [])].slice(0, ANSWERS),
    point: m.outcome?.openPoint ?? m.rows.find((r) => r.openPoint !== null)?.openPoint ?? null,
  }
}

export async function knownQuestions(tx: OrgTx, projectId: string, now: Date, withTopics: boolean): Promise<KnownQuestions> {
  const { items } = await readMerged(tx, projectId, {}, now, QUESTIONS_READ)
  const unsent = await tx.named('specs.question_sets.unsent')<{ text: string; set: string; point: number | null }>`
    select q.body as text, s.title as set, o.number as point from question_sets s join question_set_questions q on q.org_id = s.org_id and q.set_id = s.id
      left join open_points o on o.org_id = q.org_id and o.id = q.open_point_id
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.sent_at is null order by s.updated_at desc, s.id, q.position limit ${QUESTIONS_READ}`
  const points = await tx.named('specs.question_sets.known_points')<KnownPoint>`
    select number, kind, title, state, decision from open_points where org_id = ${tx.orgId} and project_id = ${projectId} order by number desc limit ${POINTS_READ}`
  const topics = withTopics ? (await projectTopics(tx, projectId, true)).items : []
  return {
    questions: [...items.map(knownFrom), ...unsent.map((q): KnownQuestion => ({ ...q, state: 'not_sent', answers: [] }))],
    points: [...points],
    topics: topics.filter((t) => t.state === 'missing' && t.point === null).map((t) => ({ topic: t.name, question: t.question })),
  }
}

/** What is open and nobody was asked about yet. A point that waits for a person to accept it can be asked about too. */
export function gapsOfProject(known: KnownQuestions): { points: KnownPoint[]; topics: KnownTopicGap[] } {
  const asked = new Set(known.questions.filter((q) => q.state !== 'nobody').map((q) => q.point))
  const words = new Set(known.questions.map((q) => openQuestionKey(q.text)))
  return {
    points: known.points.filter((p) => (p.state === 'open' || p.state === 'proposed') && !asked.has(p.number)),
    topics: known.topics.filter((t) => !words.has(openQuestionKey(t.question))),
  }
}

/** Why a question is not proposed. */
export const QUESTION_KNOWN_WHYS = ['not_sent', 'waiting', 'answered', 'differ', 'settled'] as const
export type QuestionKnownWhy = (typeof QUESTION_KNOWN_WHYS)[number]
export interface LeftOutQuestion {
  /** Of the call, from 1. */
  set: number
  question: number
  why: QuestionKnownWhy
  /** What there is already, in words. */
  says: string
}

interface AskedByAgent {
  text: string
  openPoint?: number | undefined
}

/** The questions of a call that somebody answered, settled or is asked already. */
export function leftOutOf(sets: ReadonlyArray<{ questions: readonly AskedByAgent[] }>, known: Pick<KnownQuestions, 'questions' | 'points'>): LeftOutQuestion[] {
  const settled = known.points.filter((p) => p.state !== 'open' && p.state !== 'proposed')
  const find = (q: AskedByAgent): Pick<LeftOutQuestion, 'why' | 'says'> | null => {
    const words = openQuestionKey(q.text)
    const point = settled.find((p) => p.number === q.openPoint) ?? settled.find((p) => openQuestionKey(p.title) === words)
    if (point) return { why: 'settled', says: `${openPointKey(point.number)} is ${point.state}${point.decision ? `: ${point.decision}` : ''}` }
    const asked = known.questions.find((k) => k.state !== 'nobody' && (openQuestionKey(k.text) === words || (q.openPoint !== undefined && k.point === q.openPoint)))
    return asked ? { why: asked.state as QuestionKnownWhy, says: `"${asked.text}" in "${asked.set}"${asked.answers.length > 0 ? `: ${asked.answers.join(' / ')}` : ''}` } : null
  }
  return sets.flatMap((s, i) => s.questions.flatMap((q, n) => (((found) => (found ? [{ set: i + 1, question: n + 1, ...found }] : []))(find(q)))))
}
