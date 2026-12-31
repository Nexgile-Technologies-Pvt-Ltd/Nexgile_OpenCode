/** SOU-4: what a decision needs, as the panel beside the meeting shows it (docs/specs/knowledge.md#what-a-decision-needs). */
import { isFinalAgentJobStatus, MEETING_LIMITS, type MeetingCases, type MeetingPoint, type MeetingQuestion } from '@nexgile/platform-client'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import type { SpecsChangeActor } from '../store.ts'
import { needsCases } from './cases.ts'
import type { MeetingsEnv } from './env.ts'
import type { PointRow, QuestionRow, ReadingJob } from './store.ts'

export const isDeep = (env: Pick<MeetingsEnv, 'switchOn'>, { orgId, actor }: { orgId: string; actor: SpecsChangeActor }): boolean => env.switchOn(FULL_DEPTH_FLAG, { orgId, userId: actor.userId })

/** How far the cases of a decision are. `isComing`: the meeting is still read, or was read a moment ago. */
export function casesOf(p: PointRow, jobs: ReadonlyMap<string, ReadingJob>, isComing: boolean): MeetingCases | null {
  if (!needsCases(p)) return null
  if (p.casesAt !== null) return { state: 'done', problem: null }
  if (p.casesProblem !== null) return { state: 'stopped', problem: p.casesProblem }
  if (p.casesJobId === null) return { state: isComing ? 'waiting' : 'none', problem: null }
  const job = jobs.get(p.casesJobId)
  if (job && !isFinalAgentJobStatus(job.status)) return { state: 'looking', problem: null }
  // a job is deleted after 90 days
  return { state: 'stopped', problem: { code: job && job.status !== 'succeeded' ? (job.errorCode ?? 'turn_failed') : 'turn_failed', reason: null } }
}

export function questionShown(q: QuestionRow): MeetingQuestion {
  // the questions to people were deleted before anybody answered
  const isOpen = q.state === 'sent' && q.setId === null
  return {
    id: q.id,
    case: q.caseId,
    text: q.text,
    answers: q.answers.slice(0, MEETING_LIMITS.answers),
    state: isOpen ? 'open' : q.state,
    answer: q.words,
    answeredBy: q.state === 'open' || isOpen || (q.answeredBy === null && q.answeredByName === null) ? null : { id: q.answeredBy, name: q.answeredByName },
    answeredAt: q.state === 'open' || isOpen ? null : (q.answeredAt?.toISOString() ?? null),
    setId: q.setId,
  }
}

/** A criterion that belongs below something new says that it waits for that, as long as it does. */
export function problemOfCriterion(c: PointRow, decision: MeetingPoint['result']): PointRow['problem'] {
  if (c.problem !== 'waits') return c.problem
  return decision?.status === 'pending' ? 'waits' : decision?.status === 'accepted' ? null : 'declined'
}
