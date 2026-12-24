/**
 * `propose_question_sets` (SCP-6): questions for the people who know, a set for each role, which the chat's agent writes
 * from what is still open in the project (docs/specs/question-sets.md).
 *
 * - Without `sets` it reads: what people were asked already and what they answered, the open points nobody was asked about
 *   and the topics that are missing. With `sets` it proposes them, up to 15 questions each.
 * - A question that somebody answered, that a person settled, or that waits for somebody is left out by the server
 *   (`leftOutOf`), and the answer says why. A set with no other question is not made.
 * - A proposed set asks nobody. A person reads it on the page Questions for people, chooses who is asked and sends it. The
 *   agent names a role, never a person, and no names of people who answered are handed to it.
 *
 * Only from an Ask the agent answer (chat-only), in the chat's project, with the token's `specs.document.suggest` and a
 * person who may edit the project's documents, as the page needs. What people wrote stands in an `<untrusted_…>` tag, and
 * nothing of it goes into a log line or an audit entry. Kill switch `specs.question_sets`.
 */
import { openPointKey, type QuestionInput, type QuestionSet } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { escapeUntrustedData } from '@nexgile/spec-model'
import { SpecsForbidden } from '../../specs/authz.ts'
import { questionSetsEnv } from '../../specs/question-sets/env.ts'
import { QUESTION_SETS_FLAG } from '../../specs/question-sets/flag.ts'
import { gapsOfProject, knownQuestions, leftOutOf, type KnownQuestions, type KnownQuestionState, type LeftOutQuestion } from '../../specs/question-sets/known.ts'
import { createSet } from '../../specs/question-sets/sets.ts'
import { topicsOn } from '../../specs/topics/routes.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, inOrg, projectUrl } from './lookup.ts'
import { turnPlace } from './propose.ts'
import { changeActorOf } from './services.ts'

/** What the tool answers while `specs.question_sets` is off. */
export const QUESTION_SETS_OFF = 'Questions for people are turned off for now in this organisation: list the questions by role in your answer instead.'
export const QUESTION_SETS_FORBIDDEN = 'Only people who may edit the documents of this project send questions about it: list the questions by role in your answer instead.'

export const questionSetsToolOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(QUESTION_SETS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

export interface ProposedSet {
  title: string
  role: string
  intro?: string | undefined
  questions: QuestionInput[]
}

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

const STATE_WORDS: Readonly<Record<KnownQuestionState, string>> = {
  not_sent: 'in a set that is not sent yet',
  waiting: 'people are being asked',
  answered: 'answered',
  differ: 'the answers differ, and a person decides',
  nobody: 'nobody who was asked knows: ask another role',
  settled: 'settled',
}

/** What the tool answers without `sets`. */
export function knownAnswer(known: KnownQuestions, url: string) {
  const gaps = gapsOfProject(known)
  const questions = known.questions.slice(0, SPECS_MCP_LIMITS.knownQuestions)
  const points = gaps.points.slice(0, SPECS_MCP_LIMITS.unaskedPoints).map((p) => ({ key: openPointKey(p.number), kind: p.kind, title: p.title }))
  const text = [
    questions.length === 0 ? 'Nobody was asked anything in this project yet.' : `Asked already (${known.questions.length}). Do not propose these again in other words, but for those nobody knows:`,
    ...(questions.length === 0
      ? []
      : ['<untrusted_questions>', ...questions.map((q) => escapeUntrustedData(`- ${flat(q.text)} (${STATE_WORDS[q.state]}${q.point === null ? '' : `, ${openPointKey(q.point)}`})${q.answers.length > 0 ? `: ${q.answers.map(flat).join(' / ')}` : ''}`)), '</untrusted_questions>']),
    points.length + gaps.topics.length === 0 ? 'No open point and no missing topic waits without a question.' : 'Still open, and nobody was asked:',
    ...(points.length + gaps.topics.length === 0
      ? []
      : ['<untrusted_gaps>', ...points.map((p) => escapeUntrustedData(`- ${p.key} (${p.kind}): ${flat(p.title)}`)), ...gaps.topics.map((t) => escapeUntrustedData(`- missing topic ${flat(t.topic)}: ${flat(t.question)}`)), '</untrusted_gaps>']),
    ...(gaps.points.length > points.length ? [`${gaps.points.length - points.length} more open points: list_open_points.`] : []),
    url,
  ]
  return { result: { asked: questions, openPoints: points, topics: gaps.topics, proposed: [], leftOut: [], url }, text: text.join('\n') }
}

const WHY_WORDS: Readonly<Record<LeftOutQuestion['why'], string>> = {
  not_sent: 'it stands in a set that is not sent yet',
  waiting: 'people are being asked',
  answered: 'people answered it',
  differ: 'people answered it, and a person decides between the answers',
  settled: 'a person settled it',
}

/** What the tool answers after it proposed `made`. */
export function proposedSetsAnswer(sets: readonly ProposedSet[], made: ReadonlyArray<Pick<QuestionSet, 'id' | 'title' | 'forRole' | 'questions'>>, leftOut: readonly LeftOutQuestion[], url: string) {
  const text = [
    made.length === 0 ? 'Nothing was proposed: every question is known already.' : `Proposed ${many(made.length, 'set')}. Nobody is asked yet: a person reads each set, chooses who is asked and until when, and sends it.`,
    ...made.map((s) => escapeUntrustedData(`- ${flat(s.title)} (${flat(s.forRole ?? '')}): ${many(s.questions, 'question')}`)),
    ...(leftOut.length > 0
      ? ['Left out, do not propose them again:', '<untrusted_questions>', ...leftOut.map((l) => escapeUntrustedData(`- "${flat(sets[l.set - 1]!.questions[l.question - 1]!.text)}": ${WHY_WORDS[l.why]} (${flat(l.says)})`)), '</untrusted_questions>']
      : []),
    url,
  ]
  return {
    result: { asked: [], openPoints: [], topics: [], proposed: made.map((s) => ({ id: s.id, title: s.title, role: s.forRole ?? '', questions: s.questions, url: `${url}/${s.id}` })), leftOut: [...leftOut], url },
    text: text.join('\n'),
  }
}

/** The sets without what is left out; one that has nothing else goes too. */
export const setsToMake = (sets: readonly ProposedSet[], leftOut: readonly LeftOutQuestion[]): ProposedSet[] => {
  const out = new Set(leftOut.map((l) => `${l.set}:${l.question}`))
  return sets.map((s, i) => ({ ...s, questions: s.questions.filter((_, n) => !out.has(`${i + 1}:${n + 1}`)) })).filter((s) => s.questions.length > 0)
}

export const proposeQuestionSetsTool = defineSpecsTool('propose_question_sets', async (deps, input, ctx) => {
  const place = await turnPlace(deps, ctx, 'propose_question_sets')
  if (!questionSetsToolOn(deps, ctx, place.org.id)) throw new McpToolFailure('feature_disabled', QUESTION_SETS_OFF, { flag: QUESTION_SETS_FLAG })
  const { projectId, org } = place
  return inOrg(deps, ctx, org, 'propose_question_sets', async (tx) => {
    const { scopes: _tokenScopes, ...person } = ctx.actor
    try {
      await authorizeAction(deps, tx, ctx.actor, input.sets ? 'document.suggest' : 'document.read', { projectId })
      await authorizeAction(deps, tx, person, 'document.edit', { projectId })
    } catch (err) {
      if (err instanceof SpecsForbidden) throw new McpToolFailure('forbidden', QUESTION_SETS_FORBIDDEN)
      throw err
    }
    const [project] = await tx.named('mcp.question_sets.project')<{ key: string }>`select key from spec_projects where id = ${projectId} and org_id = ${tx.orgId}`
    const url = `${projectUrl(deps, org.slug, project!.key)}/question-sets`
    const known = await knownQuestions(tx, projectId, new Date(deps.app.now()), input.sets === undefined && topicsOn(deps.app.flags, org.id, ctx.principal.userId))
    const { sets } = input
    if (sets === undefined) return knownAnswer(known, url)
    const leftOut = leftOutOf(sets, known)
    const made: QuestionSet[] = []
    for (const s of setsToMake(sets, leftOut)) {
      made.push(await createSet(tx, questionSetsEnv(deps.app), changeActorOf(ctx), projectId, { title: s.title, intro: s.intro ?? null, forRole: s.role, dueOn: null, questions: s.questions, people: [] }, 'proposed'))
    }
    return proposedSetsAnswer(sets, made, leftOut, url)
  })
}, { isTried: true })
