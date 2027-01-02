/**
 * SOU-4: what a person does with the questions that nobody answered in a meeting (docs/specs/knowledge.md#what-a-decision-needs).
 *
 * - An answer makes a criterion below the decision, with the question and the answer as its words, marked as asked and not said. Nothing in
 *   the project changes until somebody takes the decision over with it (take.ts).
 *   The switch `specs.full_depth` is asked where the routes are (flags/registry.ts).
 * - Questions can go to people instead: they become a draft of questions to people (SCP-6), which somebody reads and sends.
 */
import type { OrgTx } from '@nexgile/db'
import { MEETING_LIMITS, QUESTION_SET_LIMITS, type AnswerMeetingQuestionBody, type MeetingPoint, type MeetingPoints } from '@nexgile/platform-client'
import { ruleKey } from '@nexgile/spec-model/feature-rules'
import { criterionOfAnswer } from '@nexgile/spec-model/meeting-cases'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { projectPeople } from '../approvals.ts'
import { createSet } from '../question-sets/sets.ts'
import { keepsSpeakerNames } from '../speaker-names.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { startCases } from './cases.ts'
import type { MeetingsEnv } from './env.ts'
import { pagesByIds } from './places.ts'
import { about, opened, readMeeting, Rights, see, type Asked } from './service.ts'
import { criteriaOf, deletePoints, holdPoint, holdQuestion, insertPoint, lockReading, questionsOf, updateQuestion, type PointRow, type QuestionRow } from './store.ts'

const conflict = (reason: 'point_taken' | 'not_read' | 'nothing_to_ask', message: string) => new ApiError('conflict', message, { details: { reason } })

/** Has an agent go through the cases of these decisions, or of all where that is still to do. */
export async function haveCasesFound(env: MeetingsEnv, asked: Asked, points: readonly string[] | undefined): Promise<MeetingPoints> {
  const { orgId, projectId, fileId, actor } = asked
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const { isPrivate, project } = await opened(tx, asked)
      if (!(await new Rights(tx, actor.userId, project).inProject('document.suggest'))) throw new ApiError('forbidden')
      const seen = isPrivate ? null : await see(tx, env, asked)
      if (!seen?.reading || seen.reading.state !== 'done') throw conflict('not_read', 'This meeting is not read to its end yet.')
      if (points?.some((id) => !seen.points.some((p) => p.id === id && p.cases !== null))) throw new ApiError('not_found')
    },
    about(asked, 'cases'),
  )
  await startCases(env, { orgId, projectId, fileId }, { userId: actor.userId, meta: actor.meta }, 'person', points ?? null)
  return readMeeting(env, asked)
}

/** The question and its decision, held for a change by who may take the decision over. */
async function heldQuestion(tx: OrgTx, asked: Asked, questionId: string): Promise<{ question: QuestionRow; decision: PointRow; answers: PointRow[] }> {
  const { projectId, fileId, actor } = asked
  const { project, isPrivate } = await opened(tx, asked)
  if (isPrivate) throw new ApiError('not_found')
  await lockReading(tx, projectId, fileId)
  const question = await holdQuestion(tx, projectId, fileId, questionId)
  const decision = question && (await holdPoint(tx, projectId, fileId, question.decisionId))
  if (!question || !decision) throw new ApiError('not_found')
  const rights = new Rights(tx, actor.userId, project)
  if (!(await rights.inProject('document.suggest')) && !(await rights.take(decision))) throw new ApiError('forbidden')
  return { question, decision, answers: (await criteriaOf(tx, question.readingId)).filter((c) => c.questionId === question.id) }
}

/** Answers a question, skips it, or opens it again. An answer makes a criterion; nothing in the project changes yet. */
export async function answerQuestion(env: MeetingsEnv, asked: Asked, questionId: string, body: z.output<typeof AnswerMeetingQuestionBody>): Promise<MeetingPoints> {
  const { actor } = asked
  return env.db.withOrg(
    asked.orgId,
    async (tx) => {
      const { question, decision, answers } = await heldQuestion(tx, asked, questionId)
      if (answers.some((c) => c.state !== 'open')) throw conflict('point_taken', 'The criterion of this answer was suggested already.')
      const chosen = body.answer === 'chosen' ? question.answers[body.choice] : undefined
      if (body.answer === 'chosen' && !chosen) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.choice', message: 'must be one of its answers' }] })
      const words = chosen ? chosen.answer : body.answer === 'other' ? await enforceText(tx, body.words, MEETING_LIMITS.answerChars) : null
      refuseOverwriting({ answer: question.words }, { answer: words }, body.was)
      await deletePoints(tx, answers.map((c) => c.id))
      const state = words !== null ? 'answered' : body.answer === 'skip' ? 'skipped' : 'open'
      await updateQuestion(tx, question, { state, words, answeredBy: state === 'open' ? null : actor.userId, answeredAt: state === 'open' ? null : new Date(env.now()), setId: null })
      if (words !== null) {
        const text = chosen ? chosen.text : Array.from(criterionOfAnswer(question.own, words)).slice(0, MEETING_LIMITS.textChars).join('')
        const others = await criteriaOf(tx, question.readingId)
        await insertPoint(tx, {
          id: Bun.randomUUIDv7(),
          projectId: decision.projectId,
          readingId: decision.readingId,
          fileId: decision.fileId,
          part: decision.part,
          position: Math.max(0, ...others.filter((c) => c.decisionId === decision.id).map((c) => c.position)) + 1,
          kind: 'add',
          documentId: question.documentId,
          at: question.at,
          title: null,
          folder: [],
          was: null,
          text,
          short: decision.short,
          notBefore: null,
          phaseId: null,
          who: null,
          quote: Array.from(`${question.text} ${words}`).slice(0, MEETING_LIMITS.quoteChars).join(''),
          heading: null,
          second: null,
          speaker: null,
          decisionId: decision.id,
          caseId: question.caseId,
          questionId: question.id,
        })
      }
      return see(tx, env, asked)
    },
    about(asked, 'answer'),
  )
}

/** These questions become a draft of questions to people: whoever spoke in the meeting is in it already, as far as they are members. */
export async function askPeople(env: MeetingsEnv, asked: Asked, ids: readonly string[]): Promise<MeetingPoints> {
  const { orgId, projectId, fileId, actor } = asked
  if (!env.questions.isOn({ orgId, userId: actor.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.question_sets' } })
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const seen = await see(tx, env, asked)
      if (!seen.reading) throw new ApiError('not_found')
      if (!seen.mayAsk) throw new ApiError('forbidden')
      await lockReading(tx, projectId, fileId)
      const all = await questionsOf(tx, seen.reading.id)
      const wanted = all.filter((q) => ids.includes(q.id))
      if (wanted.length !== ids.length) throw new ApiError('not_found')
      const isOpen = (q: QuestionRow) => q.state === 'open' || (q.state === 'sent' && q.setId === null)
      // two decisions may ask the same: people read it once
      const open = wanted.filter((q, i) => isOpen(q) && wanted.findIndex((o) => ruleKey(o.text) === ruleKey(q.text)) === i)
      if (open.length === 0) throw conflict('nothing_to_ask', 'These questions are answered, skipped or asked already.')
      const [file] = await tx.named('specs.meetings.file_name')<{ name: string }>`select name from knowledge_files where org_id = ${tx.orgId} and id = ${fileId} and status <> 'deleted'`
      const decisions = new Map(seen.points.map((p) => [p.id, p]))
      const pages = await pagesByIds(tx, projectId, open.flatMap((q) => [q.documentId, placeOf(decisions.get(q.decisionId))].flatMap((id) => id ?? [])))
      const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')
      const S = QUESTION_SET_LIMITS
      const set = await createSet(tx, env.questions, actor, projectId, {
        title: cut(file!.name.replace(/\s+/g, ' ').trim(), S.titleChars) || 'Meeting',
        intro: null,
        forRole: null,
        dueOn: null,
        questions: open.slice(0, S.questions).map((q) => {
          const page = pages.get(q.documentId ?? '') ?? pages.get(placeOf(decisions.get(q.decisionId)) ?? '')
          const options = [...new Map(q.answers.map((a) => [ruleKey(a.answer), cut(a.answer, S.optionChars)])).values()]
          return {
            text: cut(q.text, S.questionChars),
            ...(options.length >= S.optionsMin ? { kind: 'choice' as const, options } : { kind: 'text' as const }),
            help: cut(decisions.get(q.decisionId)?.text ?? '', S.helpChars) || undefined,
            ...(q.own !== null && q.own.length <= S.becomesChars ? { becomes: q.own } : {}),
            // the page of a feature is none that an answer goes into
            ...(page?.kind === 'requirements' ? { documentId: page.documentId } : {}),
          }
        }),
        people: (await speakersOf(tx, projectId, seen.reading.id, actor.userId)).slice(0, S.people).map((userId) => ({ userId })),
      })
      const at = new Date(env.now())
      const sent = new Set(open.map((q) => ruleKey(q.text)))
      for (const q of wanted) if (isOpen(q) && sent.has(ruleKey(q.text))) await updateQuestion(tx, q, { state: 'sent', words: null, answeredBy: actor.userId, answeredAt: at, setId: set.id })
      return see(tx, env, asked)
    },
    about(asked, 'ask_people'),
  )
}

const placeOf = (p: MeetingPoint | undefined): string | null => (p?.place?.type === 'page' ? p.place.documentId : null)

/** The people of the project who spoke where the meeting decided something: their name there is the one they have here, and only one person has it. */
async function speakersOf(tx: OrgTx, projectId: string, readingId: string, notThem: string): Promise<string[]> {
  if (!(await keepsSpeakerNames(tx, projectId))) return []
  const rows = await tx.named('specs.meetings.speakers')<{ name: string }>`
    select speaker as name from spec_meeting_points where org_id = ${tx.orgId} and reading_id = ${readingId} and speaker is not null group by speaker order by count(*) desc, speaker limit 100`
  const people = await projectPeople(tx, projectId)
  return rows.flatMap(({ name }) => {
    const same = people.filter((p) => p.displayName !== null && ruleKey(p.displayName) === ruleKey(name))
    return same.length === 1 && same[0]!.userId !== notThem ? [same[0]!.userId] : []
  })
}
