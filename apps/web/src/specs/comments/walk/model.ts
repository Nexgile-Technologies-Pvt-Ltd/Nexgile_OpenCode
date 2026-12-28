/**
 * RVW-5: going through the findings of a document one question at a time, without React: which finding comes next, what the numbers above the
 * card say, the answers that a card offers, and the sentence that says why the agent wrote none.
 */
import { AGENT_JOB_ERRORS, REVIEW_WALK_LIMITS, type FindingKind, type ReviewWalk, type ReviewWalkQuestion, type ReviewWalkStep, type SpecCommentThread } from '@nexgile/platform-client'
import { agentProblem, type AgentProblem } from '../../agent/model'
import { changeOn, type OfferedChange } from '../offers'

export const WALK_PARAM = 'walk'

/** Whether an address leads into the questions, and `search` with that said or not. */
export const isWalkAddress = (search: string): boolean => new URLSearchParams(search).get(WALK_PARAM) === '1'
export function searchWithWalk(search: string, isOpen: boolean): string {
  const params = new URLSearchParams(search)
  if (isOpen) params.set(WALK_PARAM, '1')
  else params.delete(WALK_PARAM)
  const text = params.toString()
  return text === '' ? '' : `?${text}`
}

/** Whether the person can answer it: nobody did, or they are the one who was asked. */
export const waitsFor = (step: ReviewWalkStep, userId: string): boolean => step.state === 'open' || (step.state === 'asked' && step.asked?.id === userId)

/** The finding to go on with after `at`: the next one that waits, else the first one before it; without `at` the first one. */
export function nextStep(steps: readonly ReviewWalkStep[], at: string | null, userId: string): string | null {
  const here = steps.findIndex((step) => step.threadId === at)
  const waiting = [...steps.slice(here + 1), ...steps.slice(0, Math.max(here, 0))].find((step) => waitsFor(step, userId))
  return waiting?.threadId ?? null
}

/** So many cards ahead, the questions have to be there. */
export const CARDS_AHEAD = 10

/** Whether the agent has to be asked for more questions: one job writes them for a part of the findings, and the walk comes near its end. */
export function needsMore(walk: ReviewWalk, at: string | null, userId: string): boolean {
  if (walk.writing.left === 0 || walk.writing.state !== 'done') return false
  const here = Math.max(0, walk.steps.findIndex((step) => step.threadId === at))
  return walk.steps.slice(here).filter((step) => waitsFor(step, userId)).slice(0, CARDS_AHEAD).some((step) => step.question === null)
}

export interface WalkCounts {
  /** Answered or settled otherwise, by whomever, and those that an answer settles too. */
  settled: number
  skipped: number
  /** Those that wait for somebody else. */
  asked: number
  /** Those that wait for the person. */
  left: number
}

export function countSteps(steps: readonly ReviewWalkStep[], userId: string): WalkCounts {
  const counts: WalkCounts = { settled: 0, skipped: 0, asked: 0, left: 0 }
  for (const step of steps) counts[waitsFor(step, userId) ? 'left' : step.state === 'skipped' ? 'skipped' : step.state === 'asked' ? 'asked' : 'settled']++
  return counts
}

/** How many questions there are for the person: what waits in the walk, what they skipped, and the findings that came since. */
export function leftToAsk(walk: ReviewWalk | null, userId: string): number {
  if (!walk) return 0
  const { left, skipped } = countSteps(walk.steps, userId)
  return left + skipped + walk.others
}

/** Whether somebody answered one already and others wait, so that the button says **Go on**. */
export const isUnderWay = (walk: ReviewWalk | null): boolean => {
  const states = (walk?.steps ?? []).map((step) => step.state)
  return states.some((state) => state !== 'open') && states.some((state) => state === 'open' || state === 'asked' || state === 'skipped')
}

// ── the answers of a card ───────────────────────────────────────────────────

/** An answer to choose from: one of the agent's, or the change that the finding itself offers. */
export interface WalkChoice {
  title: string
  pro: string
  con: string
  change: OfferedChange
  /** The other findings that it settles. */
  settles: readonly string[]
  isRecommended: boolean
  /** How it is taken: the place in `question.answers`, or an offered change. */
  take: { madeAt: string; n: number } | 'offer'
}

const wordsAt = (thread: SpecCommentThread, question: ReviewWalkQuestion, side: 'here' | 'there'): string =>
  side === 'here' ? (question.anchor?.type === 'range' ? question.anchor.quote.exact : '') : (thread.other?.readable && thread.other.quote) || ''

export function choicesOf(thread: SpecCommentThread, question: ReviewWalkQuestion | null): WalkChoice[] {
  if (question)
    return question.answers.map((answer, n) => ({
      title: answer.title,
      pro: answer.pro,
      con: answer.con,
      change: {
        side: answer.side,
        offer: { change: answer.change, text: answer.text, label: answer.title.slice(0, 60) },
        before: wordsAt(thread, question, answer.side),
        place: answer.side === 'there' && thread.other?.readable ? thread.other : null,
      },
      settles: answer.settles,
      isRecommended: question.recommended === n,
      take: { madeAt: question.madeAt, n },
    }))
  return (['here', 'there'] as const).flatMap((side): WalkChoice[] => {
    const change = changeOn(thread, side)
    return change ? [{ title: change.offer.label, pro: '', con: '', change, settles: [], isRecommended: false, take: 'offer' }] : []
  })
}

/** Where own words go, until the person says otherwise: what is missing is added, everything else is said anew. */
export const ownChangeOf = (kind: FindingKind | null): 'insert' | 'replace' => (kind === 'missing' ? 'insert' : 'replace')

/** What the words of a finding ask, when the agent wrote no question: its first paragraph, and what else it says. */
export function askedIn(words: string): { question: string; more: string } {
  const [first = '', ...others] = words.trim().split(/\n\s*\n/).map((part) => part.replace(/\s+/g, ' ').trim())
  const line = [...first]
  if (line.length <= REVIEW_WALK_LIMITS.questionChars) return { question: first, more: others.join('\n') }
  // a long one is not cut: its start is the heading, and all of it stands below
  return { question: `${line.slice(0, REVIEW_WALK_LIMITS.questionChars - 1).join('')}…`, more: [first, ...others].join('\n') }
}

/** The words of a comment for `askedIn`: each paragraph as one line of plain text. */
export function paragraphsOf(body: string, plain: (body: string, max?: number) => string, max = 1500): string {
  const all = body.split(/\n[^\S\n]*\n/).map((part) => plain(part, max)).filter(Boolean).join('\n\n')
  const letters = [...all]
  return letters.length > max ? `${letters.slice(0, max - 1).join('').trimEnd()}…` : all
}

/** Why the agent wrote no questions: the sentence of a job that ended, or of a refusal. */
export function writingProblem({ code, reason }: { code: string; reason: string | null }): AgentProblem {
  if (Object.hasOwn(AGENT_JOB_ERRORS, code) && code !== 'agent_not_ready') return { key: AGENT_JOB_ERRORS[code as keyof typeof AGENT_JOB_ERRORS] }
  return agentProblem({ code, details: { reason, limitKey: reason } })
}
