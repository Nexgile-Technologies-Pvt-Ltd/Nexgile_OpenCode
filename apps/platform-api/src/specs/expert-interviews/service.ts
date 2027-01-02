/**
 * RUL-5: a short interview with somebody who knows the work (docs/specs/expert-interviews.md).
 *
 * - **Asking** (who may edit the project's documents): `startInterview` has an agent write the questions, `writeQuestions`
 *   changes them, `changeState` sends them, stops the interview and goes on with it. `passQuestion` asks somebody else what
 *   the person did not know; `placeStatement` gives a sentence that found no place its feature, tries it again, or leaves it out.
 * - **Answering** (the person, while they may suggest in the project): `answerQuestion`, one at a time and whenever they
 *   like. After each answer an agent reads what no agent has read (`readAnswers`, one job of an interview at a time; a job
 *   that ends starts the next). An answer that cannot be read now, because of a limit or a switch, is kept.
 * - **"Did we understand you?"**: `decideStatement`. Only what the person says is right goes anywhere (carry.ts).
 * - The interview is **done** when no question waits, no answer is unread and no sentence is undecided; who asked is told.
 *
 * Events: `specs.expert_interview.*`: ids, codes and counts, never a question or an answer. Kill switches:
 * `specs.expert_interviews` and what the checks of rules need (`specs.rule_checks`, `specs.rule_certainty`).
 */
import type { OrgTx } from '@nexgile/db'
import { sqlState } from '@nexgile/db'
import { EXPERT_INTERVIEW_LIMITS, isFinalAgentJobStatus, type AnswerExpertQuestionBody, type DecideExpertStatementBody, type ExpertInterview, type ExpertInterviewStateBody, type MyExpertQuestions, type PlaceExpertStatementBody, type StartExpertInterviewBody, type WriteExpertQuestionsBody } from '@nexgile/platform-client'
import { splitRuleRef } from '@nexgile/spec-model/feature-rules'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { eventActor, onSpecsActivity, recordSpecsEvent, type SpecsActivityEntry } from '../activity.ts'
import { cancelAgentJobWith, createAgentJobWith, observeFinished, registerAgentJobKind, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { readJob, type AgentJobRow } from '../agent-jobs/store.ts'
import { findLiveProject, projectPeople, type ProjectPerson, type SpecsProjectRef } from '../authz.ts'
import { offDocumentMaterialized, onDocumentMaterialized } from '../collab/materialize.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { rulesOfNow } from '../rule-certainty.ts'
import { rightWords } from '../rule-checks/correction.ts'
import { mayAnswer } from '../rule-checks/store.ts'
import type { SpecsChangeActor } from '../store.ts'
import { expertAnswersKind, isUnread } from './answers-kind.ts'
import { carry, EXPERT_INTERVIEWS_HANDLER, followStatements } from './carry.ts'
import type { ExpertInterviewsEnv } from './env.ts'
import { notifyDone, notifySent } from './notify.ts'
import { expertQuestionsKind } from './questions-kind.ts'
import { interviewJson, mineJson } from './read.ts'
import {
  changeInterview,
  changeQuestion,
  countInterviews,
  dropQuestions,
  EXPERT_ANSWERS_KIND,
  EXPERT_INTERVIEWS_FLAG,
  EXPERT_QUESTIONS_KIND,
  insertInterview,
  insertQuestions,
  interviewOfJob,
  interviewOfQuestion,
  lastQuestion,
  LAST_POSITION,
  lockInterview,
  openInterviewOf,
  passTo,
  personNamed,
  questionsOf,
  readStatement,
  statementsOf,
  STEP,
  uuids,
  writeAnswer,
  writeDecision,
  writeOutcome,
  type InterviewRow,
  type QuestionRow,
  type StatementRow,
} from './store.ts'

const L = EXPERT_INTERVIEW_LIMITS
const CHANGED = 'expert_interview.changed'

/** Who asks, where. */
export interface Asked {
  orgId: string
  projectId: string
  actor: SpecsChangeActor
}

export function requireInterviews(env: Pick<ExpertInterviewsEnv, 'flagEnabled'>, { orgId, actor }: Pick<Asked, 'orgId' | 'actor'>): void {
  if (!env.flagEnabled({ orgId, userId: actor.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: EXPERT_INTERVIEWS_FLAG } })
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const CONFLICTS = {
  open_interview: 'This person has questions of this project already. Wait for their answers, or stop that interview.',
  changed: 'Somebody else changed the questions meanwhile. Read them again first.',
  state: 'The interview is not in the state for this any more.',
} as const
const conflict = (reason: keyof typeof CONFLICTS) => new ApiError('conflict', CONFLICTS[reason], { details: { reason } })

type Verb = 'started' | 'sent' | 'stopped' | 'answered' | 'passed_on' | 'decided' | 'left' | 'done'
const event = (tx: OrgTx, env: ExpertInterviewsEnv, interview: Pick<InterviewRow, 'id' | 'projectId'>, actor: SpecsChangeActor | null, verb: Verb, data: { questions?: number; answer?: string } = {}) =>
  recordSpecsEvent(tx, env.events, {
    projectId: interview.projectId,
    verb: `specs.expert_interview.${verb}`,
    objectType: 'expert_interview',
    objectId: interview.id,
    eventType: CHANGED,
    data: { project_id: interview.projectId, ...data },
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const, actorUserId: null }),
  })

async function projectWithPeople(tx: OrgTx, projectId: string): Promise<{ project: SpecsProjectRef; people: Map<string, ProjectPerson> }> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  return { project, people: await projectPeople(tx, project) }
}

const locked = async (tx: OrgTx, projectId: string, id: string): Promise<InterviewRow> => {
  const interview = await lockInterview(tx, projectId, id)
  if (!interview) throw new ApiError('not_found')
  return interview
}

/** Whether an agent job of the interview still runs. */
export async function isWorking(tx: OrgTx, interview: Pick<InterviewRow, 'jobId'>): Promise<boolean> {
  const job = interview.jobId ? await readJob(tx, interview.jobId) : null
  return job !== null && !isFinalAgentJobStatus(job.status)
}

/** The interview is over once nothing of it waits for its person or an agent. */
async function settle(tx: OrgTx, env: ExpertInterviewsEnv, interview: InterviewRow, now: Date): Promise<void> {
  if (interview.state !== 'sent' || (await isWorking(tx, interview))) return
  const questions = await questionsOf(tx, [interview.id])
  const statements = await statementsOf(tx, [interview.id])
  if (questions.some((q) => q.state === 'waiting' || isUnread(q)) || statements.some((s) => s.state === 'proposed')) return
  await changeInterview(tx, interview, { state: 'done' }, now)
  await event(tx, env, interview, null, 'done')
  await notifyDone(tx, env, interview, statements.filter((s) => s.state === 'confirmed').length, now)
}

/** Has an agent read what no agent has read, unless one does already. A refusal is kept with the interview: its answers wait. */
export async function readAnswers(env: ExpertInterviewsEnv, orgId: string, projectId: string, interviewId: string, by: Pick<SpecsChangeActor, 'userId' | 'meta'> | null): Promise<void> {
  const now = new Date(env.now())
  try {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const interview = await lockInterview(tx, projectId, interviewId)
        if (interview?.state !== 'sent' || (await isWorking(tx, interview))) return
        if (!(await questionsOf(tx, [interview.id])).some(isUnread)) return settle(tx, env, interview, now)
        const requestedBy = by?.userId ?? interview.expertId
        if (!requestedBy) return
        const job = await createAgentJobWith(env.jobs(), tx, { projectId, kind: EXPERT_ANSWERS_KIND, expertInterviewId: interview.id, requestedBy, source: 'person', ...(by?.meta ? { meta: by.meta } : {}) })
        await changeInterview(tx, interview, { jobId: job.id, errorCode: null }, now)
      },
      { userId: by?.userId, name: 'specs.expert_interviews.read_answers' },
    )
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const interview = await lockInterview(tx, projectId, interviewId)
        if (interview?.state === 'sent') await changeInterview(tx, interview, { errorCode: err.code.slice(0, 100) }, now)
      },
      { name: 'specs.expert_interviews.not_read' },
    )
  }
}

const seen = (env: ExpertInterviewsEnv, { orgId, projectId, actor }: Asked, interviewId: string): Promise<ExpertInterview> =>
  env.db.withOrg(orgId, (tx) => interviewJson(tx, projectId, interviewId), { userId: actor.userId, name: 'specs.expert_interviews.seen' })
const mine = (env: ExpertInterviewsEnv, { orgId, projectId, actor }: Asked): Promise<MyExpertQuestions> =>
  env.db.withOrg(orgId, (tx) => mineJson(tx, projectId, actor.userId), { userId: actor.userId, name: 'specs.expert_interviews.mine' })

// ── asking ──────────────────────────────────────────────────────────────────

/** 409 when the person has an open interview, 422 when the project has as many as it may. */
async function requirePlace(tx: OrgTx, projectId: string, expertId: string): Promise<void> {
  if (await openInterviewOf(tx, projectId, expertId)) throw conflict('open_interview')
  if ((await countInterviews(tx, projectId)) >= L.perProject) throw new ApiError('limit_reached', `A project has at most ${L.perProject} interviews.`, { details: { limit: 'expert_interviews', max: L.perProject } })
}

/** Two requests at once for one person: the database keeps one. */
async function oneOpen<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (err) {
    if (sqlState(err) === '23505') throw conflict('open_interview')
    throw err
  }
}

export async function startInterview(env: ExpertInterviewsEnv, asked: Asked, body: z.output<typeof StartExpertInterviewBody>): Promise<ExpertInterview> {
  const { orgId, projectId, actor } = asked
  const id = Bun.randomUUIDv7()
  const now = new Date(env.now())
  await oneOpen(() =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const { people } = await projectWithPeople(tx, projectId)
        if (!mayAnswer(people.get(body.expertId))) throw invalid('body.expertId', 'must be a person who may suggest in this project')
        const featureIds = [...new Set(body.documentIds)]
        const live = await tx.named('specs.expert_interviews.live')<{ id: string }>`
          select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null and id = any(${uuids(tx, featureIds)})`
        for (const [i, d] of featureIds.entries()) if (!live.some((l) => l.id === d)) throw invalid(`body.documentIds.${i}`, 'must be a feature of this project')
        await requirePlace(tx, projectId, body.expertId)
        await insertInterview(tx, { id, projectId, expertId: body.expertId, createdBy: actor.userId, state: 'preparing', featureIds }, now)
        const job = await createAgentJobWith(env.jobs(), tx, { projectId, kind: EXPERT_QUESTIONS_KIND, expertInterviewId: id, requestedBy: actor.userId, source: 'person', ...(actor.meta ? { meta: actor.meta } : {}) })
        await changeInterview(tx, { id }, { jobId: job.id }, now)
        await event(tx, env, { id, projectId }, actor, 'started')
      },
      { userId: actor.userId, name: 'specs.expert_interviews.start' },
    ),
  )
  return seen(env, asked, id)
}

/** The questions as the editor wants them, in their order, and whom they go to. */
export async function writeQuestions(env: ExpertInterviewsEnv, asked: Asked, interviewId: string, body: z.output<typeof WriteExpertQuestionsBody>): Promise<ExpertInterview> {
  const { orgId, projectId, actor } = asked
  const now = new Date(env.now())
  await oneOpen(() =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const interview = await locked(tx, projectId, interviewId)
        if (interview.state !== 'draft') throw conflict('state')
        if (interview.updatedAt.toISOString() !== new Date(body.updatedAt).toISOString()) throw conflict('changed')
        if (body.expertId !== interview.expertId) {
          const { people } = await projectWithPeople(tx, projectId)
          if (!mayAnswer(people.get(body.expertId))) throw invalid('body.expertId', 'must be a person who may suggest in this project')
          if (await openInterviewOf(tx, projectId, body.expertId)) throw conflict('open_interview')
        }
        const there = (await questionsOf(tx, [interviewId])).filter((q) => q.kind !== 'last')
        const kept = new Set<string>()
        for (const [i, q] of body.questions.entries()) {
          const position = (i + 1) * STEP
          if (q.id === undefined) await insertQuestions(tx, interview, [{ ...q, position, kind: 'own' }], now)
          else if (!there.some((t) => t.id === q.id) || kept.has(q.id)) throw invalid(`body.questions.${i}.id`, 'must be a question of this interview, once')
          else {
            kept.add(q.id)
            await changeQuestion(tx, q.id, { ...q, position }, now)
          }
        }
        await dropQuestions(tx, there.filter((t) => !kept.has(t.id)).map((t) => t.id))
        // the next change is another moment, also within the same millisecond
        await changeInterview(tx, interview, { expertId: body.expertId }, new Date(Math.max(now.getTime(), interview.updatedAt.getTime() + 1)))
      },
      { userId: actor.userId, name: 'specs.expert_interviews.write' },
    ),
  )
  return seen(env, asked, interviewId)
}

/** Ends the job that writes the questions, where the person may: they started it, or are an Admin. What another one writes is not kept. */
async function cancelQuestions(jobs: AgentJobsEnv, tx: OrgTx, jobId: string, actor: SpecsChangeActor): Promise<AgentJobRow | null> {
  try {
    const { job, stopped } = await cancelAgentJobWith(jobs, tx, jobId, { userId: actor.userId, ...(actor.meta ? { meta: actor.meta } : {}) })
    return stopped ? job : null
  } catch (err) {
    if (err instanceof ApiError && (err.code === 'forbidden' || err.code === 'not_found')) return null
    throw err
  }
}

/** Sends the questions, stops an interview, or goes on with one: one that was never sent waits for the editor again. */
export async function changeState(env: ExpertInterviewsEnv, asked: Asked, interviewId: string, { to }: ExpertInterviewStateBody): Promise<ExpertInterview> {
  const { orgId, projectId, actor } = asked
  const now = new Date(env.now())
  const jobs = env.jobs()
  const stoppedJob = await oneOpen(() =>
    env.db.withOrg(
      orgId,
      async (tx): Promise<AgentJobRow | null> => {
        const interview = await locked(tx, projectId, interviewId)
        const { state } = interview
        if (state === to) return null
        if (to === 'stopped') {
          if (state !== 'preparing' && state !== 'draft' && state !== 'sent') throw conflict('state')
          await changeInterview(tx, interview, { state: 'stopped' }, now)
          await event(tx, env, interview, actor, 'stopped')
          // answers that are being read are read to the end
          if (state !== 'preparing' || !interview.jobId) return null
          return cancelQuestions(jobs, tx, interview.jobId, actor)
        }
        if (state !== 'draft' && state !== 'stopped') throw conflict('state')
        const { people } = await projectWithPeople(tx, projectId)
        if (!interview.expertId || !mayAnswer(people.get(interview.expertId))) throw invalid('body.to', 'needs a person who may suggest in this project')
        const questions = await questionsOf(tx, [interviewId])
        if (state === 'stopped') {
          const other = await openInterviewOf(tx, projectId, interview.expertId)
          if (other) throw conflict('open_interview')
          if (questions.length === 0) throw conflict('state')
          if (!interview.sentAt) {
            await changeInterview(tx, interview, { state: 'draft' }, now)
            return null
          }
        }
        await changeInterview(tx, interview, { state: 'sent' }, now)
        await event(tx, env, interview, actor, 'sent', { questions: questions.length })
        await notifySent(tx, env, interview, actor.userId, { count: questions.filter((q) => q.state === 'waiting').length + (await statementsOf(tx, [interviewId])).filter((s) => s.state === 'proposed').length, once: `sent:${now.getTime()}` })
        return null
      },
      { userId: actor.userId, name: 'specs.expert_interviews.state' },
    ),
  )
  // the dispatcher sees within seconds that the turn is not wanted any more
  if (stoppedJob) observeFinished(jobs, stoppedJob)
  if (to === 'sent') await readAnswers(env, orgId, projectId, interviewId, actor)
  return seen(env, asked, interviewId)
}

export async function readAgain(env: ExpertInterviewsEnv, asked: Asked, interviewId: string): Promise<ExpertInterview> {
  const { orgId, projectId, actor } = asked
  const before = await seen(env, asked, interviewId)
  if (before.state !== 'sent') throw conflict('state')
  await readAnswers(env, orgId, projectId, interviewId, actor)
  return seen(env, asked, interviewId)
}

/**
 * What the person does not know, or will not answer any more (the interview was stopped, or they left the project), is
 * asked of somebody else: among the questions they have, or in an interview of their own.
 */
export async function passQuestion(env: ExpertInterviewsEnv, asked: Asked, interviewId: string, questionId: string, personId: string): Promise<ExpertInterview> {
  const { orgId, projectId, actor } = asked
  const now = new Date(env.now())
  await oneOpen(() =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const interview = await locked(tx, projectId, interviewId)
        const question = (await questionsOf(tx, [interviewId])).find((q) => q.id === questionId)
        if (!question) throw new ApiError('not_found')
        const { people } = await projectWithPeople(tx, projectId)
        // what still waits goes to somebody else only where its person is not going to answer it
        const abandoned = question.state === 'waiting' && (interview.state === 'stopped' || !interview.expertId || !mayAnswer(people.get(interview.expertId)))
        if (question.passed || !interview.sentAt || !(question.state === 'unknown' || abandoned)) throw conflict('state')
        if (personId === interview.expertId || !mayAnswer(people.get(personId))) throw invalid('body.personId', 'must be another person who may suggest in this project')
        const open = await openInterviewOf(tx, projectId, personId)
        if (open?.state === 'preparing') throw conflict('open_interview')
        const target: Pick<InterviewRow, 'id' | 'projectId'> = open ?? { id: Bun.randomUUIDv7(), projectId }
        const there = open ? await questionsOf(tx, [open.id]) : []
        if (there.length >= L.questionsInAll) throw new ApiError('limit_reached', `At most ${L.questionsInAll} questions are asked in one interview.`, { details: { limit: 'expert_questions', max: L.questionsInAll } })
        if (!open) {
          await requirePlace(tx, projectId, personId)
          await insertInterview(tx, { ...target, expertId: personId, createdBy: actor.userId, state: 'sent', featureIds: [] }, now)
          await insertQuestions(tx, target, [lastQuestion(LAST_POSITION)], now)
        }
        const { question: words, context, example, options, documentId, ruleId, openPointId } = question
        const before = there.filter((q) => q.position < LAST_POSITION).map((q) => q.position)
        // a question about the answer of somebody else stands alone here
        const kind = question.kind === 'further' || question.kind === 'last' ? 'own' : question.kind
        const [made] = await insertQuestions(tx, target, [{ position: Math.floor(Math.max(0, ...before) / STEP + 1) * STEP, kind, question: words, context, example, options, documentId, ruleId, openPointId }], now)
        await passTo(tx, questionId, made!, now)
        await event(tx, env, interview, actor, 'passed_on', { questions: 1 })
        // several that are passed on one after the other are one message a day
        if (open?.state !== 'draft') await notifySent(tx, env, { ...target, expertId: personId }, actor.userId, { count: 1, once: `passed:${now.toISOString().slice(0, 10)}` })
        await settle(tx, env, interview, now)
      },
      { userId: actor.userId, name: 'specs.expert_interviews.pass' },
    ),
  )
  return seen(env, asked, interviewId)
}

/** A sentence that found no place: its feature is named, it is tried again, or it stays out. */
export async function placeStatement(env: ExpertInterviewsEnv, asked: Asked, interviewId: string, statementId: string, body: z.output<typeof PlaceExpertStatementBody>): Promise<ExpertInterview> {
  const { orgId, projectId, actor } = asked
  const now = () => new Date(env.now())
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const interview = await locked(tx, projectId, interviewId)
      const statement = await readStatement(tx, projectId, statementId)
      const question = (await questionsOf(tx, [interviewId])).find((q) => q.id === statement?.questionId)
      if (!statement || !question) throw new ApiError('not_found')
      if (statement.state !== 'confirmed' || statement.problem === null) throw conflict('state')
      if (body.leave) {
        await writeOutcome(tx, statement, { problem: 'left' }, null, now())
        await event(tx, env, interview, actor, 'left')
      } else if (body.documentId) {
        if (statement.what !== 'new') throw invalid('body.documentId', 'is only for a new rule')
        if ((await syncFeatureRules(tx, body.documentId, now()))?.projectId !== projectId) throw invalid('body.documentId', 'must be a feature of this project')
      }
      return { interview, question, statement: { ...statement, documentId: body.documentId ?? statement.documentId } }
    },
    { userId: actor.userId, name: 'specs.expert_interviews.place' },
  )
  if (!body.leave) await carryOver(env, asked, found)
  return seen(env, asked, interviewId)
}

async function carryOver(env: ExpertInterviewsEnv, { orgId, projectId, actor }: Asked, found: { interview: InterviewRow; question: QuestionRow; statement: StatementRow }): Promise<void> {
  const outcome = await carry(env, actor, orgId, found)
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const now = new Date(env.now())
      const interview = await locked(tx, projectId, found.interview.id)
      await writeOutcome(tx, found.statement, outcome, 'problem' in outcome ? null : found.statement.documentId, now)
      await changeInterview(tx, interview, {}, now)
      await settle(tx, env, interview, now)
    },
    { userId: actor.userId, name: 'specs.expert_interviews.carried' },
  )
}

// ── answering ───────────────────────────────────────────────────────────────

/** The interview of a question that waits for this person. 404 for anybody else's, 409 once it was stopped or is done. */
async function own(tx: OrgTx, { projectId, actor }: Asked, interviewId: string | null): Promise<InterviewRow> {
  const interview = interviewId === null ? null : await lockInterview(tx, projectId, interviewId)
  // one that was never sent is not there for them
  if (!interview || interview.expertId !== actor.userId || !interview.sentAt) throw new ApiError('not_found')
  if (interview.state !== 'sent') throw conflict('state')
  return interview
}

export async function answerQuestion(env: ExpertInterviewsEnv, asked: Asked, questionId: string, body: z.output<typeof AnswerExpertQuestionBody>): Promise<MyExpertQuestions> {
  const { orgId, projectId, actor } = asked
  const now = new Date(env.now())
  const interviewId = await env.db.withOrg(
    orgId,
    async (tx) => {
      const interview = await own(tx, asked, await interviewOfQuestion(tx, projectId, questionId))
      const question = (await questionsOf(tx, [interview.id])).find((q) => q.id === questionId)!
      // what the person confirmed of it, or somebody else is asked by now, stays as they said it
      if (question.passed || (await statementsOf(tx, [interview.id])).some((s) => s.questionId === questionId && s.state === 'confirmed')) throw conflict('state')
      if (body.answer === 'said') {
        if (body.option !== null && !question.options.includes(body.option)) throw invalid('body.option', 'must be one of the answers to choose from')
        await writeAnswer(tx, questionId, { state: 'answered', option: body.option, answer: body.text, whoWords: null, whoId: null }, now)
      } else {
        const { people } = await projectWithPeople(tx, projectId)
        await writeAnswer(tx, questionId, { state: 'unknown', option: null, answer: null, whoWords: body.who || null, whoId: personNamed(body.who, people.values(), actor.userId) }, now)
      }
      await changeInterview(tx, interview, {}, now)
      await event(tx, env, interview, actor, 'answered', { answer: body.answer })
      return interview.id
    },
    { userId: actor.userId, name: 'specs.expert_interviews.answer' },
  )
  await readAnswers(env, orgId, projectId, interviewId, actor)
  return mine(env, asked)
}

export async function decideStatement(env: ExpertInterviewsEnv, asked: Asked, statementId: string, body: z.output<typeof DecideExpertStatementBody>): Promise<MyExpertQuestions> {
  const { orgId, projectId, actor } = asked
  const now = new Date(env.now())
  const found = await env.db.withOrg(
    orgId,
    async (tx) => {
      const interview = await own(tx, asked, (await readStatement(tx, projectId, statementId))?.interviewId ?? null)
      const statement = (await readStatement(tx, projectId, statementId))!
      const question = (await questionsOf(tx, [interview.id])).find((q) => q.id === statement.questionId)!
      // the same press twice
      if (statement.state === (body.answer === 'right' ? 'confirmed' : 'refused')) return null
      if (statement.state !== 'proposed') throw conflict('state')
      const right = body.answer === 'right'
      const rule = statement.ruleId ? (await rulesOfNow(tx, [statement.ruleId])).get(statement.ruleId) : undefined
      // a new rule gets its own ID, whatever was typed before the words
      const typed = right && body.text !== undefined ? rightWords(body.text, rule ? rule.ref : splitRuleRef(body.text.trim()).ref) : null
      if (typed !== null && !/[\p{L}\p{N}]/u.test(typed)) throw invalid('body.text', 'must say what is right')
      const theirs = typed !== null && typed !== statement.text
      const decided = { right, what: theirs && statement.what === 'same' ? ('change' as const) : statement.what, text: theirs ? typed : statement.text, added: theirs ? [] : statement.added }
      await writeDecision(tx, statementId, decided, now)
      await changeInterview(tx, interview, {}, now)
      await event(tx, env, interview, actor, 'decided', { answer: body.answer })
      if (right) return { interview, question, statement: { ...statement, ...decided } }
      await settle(tx, env, interview, now)
      return null
    },
    { userId: actor.userId, name: 'specs.expert_interviews.decide' },
  )
  if (found) await carryOver(env, asked, found)
  return mine(env, asked)
}

// ── what runs by itself ─────────────────────────────────────────────────────

export const EXPERT_JOB_SUBSCRIBER = 'expert_interviews.job_finished'

/** An agent job of an interview ended: one without questions says why, and answers that came meanwhile are read next. */
export async function onInterviewJobFinished(env: ExpertInterviewsEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string; status?: string; error_code?: string }
  if ((data.kind !== EXPERT_QUESTIONS_KIND && data.kind !== EXPERT_ANSWERS_KIND) || !entry.objectId) return
  const jobId = entry.objectId
  const found = await env.db.withOrg(entry.orgId, (tx) => interviewOfJob(tx, jobId), { name: 'specs.expert_interviews.of_job' })
  // the interview has a newer job by now, or is gone
  if (!found) return
  if (data.status === 'succeeded') return data.kind === EXPERT_ANSWERS_KIND ? readAnswers(env, entry.orgId, found.projectId, found.id, null) : undefined
  await env.db.withOrg(
    entry.orgId,
    async (tx) => {
      const now = new Date(env.now())
      const interview = await lockInterview(tx, found.projectId, found.id)
      if (interview?.jobId !== jobId) return
      const errorCode = (data.error_code ?? 'turn_failed').slice(0, 100)
      if (interview.state === 'preparing') await changeInterview(tx, interview, { state: 'failed', errorCode }, now)
      else if (interview.state === 'sent') {
        if ((await questionsOf(tx, [interview.id])).some(isUnread)) await changeInterview(tx, interview, { errorCode }, now)
        else await settle(tx, env, interview, now)
      }
    },
    { name: 'specs.expert_interviews.job_failed' },
  )
}

/** The agent jobs, and what follows a job that ended and a new revision of a feature (API and worker roles). Returns the function that removes them. */
export function startExpertInterviews(envOf: () => ExpertInterviewsEnv): () => void {
  const off = [
    registerAgentJobKind(expertQuestionsKind(envOf)),
    registerAgentJobKind(expertAnswersKind(envOf)),
    onSpecsActivity(EXPERT_JOB_SUBSCRIBER, ['specs.agent_job.finished'], (entry) => onInterviewJobFinished(envOf(), entry)),
  ]
  onDocumentMaterialized(EXPERT_INTERVIEWS_HANDLER, async (e) => {
    const env = envOf()
    if (e.kind !== 'feature' || !env.flagEnabled({ orgId: e.orgId })) return
    await env.db.withOrg(e.orgId, (tx) => followStatements(tx, env, e.documentId, new Date(env.now())), { name: 'specs.expert_interviews.follow' })
  })
  return () => {
    for (const remove of off) remove()
    offDocumentMaterialized(EXPERT_INTERVIEWS_HANDLER)
  }
}
