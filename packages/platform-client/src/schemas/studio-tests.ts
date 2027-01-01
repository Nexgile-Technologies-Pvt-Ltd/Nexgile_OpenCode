/**
 * The tests of a project of Studio (EVL-4, docs/agents/test-sets.md): the tests in the package, sets of settled cases, and what no test
 * touches. A settled case comes from a file (CSV or JSON) with what went in and what people decided. Personal data is replaced on the server
 * before anything is stored, and the person who sends the file sees a sample first.
 *
 * A case can be locked: whoever may only edit then sees how many locked cases pass, and nothing else of them, on no route.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/tests:
 *
 * GET    /                             studio.tests.get        studio.project.view
 * POST   /made                         studio.tests.make       studio.package.edit
 * GET    /files                        studio.tests.files      studio.project.view (studio.entry.approve for the locked ones)
 * POST   /sets                         studio.tests.createSet  studio.package.edit
 * PATCH  /sets/:setId                  studio.tests.updateSet  studio.entry.approve
 * DELETE /sets/:setId                  studio.tests.deleteSet  studio.entry.approve
 * POST   /sets/:setId/past/look        studio.tests.lookPast   studio.package.edit
 * POST   /sets/:setId/past             studio.tests.keepPast   studio.package.edit
 * GET    /sets/:setId/cases            studio.tests.cases      studio.project.view
 * POST   /sets/:setId/cases/:caseId    studio.tests.decide     studio.entry.approve
 * POST   /sets/:setId/locks            studio.tests.lock       studio.entry.approve
 * GET    /sets/:setId/release          studio.tests.withRelease studio.project.view (which of its cases run with the tests of a release)
 *
 * Of sets out of real runs, and of every set as a file (EVA-6, ./studio-test-sets.ts), behind `studio.gaps.qua`:
 *
 * GET    /sets/:setId/change           studio.tests.change     studio.project.view
 * POST   /sets/:setId/change           studio.tests.ask        studio.package.edit
 * DELETE /sets/:setId/change           studio.tests.takeBack   studio.package.edit
 * POST   /sets/:setId/change/accept    studio.tests.accept     studio.entry.approve, and not whoever asked while somebody else may
 * POST   /sets/:setId/change/decline   studio.tests.decline    studio.entry.approve
 * GET    /sets/:setId/file             studio.tests.saved      studio.project.view (without the locked cases for whoever may not read them)
 * POST   /saved/look                   studio.tests.lookSaved  studio.package.edit
 * POST   /saved                        studio.tests.keepSaved  studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'
import {
  STUDIO_TEST_SETS_LIMITS, StudioCaseRun, StudioRunChoices, StudioSavedKeep, StudioSavedKept, StudioSavedLook, StudioSavedLooked, StudioSavedSetQuery, StudioSetAccept, StudioSetAsk, StudioSetChange, StudioSetOfRuns,
} from './studio-test-sets.ts'

const MiB = 1024 * 1024

export const STUDIO_TESTS_LIMITS = {
  /** Sets of a project, and cases of all its sets together. */
  sets: 20,
  cases: 10_000,
  /** Bytes of all these cases together, as JSON. The rules run with all of them for each look at the page. */
  storedBytes: 40 * MiB,
  /** Characters of the title of a set and of the note of a decision. */
  title: 200,
  note: 1_000,
  /** Bytes of a file with settled cases. */
  fileBytes: 10 * MiB,
  /** Bytes of a request with a file: base64, and what a person said about it. */
  requestBytes: 15 * MiB,
  /** Bytes of what went into one case, as JSON. */
  caseBytes: 64 * 1024,
  /**
   * Cases of test sets that one run of the tests of a release has room for, and the bytes of their tests as JSON, when somebody lets all cases of a set
   * run (#2412). The locked cases and the real runs always run and take their room first. The report keeps up to 1.5 kB of a case for each model.
   */
  releaseCases: 2_000,
  releaseBytes: 6 * MiB,
  /** Bytes of a real run with everything that went into it, as JSON (EVA-6). */
  runBytes: 6 * MiB,
  /** Rows, cases, unusable rows and names in the answer to a look at a file. */
  firstRows: 5,
  sample: 20,
  unusable: 200,
  names: 200,
  /** Different words of a column in the answer, and the characters of one. A column with more or longer ones holds texts, and nobody gives them a meaning. */
  words: 20,
  word: 100,
  /** People that can be chosen as the owner of a set. */
  owners: 200,
  /** Cases on one page, and cases that one click locks. */
  page: 50,
  locks: 1_000,
} as const
const L = STUDIO_TESTS_LIMITS

const Count = z.number().int().min(0)
const Version = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const Title = z.string().trim().min(1).max(L.title).refine((title) => !/[\p{Cc}\u2028\u2029]/u.test(title), 'must be one line').refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
const Fields = z.record(z.string(), z.unknown())
/** The id of a rule, an agent, a workflow, a step or a row, as the format of a package has it. */
const Name = z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9-]*$/)
const Named = z.strictObject({ id: z.string(), title: z.string() })

export const STUDIO_TESTED_KINDS = ['rule', 'agent', 'workflow'] as const
export const StudioTested = z.strictObject({ kind: z.enum(STUDIO_TESTED_KINDS), id: Name })
export type StudioTested = z.infer<typeof StudioTested>
/** What the cases of a set are about: one thing of the package, or whole runs of it. Then `id` is the name of the package. */
export const STUDIO_SET_KINDS = [...STUDIO_TESTED_KINDS, 'runs'] as const
export const StudioSetTests = z.strictObject({ kind: z.enum(STUDIO_SET_KINDS), id: Name })
export type StudioSetTests = z.infer<typeof StudioSetTests>

export const StudioTestResults = z.strictObject({ passed: Count, failed: Count, couldNotRun: Count })
export type StudioTestResults = z.infer<typeof StudioTestResults>

export const StudioTestSet = z.strictObject({
  id: Id,
  title: z.string(),
  tests: StudioSetTests,
  /** Whether the newest version still has what these cases test. */
  isThere: z.boolean(),
  /** Answers the questions of the set. Null when nobody does: the person has left. */
  owner: StudioPerson.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  /** Cases that somebody sees who may not read the locked ones. */
  cases: z.strictObject({ ready: Count, open: Count, leftOut: Count }),
  /** How many are locked. */
  locked: Count,
  /** What the rule of the newest version says to the cases that are ready. Null for an agent and a workflow, which only a Runtime runs. */
  results: z.strictObject({ open: StudioTestResults, locked: StudioTestResults }).nullable(),
  /** What a person said about the last file. */
  reading: Fields.nullable(),
  /** Somebody said that its open cases run with a release too, and not only the locked ones (#2412). Left out: nobody did. */
  allWithRelease: z.literal(true).optional(),
  /** Of a set out of real runs: where it comes from, and how far it is on its way into the project. */
  runs: StudioSetOfRuns.nullable(),
})
export type StudioTestSet = z.infer<typeof StudioTestSet>

export const StudioUntouched = z.strictObject({
  rules: z.array(Named.extend({ isTouched: z.boolean(), rows: z.array(Named) })),
  actions: z.array(Named),
  agents: z.array(Named),
  workflows: z.array(Named.extend({ isTouched: z.boolean(), steps: z.array(Named.extend({ kind: z.string() })) })),
  all: z.strictObject({ rules: Count, rows: Count, actions: Count, agents: Count, workflows: Count, steps: Count }),
})
export type StudioUntouched = z.infer<typeof StudioUntouched>

export const STUDIO_OLD_TESTS = ['changed', 'gone', 'not_approved'] as const
export const StudioTests = z.strictObject({
  version: Version,
  /** The caller may decide, lock, and read what is locked. */
  mayDecide: z.boolean(),
  package: z.strictObject({
    /** Tests by hand, and those that the program made from rules and limits. */
    byHand: Count,
    made: Count,
    /** Made tests whose rule or action says something else now. */
    old: z.array(z.strictObject({ entry: z.string(), title: z.string(), tests: Count, why: z.enum(STUDIO_OLD_TESTS) })),
    /** Approved rules and actions without a made test. */
    without: z.array(z.strictObject({ entry: z.string(), title: z.string() })),
    /** Files that nobody can read count as not there. */
    unreadable: Count,
  }),
  sets: z.array(StudioTestSet).max(L.sets),
  /** With the locked cases for those who may read them, without them for others. Null for a package that is too large for it. */
  untouched: StudioUntouched.nullable(),
  /** Who can own a set: the Owners and Admins, by name. */
  owners: z.array(StudioPerson).max(L.owners),
  /** What a set can test. */
  tested: z.array(StudioTested.extend({ title: z.string() })),
})
export type StudioTests = z.infer<typeof StudioTests>

export const StudioTestsMake = z.strictObject({ base: Version })
export type StudioTestsMake = z.infer<typeof StudioTestsMake>
export const StudioTestsMade = z.strictObject({
  /** The version that holds the tests now. `saved`: it is a new one. */
  version: Version,
  saved: z.boolean(),
  added: Count,
  changed: Count,
  removed: Count,
  /** What is not tested and why, by rule or action. */
  notes: z.array(z.strictObject({ entry: z.string(), title: z.string(), tests: Count, notes: z.array(z.string()) })),
})
export type StudioTestsMade = z.infer<typeof StudioTestsMade>

/** `release`: those that the tests of a release run beside the files of the package, for whoever runs them with a program of their own (`nexgile-agents test --locked`): the locked cases, the rows of the sets of real runs, and the open cases of the sets of which all run. */
const Part = z.enum(['open', 'locked', 'release'])
export const StudioTestFilesQuery = z.strictObject({ part: Part.default('open') })
/** The cases that are ready as tests, in the form of `tests/<id>.yaml` of a package. */
export const StudioTestFiles = z.strictObject({
  version: Version, part: Part, tests: z.array(Fields).max(L.cases),
  /** Of `release`: open cases that should run with it, and for which one run of the tests has no room (`STUDIO_TESTS_LIMITS.releaseCases`). Left out: there are none. */
  noRoom: Count.optional(),
})
export type StudioTestFiles = z.infer<typeof StudioTestFiles>

export const StudioTestSetCreate = z.strictObject({
  title: Title,
  tests: StudioTested,
  /** Somebody who may approve entries of the business map. Left out: the caller, if they may. */
  ownerId: Id.optional(),
})
export type StudioTestSetCreate = z.input<typeof StudioTestSetCreate>
export const StudioTestSetUpdate = z.strictObject({
  title: Title.optional(), ownerId: Id.optional(),
  /** Whether its open cases run with the tests of a release too. Not for a set of real runs, which always does. */
  allWithRelease: z.boolean().optional(),
  /** What the person saw of what they change. When somebody else has changed it since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. */
  was: z.strictObject({ title: z.string().max(L.title).optional(), /** Null: nobody answered for it. */ ownerId: Id.nullable().optional() }).optional(),
})
export type StudioTestSetUpdate = z.input<typeof StudioTestSetUpdate>

/** Which cases of a set run with the tests of a release, and what they are if somebody says that all of them do (#2412). */
export const StudioSetWithRelease = z.strictObject({
  /** Cases that are tests of the project: ready, and of a set of real runs those that somebody has taken into it and that are no file. */
  ready: Count,
  /** Those of them that run with a release now. */
  locked: Count,
  open: Count,
  /** Open ones that should run, and for which one run of the tests has no room. */
  noRoom: Count,
  /** Those that the newest version cannot run, because it does not have what they test. */
  notThere: Count,
  /** The same with all cases of this set, as somebody sees it before they say so. Null for a set of real runs: all of it runs already. */
  ifAll: z.strictObject({ open: Count, noRoom: Count }).nullable(),
  /** So often each case runs each time: `runs` times with every model, and in the active version too. */
  times: z.number().int().min(1),
  /** Cases of all sets of the project that run with a release now. */
  inAll: Count,
  /** The last tests in which open cases of this set ran, by the cases that are still as they were then. Null: there were none. */
  last: z.strictObject({ report: Id, version: Version, at: Timestamp, cases: Count, passed: Count }).nullable(),
})
export type StudioSetWithRelease = z.infer<typeof StudioSetWithRelease>

// ── settled cases from a file ────────────────────────────────────────────────

export const STUDIO_PAST_CHARACTERS = ['utf-8', 'utf-16le', 'utf-16be', 'windows-1252', 'iso-8859-15', 'windows-1250', 'windows-1251', 'shift_jis', 'gb18030', 'euc-kr'] as const
export const STUDIO_PAST_SEPARATORS = [',', ';', '\t', '|'] as const
const PastFile = {
  /** CSV or JSON, as base64. */
  content: z.base64().min(1).max(Math.ceil(L.fileBytes / 3) * 4),
  characters: z.enum(STUDIO_PAST_CHARACTERS).optional(),
  separator: z.enum(STUDIO_PAST_SEPARATORS).optional(),
}
/**
 * Which column holds what: `input`, `decision`, `start`, `day`, `same_since`, `writing`, `personal` and `names`, as `PastReadingSchema` of
 * `@nexgile/agent-spec/make-tests` has them, without `tests`, which the set says.
 */
export const StudioPastReading = Fields
export const StudioPastLook = z.strictObject({ ...PastFile, reading: StudioPastReading.optional() })
export type StudioPastLook = z.infer<typeof StudioPastLook>

export const STUDIO_PAST_UNUSABLE = ['broken', 'empty', 'formula', 'not_readable', 'does_not_fit', 'older_rule'] as const
/** A row that gives no case. The message can quote the cell, so it is shown to the person who has the file and stored nowhere. */
export const StudioPastUnusable = z.strictObject({ place: Count, code: z.enum(STUDIO_PAST_UNUSABLE), column: z.string().optional(), message: z.string() })
export type StudioPastUnusable = z.infer<typeof StudioPastUnusable>

/** What the rule of the newest version decides, when that is not what was decided then. */
/** Of a table in which each row that fits has a part in the result: the first of those that did. */
const Rows = z.array(z.string()).max(20).optional()
/** Of a table with variants: what the one is called that decided, or null for the basis. */
const Variant = z.string().nullable().optional()

export const StudioRuleDiffers = z.strictObject({ decision: Fields.nullable(), row: z.string().nullable(), rows: Rows, variant: Variant, message: z.string().nullable() })
export type StudioRuleDiffers = z.infer<typeof StudioRuleDiffers>

export const StudioPastSample = z.strictObject({
  /** The line of the file, or the number of the entry of a JSON file. */
  place: Count,
  input: Fields,
  start: Fields.nullable(),
  decision: Fields,
  day: z.string().nullable(),
  /** How often something was replaced, by its kind. */
  replaced: z.record(z.string(), Count),
  /** What may still be a name. */
  perhapsNames: z.array(z.string()),
  isBlind: z.boolean(),
  now: StudioRuleDiffers.nullable(),
})
export type StudioPastSample = z.infer<typeof StudioPastSample>

/** The id of a field in an object names the objects around it: `customer.country`. `values`: what it can be, when these are given. */
export const StudioPastField = Named.extend({ type: z.string(), required: z.boolean(), values: z.array(z.string()), currency: z.string().optional() })
export type StudioPastField = z.infer<typeof StudioPastField>

export const StudioPastLooked = z.strictObject({
  file: z.strictObject({
    kind: z.enum(['csv', 'json']),
    characters: z.enum(STUDIO_PAST_CHARACTERS),
    separator: z.enum(STUDIO_PAST_SEPARATORS).nullable(),
    columns: z.array(z.string()),
    rows: Count,
    /** The first rows as they stand in the file. */
    first: z.array(z.array(z.string())).max(L.firstRows),
    /** For each column its different words, so that a person can say what they mean. Empty for a column with too many. */
    words: z.array(z.array(z.string()).max(L.words)),
  }),
  /** The fields that the cases have, and what can be decided. */
  fields: z.strictObject({ input: z.array(StudioPastField), decision: z.array(StudioPastField) }),
  /** A first answer to what is in the file, from the names of the columns, their values and the last file. */
  proposal: StudioPastReading,
  /** Whether the values of the file say how it writes numbers and days. */
  sure: z.strictObject({ decimal: z.boolean(), days: z.boolean() }),
  /** What does not go together in the `reading` that was sent. */
  problems: z.array(z.strictObject({ field: z.string(), message: z.string() })),
  /** What the file gives with the `reading` that was sent, or null without one or with a problem. */
  read: z
    .strictObject({
      /** Names exactly these cases: to keep them, send it back. */
      seen: z.string(),
      cases: Count,
      questions: Count,
      /** Cases that today's rule decides in another way. */
      differ: Count,
      unusable: Count,
      firstUnusable: z.array(StudioPastUnusable).max(L.unusable),
      /** Sentences for a person about the whole file. */
      notes: z.array(z.string()),
      /** Those with something that may be a name first. */
      sample: z.array(StudioPastSample).max(L.sample),
      /** Cases with something that may be a name, and what that is. */
      withNames: Count,
      names: z.array(z.string()).max(L.names),
    })
    .nullable(),
})
export type StudioPastLooked = z.infer<typeof StudioPastLooked>

export const StudioPastKeep = z.strictObject({
  ...PastFile,
  reading: StudioPastReading,
  /** `read.seen` of the answer that the person looked at. 409 `conflict` when the file or the package gives other cases now. */
  seen: z.string().min(1).max(100),
  /** Lines of the file that are not kept. */
  leaveOut: z.array(Count).max(L.cases).default([]),
})
export type StudioPastKeep = z.input<typeof StudioPastKeep>
export const StudioPastKept = z.strictObject({
  /** Cases that are new here, and cases that were here already. */
  added: Count,
  known: Count,
  /** Of the new ones, and of the known ones that this file contradicts: somebody has to say who was right. */
  open: Count,
  unusable: Count,
  leftOut: Count,
})
export type StudioPastKept = z.infer<typeof StudioPastKept>

// ── cases ────────────────────────────────────────────────────────────────────

export const STUDIO_CASE_STATES = ['ready', 'open', 'left_out'] as const
export type StudioCaseState = (typeof STUDIO_CASE_STATES)[number]
/** The last two of real runs: nobody has said whether its end was right, or it was not, and nobody has said yet what would have been. */
export const STUDIO_CASE_BECAUSE = ['two_decisions', 'rule_differs', 'to_look_at', 'was_wrong'] as const
export const STUDIO_WHO_WAS_RIGHT = ['person', 'rule', 'other'] as const

export const StudioSaid = z.strictObject({ decision: Fields, day: z.string().nullable(), times: z.number().int().min(1) })
export type StudioSaid = z.infer<typeof StudioSaid>

export const StudioTestCase = z.strictObject({
  id: z.string().regex(/^[0-9a-f]{16}$/),
  state: z.enum(STUDIO_CASE_STATES),
  because: z.enum(STUDIO_CASE_BECAUSE).nullable(),
  locked: z.boolean(),
  revision: z.number().int().min(1),
  input: Fields,
  start: Fields.nullable(),
  day: z.string().nullable(),
  /** Each different decision of the people of then. */
  said: z.array(StudioSaid),
  /** What the test expects. */
  right: Fields.nullable(),
  /** Null when nobody had to decide. */
  whoWasRight: z.enum(STUDIO_WHO_WAS_RIGHT).nullable(),
  decidedBy: StudioPerson.nullable(),
  decidedAt: Timestamp.nullable(),
  note: z.string(),
  addedAt: Timestamp,
  /** Of a rule, in the newest version: what it decides, and whether this is what the test expects (null for an open case). */
  now: z.strictObject({ decision: Fields.nullable(), row: z.string().nullable(), rows: Rows, variant: Variant, result: z.enum(['passed', 'failed', 'could_not_run']).nullable(), message: z.string().nullable() }).nullable(),
  /** Of a real run. `said` then has one entry, how the run ended, and `right` has the same form: `result` or `state`, `actions`, and `text` in a person's words. */
  run: StudioCaseRun.nullable(),
  /** What came out of an open case in the last tests of a release in which it ran: in which version, and how many of its runs passed. `why`: what went wrong. Left out: it did not run since it was changed. */
  lastTests: z.strictObject({ report: Id, at: Timestamp, version: Version, runs: Count, passed: Count, why: z.string().nullable() }).optional(),
})
export type StudioTestCase = z.infer<typeof StudioTestCase>

export const StudioTestCasesQuery = z.strictObject({
  state: z.enum(STUDIO_CASE_STATES).optional(),
  locked: z.enum(['true', 'false']).optional(),
  /** The id of the last case of the page before. */
  after: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(L.page),
  /** Words and numbers that all have to stand in a case: in what went in, what was decided, what is right, its day (2027-02-15) or the note. */
  search: z.string().trim().max(200).default(''),
})
export const StudioTestCases = z.strictObject({
  cases: z.array(StudioTestCase).max(L.page),
  more: z.boolean(),
  /**
   * With a search: how many cases of the whole set have these words, by the list in which the page shows them. `locked` is null for whoever
   * may not read the locked ones, so that a search does not tell what is in them. Null without a search.
   */
  found: z.strictObject({ ready: Count, open: Count, leftOut: Count, locked: Count.nullable() }).nullable(),
  /** Of a set out of real runs: what the workflows of these cases can end with. Null for every other set. */
  choices: z.array(StudioRunChoices).nullable(),
})
export type StudioTestCases = z.infer<typeof StudioTestCases>

/** Who was right, and so what the test expects. `person`: which of the decisions in `said`. `other`: `right` says it. */
export const StudioCaseDecide = z.strictObject({
  revision: z.number().int().min(1),
  who: z.enum([...STUDIO_WHO_WAS_RIGHT, 'wrong', 'nobody']).describe('"nobody": the case is left out. "wrong", only of a real run: its end was not right, and somebody says later what would have been. The case stays open.'),
  said: Count.optional(),
  right: Fields.describe('With "other": what is right. With "rule": what the rule said when the person looked, so that nothing else is saved when it says something else now.').optional(),
  note: z.string().trim().max(L.note).default(''),
})
export type StudioCaseDecide = z.input<typeof StudioCaseDecide>

/** Locks cases, or opens them again: those named, or as many by chance as make `share` percent of the ready ones. */
export const StudioCasesLock = z.union([
  z.strictObject({ cases: z.array(z.string().regex(/^[0-9a-f]{16}$/)).min(1).max(L.locks), locked: z.boolean() }),
  z.strictObject({ share: z.number().int().min(1).max(100) }),
])
export type StudioCasesLock = z.infer<typeof StudioCasesLock>
export const StudioCasesLocked = z.strictObject({ changed: Count, locked: Count })
export type StudioCasesLocked = z.infer<typeof StudioCasesLocked>

const TESTS = '/api/v1/orgs/:orgId/studio/projects/:projectId/tests'
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofSet = ofProject.extend({ setId: Id })

export const STUDIO_TESTS_ROUTES = {
  'studio.tests.get': defineRoute({ ...studioRead, id: 'studio.tests.get', ...STUDIO_PACKAGE_WORK, method: 'GET', path: TESTS, params: ofProject, response: StudioTests }),
  'studio.tests.make': defineRoute({ ...studioWrite, id: 'studio.tests.make', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${TESTS}/made`, params: ofProject, body: StudioTestsMake, response: StudioTestsMade, idempotency: 'supported' }),
  'studio.tests.files': defineRoute({ ...studioRead, id: 'studio.tests.files', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${TESTS}/files`, params: ofProject, query: StudioTestFilesQuery, response: StudioTestFiles }),
  'studio.tests.createSet': defineRoute({ ...studioWrite, id: 'studio.tests.createSet', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${TESTS}/sets`, params: ofProject, body: StudioTestSetCreate, response: StudioTestSet, status: 201, idempotency: 'supported' }),
  'studio.tests.updateSet': defineRoute({ ...studioPeople('unlock'), id: 'studio.tests.updateSet', method: 'PATCH', repeatable: true, path: `${TESTS}/sets/:setId`, params: ofSet, body: StudioTestSetUpdate, response: StudioTestSet }),
  'studio.tests.deleteSet': defineRoute({ ...studioPeople('unlock'), id: 'studio.tests.deleteSet', method: 'DELETE', repeatable: true, path: `${TESTS}/sets/:setId`, params: ofSet, response: z.undefined(), status: 204 }),
  'studio.tests.lookPast': defineRoute({ ...studioWrite, id: 'studio.tests.lookPast', ...STUDIO_PACKAGE_WORK, method: 'POST', repeatable: true, path: `${TESTS}/sets/:setId/past/look`, params: ofSet, body: StudioPastLook, response: StudioPastLooked, maxBodyBytes: L.requestBytes }),
  'studio.tests.keepPast': defineRoute({ ...studioWrite, id: 'studio.tests.keepPast', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${TESTS}/sets/:setId/past`, params: ofSet, body: StudioPastKeep, response: StudioPastKept, maxBodyBytes: L.requestBytes, idempotency: 'supported' }),
  'studio.tests.cases': defineRoute({ ...studioRead, id: 'studio.tests.cases', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${TESTS}/sets/:setId/cases`, params: ofSet, query: StudioTestCasesQuery, response: StudioTestCases }),
  'studio.tests.decide': defineRoute({ ...studioPeople('unlock'), id: 'studio.tests.decide', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${TESTS}/sets/:setId/cases/:caseId`, params: ofSet.extend({ caseId: z.string().regex(/^[0-9a-f]{16}$/) }), body: StudioCaseDecide, response: StudioTestCase, idempotency: 'supported' }),
  'studio.tests.lock': defineRoute({ ...studioPeople('unlock'), id: 'studio.tests.lock', method: 'POST', path: `${TESTS}/sets/:setId/locks`, params: ofSet, body: StudioCasesLock, response: StudioCasesLocked, idempotency: 'supported' }),
  'studio.tests.withRelease': defineRoute({ ...studioRead, id: 'studio.tests.withRelease', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${TESTS}/sets/:setId/release`, params: ofSet, response: StudioSetWithRelease }),
  'studio.tests.change': defineRoute({ ...studioRead, id: 'studio.tests.change', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${TESTS}/sets/:setId/change`, params: ofSet, response: StudioSetChange }),
  'studio.tests.ask': defineRoute({ ...studioWrite, id: 'studio.tests.ask', ...STUDIO_PACKAGE_WORK, method: 'POST', repeatable: true, path: `${TESTS}/sets/:setId/change`, params: ofSet, body: StudioSetAsk, response: StudioTestSet }),
  'studio.tests.takeBack': defineRoute({ ...studioWrite, id: 'studio.tests.takeBack', ...STUDIO_PACKAGE_WORK, method: 'DELETE', repeatable: true, path: `${TESTS}/sets/:setId/change`, params: ofSet, response: StudioTestSet }),
  'studio.tests.accept': defineRoute({ ...studioPeople('unlock'), id: 'studio.tests.accept', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${TESTS}/sets/:setId/change/accept`, params: ofSet, body: StudioSetAccept, response: StudioTestSet, idempotency: 'supported' }),
  'studio.tests.decline': defineRoute({ ...studioPeople('unlock'), id: 'studio.tests.decline', ...STUDIO_PACKAGE_WORK, method: 'POST', repeatable: true, path: `${TESTS}/sets/:setId/change/decline`, params: ofSet, response: StudioTestSet }),
  'studio.tests.saved': defineRoute({ ...studioRead, id: 'studio.tests.saved', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${TESTS}/sets/:setId/file`, params: ofSet, query: StudioSavedSetQuery, response: { kind: 'stream', contentTypes: ['text/csv', 'application/x-ndjson'] } }),
  'studio.tests.lookSaved': defineRoute({ ...studioWrite, id: 'studio.tests.lookSaved', ...STUDIO_PACKAGE_WORK, method: 'POST', repeatable: true, path: `${TESTS}/saved/look`, params: ofProject, body: StudioSavedLook, response: StudioSavedLooked, maxBodyBytes: STUDIO_TEST_SETS_LIMITS.requestBytes }),
  'studio.tests.keepSaved': defineRoute({ ...studioWrite, id: 'studio.tests.keepSaved', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${TESTS}/saved`, params: ofProject, body: StudioSavedKeep, response: StudioSavedKept, maxBodyBytes: STUDIO_TEST_SETS_LIMITS.requestBytes, idempotency: 'supported' }),
} as const
