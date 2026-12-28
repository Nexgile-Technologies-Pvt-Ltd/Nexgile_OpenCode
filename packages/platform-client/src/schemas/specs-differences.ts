/**
 * Differences between code and documents, and between two documents (DFT-1): each a thing with a state, a person who
 * looks after it and one to five places that say different things.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/differences                     specs.differences.list      specs.project.view
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/differences/counts              specs.differences.counts    specs.project.view
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/differences/:number             specs.differences.get       specs.project.view
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/differences/:number/decide      specs.differences.decide    specs.workItem.write (code_wrong), specs.suggestion.decide (text_wrong, not_a_difference), either (asked)
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/differences/:number/hand-over   specs.differences.handOver  specs.workItem.write or specs.suggestion.decide
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/differences/:number/reopen      specs.differences.reopen    specs.workItem.write or specs.suggestion.decide
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/differences/:number/work        specs.differences.work      as the answer that it follows from
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/differences/:number/tests/:testId  specs.differences.takeTest  specs.tests.write
 * GET  /api/v1/orgs/:orgId/spec-documents/:documentId/looked-after                  specs.differences.lookedAfter  specs.document.read
 * PUT  /api/v1/orgs/:orgId/spec-documents/:documentId/looked-after                  specs.differences.lookAfter    specs.document.edit on the project
 *
 * The states: `open` (nobody said which side is right), `asked` (somebody else has to say), `code_wrong` and `text_wrong`
 * (decided, and the work is on its way), `not_a_difference` (with a reason), `gone` (the sides agree again; a check or a
 * change did it, never a person). A gone one opens again by itself when its sides differ again.
 *
 * What follows from an answer (DFT-4): `code_wrong` makes a bug (`item`) and drafts a test (`test`); `text_wrong` has the agent
 * suggest what the documents have to say (`changes`). Nothing of it changes a document or the code by itself. A difference whose
 * bug is closed without a fix, or whose suggestions are all rejected, is open again.
 *
 * Who is asked (DFT-5): the first person that fits, `responsible` with the reason; after some working days without an answer a
 * second one too, and then the project's Owners and Admins (`next`, `askedToo`; the days are settings of the project, specs-drift.ts).
 *
 * A place the reader may not see (code of a repository they cannot open, a document outside their parts of the project) is
 * there with `readable: false` and nothing else, so that everybody sees how many sides there are.
 *
 * Refusals: 409 `conflict` with `details.reason`: `decided` (somebody decided otherwise first), `gone`, `changed` (the record is
 * not as the caller saw it, `version`); 400 `validation_failed` for a person who cannot decide in the project. While the kill
 * switch `specs.drift_differences` is off every route answers 403 `feature_disabled` and nothing is deleted.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { GIT_PROVIDERS } from './git.ts'
import { OPEN_POINT_TITLE_CHARS, OpenPointTitle, ReliedOnBy } from './specs-open-point-words.ts'

export const DIFFERENCE_LIMITS = {
  places: 5,
  /** New ones that one run of an automation, or one answer of the agent, writes down; it says how many more it found. */
  perRun: 20,
  questionChars: 300,
  /** An extract of code, and what a passage says. */
  codeChars: 500,
  textChars: 1000,
  /** The few words a side comes to: `90 days`. */
  valueChars: 100,
  opinionChars: 500,
  reasonChars: 1000,
  /** Differences of a project that nobody decided: a check that finds more is told so. */
  waiting: 2000,
  page: 100,
  /** Checks and people that found one, the newest first. */
  findings: 20,
  /** Documents that the counts name, those with the most first. */
  documents: 2000,
  /** Of one answer: the documents that get suggestions, the passages that the agent left as they are, and the tests it would change. */
  changedDocuments: 100,
  left: 20,
  changedTests: 50,
  whyChars: 300,
  /** People that a difference names as asked too: a second one and the Admins. */
  askedToo: 60,
} as const

const L = DIFFERENCE_LIMITS

export const DIFFERENCE_STATES = ['open', 'asked', 'code_wrong', 'text_wrong', 'not_a_difference', 'gone'] as const
export type DifferenceState = (typeof DIFFERENCE_STATES)[number]
/** A question somebody has to answer. */
export const WAITING_DIFFERENCE_STATES = ['open', 'asked'] as const satisfies readonly DifferenceState[]
export const DECIDED_DIFFERENCE_STATES = ['code_wrong', 'text_wrong', 'not_a_difference'] as const satisfies readonly DifferenceState[]

export const DIFFERENCE_PLACE_KINDS = ['requirement', 'design', 'code'] as const
export type DifferencePlaceKind = (typeof DIFFERENCE_PLACE_KINDS)[number]

/** What the agent thinks is right. Never a decision. */
export const DIFFERENCE_OPINIONS = ['code', 'text', 'unsure'] as const
export const DIFFERENCE_FINDERS = ['pull_request', 'automation', 'person'] as const
export type DifferenceFinder = (typeof DIFFERENCE_FINDERS)[number]
/** Why it ended: the sides agree, its pull request was closed without a merge, or it is another one (`sameAs`). */
export const DIFFERENCE_ENDS = ['agree', 'not_merged', 'same'] as const

/** Who or what opened one again: a person, a check, a push, a change of a document, its bug closed without a fix, or its suggestions all rejected. */
export const DIFFERENCE_REOPENERS = ['person', 'check', 'code', 'text', 'item', 'suggestions'] as const
export type DifferenceReopener = (typeof DIFFERENCE_REOPENERS)[number]
/**
 * Why somebody is asked first: they look after one of its pages, agreed to it last, wrote the passage, are named by the drift settings of the
 * project; or somebody gave it to them.
 */
export const DIFFERENCE_ASKED_WHY = ['looks_after', 'agreed', 'wrote', 'drift_settings', 'person'] as const
export type DifferenceAskedWhy = (typeof DIFFERENCE_ASKED_WHY)[number]
/** Why somebody is asked too: they stand in for the first person, are the next one that fits, or are an Owner or Admin of the project. */
export const DIFFERENCE_ASKED_TOO_WHY = ['deputy', 'next', 'admin'] as const
export type DifferenceAskedTooWhy = (typeof DIFFERENCE_ASKED_TOO_WHY)[number]
/** The parts of a test case that a decision can change; a step's two have the step's index. */
export const DIFFERENCE_TEST_PARTS = ['title', 'description', 'preconditions', 'action', 'expected'] as const
export type DifferenceTestPart = (typeof DIFFERENCE_TEST_PARTS)[number]

const Commit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
/** The name is null when the account is gone. */
const Person = z.strictObject({ userId: Id.nullable(), name: z.string().max(200).nullable() })
const Url = z.string().max(4096).nullable()

export const DifferenceDocument = z.strictObject({
  id: Id,
  kind: z.string().max(40),
  /** A product, steering, design or feature document's name; null for a spec's document. */
  name: z.string().max(200).nullable(),
  title: z.string().max(4000),
  specSlug: z.string().max(200).nullable(),
  specTitle: z.string().max(4000).nullable(),
})
export type DifferenceDocument = z.infer<typeof DifferenceDocument>

export const DifferencePlace = z.strictObject({
  kind: z.enum(DIFFERENCE_PLACE_KINDS),
  /** Which of its places it is, for an answer that names the side that is right. Null for one that is outside the reader's parts or was deleted for good. */
  position: z.number().int().min(1).max(L.places).nullable(),
  /** Whether the reader may see it. When not, everything below is null, and `gone` false. */
  readable: z.boolean(),
  /** What stands there, with its secrets hidden; null: the document says nothing about it. */
  says: z.string().max(L.textChars).nullable(),
  value: z.string().max(L.valueChars).nullable(),
  /** The place is no longer there: the passage or the document was deleted, the repository disconnected. */
  gone: z.boolean(),
  /** A passage: its document and the anchor in it (`AC-002.2`, `#saved-basket`) with that one's own words. */
  document: DifferenceDocument.nullable(),
  anchor: z.string().max(200).nullable(),
  heading: z.string().max(L.textChars).nullable(),
  code: z
    .strictObject({
      repositoryId: Id.nullable(),
      repository: z.string().max(512).nullable(),
      provider: z.enum(GIT_PROVIDERS).nullable(),
      commit: Commit,
      path: z.string().min(1).max(1024),
      lineFrom: z.number().int().min(1),
      lineTo: z.number().int().min(1),
      /** The lines on the Git host's own page. */
      url: Url,
    })
    .nullable(),
  /** Since when it says so, and who wrote it, as far as that is known. */
  since: Timestamp.nullable(),
  by: Person.nullable(),
  /** The people who approved the document as it is now: the last one, and how many others. */
  agreed: z.strictObject({ by: Person, at: Timestamp, others: z.number().int().min(0) }).nullable(),
})
export type DifferencePlace = z.infer<typeof DifferencePlace>

const Item = z.strictObject({ id: Id, key: z.string().max(32), title: z.string().max(1000), status: z.string().max(32) })
const Count = z.number().int().min(0)

/** What the agent suggests after the answer that a text is wrong. */
export const DifferenceChanges = z.strictObject({
  /** `failed`: nothing could be suggested, so a person changes `documents`; `problem` says why. */
  status: z.enum(['writing', 'written', 'failed']),
  /** A code: `no_ai_connection`, `limit_reached`, an agent job's `errorCode`, or `nothing_written` (the agent found nothing to change). */
  problem: z.string().max(60).nullable(),
  /** The side that is right says something else than when these suggestions were written. */
  outdated: z.boolean(),
  /** The suggestions, by what became of them. */
  waiting: Count,
  accepted: Count,
  rejected: Count,
  /** The documents that say the old thing, with their suggestions. */
  documents: z
    .array(
      z.strictObject({
        document: DifferenceDocument,
        suggestions: Count,
        waiting: Count,
        /** The first suggestion that waits for a decision in it. */
        first: Id.nullable(),
      }),
    )
    .max(L.changedDocuments),
  /** Passages that the difference names and the agent left as they are, with its words why. */
  left: z.array(z.strictObject({ document: DifferenceDocument, why: z.string().max(L.whyChars) })).max(L.left),
  /** What it would change in test cases. A person takes the changes of one test at a time (`specs.differences.takeTest`). */
  tests: z
    .array(
      z.strictObject({
        id: Id,
        key: z.string().max(32),
        title: z.string().max(1200),
        /** `changed`: somebody changed the test since, so nothing is taken over. */
        state: z.enum(['waiting', 'taken', 'changed']),
        changes: z.array(z.strictObject({ part: z.enum(DIFFERENCE_TEST_PARTS), step: Count.nullable(), was: z.string().max(4000), now: z.string().max(8000) })).max(40),
      }),
    )
    .max(L.changedTests),
})
export type DifferenceChanges = z.infer<typeof DifferenceChanges>

/** What the answers would set in motion for this reader. */
export const DifferencePlan = z.strictObject({
  /** Who gets the bug: the author of the pull request, when they are of the project. */
  assignee: Person.nullable(),
  /** `draft`: a test for the right words is drafted with it; `exists`: there is one already; null: no test. */
  test: z.enum(['draft', 'exists']).nullable(),
  /** The bug of an earlier answer, which is taken up again. */
  item: Item.nullable(),
  /** `may`: the reader starts the coding agent on it; `ask`: somebody who may is asked; `off`: nobody can. */
  start: z.enum(['may', 'ask', 'off']),
  /** The agent suggests the change of the documents when this reader says that a text is wrong; for a guest, or a role on a part of the project, somebody else has to start it. */
  suggests: z.boolean(),
  /** Whom to ask: the first that fits and is not the reader, else an Owner or Admin; only somebody who may answer. */
  ask: Person.nullable(),
})
export type DifferencePlan = z.infer<typeof DifferencePlan>

export const Difference = z.strictObject({
  id: Id,
  /** Its number in the project, which its address has. */
  number: z.number().int().min(1),
  question: z.string().min(1).max(L.questionChars),
  state: z.enum(DIFFERENCE_STATES),
  /** Somebody has to answer: `open` or `asked`, found on the default branch, with two sides that are still there. */
  waits: z.boolean(),
  /** It waits for the reader, or for somebody they stand in for. */
  waitsForMe: z.boolean(),
  /** Found in a pull request that is not merged yet: nobody is asked until then. */
  beforeMerge: z.boolean(),
  since: Timestamp,
  /** The pull request it came with. */
  pullRequest: z
    .strictObject({ number: z.number().int().min(1), url: Url, title: z.string().max(300).nullable(), author: z.string().max(200).nullable(), mergedAt: Timestamp.nullable() })
    .nullable(),
  places: z.array(DifferencePlace).min(1).max(L.places),
  /** Who looks after it, and why: `document` is the page that they look after, agreed to or wrote (null when the reader may not see it), and `at` when. */
  responsible: Person.extend({
    why: z.enum(DIFFERENCE_ASKED_WHY).nullable(),
    document: DifferenceDocument.nullable(),
    at: Timestamp.nullable(),
    /** Who gave it to them, with which line. */
    by: Person.nullable(),
    words: z.string().max(L.reasonChars).nullable(),
  }).nullable(),
  /** Those who were asked too because nobody answered, the first one first. */
  askedToo: z.array(z.strictObject({ person: Person, why: z.enum(DIFFERENCE_ASKED_TOO_WHY), at: Timestamp })).max(L.askedToo),
  /** Only when one is read by its number, while it waits: who is asked too when nobody answers until `at`, after `afterDays` working days. `person` is null for the project's Admins. */
  next: z.strictObject({ person: Person.nullable(), afterDays: z.number().int().min(1), at: Timestamp }).nullable(),
  /** The reason is null for a reader who may not see the code it may quote. */
  opinion: z.strictObject({ side: z.enum(DIFFERENCE_OPINIONS), reason: z.string().max(L.opinionChars).nullable() }).nullable(),
  /** Whom somebody asked, and with which words. */
  asked: z.strictObject({ person: Person, by: Person, at: Timestamp, words: z.string().max(L.reasonChars).nullable() }).nullable(),
  /** Stays with one that is gone, so that everybody sees what led there. */
  decision: z
    .strictObject({
      by: Person,
      at: Timestamp,
      reason: z.string().max(L.reasonChars).nullable(),
      /** The place that is right (`places[].position`), when the answer named one. */
      right: z.number().int().min(1).max(L.places).nullable(),
    })
    .nullable(),
  /** What came of it. */
  item: Item.nullable(),
  /** MAP-5: the oddity that says that the code must stay as it is, by its number among the open points. Null for who sees no open points. */
  mustStay: z.strictObject({ number: z.number().int().min(1), title: z.string().max(OPEN_POINT_TITLE_CHARS * 4) }).nullable(),
  /** The test that was drafted with the bug, while it is there. */
  test: z.strictObject({ id: Id, key: z.string().max(32), title: z.string().max(1200), status: z.string().max(32) }).nullable(),
  suggestions: z.array(Id).max(20),
  changes: DifferenceChanges.nullable(),
  /** Only when one is read by its number, while somebody can answer it. */
  plan: DifferencePlan.nullable(),
  /** Only when one is read by its number: what opened it again last. */
  openedAgain: z.strictObject({ by: z.enum(DIFFERENCE_REOPENERS), at: Timestamp }).nullable(),
  ended: z
    .strictObject({
      at: Timestamp,
      why: z.enum(DIFFERENCE_ENDS),
      /** The push that did it, or the change of a document. */
      commit: Commit.nullable(),
      commitUrl: Url,
      document: DifferenceDocument.nullable(),
      revision: z.number().int().min(0).nullable(),
      /** The number of the difference that it turned out to be when its pull request was merged. */
      sameAs: z.number().int().min(1).nullable(),
    })
    .nullable(),
  /** Who found it, the newest first. */
  findings: z.array(z.strictObject({ by: z.enum(DIFFERENCE_FINDERS), at: Timestamp, person: z.string().max(200).nullable(), pullRequest: z.number().int().min(1).nullable(), commit: Commit.nullable() })).max(L.findings),
  /** What the reader may do with it now. */
  may: z.strictObject({
    codeWrong: z.boolean(),
    textWrong: z.boolean(),
    notADifference: z.boolean(),
    ask: z.boolean(),
    handOver: z.boolean(),
    reopen: z.boolean(),
    /** `specs.differences.work`: what follows from the answer could not start, or is out of date. */
    again: z.boolean(),
    /** `specs.differences.takeTest`. False in a list. */
    takeTests: z.boolean(),
  }),
  /** One more with each change: a decision can name the one its person saw. */
  version: z.number().int().min(1),
  updatedAt: Timestamp,
})
export type Difference = z.infer<typeof Difference>

export const ListDifferencesQuery = z.strictObject({
  /** `waiting`: open and asked ones that count; `decided`: the three decisions; `all`: also those of pull requests that are not merged. */
  state: z.enum(['waiting', 'decided', 'all', ...DIFFERENCE_STATES]).default('waiting'),
  /** Only those that wait for the reader, or for somebody they stand in for. */
  mine: z.enum(['true', 'false']).optional(),
  /** With a passage of this document. */
  documentId: Id.optional(),
  /** With code of this repository (`places[].code.repositoryId`). */
  repositoryId: Id.optional(),
  /** Of this pull request. */
  pullRequest: z.coerce.number().int().min(1).max(2_147_483_647).optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(25),
  cursor: z.string().min(1).max(200).optional(),
})
export type ListDifferencesQuery = z.input<typeof ListDifferencesQuery>

export const DifferenceList = z.strictObject({
  /** The newest first. */
  items: z.array(Difference).max(L.page),
  nextCursor: z.string().min(1).max(200).nullable(),
})
export type DifferenceList = z.infer<typeof DifferenceList>

export const DifferenceCounts = z.strictObject({
  /** Those that wait for the reader. */
  mine: Count,
  waiting: Count,
  decided: Count,
  gone: Count,
  /** Documents with a passage of a difference that waits, those with the most first. */
  documents: z.array(z.strictObject({ documentId: Id, waiting: z.number().int().min(1) })).max(L.documents),
})
export type DifferenceCounts = z.infer<typeof DifferenceCounts>

const Reason = z.string().trim().min(1).max(L.reasonChars)
/** The record as the caller saw it; without it whatever it is now. */
const Seen = z.number().int().min(1).optional()
/**
 * The place that is right (`places[].position`), one of several that say the same when they do. What says something else has to change.
 * Without it `code_wrong` means that the documents are right, and `text_wrong` that the code is.
 */
const Right = z.number().int().min(1).max(L.places).optional()

export const DecideDifferenceBody = z.discriminatedUnion('answer', [
  /** The documents are right, or the one that `right` names: the code has to change. */
  z.strictObject({
    answer: z.literal('code_wrong'),
    reason: Reason.optional(),
    right: Right,
    version: Seen,
    /** The caller cannot start the coding agent (`plan.start` is `ask`): somebody who can is asked, on the bug. */
    askToStart: z.literal(true).optional(),
  }),
  /** The code is right, or between documents the one that `right` names: a text has to change. */
  z.strictObject({ answer: z.literal('text_wrong'), reason: Reason.optional(), right: Right, version: Seen }),
  z.strictObject({
    answer: z.literal('not_a_difference'),
    reason: Reason,
    version: Seen,
    /**
     * MAP-5: what the code does looks wrong, and must stay as it is, for `reason`. It becomes an oddity that is kept on purpose, at the
     * places of the difference in the code (docs/specs/oddities.md#do-not-touch); one that is there for the same lines is taken.
     */
    mustStay: z.strictObject({ title: OpenPointTitle, reliedOnBy: ReliedOnBy.optional(), until: z.iso.date().nullable().optional() }).optional(),
  }),
  /** Somebody else must say. */
  z.strictObject({ answer: z.literal('asked'), userId: Id, words: Reason.optional(), version: Seen }),
])
export type DecideDifferenceBody = z.input<typeof DecideDifferenceBody>

/** Null: whoever fits, as if nobody had chosen a person. */
export const HandOverDifferenceBody = z.strictObject({ userId: Id.nullable(), words: Reason.optional() })
export type HandOverDifferenceBody = z.input<typeof HandOverDifferenceBody>

/** Why somebody looks after a page: somebody chose them, they agreed to it last, made it, or are named by the drift settings of the project. */
export const LOOKED_AFTER_WHY = ['chosen', 'agreed', 'made', 'drift_settings'] as const

/** Who looks after a page (DFT-5): "Looks after this". `of`: a spec has one person for all its pages. */
export const LookedAfter = z.strictObject({
  of: z.enum(['spec', 'feature', 'design']),
  /** Null: nobody of the project fits, or the reader has a role on a part of it only. */
  person: Person.nullable(),
  why: z.enum(LOOKED_AFTER_WHY).nullable(),
  at: Timestamp.nullable(),
  /** Who chose them. */
  by: Person.nullable(),
  mayChange: z.boolean(),
})
export type LookedAfter = z.infer<typeof LookedAfter>

/** Null: nobody is chosen, so it is whoever fits. */
export const LookAfterBody = z.strictObject({ userId: Id.nullable() })
export type LookAfterBody = z.input<typeof LookAfterBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const LOOKED_AFTER_PATH = '/api/v1/orgs/:orgId/spec-documents/:documentId/looked-after'
const DifferenceParams = z.strictObject({ orgId: Id, projectId: Id, number: z.coerce.number().int().min(1).max(999_999_999) })
const DifferenceTestParams = DifferenceParams.extend({ testId: Id })
const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/differences'

export const SPECS_DIFFERENCE_ROUTES = {
  'specs.differences.list': defineRoute({
    id: 'specs.differences.list',
    method: 'GET',
    path: PATH,
    params: ProjectParams,
    query: ListDifferencesQuery,
    response: DifferenceList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.differences.counts': defineRoute({
    id: 'specs.differences.counts',
    method: 'GET',
    path: `${PATH}/counts`,
    params: ProjectParams,
    response: DifferenceCounts,
    auth: 'session',
    scope: 'org',
  }),
  'specs.differences.get': defineRoute({
    id: 'specs.differences.get',
    method: 'GET',
    path: `${PATH}/:number`,
    params: DifferenceParams,
    response: Difference,
    auth: 'session',
    scope: 'org',
  }),
  'specs.differences.decide': defineRoute({
    id: 'specs.differences.decide',
    method: 'POST',
    path: `${PATH}/:number/decide`,
    params: DifferenceParams,
    body: DecideDifferenceBody,
    response: Difference,
    auth: 'session',
    scope: 'org',
  }),
  'specs.differences.handOver': defineRoute({
    id: 'specs.differences.handOver',
    method: 'POST',
    path: `${PATH}/:number/hand-over`,
    params: DifferenceParams,
    body: HandOverDifferenceBody,
    response: Difference,
    auth: 'session',
    scope: 'org',
  }),
  'specs.differences.reopen': defineRoute({
    id: 'specs.differences.reopen',
    method: 'POST',
    path: `${PATH}/:number/reopen`,
    params: DifferenceParams,
    response: Difference,
    auth: 'session',
    scope: 'org',
  }),
  /** Starts the work of an answer again: the agent could not suggest, or what it suggested is out of date. 409 `conflict` with `details.reason`: `at_work`, `nothing_to_do`. */
  'specs.differences.work': defineRoute({
    id: 'specs.differences.work',
    method: 'POST',
    path: `${PATH}/:number/work`,
    params: DifferenceParams,
    response: Difference,
    auth: 'session',
    scope: 'org',
  }),
  /** Takes over what the agent would change in one test case. 409 `conflict` with `details.reason` `changed` when somebody changed the test since. */
  'specs.differences.takeTest': defineRoute({
    id: 'specs.differences.takeTest',
    method: 'POST',
    path: `${PATH}/:number/tests/:testId`,
    params: DifferenceTestParams,
    response: Difference,
    auth: 'session',
    scope: 'org',
  }),
  /** Who looks after a page. 404 for a page of another kind. */
  'specs.differences.lookedAfter': defineRoute({
    id: 'specs.differences.lookedAfter',
    method: 'GET',
    path: LOOKED_AFTER_PATH,
    params: DocumentParams,
    response: LookedAfter,
    auth: 'session',
    scope: 'org',
  }),
  /** Chooses who looks after a page; its differences that nobody gave to a person go to them. */
  'specs.differences.lookAfter': defineRoute({
    id: 'specs.differences.lookAfter',
    method: 'PUT',
    path: LOOKED_AFTER_PATH,
    params: DocumentParams,
    body: LookAfterBody,
    response: LookedAfter,
    auth: 'session',
    scope: 'org',
  }),
} as const
