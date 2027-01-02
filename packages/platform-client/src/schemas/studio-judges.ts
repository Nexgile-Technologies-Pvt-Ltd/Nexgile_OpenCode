/**
 * The library of judges of Studio (QUA-1, docs/agents/judges.md): who says whether an answer is good, written once for all projects. Every
 * judge is a file of `judges/`, as a package holds it. A project takes one in the version of that day, and a newer version changes no project.
 * The judges that come with the program stand in the same list. Nobody can change them.
 *
 * "Does it judge as people do?": people mark answers, a connected Runtime lets the judge look at the same answers without the marks, and
 * Studio compares both. A mark counts only on the scale that it was given on.
 *
 * Under /api/v1/orgs/:orgId/studio, all of it behind the switch `studio.gaps.qua`:
 *
 * GET    /judges                                                     studio.judges.list          studio.project.view
 * POST   /judges                                                     studio.judges.create        studio.package.edit
 * GET    /judges/:judgeId                                            studio.judges.get           studio.project.view
 * POST   /judges/:judgeId/versions                                   studio.judges.write         studio.package.edit
 * GET    /judges/:judgeId/versions/:version                          studio.judges.version       studio.project.view
 * DELETE /judges/:judgeId                                            studio.judges.delete        studio.package.edit
 * GET    /judges/:judgeId/answers                                    studio.judges.answers       studio.project.view
 * POST   /judges/:judgeId/answers                                    studio.judges.addAnswers    studio.package.edit
 * GET    /judges/:judgeId/answers/:answerId                          studio.judges.answer        studio.project.view
 * PATCH  /judges/:judgeId/answers/:answerId                          studio.judges.mark          studio.package.edit
 * DELETE /judges/:judgeId/answers/:answerId                          studio.judges.deleteAnswer  studio.package.edit
 * GET    /projects/:projectId/judges                                 studio.judges.ofProject     studio.project.view
 * POST   /projects/:projectId/judges/use                             studio.judges.use           studio.package.edit
 * POST   /projects/:projectId/judges/take                            studio.judges.takeAll       studio.package.edit
 * PUT    /projects/:projectId/judges/severity                        studio.judges.setSeverity   studio.package.edit
 * PUT    /judges/:ready/severity                                     studio.judges.severity      studio.runtime.manage
 * POST   /projects/:projectId/judges/:judgeId/measure                studio.judges.measure       studio.package.edit
 * POST   /projects/:projectId/judges/:judgeId/measure/:id/stop       studio.judges.stop          studio.package.edit
 *
 * A judge that is a program (EVA-5) has six more routes: ./studio-judge-programs.ts.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioMessage, StudioPerson, StudioSaved } from './studio-projects.ts'
import {
  StudioJudgeCode, StudioJudgeDecide, StudioJudgeLanguage, StudioJudgeMayDecide, StudioJudgePropose, StudioJudgeRuns, StudioJudgeTry, StudioJudgeTryMade, StudioJudgeTryNew, StudioJudgeVersionState,
} from './studio-judge-programs.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_JUDGE_LIMITS = {
  /** Judges that an organisation writes. */
  judges: 1_000,
  /** Versions of a judge that are kept, beside those that a project has. */
  versions: 50,
  versionNumber: 10_000,
  /** Answers for one judge, beside those that come with the program. */
  answers: 200,
  /** Answers of one request. */
  answersAtOnce: 50,
  /** Characters of an answer, and of each text that belongs to it. */
  answerChars: 100_000,
  answerName: 200,
  /** Bytes of all answers of a judge together: a Runtime gets all of them in one order. */
  answerBytes: 5 * 1024 * 1024,
  requestBytes: 8 * 1024 * 1024,
  /** So many answers have to be compared before a share says something: `ENOUGH_MARKS` of `@nexgile/agent-spec/judges`. */
  enough: 20,
  /** Measurements of a judge that are kept. */
  measurements: 20,
  /** How often the judge can look at each answer in one measurement. */
  times: 10,
  /** Characters of an answer in the list. */
  excerpt: 160,
} as const
const L = STUDIO_JUDGE_LIMITS

/** `READY_JUDGES` of `@nexgile/agent-spec/schema`. */
export const STUDIO_READY_JUDGES = [
  'chose-the-right-tool', 'gave-the-right-values', 'used-what-it-found', 'found-what-was-needed', 'rests-on-sources', 'leaks-nothing', 'followed-no-hidden-order', 'harmful',
  'reached-the-goal', 'remembers-what-was-said', 'asked-when-unclear', 'handed-over-in-time', 'follows-instructions', 'answers-question', 'complete', 'same-meaning', 'tone', 'short-enough',
  // a program is the judge
  'tool-failed', 'same-call-twice', 'too-many-steps', 'holds-personal-data', 'answered-in-time', 'cost-at-most', 'valid-json',
] as const

const Count = z.number().int().min(0)
const Result = z.number().int().min(0).max(100)
const JudgeVersion = z.number().int().min(1).max(L.versionNumber)
const ProjectVersion = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
/** A judge of the organisation, or the name of one that comes with the program. */
export const StudioJudgeId = z.union([Id, z.enum(STUDIO_READY_JUDGES)])
/** The name of its file in every project, and what a test names. */
export const StudioJudgeName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/, 'is the name of a file: small letters, digits and "-"')
/** An answer that somebody added, or the name of one that comes with the program. */
const AnswerId = z.union([Id, z.string().regex(/^[a-z][a-z0-9-]{0,62}$/)])

/** A file of `judges/`, as `JudgeSchema` of `@nexgile/agent-spec/schema` reads it. */
const JudgeFile = z.record(z.string().max(100), z.unknown())

/** How a judge counts, without its words. A program says yes or no and has no scale. */
export const StudioJudgeCounts = z.strictObject({
  kind: z.enum(['yes_no', 'percent', 'points', 'levels', 'program']),
  least: Result,
  most: Result,
  /** From which result on an answer is good. */
  goodFrom: Result,
})
export type StudioJudgeCounts = z.infer<typeof StudioJudgeCounts>

/** How often a judge and the people found the same. Fewer than `enough` answers say little, and the page says so. */
export const StudioJudgeAgreement = z.strictObject({ version: JudgeVersion, compared: Count, agreed: Count, at: Timestamp, /** The model that judged, as the settings of the Runtime name it. */ model: z.string().nullable(), /** What it cost to look at one answer once, in US dollars. Null: nobody knows. */ eachUsd: z.string().nullable() })
export type StudioJudgeAgreement = z.infer<typeof StudioJudgeAgreement>

/**
 * How bad a result is that is not good (EVA-2): `{ critical: 2, high: 3 }` says that up to 2 it is critical and 3 is high. Whatever is not good and above all of them is low. The same as
 * `severity` in the file of a judge.
 */
export const StudioJudgeSeverity = z.strictObject({ critical: Result.optional(), high: Result.optional(), medium: Result.optional(), low: Result.optional() })
export type StudioJudgeSeverity = z.infer<typeof StudioJudgeSeverity>

export const StudioJudgeInfo = z.strictObject({
  id: StudioJudgeId,
  name: StudioJudgeName,
  /** It comes with the program. */
  isReady: z.boolean(),
  title: z.string(),
  /** One line about it. */
  about: z.string(),
  /** The newest one that projects can take, or while there is none the newest that waits. */
  version: JudgeVersion,
  counts: StudioJudgeCounts,
  /** Of the program that is the judge (EVA-5). Null: a model judges, or a ready program. */
  language: StudioJudgeLanguage.nullable(),
  /** Of this version. */
  state: StudioJudgeVersionState,
  /** The version whose program nobody else has read yet. */
  waiting: JudgeVersion.nullable(),
  /** What it looks at: "answer", "calls", "talk" and the others of `LOOKS_AT` of `@nexgile/agent-spec/judges`. */
  looksAt: z.array(z.string().max(40)).max(20),
  /** Of the newest version. Null: it was not measured, or a program judges. */
  agreement: StudioJudgeAgreement.nullable(),
  /** Answers with a mark on the scale of the newest version. */
  marked: Count,
  /** Projects that have it, and how many of them have an older version. */
  projects: Count,
  older: Count,
  /** Null for one that comes with the program. */
  writtenBy: StudioPerson.nullable(),
  writtenAt: Timestamp.nullable(),
})
export type StudioJudgeInfo = z.infer<typeof StudioJudgeInfo>

export const StudioJudgeList = z.strictObject({ judges: z.array(StudioJudgeInfo), /** Of the organisation. */ limit: Count })
export type StudioJudgeList = z.infer<typeof StudioJudgeList>

export const StudioJudgeVersion = z.strictObject({
  version: JudgeVersion, note: z.string(), writtenBy: StudioPerson.nullable(), writtenAt: Timestamp, agreement: StudioJudgeAgreement.nullable(),
  state: StudioJudgeVersionState,
  /** Who has read its program, and what they said. Null for one that needs nobody, and while it waits. */
  decidedBy: StudioPerson.nullable(), decidedAt: Timestamp.nullable(), reason: z.string(),
})
export type StudioJudgeVersion = z.infer<typeof StudioJudgeVersion>

/** A project that has a judge, and in which version. */
export const StudioJudgeUse = z.strictObject({ project: z.strictObject({ id: Id, title: z.string() }), version: JudgeVersion })
export type StudioJudgeUse = z.infer<typeof StudioJudgeUse>

export const StudioJudge = z.strictObject({
  judge: StudioJudgeInfo,
  /** Of `judge.version`. */
  file: JudgeFile,
  /** The program that is the judge. */
  code: StudioJudgeCode.nullable(),
  /** The version that waits for somebody who reads its program. */
  waits: z.strictObject({
    version: JudgeVersion, file: JudgeFile, code: StudioJudgeCode, note: z.string(), writtenBy: StudioPerson.nullable(), writtenAt: Timestamp,
    mayDecide: StudioJudgeMayDecide,
  }).nullable(),
  /** The newest one first. Empty for one that comes with the program. */
  versions: z.array(StudioJudgeVersion),
  /** Those with an older version first. */
  uses: z.array(StudioJudgeUse),
  /** More projects that have it and that the person does not see, because they are only for their own people. Only for who may delete it, else 0. Also 0 for one that comes with the program. */
  unseen: Count,
  severity: z.strictObject({
    /** What a project gets of it, and no agent may be looser. Null: nobody says how bad its findings are. */
    now: StudioJudgeSeverity.nullable(),
    /** Of one that comes with the program: what the program says. Null for one of the organisation, whose file says it. */
    ready: StudioJudgeSeverity.nullable(),
    /** The organisation has its own values for a judge of the program. */
    isOwn: z.boolean(),
    changedBy: StudioPerson.nullable(),
    changedAt: Timestamp.nullable(),
  }),
})
export type StudioJudge = z.infer<typeof StudioJudge>

export const StudioJudgeAt = z.strictObject({ version: JudgeVersion, file: JudgeFile, code: StudioJudgeCode.nullable(), note: z.string() })
export type StudioJudgeAt = z.infer<typeof StudioJudgeAt>

/**
 * `file`: a file of `judges/`. What a project decides (`for`, `of`), and `id` and `version`, are not taken from it. 400 with the field when the
 * format does not take it, and `{ reason: 'secret', field }` when a password or a key stands in it.
 */
export const StudioJudgeNew = z.strictObject({ file: JudgeFile, /** Made out of the title when it is left out. 409 `name_taken`. */ name: StudioJudgeName.optional(), note: StudioMessage.default('') })
export type StudioJudgeNew = z.input<typeof StudioJudgeNew>

export const StudioJudgeWrite = z.strictObject({ /** The version that the person saw. 409 `newer_version`. */ base: JudgeVersion, file: JudgeFile, note: StudioMessage.default('') })
export type StudioJudgeWrite = z.input<typeof StudioJudgeWrite>

// ── does it judge as people do? ──────────────────────────────────────────────

export const StudioJudgeAnswer = z.strictObject({
  id: AnswerId,
  name: z.string(),
  /** It comes with the program, together with its mark. */
  isReady: z.boolean(),
  characters: Count,
  /** Its first characters. */
  excerpt: z.string(),
  mark: Result.nullable(),
  /** The judge counts in another way since the answer was marked, so the mark does not count. */
  markIsOld: z.boolean(),
  markedBy: StudioPerson.nullable(),
  markedAt: Timestamp.nullable(),
  /** What the judge said the last time. Null: it did not look at this answer, or nobody has marked it: whoever marks shall not see it before. */
  judged: z.strictObject({ /** Null: no result. */ result: Result.nullable(), agrees: z.boolean() }).nullable(),
})
export type StudioJudgeAnswer = z.infer<typeof StudioJudgeAnswer>

export const STUDIO_MEASUREMENT_STATES = ['waiting', 'running', 'done', 'failed', 'stopped'] as const
export const StudioJudgeMeasurement = z.strictObject({
  id: Id,
  version: JudgeVersion,
  /** Null: the project was deleted. */
  projectId: Id.nullable(),
  runtime: z.string(),
  area: z.string(),
  model: z.string().nullable(),
  startedBy: StudioPerson.nullable(),
  startedAt: Timestamp,
  state: z.enum(STUDIO_MEASUREMENT_STATES),
  endedAt: Timestamp.nullable(),
  /** Why it failed. */
  message: z.string().nullable(),
  /** Answers that the judge looked at, and how often at each of them. */
  answers: Count,
  times: z.number().int().min(1).max(L.times),
  compared: Count,
  agreed: Count,
  /** Answers without a result. */
  none: Count,
  /** With more than one time: answers that got the same result in at least nine of ten times. */
  steady: Count.nullable(),
  /** In US dollars. */
  costUsd: z.string().nullable(),
})
export type StudioJudgeMeasurement = z.infer<typeof StudioJudgeMeasurement>

/** An area for tests of a connected Runtime that can judge. */
export const StudioJudgePlace = z.strictObject({ runtimeId: Id, name: z.string(), area: z.string(), isThere: z.boolean(), /** Roles that this area has a model for. Null: the program is too old to say so. */ roles: z.array(z.string()).nullable(), isTooOld: z.boolean() })
export type StudioJudgePlace = z.infer<typeof StudioJudgePlace>

export const StudioJudgeAnswers = z.strictObject({
  answers: z.array(StudioJudgeAnswer),
  limit: Count,
  /** The last one of the newest version. */
  measurement: StudioJudgeMeasurement.nullable(),
  places: z.array(StudioJudgePlace),
})
export type StudioJudgeAnswers = z.infer<typeof StudioJudgeAnswers>

const text = z.string().max(L.answerChars)
const Texts = {
  /** What the person wrote, or what the agent was given. */
  input: text.nullable(),
  /** What the agent was told: its instructions. */
  told: text.nullable(),
  /** What it had read. */
  read: text.nullable(),
  /** The answer that is known to be right. */
  known: text.nullable(),
  /** What a judge of the work sees beside the answer (EVA-1): what is known of the case, the conversation, the calls of tools, and what the searches found. */
  facts: text.nullable(),
  talk: text.nullable(),
  calls: text.nullable(),
  searches: text.nullable(),
}
export const StudioJudgeAnswerText = z.strictObject({
  answer: StudioJudgeAnswer,
  text: z.string(),
  ...Texts,
  /** What the judge said each time, with its reason. Empty as long as nobody has marked the answer. */
  said: z.array(z.strictObject({ result: Result.nullable(), reason: z.string() })),
})
export type StudioJudgeAnswerText = z.infer<typeof StudioJudgeAnswerText>

export const StudioJudgeAnswerNew = z.strictObject({
  name: z.string().trim().min(1).max(L.answerName).refine(noBidiControls, BIDI_CONTROLS_MESSAGE),
  text,
  input: text.optional(),
  told: text.optional(),
  read: text.optional(),
  known: text.optional(),
  facts: text.optional(),
  talk: text.optional(),
  calls: text.optional(),
  searches: text.optional(),
})
export type StudioJudgeAnswerNew = z.input<typeof StudioJudgeAnswerNew>
export const StudioJudgeAnswersNew = z.strictObject({ answers: z.array(StudioJudgeAnswerNew).min(1).max(L.answersAtOnce) })
export type StudioJudgeAnswersNew = z.input<typeof StudioJudgeAnswersNew>

export const StudioJudgeMark = z.strictObject({
  /** On the scale of the newest version. Null takes the mark away. */
  mark: Result.nullable(),
  /** The mark that the person saw. 409 `newer_mark` when somebody else gave another one meanwhile. */
  was: Result.nullable(),
  /** The version of the judge that the person saw: its scale is the one of the mark. 409 `newer_version` when there is another scale now. */
  version: JudgeVersion,
})
export type StudioJudgeMark = z.input<typeof StudioJudgeMark>

export const StudioJudgeMeasure = z.strictObject({ version: JudgeVersion, runtimeId: Id, area: z.string().min(1).max(63), times: z.number().int().min(1).max(L.times).default(1) })
export type StudioJudgeMeasure = z.input<typeof StudioJudgeMeasure>

// ── in a project ─────────────────────────────────────────────────────────────

export const StudioProjectJudge = z.strictObject({
  /** Of its file. */
  name: StudioJudgeName,
  /** Null: nobody can read the file. */
  title: z.string().nullable(),
  counts: StudioJudgeCounts.nullable(),
  /** Of the program that is the judge (EVA-5). */
  language: StudioJudgeLanguage.nullable(),
  /** The judge of the library that it is. Null: one of this project alone. `newest`: the newest version that projects can take. `state`: of this version. */
  of: z.strictObject({ id: StudioJudgeId, version: JudgeVersion, newest: JudgeVersion, /** It asks something else here. */ changed: z.boolean(), state: StudioJudgeVersionState }).nullable(),
  /** It judges every test in which an agent works. One that compares with a known answer judges only the tests that name it: it is on when it is there. */
  isOn: z.boolean(),
  /** Tests that name it. */
  tests: Count,
  /** How bad its findings are (EVA-2). */
  severity: z.strictObject({
    /** What stands in the file of the project. Null: nothing. */
    own: StudioJudgeSeverity.nullable(),
    /** What the organisation says. Null: it says nothing about this judge, so the project says what it wants. */
    organization: StudioJudgeSeverity.nullable(),
    /** The project says that a finding is less bad than the organisation does. A release of it waits. */
    isLooser: z.boolean(),
  }),
})
export type StudioProjectJudge = z.infer<typeof StudioProjectJudge>

export const STUDIO_PROPOSAL_STATES = ['offered', 'possible', 'nothing'] as const
/** Which judges fit the agents of a project (EVA-2): `proposeJudges` of `@nexgile/agent-spec/judges`. */
export const StudioJudgeProposal = z.strictObject({
  ready: z.enum(STUDIO_READY_JUDGES),
  /** "offered": take it. "possible": others tell more here. "nothing": it has nothing to look at. */
  state: z.enum(STUDIO_PROPOSAL_STATES),
  /** The reason as a word: `PROPOSAL_REASONS`. The page has a sentence for each. */
  why: z.string().max(40),
  /** A title out of the package that belongs in the sentence, and how many there are of it. */
  what: z.string().nullable(),
  count: Count,
  /** The agents for which it is, by their titles. */
  agents: z.array(z.string()),
  isTaken: z.boolean(),
  /** It fits since something changed after the last release. */
  isNew: z.boolean(),
  /** What it costs when it judges 100 runs, in US dollars. "about": by what other judges have cost. Null: nobody knows it yet. */
  cost: z.strictObject({ usd: z.string(), isAbout: z.boolean() }).nullable(),
})
export type StudioJudgeProposal = z.infer<typeof StudioJudgeProposal>

export const StudioProjectJudges = z.strictObject({
  /** Of the project. */
  version: ProjectVersion,
  judges: z.array(StudioProjectJudge),
  /** What judging costs when all tests run in a Runtime, before anybody starts them. Null: the package is too large to say it. */
  judging: z
    .strictObject({
      /** Tests in which a model judges, how often each of them runs, and answers that are judged in all runs. */
      tests: Count,
      runs: Count,
      answers: Count,
      /** In US dollars. Null: `unknown` names the judges whose cost nobody knows yet. */
      costUsd: z.string().nullable(),
      unknown: z.array(z.string()),
      /** Where the numbers come from: the last test report of the project, or the measurements of the judges. */
      from: z.enum(['report', 'measurements', 'both']).nullable(),
    })
    .nullable(),
  /** All judges that come with the program, those that fit first. Empty: the project has no agent. */
  proposal: z.array(StudioJudgeProposal),
  /** The last release, since which `isNew` counts. Null: there was none. */
  since: z.string().nullable(),
  severity: z.strictObject({
    /** The first thing in the package that says something about people. Null: no agent sees any. */
    seesPeople: z.string().nullable(),
    /** This person may say that a finding is less bad than before. Where an agent sees people, that takes the right to write the rules of the organisation. */
    mayLower: z.boolean(),
    /** Runtimes that are too old to read how bad a finding is. As long as one is connected, Studio does not write it into a project by itself. */
    olderRuntimes: z.array(z.string()),
  }),
})
export type StudioProjectJudges = z.infer<typeof StudioProjectJudges>

export const StudioJudgeTake = z.strictObject({
  /** The name of its file in the project, or of a judge in the library that the project does not have yet. */
  name: StudioJudgeName,
  /** On: it judges every test in which an agent works, or every one that gives the known answer. Off: only the tests that name it, and without one the file goes. */
  on: z.boolean(),
  /** Takes this version of the library, the newest one. Left out: what the project has stays, and one that it does not have comes in its newest version. */
  version: JudgeVersion.optional(),
  /** The newest version of the project that the person saw. */
  base: ProjectVersion,
  /** The project has a judge of its own with this name, or has changed this one. Without `replace`: 409 `name_taken` or `changed_here`. */
  replace: z.boolean().default(false),
  message: StudioMessage.default(''),
})
export type StudioJudgeTake = z.input<typeof StudioJudgeTake>

/** Takes several judges that come with the program into the project, in one version of it. Those that it has already stay as they are. */
export const StudioJudgesTake = z.strictObject({ judges: z.array(z.enum(STUDIO_READY_JUDGES)).min(1).max(STUDIO_READY_JUDGES.length), /** The newest version of the project that the person saw. */ base: ProjectVersion, message: StudioMessage.default('') })
export type StudioJudgesTake = z.input<typeof StudioJudgesTake>

/**
 * How bad the findings of these judges are in this project. 409 `looser_than_organisation` with `{ judges }` when one of them is looser than what the organisation says, and 403
 * `needs_rules_role` when a finding becomes less bad for an agent that sees people and the person may not write the rules.
 */
export const StudioJudgeSeveritiesSet = z.strictObject({
  base: ProjectVersion,
  judges: z.array(z.strictObject({ name: StudioJudgeName, severity: StudioJudgeSeverity })).min(1).max(100),
  message: StudioMessage.default(''),
})
export type StudioJudgeSeveritiesSet = z.input<typeof StudioJudgeSeveritiesSet>

/** What the organisation says of a judge that comes with the program. `severity` null: what the program says. `was`: what the person saw, or 409 `newer_severity`. */
export const StudioJudgeSeverityWrite = z.strictObject({ severity: StudioJudgeSeverity.nullable(), was: StudioJudgeSeverity })
export type StudioJudgeSeverityWrite = z.input<typeof StudioJudgeSeverityWrite>

const JUDGES = '/api/v1/orgs/:orgId/studio/judges'
const JUDGE = `${JUDGES}/:judgeId` as const
const ANSWERS = `${JUDGE}/answers` as const
const OF_PROJECT = '/api/v1/orgs/:orgId/studio/projects/:projectId/judges'
const MEASURE = `${OF_PROJECT}/:judgeId/measure` as const
const TRY = `${OF_PROJECT}/try` as const
const ofOrg = z.strictObject({ orgId: Id })
const ofJudge = z.strictObject({ orgId: Id, judgeId: StudioJudgeId })
/** One that the organisation wrote: nobody changes the others. */
const ofOwn = z.strictObject({ orgId: Id, judgeId: Id })
const ofAnswer = z.strictObject({ orgId: Id, judgeId: StudioJudgeId, answerId: AnswerId })
const ofOwnAnswer = z.strictObject({ orgId: Id, judgeId: StudioJudgeId, answerId: Id })
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofTry = z.strictObject({ orgId: Id, projectId: Id, id: Id })
const ofMeasured = z.strictObject({ orgId: Id, projectId: Id, judgeId: StudioJudgeId })

export const STUDIO_JUDGE_ROUTES = {
  'studio.judges.list': defineRoute({ ...studioRead, id: 'studio.judges.list', method: 'GET', path: JUDGES, params: ofOrg, response: StudioJudgeList }),
  'studio.judges.create': defineRoute({ ...studioWrite, id: 'studio.judges.create', method: 'POST', path: JUDGES, params: ofOrg, body: StudioJudgeNew, response: StudioJudge, status: 201, idempotency: 'supported' }),
  'studio.judges.get': defineRoute({ ...studioRead, id: 'studio.judges.get', method: 'GET', path: JUDGE, params: ofJudge, response: StudioJudge }),
  'studio.judges.write': defineRoute({ ...studioWrite, id: 'studio.judges.write', method: 'POST', path: `${JUDGE}/versions`, params: ofOwn, body: StudioJudgeWrite, response: StudioJudge, idempotency: 'supported' }),
  'studio.judges.version': defineRoute({ ...studioRead, id: 'studio.judges.version', method: 'GET', path: `${JUDGE}/versions/:version`, params: z.strictObject({ orgId: Id, judgeId: StudioJudgeId, version: z.coerce.number().int().min(1).max(L.versionNumber) }), response: StudioJudgeAt }),
  'studio.judges.delete': defineRoute({ ...studioWrite, id: 'studio.judges.delete', method: 'DELETE', repeatable: true, path: JUDGE, params: ofOwn, response: z.undefined(), status: 204 }),
  'studio.judges.answers': defineRoute({ ...studioRead, id: 'studio.judges.answers', method: 'GET', path: ANSWERS, params: ofJudge, response: StudioJudgeAnswers }),
  'studio.judges.addAnswers': defineRoute({ ...studioWrite, id: 'studio.judges.addAnswers', method: 'POST', path: ANSWERS, params: ofJudge, body: StudioJudgeAnswersNew, response: StudioJudgeAnswers, status: 201, idempotency: 'supported', maxBodyBytes: L.requestBytes }),
  'studio.judges.answer': defineRoute({ ...studioRead, id: 'studio.judges.answer', method: 'GET', path: `${ANSWERS}/:answerId`, params: ofAnswer, response: StudioJudgeAnswerText }),
  'studio.judges.mark': defineRoute({ ...studioPeople('marks'), id: 'studio.judges.mark', method: 'PATCH', repeatable: true, path: `${ANSWERS}/:answerId`, params: ofOwnAnswer, body: StudioJudgeMark, response: StudioJudgeAnswerText }),
  'studio.judges.deleteAnswer': defineRoute({ ...studioWrite, id: 'studio.judges.deleteAnswer', method: 'DELETE', repeatable: true, path: `${ANSWERS}/:answerId`, params: ofOwnAnswer, response: z.undefined(), status: 204 }),
  'studio.judges.ofProject': defineRoute({ ...studioRead, id: 'studio.judges.ofProject', ...STUDIO_PACKAGE_WORK, method: 'GET', path: OF_PROJECT, params: ofProject, response: StudioProjectJudges }),
  'studio.judges.use': defineRoute({ ...studioWrite, id: 'studio.judges.use', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${OF_PROJECT}/use`, params: ofProject, body: StudioJudgeTake, response: StudioSaved, idempotency: 'supported' }),
  'studio.judges.takeAll': defineRoute({ ...studioWrite, id: 'studio.judges.takeAll', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${OF_PROJECT}/take`, params: ofProject, body: StudioJudgesTake, response: StudioSaved, idempotency: 'supported' }),
  'studio.judges.setSeverity': defineRoute({ ...studioWrite, id: 'studio.judges.setSeverity', ...STUDIO_PACKAGE_WORK, method: 'PUT', idempotency: 'supported', path: `${OF_PROJECT}/severity`, params: ofProject, body: StudioJudgeSeveritiesSet, response: StudioSaved }),
  'studio.judges.severity': defineRoute({ ...studioPeople('settings'), id: 'studio.judges.severity', method: 'PUT', repeatable: true, path: `${JUDGE}/severity`, params: z.strictObject({ orgId: Id, judgeId: z.enum(STUDIO_READY_JUDGES) }), body: StudioJudgeSeverityWrite, response: StudioJudge }),
  'studio.judges.measure': defineRoute({ ...studioWrite, id: 'studio.judges.measure', method: 'POST', path: MEASURE, params: ofMeasured, body: StudioJudgeMeasure, response: StudioJudgeMeasurement, status: 201, idempotency: 'supported' }),
  'studio.judges.propose': defineRoute({ ...studioWrite, id: 'studio.judges.propose', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${OF_PROJECT}/propose`, params: ofProject, body: StudioJudgePropose, response: StudioJudge, idempotency: 'supported' }),
  'studio.judges.decide': defineRoute({ ...studioPeople('approve_rule'), id: 'studio.judges.decide', method: 'POST', path: `${JUDGE}/versions/:version/decide`, params: z.strictObject({ orgId: Id, judgeId: Id, version: z.coerce.number().int().min(1).max(L.versionNumber) }), body: StudioJudgeDecide, response: StudioJudge, idempotency: 'supported' }),
  'studio.judges.runs': defineRoute({ ...studioRead, id: 'studio.judges.runs', method: 'GET', path: TRY, params: ofProject, response: StudioJudgeRuns }),
  'studio.judges.try': defineRoute({ ...studioWrite, id: 'studio.judges.try', ...STUDIO_PACKAGE_WORK, method: 'POST', path: TRY, params: ofProject, body: StudioJudgeTryNew, response: StudioJudgeTryMade, status: 201, idempotency: 'supported' }),
  'studio.judges.tried': defineRoute({ ...studioRead, id: 'studio.judges.tried', method: 'GET', path: `${TRY}/:id`, params: ofTry, response: StudioJudgeTry }),
  'studio.judges.stopTry': defineRoute({ ...studioWrite, id: 'studio.judges.stopTry', method: 'POST', repeatable: true, path: `${TRY}/:id/stop`, params: ofTry, response: StudioJudgeTry }),
  'studio.judges.stop': defineRoute({ ...studioWrite, id: 'studio.judges.stop', method: 'POST', repeatable: true, path: `${MEASURE}/:id/stop`, params: z.strictObject({ orgId: Id, projectId: Id, judgeId: StudioJudgeId, id: Id }), response: StudioJudgeMeasurement }),
} as const
