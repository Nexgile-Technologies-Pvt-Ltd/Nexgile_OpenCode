/**
 * KNW-4: what a meeting decided, and where in the project it belongs (docs/specs/knowledge.md#what-a-meeting-decided; service:
 * `apps/platform-api/src/specs/meetings`). Below `/orgs/:orgId/spec-projects/:projectId/meetings/:fileId`, for a file of Knowledge that
 * has a text: a recording that was written down, a transcript, typed notes, a picture with a description.
 *
 * GET    /                 specs.meetings.get      what was found, as the person who asks may see it
 * POST   /read             specs.meetings.read     an agent reads the file; goes on where a reading stopped
 * PATCH  /points/:pointId  specs.meetings.update   another place for a point, or without its tick
 * POST   /suggest          specs.meetings.suggest  the points become suggestions, new pages and work items
 *
 * SOU-4, in full depth (docs/specs/knowledge.md#what-a-decision-needs): a decision brings every criterion it needs, and what nobody said is a
 * question. While `specs.full_depth` is off, `criteria`, `questions` and `pages` are empty, `cases` is null, and these three answer 403:
 *
 * POST   /cases                   specs.meetings.cases   an agent goes through the cases of the decisions where that is still to do
 * PATCH  /questions/:questionId   specs.meetings.answer  an answer, which becomes a criterion; skipped; or open again
 * POST   /ask                     specs.meetings.ask     the questions become a set of questions to people (SCP-6), which somebody sends
 *
 * Reading changes nothing in the project. A file has one reading in a project, which everybody shares: what one person suggested is
 * done for everybody, and two presses at once make one suggestion. A person needs a role on the project and must be able to open the file.
 * A point whose page they may not suggest in goes as a question to somebody who may.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { AgentPrice } from './specs-agent-price.ts'
import { SpecDocumentKindSchema } from './specs.ts'

export const MEETING_LIMITS = {
  /** Points of a meeting, over all its parts. */
  points: 400,
  /** Points of one press. */
  suggest: 100,
  titleChars: 200,
  folderNames: 6,
  folderChars: 80,
  textChars: 2000,
  shortChars: 200,
  quoteChars: 1000,
  nameChars: 200,
  whyChars: 200,
  /** Criteria of one decision beside its own statement, and questions about it: those of the agent's last answer and those that people answered before. */
  criteria: 60,
  questions: 40,
  questionChars: 500,
  answers: 4,
  answerChars: 500,
  /** Questions that go to people in one step. */
  ask: 30,
} as const
const L = MEETING_LIMITS

/**
 * `change`, `add`, `remove`: a statement of a page is worded differently, is new, or goes. `page`: no page was about it. `against`: the
 * page says the opposite. `todo`: somebody has to do something. `discussed`: talked about and not decided.
 */
export const MEETING_POINT_KINDS = ['change', 'add', 'remove', 'page', 'against', 'todo', 'discussed'] as const
export type MeetingPointKind = (typeof MEETING_POINT_KINDS)[number]

/** `dropped`: a later part of the meeting took it back. `asked`: somebody who may suggest there was asked. */
export const MEETING_POINT_STATES = ['open', 'asked', 'done', 'dropped'] as const
export type MeetingPointState = (typeof MEETING_POINT_STATES)[number]

/**
 * Why a point could not be written. `changed`: the statement reads differently since the meeting was read. `there`: the page says it
 * already. `words_gone`: the file does not have the words any more. `page_gone`: the page was deleted, or the person may not open it. `full`: a limit of the page or the project.
 * `not_allowed`: nobody was found who may suggest there. `personal_data`: the organisation does not take the text. Of a criterion that a decision
 * needs: `waits`: it belongs below something new that nobody accepted yet; `declined`: that was rejected.
 */
export const MEETING_POINT_PROBLEMS = ['changed', 'there', 'words_gone', 'page_gone', 'full', 'not_allowed', 'personal_data', 'failed', 'waits', 'declined'] as const
export type MeetingPointProblem = (typeof MEETING_POINT_PROBLEMS)[number]

const Person = z.strictObject({ id: Id.nullable(), name: z.string().max(L.nameChars).nullable() })
const FolderNames = z.array(z.string().max(L.folderChars)).max(20)

export const MeetingPlace = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('page'),
    documentId: Id,
    kind: SpecDocumentKindSchema,
    specSlug: z.string().max(200).nullable(),
    /** A document of the project by its name; null for a spec's document. */
    name: z.string().max(200).nullable(),
    title: z.string().max(L.titleChars),
    /** The folders it is in, from the top. */
    folder: FolderNames,
    /** The statement or the heading there; null: at the end. */
    at: z.string().max(200).nullable(),
  }),
  /** Only a time was decided, and it is about a phase of the plan. */
  z.strictObject({ type: z.literal('phase'), phaseId: Id, name: z.string().max(100) }),
  z.strictObject({ type: z.literal('new'), title: z.string().max(L.titleChars), folder: FolderNames, /** How many of `folder` are there already. */ foldersThere: z.number().int().min(0) }),
])
export type MeetingPlace = z.infer<typeof MeetingPlace>

export const MEETING_RESULT_TYPES = ['suggestion', 'comment', 'page', 'work_item', 'phase'] as const

/** `sent`: it is in a set of questions to people. */
export const MEETING_QUESTION_STATES = ['open', 'answered', 'sent', 'skipped'] as const
export type MeetingQuestionState = (typeof MEETING_QUESTION_STATES)[number]

/** SOU-4: what a decision leaves open and nobody in the meeting said. */
export const MeetingQuestion = z.strictObject({
  id: Id,
  /** The case of the project's list that asks it. */
  case: z.string().max(80).nullable(),
  text: z.string().max(L.questionChars),
  /** Possible answers, each with the criterion that it makes. */
  answers: z.array(z.strictObject({ answer: z.string().max(L.answerChars), text: z.string().max(L.textChars) })).max(L.answers),
  state: z.enum(MEETING_QUESTION_STATES),
  /** The answer that was given; it stands among `criteria` with this question's id. */
  answer: z.string().max(L.answerChars).nullable(),
  answeredBy: Person.nullable(),
  answeredAt: Timestamp.nullable(),
  /** The set of questions to people that it is in. */
  setId: Id.nullable(),
})
export type MeetingQuestion = z.infer<typeof MeetingQuestion>

/**
 * How far an agent is with the cases of a decision. `none`: nobody asked it to. `waiting`: the meeting is still read, or other work comes first.
 * `stopped`: `problem` says why, and somebody can press again.
 */
export const MEETING_CASES_STATES = ['none', 'waiting', 'looking', 'stopped', 'done'] as const
export const MeetingCases = z.strictObject({
  state: z.enum(MEETING_CASES_STATES),
  problem: z.strictObject({ code: z.string().max(60), reason: z.string().max(60).nullable() }).nullable(),
})
export type MeetingCases = z.infer<typeof MeetingCases>

const PointResult = z.strictObject({
  type: z.enum(MEETING_RESULT_TYPES),
  id: Id,
  /** A work item's key. */
  key: z.string().max(40).nullable(),
  status: z.enum(['pending', 'accepted', 'rejected', 'open', 'resolved', 'gone']),
})

/** SOU-4: a criterion that a decision needs besides its own statement: a new one, one that changes, or one that no longer holds. */
export const MeetingCriterion = z.strictObject({
  id: Id,
  kind: z.enum(['add', 'change', 'remove']),
  state: z.enum(MEETING_POINT_STATES),
  ticked: z.boolean(),
  /** Null: beside the statement of its decision, wherever that goes. */
  place: MeetingPlace.nullable(),
  /** It says what the page is not about: a line, and no criterion. */
  isOutside: z.boolean(),
  was: z.string().max(L.textChars).nullable(),
  text: z.string().max(L.textChars),
  case: z.string().max(80).nullable(),
  /** The words of the meeting that say it; of an answer the question with it. */
  quote: z.string().max(L.quoteChars),
  second: z.number().int().min(0).nullable(),
  speaker: z.string().max(L.nameChars).nullable(),
  /** The question that it answers: asked, not said. */
  questionId: Id.nullable(),
  maySuggest: z.boolean(),
  result: PointResult.nullable(),
  problem: z.enum(MEETING_POINT_PROBLEMS).nullable(),
  doneBy: Person.nullable(),
  /** Somebody who may suggest there was asked to. */
  asked: z.strictObject({ who: Person, by: Person }).nullable(),
})
export type MeetingCriterion = z.infer<typeof MeetingCriterion>

export const MeetingPoint = z.strictObject({
  id: Id,
  kind: z.enum(MEETING_POINT_KINDS),
  state: z.enum(MEETING_POINT_STATES),
  ticked: z.boolean(),
  /** Null for what has no place: something to do, or something that was only talked about. */
  place: MeetingPlace.nullable(),
  /** The statement as it stood when the meeting was read; null for a new one. */
  was: z.string().max(L.textChars).nullable(),
  /** Empty for a page without a statement yet, and where only a time was decided. */
  text: z.string().max(L.textChars),
  short: z.string().max(L.shortChars),
  /** "Not before February": a note on the phase, never a statement. */
  notBefore: z.string().max(L.nameChars).nullable(),
  phase: z.strictObject({ id: Id, name: z.string().max(100) }).nullable(),
  /** Who has to do it. */
  who: z.string().max(L.nameChars).nullable(),
  /** The words of the meeting, when they were said (seconds from the beginning; null in notes without times) and by whom. */
  quote: z.string().max(L.quoteChars),
  second: z.number().int().min(0).nullable(),
  speaker: z.string().max(L.nameChars).nullable(),
  /** When the meeting took it back. */
  droppedSecond: z.number().int().min(0).nullable(),
  /** The person may suggest there; a point of theirs goes as a question to somebody else otherwise. */
  maySuggest: z.boolean(),
  /** What a press made of it. `status`: of a suggestion or a comment, as it is now. */
  result: PointResult.nullable(),
  problem: z.enum(MEETING_POINT_PROBLEMS).nullable(),
  doneBy: Person.nullable(),
  /** Who was asked to look at it, and by whom. */
  asked: z.strictObject({ who: Person, by: Person }).nullable(),
  /** SOU-4: why a new page or a new statement belongs at this place, in a few words. */
  why: z.string().max(L.whyChars).nullable(),
  /** SOU-4: it says what the page is not about: a line, and no criterion. */
  isOutside: z.boolean(),
  /** What the decision needs besides, and what it leaves open. */
  criteria: z.array(MeetingCriterion).max(L.criteria),
  questions: z.array(MeetingQuestion).max(L.questions),
  /** Null for what needs no criteria: something to do, something that was only said, a time, and what the meeting took back. */
  cases: MeetingCases.nullable(),
})
export type MeetingPoint = z.infer<typeof MeetingPoint>

/** `reading`: an agent reads it. `stopped`: it ended before the end of the text; what was found until then stays. `done`: all of it was read. */
export const MEETING_READING_STATES = ['reading', 'stopped', 'done'] as const

export const MeetingReading = z.strictObject({
  id: Id,
  state: z.enum(MEETING_READING_STATES),
  parts: z.number().int().min(1),
  partsRead: z.number().int().min(0),
  /** How far that is, in seconds, where the text has times. */
  untilSecond: z.number().int().min(0).nullable(),
  ofSecond: z.number().int().min(0).nullable(),
  /** The text is longer than what is read of one meeting. */
  isCut: z.boolean(),
  /** Points that were left out, because nobody said the words that the agent named. */
  leftOut: z.number().int().min(0),
  /** The file has a newer text than the one that was read. */
  isOld: z.boolean(),
  jobId: Id.nullable(),
  startedAt: Timestamp,
  startedBy: Person.nullable(),
  /** Why it stopped: the `errorCode` of the agent job, or the code of the refusal with its reason. */
  problem: z.strictObject({ code: z.string().max(60), reason: z.string().max(60).nullable() }).nullable(),
})
export type MeetingReading = z.infer<typeof MeetingReading>

/** Why the file cannot be read for the person: it has no text (yet), only they can open it, or their role does not let them ask an agent. */
export const MEETING_NOT_READABLE = ['no_text', 'private', 'role'] as const

export const MeetingPoints = z.strictObject({
  fileId: Id,
  /** Null: nobody had it read for this project yet. */
  reading: MeetingReading.nullable(),
  points: z.array(MeetingPoint).max(MEETING_LIMITS.points),
  /** Null: the person can have it read. */
  notReadable: z.enum(MEETING_NOT_READABLE).nullable(),
  /** The person may suggest at least one of the points, or anything in the project: they set ticks, choose places and press. */
  mayTake: z.boolean(),
  /** Not everybody of the project may open the file, and what is suggested from it is for all of them. */
  isRestricted: z.boolean(),
  /** What reading it costs, in US dollars; null once somebody had it read, and for who cannot. */
  price: AgentPrice.nullable(),
  /** SOU-4: how many statements the pages of the points have now. */
  pages: z.array(z.strictObject({ documentId: Id, criteria: z.number().int().min(0) })).max(2_000),
  /** The person may send questions to people. */
  mayAsk: z.boolean(),
})
export type MeetingPoints = z.infer<typeof MeetingPoints>

export const ReadMeetingBody = z.strictObject({
  /** From the beginning: what is still open is found anew, and what became something stays. Without it a stopped reading goes on. */
  again: z.boolean().default(false),
})
export type ReadMeetingBody = z.input<typeof ReadMeetingBody>

const Name = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\u0000-\u001f\u007f/\\]*$/, 'must be one line without a slash').refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

export const UpdateMeetingPointBody = z
  .strictObject({
    ticked: z.boolean().optional(),
    place: z.discriminatedUnion('type', [z.strictObject({ type: z.literal('page'), documentId: Id }), z.strictObject({ type: z.literal('new'), title: Name(120), folder: z.array(Name(L.folderChars)).max(L.folderNames) })]).optional(),
  })
  .refine((b) => b.ticked !== undefined || b.place !== undefined, { message: 'must change at least one field' })
export type UpdateMeetingPointBody = z.input<typeof UpdateMeetingPointBody>

export const SuggestMeetingPointsBody = z.strictObject({ points: z.array(Id).min(1).max(L.suggest) })
export type SuggestMeetingPointsBody = z.input<typeof SuggestMeetingPointsBody>

/** `points`: these decisions, also those that an agent went through already. Without it: every decision where it is still to do. */
export const MeetingCasesBody = z.strictObject({ points: z.array(Id).min(1).max(L.suggest).optional() })
export type MeetingCasesBody = z.input<typeof MeetingCasesBody>

/** The answer that the person saw, null for none: when somebody else gave another one since, nothing changes, 409 `conflict` with the reason `changed_meanwhile` and the `answer` of `now`. */
const SeenAnswer = { was: z.strictObject({ answer: z.string().max(10_000).nullable() }).optional() }
/** `chosen`: one of `answers`, from 0. `other`: in the person's own words. `none`: the question is open again. */
export const AnswerMeetingQuestionBody = z.discriminatedUnion('answer', [
  z.strictObject({ answer: z.literal('chosen'), choice: z.number().int().min(0).max(L.answers - 1), ...SeenAnswer }),
  z.strictObject({
    answer: z.literal('other'),
    words: z
      .string()
      .trim()
      .min(1)
      .max(L.answerChars)
      .regex(/^[^\u0000-\u001f\u007f]*$/, 'must be one line')
      .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
    ...SeenAnswer,
  }),
  z.strictObject({ answer: z.literal('skip'), ...SeenAnswer }),
  z.strictObject({ answer: z.literal('none'), ...SeenAnswer }),
])
export type AnswerMeetingQuestionBody = z.input<typeof AnswerMeetingQuestionBody>

export const AskMeetingQuestionsBody = z.strictObject({ questions: z.array(Id).min(1).max(L.ask).refine((q) => new Set(q).size === q.length, { message: 'must not repeat a question' }) })
export type AskMeetingQuestionsBody = z.input<typeof AskMeetingQuestionsBody>

const FileParams = z.strictObject({ orgId: Id, projectId: Id, fileId: Id })
const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/meetings/:fileId'
const common = { auth: 'session', scope: 'org', response: MeetingPoints } as const

export const SPECS_MEETINGS_ROUTES = {
  'specs.meetings.get': defineRoute({ id: 'specs.meetings.get', method: 'GET', path: PATH, params: FileParams, ...common }),
  'specs.meetings.read': defineRoute({ id: 'specs.meetings.read', method: 'POST', path: `${PATH}/read`, params: FileParams, ...common, body: ReadMeetingBody }),
  'specs.meetings.update': defineRoute({ id: 'specs.meetings.update', method: 'PATCH', path: `${PATH}/points/:pointId`, params: FileParams.extend({ pointId: Id }), ...common, body: UpdateMeetingPointBody }),
  'specs.meetings.suggest': defineRoute({ id: 'specs.meetings.suggest', method: 'POST', path: `${PATH}/suggest`, params: FileParams, ...common, body: SuggestMeetingPointsBody }),
  'specs.meetings.cases': defineRoute({ id: 'specs.meetings.cases', method: 'POST', path: `${PATH}/cases`, params: FileParams, ...common, body: MeetingCasesBody }),
  'specs.meetings.answer': defineRoute({ id: 'specs.meetings.answer', method: 'PATCH', path: `${PATH}/questions/:questionId`, params: FileParams.extend({ questionId: Id }), ...common, body: AnswerMeetingQuestionBody }),
  'specs.meetings.ask': defineRoute({ id: 'specs.meetings.ask', method: 'POST', path: `${PATH}/ask`, params: FileParams, ...common, body: AskMeetingQuestionsBody }),
} as const
