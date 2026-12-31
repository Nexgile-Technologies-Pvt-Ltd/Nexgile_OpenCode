/**
 * Test sets out of many real runs, and every test set as a file (EVA-6, docs/agents/test-sets.md). The routes stand with the others of the tests
 * (./studio-tests.ts).
 *
 * A Runtime sends the runs with made-up data in the place of everybody's. A person says of each whether its end was right. What is decided comes
 * into the project in a change that somebody else accepts: as rows of the set, which run with the tests of a release, or as files of the package.
 *
 * A set is saved as a table for spreadsheets or with one JSON object in each line, and taken in again from both.
 */
import { z } from 'zod'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { StudioPerson } from './studio-projects.ts'

const MiB = 1024 * 1024
export const STUDIO_TEST_SETS_LIMITS = {
  /** Bytes of a saved set, as it stands on a disk, and packed as a browser sends it. */
  fileBytes: 64 * MiB,
  packedBytes: 10 * MiB,
  requestBytes: 14 * MiB,
  /** Lines of each list in the answer to a look at a file. */
  shown: 100,
  /** Characters of a cell in such a list. */
  cell: 300,
  /** Cases with a problem that a proposed change shows. */
  problems: 50,
} as const
const L = STUDIO_TEST_SETS_LIMITS

const Count = z.number().int().min(0)
const CaseId = z.string().regex(/^[0-9a-f]{16}$/)
const Line = z.strictObject({ place: Count, column: z.string().nullable(), message: z.string() })

// ── a set of real runs ───────────────────────────────────────────────────────

/** As what the cases come into the project: rows of their set, or files of the package. */
export const STUDIO_SET_PARTS = ['rows', 'files'] as const
export type StudioSetPart = (typeof STUDIO_SET_PARTS)[number]

const Asked = z.strictObject({ for: z.enum(STUDIO_SET_PARTS), by: StudioPerson.nullable(), at: Timestamp })
export const StudioSetOfRuns = z.strictObject({
  /** Null: the set came from a file. */
  from: z
    .strictObject({
      runtime: z.string(),
      /** How many different values of each kind became made-up ones there, in how many places, and two that stand there now. */
      replaced: z.array(z.strictObject({ kind: z.string(), values: Count, places: Count, made: z.array(z.string()) })),
      /** By so many days most dates moved. Null: they stay. */
      moved: z.number().int().nullable(),
      tests: Count,
    })
    .nullable(),
  /** Its cases: those that wait for a look, the decided ones that are not in the project yet, and those that are, as rows and as files. */
  counts: z.strictObject({ toLookAt: Count, decided: Count, rows: Count, files: Count, leftOut: Count }),
  /** A change that waits for somebody who accepts it. */
  asked: Asked.nullable(),
  answered: z.strictObject({ how: z.enum(['accepted', 'declined']), by: StudioPerson.nullable(), at: Timestamp, cases: Count, /** The version of the project with the files. */ version: z.number().int().nullable() }).nullable(),
})
export type StudioSetOfRuns = z.infer<typeof StudioSetOfRuns>

/** What a run can end with, for the form of what would have been right. The id of a field names the objects around it. */
const Field = z.strictObject({ id: z.string(), title: z.string(), type: z.string(), required: z.boolean(), values: z.array(z.string()), currency: z.string().optional() })
export const StudioRunChoices = z.strictObject({
  workflow: z.string(),
  title: z.string(),
  input: z.array(Field),
  results: z.array(z.string()),
  actions: z.array(z.strictObject({ id: z.string(), title: z.string(), fields: z.array(Field) })),
})
export type StudioRunChoices = z.infer<typeof StudioRunChoices>

export const StudioCaseRun = z.strictObject({
  title: z.string(),
  workflow: z.string(),
  /** What people of the Runtime had said about the end: confirmed, corrected, wrong, taken_back, open. */
  says: z.string(),
  release: z.string(),
  /** What they wrote beside it. */
  note: z.string().nullable(),
  /** Values in it that are made up. */
  made: z.array(z.string()),
  /** `input` shows only the beginning of long texts. The test has the whole ones. */
  isCut: z.boolean(),
  /** Nobody has taken the case into the project yet. */
  waits: z.boolean(),
  /** It is this file of the package now. */
  path: z.string().nullable(),
  /** Why the newest version cannot run it as it stands. */
  problem: z.string().nullable(),
})
export type StudioCaseRun = z.infer<typeof StudioCaseRun>

export const StudioSetAsk = z.strictObject({ as: z.enum(STUDIO_SET_PARTS) })
/** The proposed change, as whoever accepts it sees it. */
export const StudioSetChange = z.strictObject({
  /** Names exactly these cases with what is right in each. */
  seen: z.string(),
  asked: Asked,
  /** The cases that come, how many of them expect something else than what came out of their run, and how many stay in the set because they wait for a look. */
  cases: Count,
  corrected: Count,
  stay: Count,
  /** Of `cases`, those that are locked. They stay rows, also when the others become files. */
  locked: Count,
  /** Those that the newest version cannot run, with the reason. */
  problems: z.array(z.strictObject({ caseId: CaseId, title: z.string(), message: z.string() })).max(L.problems),
  allProblems: Count,
  mayAnswer: z.boolean(),
  /** Why the caller cannot answer, when that is not a matter of the role. `own_change`: they asked for it, and somebody else can answer. */
  whyNot: z.enum(['role', 'own_change']).nullable(),
})
export type StudioSetChange = z.infer<typeof StudioSetChange>
export const StudioSetAccept = z.strictObject({ seen: z.string().min(1).max(100) })

// ── every set as a file ──────────────────────────────────────────────────────

export const StudioSavedSetQuery = z.strictObject({
  as: z.enum(['csv', 'lines']),
  /** The sign between two cells. Spreadsheets with a comma in their numbers want ";". */
  separator: z.enum([',', ';']).default(','),
})

const SavedFile = {
  /** The file, packed with gzip, as base64. */
  content: z.base64().min(1).max(Math.ceil(L.packedBytes / 3) * 4),
  /** Into this set. Left out: into a new one. */
  setId: Id.optional(),
}
export const StudioSavedLook = z.strictObject(SavedFile)
export type StudioSavedLook = z.infer<typeof StudioSavedLook>
export const StudioSavedLooked = z.strictObject({
  file: z.strictObject({ kind: z.enum(['csv', 'lines']), characters: z.string(), separator: z.string().nullable(), cases: Count }),
  /** What the cases of the file test. Null: it has no case that can be read. */
  tests: z.strictObject({ kind: z.enum(['rule', 'agent', 'workflow', 'runs']), id: z.string() }).nullable(),
  /** Names exactly what comes of this file: to keep it, send it back. Null: nothing would change. */
  seen: z.string().nullable(),
  /** Cases that are not in the set yet, that the file changes, and that stay as they are. `missing`: in the set and not in the file; they stay too. */
  added: Count,
  changed: Count,
  same: Count,
  missing: Count,
  /** Rows that say the same as another one, and cells that a spreadsheet wrote in another way. */
  doubles: Count,
  otherwise: Count,
  /** Whether what the file says is right counts as decided by the caller. False: they may not decide, so such cases come in as open ones. */
  takesMarks: z.boolean(),
  /** Cases that somebody has decided in the file and that come in as open ones for that reason. */
  marksLeft: Count,
  /** The first changes: what stood in a cell and what stands there now. A new case has none. */
  first: z.array(z.strictObject({ place: Count, id: CaseId, isNew: z.boolean(), cells: z.array(z.strictObject({ column: z.string(), was: z.string(), now: z.string() })) })).max(L.shown),
  /** Rows that are not used, and changes in columns that only show something. */
  problems: z.array(Line).max(L.shown),
  allProblems: Count,
  onlyShown: z.array(z.strictObject({ place: Count, column: z.string() })).max(L.shown),
  allOnlyShown: Count,
  /** What looks like personal data in the cells that are new. */
  personal: z.array(z.strictObject({ place: Count, column: z.string(), kind: z.string() })).max(L.shown),
  allPersonal: Count,
})
export type StudioSavedLooked = z.infer<typeof StudioSavedLooked>

export const StudioSavedKeep = z.strictObject({
  ...SavedFile,
  seen: z.string().min(1).max(100),
  /** Of a new set. */
  title: z.string().trim().min(1).max(200).refine((title) => !/[\p{Cc}\u2028\u2029]/u.test(title), 'must be one line').refine(noBidiControls, BIDI_CONTROLS_MESSAGE).optional(),
  ownerId: Id.optional(),
})
export type StudioSavedKeep = z.infer<typeof StudioSavedKeep>
export const StudioSavedKept = z.strictObject({ setId: Id, added: Count, changed: Count })
export type StudioSavedKept = z.infer<typeof StudioSavedKept>
