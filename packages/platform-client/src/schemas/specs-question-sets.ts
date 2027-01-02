/**
 * Questions for each role, answered in their own time (SCP-6, docs/specs/question-sets.md). A set is what one role is
 * asked: up to 30 questions, for members of the organisation and for people outside it. Everybody sees their own questions
 * only and answers them one at a time on a page without the rest of the product. The answers of everybody to the same
 * question then stand side by side: the same answer becomes a suggested requirement with these people as its source,
 * different ones an open point with who said what.
 *
 * For people who may edit the project's documents (`specs.document.edit`):
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets                        specs.questionSets.list
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets                        specs.questionSets.create
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets/send                   specs.questionSets.send     several in one step
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets/:setId                 specs.questionSets.get
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets/:setId                 specs.questionSets.save     until it is sent
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets/:setId                 specs.questionSets.delete   until it is sent
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets/:setId/close           specs.questionSets.close
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets/:setId/until           specs.questionSets.until    another last day; opens a closed one again
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets/:setId/people          specs.questionSets.addPerson
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets/:setId/people/:personId            specs.questionSets.removePerson
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/question-sets/:setId/people/:personId/reminders  specs.questionSets.remind
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/question-answers                     specs.questionAnswers.list
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/question-answers/outcomes            specs.questionAnswers.settle
 *
 * For whoever is asked:
 *
 * GET    /api/v1/orgs/:orgId/question-sets/:setId/mine                                     specs.questionSets.mine     a member of the organisation, their own
 * PUT    /api/v1/orgs/:orgId/question-asks/:askId                                          specs.questionSets.answer   the same
 * GET    /api/v1/orgs/:orgId/guest/question-sets                                           guest.questionSets.list     a guest, their own
 * GET    /api/v1/orgs/:orgId/guest/question-sets/:setId                                    guest.questionSets.get
 * PUT    /api/v1/orgs/:orgId/guest/question-asks/:askId                                    guest.questionSets.answer
 *
 * Asking somebody outside the organisation needs `specs.members.manage` too, and the organisation's rules for guests
 * hold (docs/specs/guests.md). An answer can be changed until the set is closed: by a person, or with the end of its
 * last day.
 *
 * Refusals: 404 for a set or a question of somebody else, 409 `version_conflict` for a set that somebody changed
 * meanwhile, 409 `conflict` with `details.reason` (`already_sent`, `not_sent`, `closed`, `reminded_today`, `not_ready` with
 * `details.sets`),
 * 409 `stale_revision` when an answer came after the ones a person settles, 422 `limit_reached`, 403 `feature_disabled`
 * while `specs.question_sets` is off.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Email, Id, noBidiControls, Timestamp } from './common.ts'
import { OPEN_POINT_STATES } from './specs-open-point-kinds.ts'
import { openQuestionKey } from './specs-open-points.ts'
import { SUGGESTION_STATUSES } from './specs-suggestions.ts'

export const QUESTION_SET_LIMITS = {
  titleChars: 200,
  introChars: 4_000,
  roleChars: 100,
  /** Questions of one set, and of one that an agent proposes. */
  questions: 30,
  agentQuestions: 15,
  questionChars: 500,
  helpChars: 1_000,
  optionsMin: 2,
  optionsMax: 12,
  optionChars: 200,
  unitChars: 40,
  becomesChars: 1_000,
  /** People of one set. */
  people: 30,
  /** Sets sent in one step. */
  sendAtOnce: 30,
  /** Sets an agent proposes in one call. */
  proposedAtOnce: 10,
  /** Sets of a project, and those of them that an agent proposed and nobody sent. */
  perProject: 500,
  proposed: 50,
  /** The last day of an answer is at most this far away. */
  daysMax: 366,
  otherChars: 500,
  wordsChars: 4_000,
  noteChars: 2_000,
  whoChars: 200,
  numberMax: 1_000_000_000_000,
  /** Questions one answer of `specs.questionAnswers.list` holds, those of the newest sets. */
  answersListed: 500,
  requirementTitleChars: 200,
  requirementChars: 1_000,
} as const
const L = QUESTION_SET_LIMITS

/** Where the answer goes in the requirement that a question makes. */
export const ANSWER_PLACE = '{answer}'

/** The open point that answers make when they differ is named by this and the question; each of its sides says the question and one answer. */
export const ANSWERS_DIFFER = 'People answered differently:'

export const QUESTION_KINDS = ['choice', 'choices', 'text', 'number'] as const
export type QuestionKind = (typeof QUESTION_KINDS)[number]
export const QUESTION_SET_STATES = ['proposed', 'draft', 'open', 'closed'] as const
export type QuestionSetState = (typeof QUESTION_SET_STATES)[number]

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    // a refinement and not a pattern: an agent's tool takes these too, and not every client reads \p in a pattern
    .refine((t) => !/[\p{Cc}\u2028\u2029]/u.test(t), { message: 'must be one line without control characters' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const words = (max: number) => z.string().trim().min(1).max(max).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Day = z.iso.date()
const Name = z.string().max(200).nullable()
const Count = z.number().int().min(0)
const Digest = z.string().regex(/^[0-9a-f]{64}$/)

/** The same option twice, by what a person reads. */
const alike = (text: string) => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

export const QuestionInput = z
  .strictObject({
    kind: z.enum(QUESTION_KINDS),
    text: line(L.questionChars),
    /** Why it is asked, or what an answer looks like. */
    help: words(L.helpChars).optional(),
    /** For `choice` and `choices`; "something else" is always offered beside them. */
    options: z
      .array(line(L.optionChars))
      .min(L.optionsMin)
      .max(L.optionsMax)
      .refine((o) => new Set(o.map(alike)).size === o.length, { message: 'must not repeat an option' })
      .optional(),
    /** What a number counts: days, orders a day, EUR. */
    unit: line(L.unitChars).optional(),
    /** The requirement that the answer makes, with `{answer}` in its place. */
    becomes: line(L.becomesChars)
      .refine((t) => t.includes(ANSWER_PLACE), { message: `must have ${ANSWER_PLACE} where the answer goes` })
      .optional()
      .describe(`The requirement an answer makes, with ${ANSWER_PLACE} in its place`),
    /** The requirements document the answer belongs into. */
    documentId: Id.optional().describe('The requirements it belongs into'),
    /** The number of the open point it comes from. */
    openPoint: z.number().int().min(1).max(1_000_000).optional().describe('12 for OP-12'),
  })
  .refine((q) => (q.options !== undefined) === (q.kind === 'choice' || q.kind === 'choices'), { message: 'belongs to a question with a choice', path: ['options'] })
  .refine((q) => q.unit === undefined || q.kind === 'number', { message: 'belongs to a question for a number', path: ['unit'] })
export type QuestionInput = z.infer<typeof QuestionInput>
/** The same question, as its answers are put side by side later: without capitals, spaces and the mark at its end. */
const questionKey = (q: QuestionInput) => JSON.stringify([q.kind, openQuestionKey(q.text), (q.options ?? []).map(openQuestionKey), openQuestionKey(q.unit ?? '')])

/** A set as an agent proposes it: for a role in words, never for a person. */
export const ProposedQuestionSet = z.strictObject({
  title: line(L.titleChars),
  role: line(L.roleChars).describe('Who can know: Dispatch, Works council'),
  intro: words(L.introChars).optional().describe('What they need to know first; strangers may read it'),
  questions: z.array(QuestionInput).min(1).max(L.agentQuestions).refine((q) => new Set(q.map(questionKey)).size === q.length, { message: 'must not ask a question twice' }),
})

/** Who is asked: a member of the organisation, or somebody outside it by their address. */
export const AskedInput = z.union([z.strictObject({ userId: Id }), z.strictObject({ email: Email })])
export type AskedInput = z.infer<typeof AskedInput>
/** `questionIds`: of the set, the ones they are asked; all of them without it. */
const some = { questionIds: z.array(Id).min(1).max(L.questions).optional() } as const
export const AskPersonBody = z.union([z.strictObject({ userId: Id, ...some }), z.strictObject({ email: Email, ...some })])
export type AskPersonBody = z.infer<typeof AskPersonBody>
const askedKey = (p: AskedInput) => ('userId' in p ? p.userId : p.email.trim().toLowerCase())

export const QuestionSetBody = z.strictObject({
  title: line(L.titleChars),
  /** What the people read before the questions. People outside the organisation read it too. */
  intro: words(L.introChars).nullable().default(null),
  /** Whom it is for, in words: Dispatch, the workshop. */
  forRole: line(L.roleChars).nullable().default(null),
  dueOn: Day.nullable().default(null),
  questions: z
    .array(QuestionInput)
    .max(L.questions)
    .refine((q) => new Set(q.map(questionKey)).size === q.length, { message: 'must not ask a question twice' })
    .default([]),
  people: z
    .array(AskedInput)
    .max(L.people)
    .refine((p) => new Set(p.map(askedKey)).size === p.length, { message: 'must not name a person twice' })
    .default([]),
})
export type QuestionSetBody = z.input<typeof QuestionSetBody>
/** `updatedAt`: the set as the person read it. */
export const SaveQuestionSetBody = QuestionSetBody.extend({ updatedAt: Timestamp })
export type SaveQuestionSetBody = z.input<typeof SaveQuestionSetBody>

export const SendQuestionSetsBody = z.strictObject({
  sets: z
    .array(z.strictObject({ id: Id, updatedAt: Timestamp }))
    .min(1)
    .max(L.sendAtOnce)
    .refine((s) => new Set(s.map((x) => x.id)).size === s.length, { message: 'must not repeat a set' }),
  /** The last day of an answer for those that have none. */
  dueOn: Day.optional(),
})
export type SendQuestionSetsBody = z.infer<typeof SendQuestionSetsBody>
/** `outside`: how many of the people are outside the organisation and got a link by email. */
export const SentQuestionSets = z.strictObject({ sets: Count, people: Count, outside: Count })
export type SentQuestionSets = z.infer<typeof SentQuestionSets>

/** What keeps a set from being sent. `person_left`: somebody in it is no member any more. */
export const QUESTION_SET_GAPS = ['no_questions', 'no_people', 'person_left', 'no_date', 'date_over'] as const
export type QuestionSetGap = (typeof QUESTION_SET_GAPS)[number]

const DocumentName = z.strictObject({ id: Id, title: z.string().max(4_000) })
/** A requirements document of the project, and the spec it is in. */
const RequirementsDocument = DocumentName.extend({ specSlug: z.string().max(200).nullable() })
const Question = z.strictObject({
  id: Id,
  kind: z.enum(QUESTION_KINDS),
  text: z.string().max(L.questionChars),
  help: z.string().max(L.helpChars).nullable(),
  options: z.array(z.string().max(L.optionChars)).max(L.optionsMax),
  unit: z.string().max(L.unitChars).nullable(),
  becomes: z.string().max(L.becomesChars).nullable(),
  document: DocumentName.nullable(),
  openPoint: z.number().int().nullable(),
})

/**
 * How far somebody is. `not_asked`: the set is not sent. `invited`: outside the organisation, and the link was not opened
 * yet. `gone`: they cannot answer any more, because they left, their account or their access is gone, or they were taken out.
 */
export const ASKED_STATES = ['not_asked', 'invited', 'waiting', 'started', 'done', 'gone'] as const
export type AskedState = (typeof ASKED_STATES)[number]
export const AskedPerson = z.strictObject({
  id: Id,
  userId: Id.nullable(),
  name: Name,
  /** The address of somebody outside the organisation. */
  email: z.string().max(320).nullable(),
  outside: z.boolean(),
  state: z.enum(ASKED_STATES),
  questions: Count,
  answered: Count,
  /** Who said that this person knows. */
  passedByName: Name,
  lastAnswerAt: Timestamp.nullable(),
  /** When they were reminded last; a person is reminded once a day at most. */
  remindedAt: Timestamp.nullable(),
})
export type AskedPerson = z.infer<typeof AskedPerson>

export const QuestionSetSummary = z.strictObject({
  id: Id,
  state: z.enum(QUESTION_SET_STATES),
  title: z.string().max(L.titleChars),
  forRole: z.string().max(L.roleChars).nullable(),
  dueOn: Day.nullable(),
  questions: Count,
  people: Count,
  /** People who answered everything. */
  done: Count,
  /** How many answers there are, of how many. */
  answers: Count,
  asked: Count,
  gaps: z.array(z.enum(QUESTION_SET_GAPS)),
  createdByName: Name,
  sentByName: Name,
  sentAt: Timestamp.nullable(),
  /** `early`: a person closed it; else its last day was over. */
  closed: z.strictObject({ at: Timestamp, early: z.boolean() }).nullable(),
  updatedAt: Timestamp,
})
export type QuestionSetSummary = z.infer<typeof QuestionSetSummary>

export const QuestionSet = QuestionSetSummary.extend({
  intro: z.string().max(L.introChars).nullable(),
  items: z.array(Question).max(L.questions),
  asks: z.array(AskedPerson),
  /** Questions somebody gave back, with who would know in their words. One that went to a member they chose is not here: that person was asked. */
  passed: z.array(z.strictObject({ questionId: Id, personId: Id, who: z.string().max(L.whoChars).nullable(), note: z.string().max(L.noteChars).nullable() })),
})
export type QuestionSet = z.infer<typeof QuestionSet>

export const QuestionSetList = z.strictObject({
  items: z.array(QuestionSetSummary).max(L.perProject),
  /** Whether the reader may ask people outside the organisation, and whether there can be any now. */
  outside: z.enum(['yes', 'not_you', 'off']),
  /** Questions whose answers a person still has to look at. */
  toSettle: Count,
  /** The requirements documents a question can be about. */
  documents: z.array(RequirementsDocument).max(1_000),
})
export type QuestionSetList = z.infer<typeof QuestionSetList>

// ---- answering ----

const Num = z
  .number()
  .min(-L.numberMax)
  .max(L.numberMax)
  .refine((n) => Math.abs(n * 1e6 - Math.round(n * 1e6)) < 1e-3 * Math.max(1, Math.abs(n)), { message: 'has at most six decimals' })
const Note = words(L.noteChars).optional()

export const AnswerQuestionBody = z.discriminatedUnion('answer', [
  z.strictObject({
    answer: z.literal('given'),
    /** The options that were chosen, from 0; one for `choice`. */
    chosen: z
      .array(z.number().int().min(0).max(L.optionsMax - 1))
      .max(L.optionsMax)
      .refine((c) => new Set(c).size === c.length, { message: 'must not repeat an option' })
      .optional(),
    /** Something else than the options. */
    other: line(L.otherChars).optional(),
    number: Num.optional(),
    words: words(L.wordsChars).optional(),
    note: Note,
  }),
  z.strictObject({ answer: z.literal('unknown'), note: Note }),
  /** `to`: a member of the organisation, who gets the question at once. `who`: who would know, in words. */
  z.strictObject({ answer: z.literal('passed'), to: Id.optional(), who: line(L.whoChars).optional(), note: Note }),
])
export type AnswerQuestionBody = z.infer<typeof AnswerQuestionBody>

export const ASK_STATES = ['waiting', 'answered', 'unknown', 'passed'] as const
export type AskState = (typeof ASK_STATES)[number]
const Given = z.strictObject({
  chosen: z.array(z.number().int().min(0)).max(L.optionsMax),
  other: z.string().max(L.otherChars).nullable(),
  number: z.number().nullable(),
  words: z.string().max(L.wordsChars).nullable(),
})
export type GivenAnswer = z.infer<typeof Given>

/** One question as the person who is asked reads it. */
export const MyQuestion = z.strictObject({
  askId: Id,
  kind: z.enum(QUESTION_KINDS),
  text: z.string().max(L.questionChars),
  help: z.string().max(L.helpChars).nullable(),
  options: z.array(z.string().max(L.optionChars)).max(L.optionsMax),
  unit: z.string().max(L.unitChars).nullable(),
  state: z.enum(ASK_STATES),
  given: Given.nullable(),
  note: z.string().max(L.noteChars).nullable(),
  who: z.string().max(L.whoChars).nullable(),
})
export type MyQuestion = z.infer<typeof MyQuestion>

/** A set as the person who is asked reads it: the introduction and their questions, and nothing of the project. */
export const MyQuestionSet = z.strictObject({
  id: Id,
  title: z.string().max(L.titleChars),
  intro: z.string().max(L.introChars).nullable(),
  dueOn: Day,
  /** Answers are kept: it is open, its last day is not over, and its project is not read only. */
  open: z.boolean(),
  /** RPL-9: the system of its project was switched off, so nothing is answered until it is opened again. */
  readOnly: z.literal(true).optional(),
  askedByName: Name,
  items: z.array(MyQuestion).max(L.questions),
})
export type MyQuestionSet = z.infer<typeof MyQuestionSet>
export const GuestQuestionSetList = z.strictObject({
  items: z.array(z.strictObject({ id: Id, title: z.string().max(L.titleChars), dueOn: Day, questions: Count, answered: Count, readOnly: z.literal(true).optional() })).max(200),
})
export type GuestQuestionSetList = z.infer<typeof GuestQuestionSetList>

// ---- the answers side by side ----

/**
 * `waiting`: somebody still has to answer. `same`: everybody who answered says the same. `differ`: they do not. `compare`:
 * they wrote different words, and a person has to say whether they mean the same. `nobody`: nobody knows.
 */
export const ANSWER_VERDICTS = ['waiting', 'same', 'differ', 'compare', 'nobody'] as const
export type AnswerVerdict = (typeof ANSWER_VERDICTS)[number]
export const QUESTION_OUTCOMES = ['requirement', 'open_point', 'settled'] as const
export type QuestionOutcomeKind = (typeof QUESTION_OUTCOMES)[number]

export const PersonsAnswer = z.strictObject({
  askId: Id,
  setId: Id,
  personName: Name,
  email: z.string().max(320).nullable(),
  outside: z.boolean(),
  role: z.string().max(L.roleChars).nullable(),
  state: z.enum(ASK_STATES),
  given: Given.nullable(),
  /** Answers with the same number say the same. */
  group: z.number().int().min(1).nullable(),
  note: z.string().max(L.noteChars).nullable(),
  who: z.string().max(L.whoChars).nullable(),
  at: Timestamp.nullable(),
})
export type PersonsAnswer = z.infer<typeof PersonsAnswer>

export const MergedQuestion = z.strictObject({
  /** The question, in whichever sets of the project it was asked. */
  key: Digest,
  kind: z.enum(QUESTION_KINDS),
  text: z.string().max(L.questionChars),
  options: z.array(z.string().max(L.optionChars)).max(L.optionsMax),
  unit: z.string().max(L.unitChars).nullable(),
  becomes: z.string().max(L.becomesChars).nullable(),
  document: DocumentName.nullable(),
  openPoint: z.number().int().nullable(),
  sets: z.array(z.strictObject({ id: Id, title: z.string().max(L.titleChars), open: z.boolean() })),
  answers: z.array(PersonsAnswer),
  verdict: z.enum(ANSWER_VERDICTS),
  /** Stands for the answers as they are; settling names it. */
  answersKey: Digest,
  outcome: z
    .strictObject({
      kind: z.enum(QUESTION_OUTCOMES),
      at: Timestamp,
      /** Null: made because the answers differ, or by somebody whose account is gone. */
      byName: Name,
      note: z.string().max(L.noteChars).nullable(),
      openPoint: z.strictObject({ number: z.number().int(), state: z.enum(OPEN_POINT_STATES) }).nullable(),
      suggestion: z.strictObject({ id: Id, status: z.enum(SUGGESTION_STATUSES), documentId: Id }).nullable(),
      /** An answer came, or was changed, after it. */
      changedSince: z.boolean(),
    })
    .nullable(),
  /** Whether a person has to look at it now. */
  toSettle: z.boolean(),
})
export type MergedQuestion = z.infer<typeof MergedQuestion>

export const MergedQuestions = z.strictObject({
  items: z.array(MergedQuestion).max(L.answersListed),
  /** There are more questions than are listed. */
  more: z.boolean(),
  /** The requirements documents a requirement can be suggested in. */
  documents: z.array(RequirementsDocument).max(1_000),
})
export type MergedQuestions = z.infer<typeof MergedQuestions>
export const MergedQuestionsQuery = z.strictObject({ setId: Id.optional() })

export const SettleQuestionBody = z.strictObject({
  key: Digest,
  answersKey: Digest,
  outcome: z.discriminatedUnion('kind', [
    /** A suggestion for a new requirement; nothing in the document changes until a person accepts it. */
    z.strictObject({ kind: z.literal('requirement'), documentId: Id, title: line(L.requirementTitleChars), text: line(L.requirementChars) }),
    /** An open point with who said what; one that waits already gets a comment instead. */
    z.strictObject({ kind: z.literal('open_point') }),
    /** Nothing more to do, and why. */
    z.strictObject({ kind: z.literal('settled'), note: words(L.noteChars) }),
  ]),
})
export type SettleQuestionBody = z.infer<typeof SettleQuestionBody>

const PROJECT = '/api/v1/orgs/:orgId/spec-projects/:projectId'
const SETS = `${PROJECT}/question-sets`
const ONE = `${SETS}/:setId`
const PERSON = `${ONE}/people/:personId`
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const SetParams = ProjectParams.extend({ setId: Id })
const PersonParams = SetParams.extend({ personId: Id })
const OrgParams = z.strictObject({ orgId: Id })
const MineParams = OrgParams.extend({ setId: Id })
const AskParams = OrgParams.extend({ askId: Id })
const session = { auth: 'session', scope: 'org' } as const
const one = { params: SetParams, response: QuestionSet, ...session } as const

export const SPECS_QUESTION_SET_ROUTES = {
  'specs.questionSets.list': defineRoute({ id: 'specs.questionSets.list', method: 'GET', path: SETS, params: ProjectParams, response: QuestionSetList, ...session }),
  'specs.questionSets.create': defineRoute({ id: 'specs.questionSets.create', method: 'POST', path: SETS, params: ProjectParams, body: QuestionSetBody, response: QuestionSet, status: 201, idempotency: 'supported', ...session }),
  'specs.questionSets.send': defineRoute({ id: 'specs.questionSets.send', method: 'POST', path: `${SETS}/send`, params: ProjectParams, body: SendQuestionSetsBody, response: SentQuestionSets, idempotency: 'supported', ...session }),
  'specs.questionSets.get': defineRoute({ id: 'specs.questionSets.get', method: 'GET', path: ONE, ...one }),
  'specs.questionSets.save': defineRoute({ id: 'specs.questionSets.save', method: 'PUT', path: ONE, body: SaveQuestionSetBody, ...one }),
  'specs.questionSets.delete': defineRoute({ id: 'specs.questionSets.delete', method: 'DELETE', path: ONE, params: SetParams, response: z.undefined(), status: 204, ...session }),
  'specs.questionSets.close': defineRoute({ id: 'specs.questionSets.close', method: 'POST', path: `${ONE}/close`, ...one }),
  'specs.questionSets.until': defineRoute({ id: 'specs.questionSets.until', method: 'PUT', path: `${ONE}/until`, body: z.strictObject({ dueOn: Day }), ...one }),
  'specs.questionSets.addPerson': defineRoute({ id: 'specs.questionSets.addPerson', method: 'POST', path: `${ONE}/people`, body: AskPersonBody, ...one }),
  'specs.questionSets.removePerson': defineRoute({ id: 'specs.questionSets.removePerson', method: 'DELETE', path: PERSON, params: PersonParams, response: QuestionSet, ...session }),
  'specs.questionSets.remind': defineRoute({ id: 'specs.questionSets.remind', method: 'POST', path: `${PERSON}/reminders`, params: PersonParams, response: QuestionSet, ...session }),
  'specs.questionAnswers.list': defineRoute({ id: 'specs.questionAnswers.list', method: 'GET', path: `${PROJECT}/question-answers`, params: ProjectParams, query: MergedQuestionsQuery, response: MergedQuestions, ...session }),
  'specs.questionAnswers.settle': defineRoute({ id: 'specs.questionAnswers.settle', method: 'POST', path: `${PROJECT}/question-answers/outcomes`, params: ProjectParams, body: SettleQuestionBody, response: MergedQuestion, ...session }),
  'specs.questionSets.mine': defineRoute({ id: 'specs.questionSets.mine', method: 'GET', path: '/api/v1/orgs/:orgId/question-sets/:setId/mine', params: MineParams, response: MyQuestionSet, ...session }),
  'specs.questionSets.answer': defineRoute({ id: 'specs.questionSets.answer', method: 'PUT', path: '/api/v1/orgs/:orgId/question-asks/:askId', params: AskParams, body: AnswerQuestionBody, response: MyQuestion, ...session }),
  'guest.questionSets.list': defineRoute({ id: 'guest.questionSets.list', method: 'GET', path: '/api/v1/orgs/:orgId/guest/question-sets', params: OrgParams, response: GuestQuestionSetList, ...session }),
  'guest.questionSets.get': defineRoute({ id: 'guest.questionSets.get', method: 'GET', path: '/api/v1/orgs/:orgId/guest/question-sets/:setId', params: MineParams, response: MyQuestionSet, ...session }),
  'guest.questionSets.answer': defineRoute({ id: 'guest.questionSets.answer', method: 'PUT', path: '/api/v1/orgs/:orgId/guest/question-asks/:askId', params: AskParams, body: AnswerQuestionBody, response: MyQuestion, ...session }),
} as const
