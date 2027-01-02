/**
 * Whether an answer out of the tables of a company was right (DAT-6, docs/agents/questions.md, "Was that right?"): somebody tries an agent in Studio, and
 * says it below the answer. The same work stands behind `studio.gaps.dat`.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId:
 *
 * GET     /tries/chats/:chatId/marks   studio.answers.ofChat    studio.project.view    what people said about the answers of a conversation
 * PUT     /tries/:tryId/mark           studio.answers.mark      studio.package.edit    says it, or says something else than before
 * DELETE  /tries/:tryId/mark           studio.answers.unmark    studio.package.edit    takes it back
 * GET     /answers/not-right           studio.answers.notRight  studio.project.view    what was not right and nobody has looked at yet
 * POST    /answers/not-right/:markId/done   studio.answers.done   studio.entry.approve   somebody has looked at it
 * GET     /examples                    studio.examples.list     studio.project.view    the examples of right answers, and how often a try used each
 *
 * A right answer becomes a draft in the business map, an entry of the kind `example`: somebody has to approve it before an agent gets it. One that was
 * not right goes to whoever answers for the meaning of the number or the table, in the business map of the project.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { STUDIO_MAP_STATES, StudioMapKey } from './studio-map.ts'
import { STUDIO_PACKAGE_WORK, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'

export const STUDIO_ANSWER_LIMITS = {
  /** Characters of what somebody writes about an answer that was not right. */
  words: 1_000,
  /** Characters of a question, as `PACKAGE_LIMITS.exampleQuestion` of the format. */
  question: 2_000,
  /** Entries of the map that one answer can be about. */
  about: 20,
  /** People who are told of one answer that was not right. */
  told: 20,
  /** Answers that were not right in one part of the list. */
  list: 50,
  /** Examples in one part of the list. */
  examples: 50,
  /** Days after which what somebody said is deleted, when nobody has to look at it any more. */
  days: 30,
  /** Days after which an answer that was not right is deleted, although nobody looked at it. */
  openDays: 365,
} as const
const L = STUDIO_ANSWER_LIMITS

/** What was wrong: the number itself, the time that it is about, or which rows count. */
export const STUDIO_NOT_RIGHT = ['number', 'time', 'rows'] as const
export type StudioNotRight = (typeof STUDIO_NOT_RIGHT)[number]

const Words = z.string().trim().max(L.words)
const Question = z.string().trim().min(1).max(L.question)
/** The key of a step of the try, or of the read in it that gave the rows, as the try tells them. */
const Key = z.string().min(1).max(2_000)
const answer = { step: Key, read: Key }

export const StudioMarkAnswer = z.discriminatedUnion('right', [
  z.strictObject({
    right: z.literal(true), ...answer,
    /** The question as somebody asks it who has said nothing before. Left out: the message itself. */
    question: Question.optional(),
  }),
  z.strictObject({ right: z.literal(false), ...answer, what: z.enum(STUDIO_NOT_RIGHT), words: Words.default('') }),
])
export type StudioMarkAnswer = z.input<typeof StudioMarkAnswer>

/** An entry of the map with its title. `title` null: the map does not have it any more. */
const Named = StudioMapKey.extend({ title: z.string().nullable() })

export const StudioAnswerMark = z.strictObject({
  id: Id,
  tryId: Id,
  /** Which answer of the try it is about. */
  read: Key,
  right: z.boolean(),
  what: z.enum(STUDIO_NOT_RIGHT).nullable(),
  /** What the person wrote about it. */
  words: z.string(),
  by: StudioPerson.nullable(),
  /** The caller said it. */
  mine: z.boolean(),
  at: Timestamp,
  /** Of a right answer: the example that came of it, or the one that it follows already. `state` null: nobody finds it in the map any more. */
  example: Named.extend({ state: z.enum(STUDIO_MAP_STATES).nullable(), isNew: z.boolean() }).nullable(),
  /** Of one that was not right: the numbers and tables whose meaning it is about. */
  about: z.array(Named).max(L.about),
  /** Of one that was not right: whoever answers for these entries, or where nobody does, those who may approve in the project. */
  goesTo: z.array(StudioPerson).max(L.told),
  /** Somebody has looked at it. */
  done: z.strictObject({ by: StudioPerson.nullable(), at: Timestamp }).nullable(),
})
export type StudioAnswerMark = z.infer<typeof StudioAnswerMark>

export const StudioAnswerNotRight = StudioAnswerMark.pick({ id: true, by: true, at: true, words: true, about: true }).extend({
  what: z.enum(STUDIO_NOT_RIGHT),
  question: z.string(),
  /** What the agent asked for: the query over the names of the map. */
  query: z.string(),
  /** The version of the project that was tried. */
  version: z.number().int().min(1),
  /** The conversation, as long as it is there. */
  chatId: Id.nullable(),
})
export type StudioAnswerNotRight = z.infer<typeof StudioAnswerNotRight>

export const StudioAnswersNotRight = z.strictObject({
  /** The newest first. */
  answers: z.array(StudioAnswerNotRight).max(L.list),
  /** All of them. */
  total: z.number().int().min(0),
  /** The caller can say that they are done. */
  mayEnd: z.boolean(),
})
export type StudioAnswersNotRight = z.infer<typeof StudioAnswersNotRight>

export const StudioExample = z.strictObject({
  id: z.string(),
  title: z.string(),
  question: z.string(),
  state: z.enum(STUDIO_MAP_STATES),
  /** How many answers of tries followed it in the last 30 days. */
  used: z.number().int().min(0),
  /** False: its query does not fit the map any more, such as one with a column that is never asked. No agent gets it then. */
  fits: z.boolean(),
})
export type StudioExample = z.infer<typeof StudioExample>

export const StudioExamples = z.strictObject({
  /** Those that agents follow first, the most used one before the others, and then those that wait. */
  examples: z.array(StudioExample).max(L.examples),
  total: z.number().int().min(0),
  /** How many of them wait for an approval, whatever was searched. */
  waiting: z.number().int().min(0),
})
export type StudioExamples = z.infer<typeof StudioExamples>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PATH = '/api/v1/orgs/:orgId/studio/projects/:projectId'
const Try = ProjectParams.extend({ tryId: Id })

export const STUDIO_ANSWER_ROUTES = {
  'studio.answers.ofChat': defineRoute({
    id: 'studio.answers.ofChat', method: 'GET', path: `${PATH}/tries/chats/:chatId/marks`, params: ProjectParams.extend({ chatId: Id }), response: z.strictObject({ marks: z.array(StudioAnswerMark) }), ...studioRead,
  }),
  /** Another word of the same person about the same answer takes the place of the one before. */
  'studio.answers.mark': defineRoute({ id: 'studio.answers.mark', ...STUDIO_PACKAGE_WORK, method: 'PUT', repeatable: true, path: `${PATH}/tries/:tryId/mark`, params: Try, body: StudioMarkAnswer, response: StudioAnswerMark, ...studioPeople('marks') }),
  'studio.answers.unmark': defineRoute({ id: 'studio.answers.unmark', method: 'DELETE', repeatable: true, path: `${PATH}/tries/:tryId/mark`, params: Try, query: z.strictObject({ read: Key }), response: z.strictObject({}), ...studioPeople('marks') }),
  'studio.answers.notRight': defineRoute({
    id: 'studio.answers.notRight', method: 'GET', path: `${PATH}/answers/not-right`, params: ProjectParams,
    /** `about`: only those about this entry, such as `number/turnover`. */
    query: z.strictObject({ about: z.string().max(200).regex(/^(?:number|object)\/[a-z0-9][a-z0-9-]*$/).optional() }), response: StudioAnswersNotRight, ...studioRead,
  }),
  'studio.answers.done': defineRoute({ id: 'studio.answers.done', method: 'POST', repeatable: true, path: `${PATH}/answers/not-right/:markId/done`, params: ProjectParams.extend({ markId: Id }), response: z.strictObject({}), ...studioPeople('marks') }),
  'studio.examples.list': defineRoute({
    id: 'studio.examples.list', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PATH}/examples`, params: ProjectParams,
    query: z.strictObject({ search: z.string().trim().max(200).default(''), limit: z.coerce.number().int().min(1).max(L.examples).default(L.examples) }), response: StudioExamples, ...studioRead,
  }),
} as const
