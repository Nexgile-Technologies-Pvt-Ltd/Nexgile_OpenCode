/**
 * DPH-4: what Draft and Refine give beside the text while requirements are written in full depth (docs/specs/skills.md#requirements-in-full-depth):
 *
 * - **What no source answers** becomes a comment at its requirement (SOU-2's flags), with up to three answers. An answer writes its criterion as a
 *   suggestion. The text itself says nothing of it.
 * - **How each requirement stands with the project's list of cases** is recorded as a chat's agent does it: an answer counts only with criteria that
 *   are there or wait as suggestions, and what a person said stays.
 * - **What the agent's own plan names and the page does not have** is said to the person who asked, with the job.
 *
 * None of it fails the job: the text is what was asked for. What the agent names is looked up in the page; what is not there is left out and counted.
 */
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { ANSWER_LIMITS, COMMENT_LIMITS, DRAFT_REPORT_TITLES, FLAG_LIMITS, type DraftJobReport } from '@nexgile/platform-client'
import { missingOfPlan, parseSpecAgentCases, parseSpecAgentOpenQuestions, type SpecAgentOpenQuestion } from '@nexgile/spec-model'
import { casedRequirementsOf, type CasedRequirement } from '@nexgile/spec-model/cased-requirements'
import { furtherCriteria } from '@nexgile/spec-model/depth-edit'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { sameAnchorWords } from '@nexgile/spec-model/source-anchors'
import { ApiError } from '../../http/errors.ts'
import { authorizeSpecs } from '../authz.ts'
import { readLiveDocument } from '../collab/index.ts'
import type { CommentActor } from '../comments.ts'
import type { ProposalFlag } from '../flags/stored.ts'
import { raiseQuestions } from '../flags/raise.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'
import { criterionNamed, recordNamedCases, requirementNamed, requirementsWithSuggestions, waitingSuggestions, type NamedCase } from '../requirement-cases/record.ts'
import { saveReport } from './kinds/report.ts'
import type { AgentJobsEnv } from './service.ts'
import type { AgentJobRow } from './store.ts'

/** The page as the agent wrote it. */
export interface DraftedPage {
  documentId: string
  kind: string
  markdown: string
  language: SpecLanguage
}

const cutChars = (text: string, max: number) => {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`
}

/** By its number or its title, or by a criterion of it. */
const requirementOf = (all: readonly CasedRequirement[], name: string): CasedRequirement | null => requirementNamed(all, name) ?? all.find((r) => criterionNamed(r.criteria, name)) ?? null

/**
 * The numbers of the answer are those of the page as the agent wrote it; the page itself may have others until the suggestions are accepted. So a case is
 * recorded by the words of its requirement and of its criteria. Pure.
 */
export function casesByWords({ markdown, kind }: Pick<DraftedPage, 'markdown' | 'kind'>, cases: readonly NamedCase[]): NamedCase[] {
  const requirements = casedRequirementsOf(markdown, kind)
  return cases.map((c) => {
    const r = requirementOf(requirements, c.requirement)
    if (!r) return c
    const isOnly = requirements.filter((other) => sameAnchorWords(other.title, r.title)).length === 1
    return { ...c, requirement: isOnly ? r.title : r.anchor, ...(c.criteria ? { criteria: c.criteria.map((name) => criterionNamed(r.criteria, name)?.text ?? name) } : {}) }
  })
}

/** A question as a flag of the page, with the place of its question among those of the answer. */
export interface AskedInDraft {
  question: SpecAgentOpenQuestion
  requirement: string
  flag: ProposalFlag
}

const NUMBER = /^\d+(?=[.)]\s)/

/** The answer `text` as a further criterion. Behind others that may come first (`before`) it has an ID of its own; its number is given when it is written. */
function criterionOf({ markdown, kind, language }: Pick<DraftedPage, 'markdown' | 'kind' | 'language'>, r: CasedRequirement, text: string, before: number): string | null {
  const lines = (n: number) => furtherCriteria(markdown, kind, r.anchor, [...Array.from({ length: n }, () => '…'), text], language)?.lines
  const next = lines(0)
  if (!next) return null
  const number = NUMBER.exec(next.at(-1)!)?.[0]
  return `\n${(before > 0 && r.criteria.length > 0 ? [lines(before)!.at(-1)!.replace(NUMBER, number ?? '')] : next).join('\n')}`
}

/** The questions that have a place in the page, in its order; `left`: how many have none, or hold what looks like a credential. Pure. */
export function questionsOfDraft(page: Pick<DraftedPage, 'markdown' | 'kind' | 'language'>, questions: readonly SpecAgentOpenQuestion[]): { asked: AskedInDraft[]; left: number } {
  const requirements = casedRequirementsOf(page.markdown, page.kind)
  const asked: AskedInDraft[] = []
  for (const q of questions) {
    const r = requirementOf(requirements, q.requirement)
    if (!r || findSecretsInContent([q.question, q.why, ...q.answers.flatMap((a) => [a.title, a.criterion])].join('\n')).length > 0) continue
    const last = r.criteria.at(-1)
    const before = asked.filter((a) => a.requirement === r.anchor).length
    const answers = q.answers.flatMap((a): ProposalFlag['answers'] => {
      const text = criterionOf(page, r, a.criterion, before)
      return text && text.length <= COMMENT_LIMITS.offerChars ? [{ title: cutChars(a.title, ANSWER_LIMITS.titleChars), pro: '', con: '', side: 'here', change: 'insert', text }] : []
    })
    // one that is not whole is no choice any more
    const isChoice = answers.length === q.answers.length
    const isLong = Array.from(q.question).length > ANSWER_LIMITS.questionChars
    asked.push({
      question: q,
      requirement: r.anchor,
      flag: {
        anchor: last?.anchor ?? r.anchor, anchorText: last?.text ?? r.title, quote: null, kind: 'missing',
        question: cutChars(q.question, ANSWER_LIMITS.questionChars), says: cutChars([isLong ? q.question : '', q.why].filter(Boolean).join(' '), FLAG_LIMITS.saysChars), wrote: '',
        answers: isChoice ? answers : [], recommended: isChoice ? q.recommended : null, other: null,
      },
    })
  }
  const order = new Map(requirements.map((r, i) => [r.anchor, i]))
  return { asked: asked.toSorted((a, b) => order.get(a.requirement)! - order.get(b.requirement)!), left: questions.length - asked.length }
}

/** Writes what goes with the text of a job that is in the page by now. */
export async function writeDraftDepth(env: AgentJobsEnv, job: AgentJobRow, reply: string, page: DraftedPage, actor: CommentActor): Promise<void> {
  const { orgId, projectId, requestedBy: userId } = job
  if (!userId || !env.flagEnabled(FULL_DEPTH_FLAG, { orgId, userId })) return
  const { asked, left } = questionsOfDraft(page, parseSpecAgentOpenQuestions(reply))
  const threads = await tried(env, job, 'questions', () => askQuestions(env, job, page.documentId, actor, asked))
  const questions = asked.flatMap(({ question, requirement }, n): NamedCase[] => (question.case ? [{ requirement, case: question.case, state: 'question', reason: question.question, threadId: threads?.get(n) }] : []))
  // a case that is asked about is a question, whatever else the answer says of it: of two the first one counts
  const cases = casesByWords(page, [...questions, ...parseSpecAgentCases(reply)])
  const recorded = cases.length === 0 ? null : await tried(env, job, 'cases', async () => {
    const waiting = await env.db.withOrg(orgId, async (tx) => {
      await (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.edit', { projectId, documentId: page.documentId })
      return waitingSuggestions(tx, page.documentId)
    }, { userId, name: 'specs.agent_jobs.cases_wait' })
    const suggested = await requirementsWithSuggestions(orgId, page.documentId, waiting, env.comments?.readLiveDocument ?? readLiveDocument)
    return env.db.withOrg(orgId, (tx) => recordNamedCases(tx, { ...env.events, now: env.now }, actor, page.documentId, suggested, cases), { userId, name: 'specs.agent_jobs.cases' })
  })
  const missing = missingOfPlan(reply).slice(0, DRAFT_REPORT_TITLES.max).map((title) => cutChars(title, DRAFT_REPORT_TITLES.chars))
  const report: DraftJobReport = { kind: 'draft_depth', questions: threads?.size ?? 0, missing }
  if (report.questions > 0 || missing.length > 0) await tried(env, job, 'report', () => saveReport(env, job, () => ({ ...report })))
  env.logger.info('Agent job: a page in full depth', {
    event: 'specs.agent_job.depth', job_id: job.id, org_id: orgId, questions: report.questions, questions_left_out: left, cases: recorded?.recorded ?? 0, cases_refused: recorded?.problems.filter((p) => p !== null).length ?? 0, requirements_missing: missing.length,
  })
}

/** The comment of each question, by its place in `asked`: a new one, or the one that stands there from before. */
async function askQuestions(env: AgentJobsEnv, job: AgentJobRow, documentId: string, actor: CommentActor, asked: readonly AskedInDraft[]): Promise<Map<number, string>> {
  const { comments } = env
  const { orgId, projectId } = job
  if (!comments || asked.length === 0) return new Map()
  await env.db.withOrg(orgId, (tx) => (env.checkSpecs ?? authorizeSpecs)(tx, actor, 'document.comment', { projectId, documentId }), { userId: actor.userId, name: 'specs.agent_jobs.may_ask' })
  return raiseQuestions({ db: env.db, comments, now: env.now, readLive: comments.readLiveDocument ?? readLiveDocument }, actor, orgId, documentId, `agent-job:${job.id}`, asked.map((a) => a.flag))
}

/** The text of the job is there already: what goes wrong beside it is written to the log. */
async function tried<T>(env: AgentJobsEnv, job: AgentJobRow, what: string, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work()
  } catch (err) {
    env.logger.warn('Agent job: something of a page in full depth was left out', { event: 'specs.agent_job.depth_failed', job_id: job.id, org_id: job.orgId, what, error_code: err instanceof ApiError ? err.code : err instanceof Error ? err.name : 'error' })
    return null
  }
}
