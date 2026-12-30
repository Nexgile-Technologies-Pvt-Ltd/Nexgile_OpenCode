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
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/differences/overview            specs.differences.overview  specs.project.view
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/differences/decide-together     specs.differences.decideTogether  as `decide` for the answer
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/differences/checks              specs.differences.checks    specs.project.view
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/differences/checks/cost         specs.differences.checksCost  specs.project.manage
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/differences/checks              specs.differences.switchChecksOn  specs.project.manage
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/differences/checks/not-now      specs.differences.checksNotNow  specs.project.manage
 * GET  /api/v1/orgs/:orgId/spec-documents/:documentId/looked-after                  specs.differences.lookedAfter  specs.document.read
 * PUT  /api/v1/orgs/:orgId/spec-documents/:documentId/looked-after                  specs.differences.lookAfter    specs.document.edit on the project
 *
 * The states: `open` (nobody said which side is right), `asked` (somebody else has to say), `code_wrong` and `text_wrong`
 * (decided, and the work is on its way), `not_a_difference` (with a reason), `gone` (the sides agree again; a check or a
 * change did it, never a person). A gone one opens again by itself when its sides differ again.
 *
 * What follows from an answer (DFT-4): `code_wrong` makes a bug (`item`) and drafts a test (`test`), and where another text
 * says the old thing too it also does what `text_wrong` does; `text_wrong` has the agent
 * suggest what the documents have to say (`changes`). Nothing of it changes a document or the code by itself. A difference whose
 * bug is closed without a fix, or whose suggestions are all rejected, is open again.
 *
 * Who is asked (DFT-5): the first person that fits, `responsible` with the reason; after some working days without an answer a
 * second one too, and then the project's Owners and Admins (`next`, `askedToo`; the days are settings of the project, specs-drift.ts).
 *
 * The list (DFT-6): `overview` has all of a kind in short lines, by what kind of document they are about, with when the checks looked last.
 * Several are answered together (`decideTogether`) when the answer is the same: the designs follow the code, or items for what the code
 * has to do. What a requirement says is never changed in a group: each one is decided by itself. One agent job suggests everything; a
 * difference for which it suggests nothing is open again, with the reason. `checks`: whether a project is told of differences at all, and
 * the offer to switch that on, which comes once for each repository.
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
import { GIT_PROVIDERS, RepositoryUnread, SPECS_REPOSITORY_PROVIDERS } from './git.ts'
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
  /** Differences in short lines on one page of the list, and how many one answer can be about. */
  lines: 500,
  /** Of a search in the list. */
  searchChars: 100,
  together: 50,
  /** Of a source that a passage names: its name and its words, as `REQUIREMENT_SOURCE_LIMITS` has them. */
  namedChars: 300,
  namedWordsChars: 1000,
  /** Answers for several whose changes are written or wait for a review, that the list names. */
  atWork: 5,
  others: 10,
  /** As many as a project can have. */
  checkedRepositories: 200,
  /** Repositories that cannot be read now: as many as a project can have. */
  unread: 200,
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
      /** Why its repository cannot be read now: what stands here is from the last time that it could. Null while it can; absent from an older server. */
      unread: RepositoryUnread.nullable().optional(),
      /** The commit that gave the lines these words, and what its author said about it in one line. Absent when nobody knows, and from an older server. */
      change: z.strictObject({ commit: Commit, url: Url, words: z.string().max(300).nullable() }).optional(),
    })
    .nullable(),
  /** Since when it says so, and who wrote it, as far as that is known. */
  since: Timestamp.nullable(),
  by: Person.nullable(),
  /** The people who approved the document as it is now: the last one, and how many others. */
  agreed: z.strictObject({ by: Person, at: Timestamp, others: z.number().int().min(0) }).nullable(),
  /** People's words that the passage names as where it comes from, such as the meeting that decided it: the newest. Only when one is read by its number. */
  named: z.strictObject({ name: z.string().max(L.namedChars).nullable(), quote: z.string().max(L.namedWordsChars), at: Timestamp, fileId: Id.nullable() }).optional(),
})
export type DifferencePlace = z.infer<typeof DifferencePlace>

const Item = z.strictObject({ id: Id, key: z.string().max(32), title: z.string().max(1000), status: z.string().max(32) })
const Count = z.number().int().min(0)

/** What the agent suggests after the answer that a text is wrong, or beside the bug for the code where another text says the old thing too. */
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
  /**
   * Passages that the difference names and the agent left as they are, with its words why. `isRequirement`: a requirement that says the
   * old thing too, which an answer for several does not change (`why` is empty): somebody decides it by itself.
   */
  left: z.array(z.strictObject({ document: DifferenceDocument, why: z.string().max(L.whyChars), isRequirement: z.boolean() })).max(L.left),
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
  /**
   * An unfinished work item that is about the same lines already, which the answer joins instead of making a second bug. `difference`: the one it
   * belongs to; null for the work item of a bug. Absent where there is none, and from an older server.
   */
  joins: Item.extend({ difference: z.number().int().min(1).nullable() }).optional(),
  /** The bugs that a decision filed for the same lines and nobody resolved yet; `openPoint`: where it was decided, null for a decision about an old document. */
  bugs: z.array(z.strictObject({ id: Id, key: z.string().max(32), openPoint: z.number().int().min(1).nullable() })).max(L.places).optional(),
  /** Whether these are planned in the work item of the answer, so that both end together: only somebody who may write tests can. */
  plansBugs: z.boolean().optional(),
  /** `may`: the reader starts the coding agent on it; `ask`: somebody who may is asked; `off`: nobody can. */
  start: z.enum(['may', 'ask', 'off']),
  /** The agent suggests the change of the documents when this reader gives an answer after which a text has to change; for a guest, or a role on a part of the project, somebody else has to start it. */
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
  /** Only when one is read by its number: what opened it again last. `problem`: the agent could not suggest anything for it, when it was answered together with others (as in `changes.problem`). */
  openedAgain: z.strictObject({ by: z.enum(DIFFERENCE_REOPENERS), at: Timestamp, problem: z.string().max(60).nullable() }).nullable(),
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
    /** MAP-5: with "it is not a difference" also that the code must stay as it is (`mustStay`): it has code that is still there and that the reader may open. False in a list. */
    mustStay: z.boolean(),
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

// ---- the list (DFT-6) ----

/**
 * What a difference is about, which says how it can be answered: designs that say something else than the code; a requirement, whatever else
 * is a side of it; documents that contradict each other without any code.
 */
export const DIFFERENCE_GROUPS = ['designs', 'requirements', 'documents'] as const
export type DifferenceGroup = (typeof DIFFERENCE_GROUPS)[number]

/** One difference in short. */
export const DifferenceLine = z.strictObject({
  number: z.number().int().min(1),
  version: z.number().int().min(1),
  question: z.string().min(1).max(L.questionChars),
  state: z.enum(DIFFERENCE_STATES),
  group: z.enum(DIFFERENCE_GROUPS),
  waitsForMe: z.boolean(),
  beforeMerge: z.boolean(),
  since: Timestamp,
  /** Its sides, with the few words that each comes to. A side the reader may not see is there without them (`readable: false`). */
  sides: z
    .array(
      z.strictObject({
        kind: z.enum(DIFFERENCE_PLACE_KINDS),
        readable: z.boolean(),
        value: z.string().max(L.valueChars).nullable(),
        document: DifferenceDocument.nullable(),
        /** The criterion or the part of the text, as `DifferencePlace` has them. */
        anchor: z.string().max(200).nullable(),
        heading: z.string().max(200).nullable(),
      }),
    )
    .min(1)
    .max(L.places),
  opinion: z.enum(DIFFERENCE_OPINIONS).nullable(),
  /** Who is asked first. */
  asked: Person.nullable(),
  pullRequest: z.number().int().min(1).nullable(),
  /** Why the agent could not suggest anything when it was answered together with others: a code as in `DifferenceChanges.problem`. */
  problem: z.string().max(60).nullable(),
  decided: z.strictObject({ by: Person, at: Timestamp }).nullable(),
  ended: z.strictObject({ at: Timestamp, why: z.enum(DIFFERENCE_ENDS) }).nullable(),
  /** The bug that was made of it. */
  itemKey: z.string().max(32).nullable(),
})
export type DifferenceLine = z.infer<typeof DifferenceLine>

export const DifferenceOverviewQuery = z.strictObject({
  /** `mine`: of those that wait the ones that wait for the reader. `all`: whatever became of them, also those of pull requests that are not merged. */
  show: z.enum(['waiting', 'mine', 'decided', 'gone', 'all']).default('waiting'),
  /** Only those that a check found (never one that a person wrote down) in this month (UTC), as the page of the automations counts them. */
  foundIn: z.string().regex(/^20\d\d-(?:0[1-9]|1[0-2])$/).optional(),
  /** Each of these words stands somewhere in what the reader may see of it: the question, what a side says, its document or its file, its number. */
  q: z.string().trim().min(1).max(L.searchChars).optional(),
  limit: z.coerce.number().int().min(1).max(L.lines).default(L.lines),
  cursor: z.string().min(1).max(200).optional(),
})
export type DifferenceOverviewQuery = z.input<typeof DifferenceOverviewQuery>

/** An answer for several differences whose changes are not decided yet. */
export const DifferencesAtWork = z.strictObject({
  /** The agent job, which the review of its changes is told by (`?job=`). */
  jobId: Id,
  by: Person,
  at: Timestamp,
  /** `writing`: the agent is at it; `waiting`: a person has to look at its changes. */
  status: z.enum(['writing', 'waiting']),
  differences: z.number().int().min(1),
  suggestions: Count,
  documents: Count,
  /** The first document in which one waits, as far as the reader sees one. */
  first: DifferenceDocument.nullable(),
  /** What says the old thing too and is not changed with them, each with the number of its difference: requirements, and test cases by their key. */
  others: z.array(z.strictObject({ number: z.number().int().min(1), document: DifferenceDocument.nullable(), test: z.string().max(32).nullable() })).max(L.others),
  moreOthers: Count,
})
export type DifferencesAtWork = z.infer<typeof DifferencesAtWork>

export const DifferenceOverview = z.strictObject({
  /** The newest first. */
  items: z.array(DifferenceLine).max(L.lines),
  nextCursor: z.string().min(1).max(200).nullable(),
  /** With words that are searched for (`q`): how many have them, on all pages. */
  matching: Count.optional(),
  counts: DifferenceCounts.pick({ mine: true, waiting: true, decided: true, gone: true }),
  /**
   * Of those that are decided: how many still say different things, because the code or a document has to change. While there are any, an empty
   * list does not mean that code and documents say the same. Absent from an older server.
   */
  toPutRight: z.strictObject({ code: Count, documents: Count }).optional(),
  /** When a check looked at the code last, and at which commit; without the commit for a reader who may not see the code. Null: none did. */
  checked: z.strictObject({ at: Timestamp, commit: Commit.nullable(), commitUrl: Url, repository: z.string().max(512).nullable(), pullRequest: z.number().int().min(1).nullable() }).nullable(),
  /**
   * The project's repositories that cannot be read now: nobody knows what their code says since then, so an empty list does not mean that
   * code and documents say the same. Only those whose code the reader may see. Absent from an older server.
   */
  unread: z.array(RepositoryUnread.extend({ repository: z.string().max(512), provider: z.enum(SPECS_REPOSITORY_PROVIDERS) })).max(L.unread).optional(),
  atWork: z.array(DifferencesAtWork).max(L.atWork),
  /** Whether the reader can answer several together: that the designs follow the code, and that items are made. */
  may: z.strictObject({ changeDesigns: z.boolean(), makeItems: z.boolean() }),
  /** What the agent's changes for one design cost about, in US dollars: from the last ones of the organisation, else an estimate; 0: nobody entered a price for its model, so nobody knows. */
  costPerDesignUsd: z.number().min(0),
})
export type DifferenceOverview = z.infer<typeof DifferenceOverview>

export const DecideTogetherBody = z.strictObject({
  /** `text_wrong`: the designs follow the code; `code_wrong`: a bug for each. */
  answer: z.enum(['text_wrong', 'code_wrong']),
  differences: z
    .array(z.strictObject({ number: z.number().int().min(1).max(999_999_999), version: Seen }))
    .min(1)
    .max(L.together)
    .refine((all) => new Set(all.map((d) => d.number)).size === all.length, { message: 'must name each difference once' }),
})
export type DecideTogetherBody = z.input<typeof DecideTogetherBody>

/** Why one of several was left as it is. */
export const NOT_TOGETHER_REASONS = ['decided', 'gone', 'changed', 'not_found'] as const

export const DecideTogetherResult = z.strictObject({
  /** The numbers of those that have the answer now, also when they had it before. */
  done: z.array(z.number().int().min(1)).max(L.together),
  left: z.array(z.strictObject({ number: z.number().int().min(1), reason: z.enum(NOT_TOGETHER_REASONS), by: z.string().max(200).nullable() })).max(L.together),
  /** The agent job that writes the changes of the documents. */
  jobId: Id.nullable(),
})
export type DecideTogetherResult = z.infer<typeof DecideTogetherResult>

// ---- the checks that find them (DFT-6) ----

/** Whether anybody is told of differences: by the check of pull requests, and by the one after a merge (the automation **Detect code drift**). */
export const DifferenceChecks = z.strictObject({
  /** The project has a repository whose pushes the app hears of; without one there is nothing to check. */
  hasCode: z.boolean(),
  pullRequests: z.boolean(),
  merges: z.boolean(),
  /**
   * The offer to switch on what is off, by the names of the repositories; null when all is on or nothing can be. `isNew`: a repository was
   * connected that nobody was asked about yet, and nobody said **Not now** for the project: the card shows by itself. Without it the offer
   * stands only where somebody looks for it. `number` (SWI-1, while `specs.full_depth` is on): which offer of `compare` it is, for
   * `specs.automations.answerOffer`; `isNew` follows that offer then: after two weeks of **Not now** it is true once more.
   */
  offer: z.strictObject({ repositories: z.array(z.string().max(512)).min(1).max(L.checkedRepositories), isNew: z.boolean(), number: Count.optional() }).nullable(),
  mayAnswer: z.boolean(),
  /** For a reader who may not: some of the people who may. */
  people: z.array(z.string().max(200)).max(3),
})
export type DifferenceChecks = z.infer<typeof DifferenceChecks>

/** What a check costs in a month, worked out from the project's own pull requests of the last weeks; `usd` null: not known yet. */
const CheckCost = z.strictObject({ usd: z.number().min(0).nullable(), perMonth: Count })
export const DifferenceChecksCost = z.strictObject({
  weeks: z.number().int().min(1),
  /** Pull requests of the project's repositories that were merged in these weeks. */
  merged: Count,
  pullRequests: CheckCost,
  merges: CheckCost,
  /** `runs`: from what its own checks cost; `estimate`: from the pages that the merged files are linked to. */
  basis: z.enum(['runs', 'estimate']).nullable(),
  /** What switching on the check after a merge costs once: it reads these documents first. Null: none links any code yet. */
  first: z.strictObject({ documents: z.number().int().min(1), usd: z.number().min(0) }).nullable(),
  /** Nobody entered a price for the agent's model, so nothing says what a check costs. Present only then. */
  withoutPrice: z.literal(true).optional(),
})
export type DifferenceChecksCost = z.infer<typeof DifferenceChecksCost>

export const SwitchChecksOnBody = z
  .strictObject({ pullRequests: z.boolean(), merges: z.boolean() })
  .refine((b) => b.pullRequests || b.merges, { message: 'must switch on one of them' })
export type SwitchChecksOnBody = z.input<typeof SwitchChecksOnBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const LOOKED_AFTER_PATH = '/api/v1/orgs/:orgId/spec-documents/:documentId/looked-after'
const DifferenceParams = z.strictObject({ orgId: Id, projectId: Id, number: z.coerce.number().int().min(1).max(999_999_999) })
const DifferenceTestParams = DifferenceParams.extend({ testId: Id })
const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/differences'

/** The change of the lines that the person looked at (`code.changedAt`), or of lines that no push changed the words of the place that they read (`anchorText`). */
export const DifferenceFromSourceBody = z
  .strictObject({ changedAt: Timestamp.optional(), words: z.string().min(1).max(1000).optional() })
  .refine((b) => (b.changedAt === undefined) !== (b.words === undefined), { message: 'Send changedAt, or words for lines that no push changed.' })
export type DifferenceFromSourceBody = z.infer<typeof DifferenceFromSourceBody>
export const DifferenceFromSource = z.strictObject({ number: z.number().int().min(1), state: z.enum(DIFFERENCE_STATES), isNew: z.boolean() })
export type DifferenceFromSource = z.infer<typeof DifferenceFromSource>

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
  /** The list of all that is out of step, in short lines (DFT-6). */
  'specs.differences.overview': defineRoute({
    id: 'specs.differences.overview',
    method: 'GET',
    path: `${PATH}/overview`,
    params: ProjectParams,
    query: DifferenceOverviewQuery,
    response: DifferenceOverview,
    auth: 'session',
    scope: 'org',
  }),
  /**
   * QAL-2: a person saw that lines of code which a source names, those of now, do not do what the place says: they are written down as a
   * difference, and there somebody says which side is right. One that is known is answered as it is.
   */
  'specs.differences.fromSource': defineRoute({
    id: 'specs.differences.fromSource',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId/difference',
    params: z.strictObject({ orgId: Id, documentId: Id, sourceId: Id }),
    body: DifferenceFromSourceBody,
    response: DifferenceFromSource,
    auth: 'session',
    scope: 'org',
  }),
  /**
   * One answer for several. 400 when one of them cannot have it together with others: a requirement never follows the code in a group, and
   * documents that contradict each other are decided one by one. Those that somebody decided, that are gone or that changed meanwhile are
   * left (`left`). When the agent cannot be asked, nothing is decided (409, 402 or 429 with why).
   */
  'specs.differences.decideTogether': defineRoute({
    id: 'specs.differences.decideTogether',
    method: 'POST',
    path: `${PATH}/decide-together`,
    params: ProjectParams,
    body: DecideTogetherBody,
    response: DecideTogetherResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.differences.checks': defineRoute({
    id: 'specs.differences.checks',
    method: 'GET',
    path: `${PATH}/checks`,
    params: ProjectParams,
    response: DifferenceChecks,
    auth: 'session',
    scope: 'org',
  }),
  /** Asks the Git hosts for the merged pull requests, so it takes a moment. */
  'specs.differences.checksCost': defineRoute({
    id: 'specs.differences.checksCost',
    method: 'GET',
    path: `${PATH}/checks/cost`,
    params: ProjectParams,
    response: DifferenceChecksCost,
    auth: 'session',
    scope: 'org',
  }),
  /** Switches the named checks on, for every repository of the project; one that is on stays as it is. */
  'specs.differences.switchChecksOn': defineRoute({
    id: 'specs.differences.switchChecksOn',
    method: 'POST',
    path: `${PATH}/checks`,
    params: ProjectParams,
    body: SwitchChecksOnBody,
    response: DifferenceChecks,
    auth: 'session',
    scope: 'org',
  }),
  /** **Not now**: the card does not come by itself again for this project. */
  'specs.differences.checksNotNow': defineRoute({
    id: 'specs.differences.checksNotNow',
    method: 'POST',
    path: `${PATH}/checks/not-now`,
    params: ProjectParams,
    response: DifferenceChecks,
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
