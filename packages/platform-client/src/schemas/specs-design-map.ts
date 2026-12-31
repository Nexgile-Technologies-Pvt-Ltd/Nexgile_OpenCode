/**
 * The map of a project's system (MAP-1): which boxes, inside which box, joined by which arrows, with which words.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/design-map?level=system|<part>&show=…   specs.designMap.get specs.document.read
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/design-map/from-code             specs.designMap.fromCode   specs.document.suggest
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/design-map/changes               specs.designMap.change     specs.document.suggest
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/design-map/marks?documentId=…    specs.designMap.marks      specs.document.read
 *
 * - **Three levels.** The *system* is the whole and what stands around it; a *part that runs* is an application, a service, a job,
 *   a store, a system of others or somebody who uses it; a *piece* is a module or a component inside a part, or shared by several.
 *   `level=system` answers every part with its pieces; `level=<id of a part>` the part, its pieces with the arrows between
 *   them, and the parts it has to do with.
 * - **Everything comes from the design documents** (docs/specs/design-documents.md#the-map-of-the-system), read when it is asked
 *   for: a name changed in a document is the name on the map. A part that a document only names has no document of its
 *   own and is `not_written`.
 * - **`id`** of a box is its document's id, or `name:<its name without spaces and signs>` for one without a document of its own. It
 *   stays while the name in the block or the document does.
 * - **What is known of a box** (MAP-3) is what the pages of these things say: `state` from the links into the code and the project's
 *   differences (DFT-1), `work` from its items and their runs. `show=tests` adds how many of the criteria that have to do with a box are
 *   proved, `show=changes` what became of it since the newest frozen release. A source that cannot be read is named in `failed`: what
 *   rests on it is not known, and the rest of the map is there.
 * - **`place`** is where the box stands, the same for the same boxes and arrows: of a piece, inside its part.
 * - `from-code` reads the connected repositories (start files, services of compose files and manifests, what a package
 *   depends on) and suggests each part and arrow that the map does not have, one suggestion for each part, in the overview
 *   or in the part's own document. Nothing is on the map before somebody accepts it. With `specs.full_depth` (DGN-1) parts have the names that
 *   people use, arrows say what goes over them, and `broken` and `hidden` say why something may be missing.
 * - `changes` (MAP-2) writes one thing that a person says on the map into the document it belongs to: another name or line, a new
 *   part or piece, a new arrow. Of whoever may edit the document it is an edit, of others, and in an approved document, a
 *   suggestion (`result`).
 * - `marks` (MAP-5) answers what is not to be touched beside a design: in the part or the piece that the document describes, and
 *   in each component of its blocks; with `component`, in the piece of that name. Of an overview, also what belongs to no piece.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { CLOUD_RUN_ACTIVE_STATUSES } from './handoff.ts'
import { LinksElsewhere } from './specs-design-docs.ts'
import { FeatureOfDesigns } from './specs-feature-designs.ts'
import { DesignScopeSchema } from './specs-project-docs.ts'
import { RoomLeft } from './specs-room.ts'
import { WORK_ITEM_STATUSES } from './specs-work-items.ts'

export const DESIGN_MAP_KINDS = ['person', 'application', 'service', 'job', 'store', 'outside', 'piece'] as const
export type DesignMapKind = (typeof DESIGN_MAP_KINDS)[number]

/**
 * What is known of a box and the code:
 *
 * - `differs`: a difference between it and the code, or another document, waits for an answer, or a place in the code that its
 *   document names is not there;
 * - `unknown`: the project's differences could not be read, so nobody can say that it matches;
 * - `decided`: somebody said which side is right, and the other one still has to be put right;
 * - `not_checked`: nobody looked, or its document names no place in the code; with `checkedAt`, the last look is longer ago than
 *   `DESIGN_MAP_LIMITS.checkedDays`;
 * - `not_written`: no document describes it;
 * - `matches`: every place is there, and no difference is known.
 *
 * Of a part it is the worst of what it has itself and what its pieces have, in this order. A piece that names no place in the code, or that
 * nobody described, does not count: there is nothing of it that could be looked at.
 */
export const DESIGN_MAP_STATES = ['differs', 'unknown', 'decided', 'not_checked', 'not_written', 'matches'] as const
export type DesignMapState = (typeof DESIGN_MAP_STATES)[number]

/** What the boxes of the map say, one at a time: `state` and `work` are always there, the other two only when they are asked for. */
export const DESIGN_MAP_SHOWS = ['state', 'work', 'tests', 'changes'] as const
export type DesignMapShow = (typeof DESIGN_MAP_SHOWS)[number]
/** What the map takes from elsewhere, and what may fail without the map. */
export const DESIGN_MAP_FACTS = ['differences', 'work', 'tests', 'changes'] as const
export type DesignMapFact = (typeof DESIGN_MAP_FACTS)[number]

export const DESIGN_MAP_LIMITS = {
  boxes: 1000,
  arrows: 5000,
  /** Documents and places in the code of one box. */
  documents: 10,
  code: 20,
  /** Files and lines of one mark. */
  markPlaces: 10,
  /** Decisions, marks and designs of features, each. */
  entries: 1_000,
  levelChars: 200,
  /** What a person writes in the forms: a name, the one line of a box, and the words of an arrow. */
  nameChars: 80,
  lineChars: 160,
  wordChars: 80,
  /** A look at the code that is longer ago does not say that it still matches. */
  checkedDays: 30,
  /** Items that a box names; `workCount` counts all of them. */
  work: 5,
  /** Differences of one level. */
  differences: 500,
  /** What "Update from the code" suggests in one request; `more` says that there is more. */
  proposed: 40,
  fromCodePerMinute: 6,
  /** Build and start files that an answer names since they do not read. */
  broken: 20,
} as const

const BoxId = z.string().min(1).max(DESIGN_MAP_LIMITS.levelChars)
const Boxes = z.array(BoxId).max(DESIGN_MAP_LIMITS.boxes)

/** A document behind a box, with what its address in the web app is made of. */
export const DesignMapDocument = z.strictObject({
  id: Id,
  title: z.string().max(200),
  /** The scope of a design of the project; null for the design of a spec. */
  scope: DesignScopeSchema.nullable(),
  /** The name of a design of the project; null for the design of a spec, whose slug is `spec`. */
  name: z.string().max(64).nullable(),
  spec: z.string().max(64).nullable(),
})
export type DesignMapDocument = z.infer<typeof DesignMapDocument>

/** Where a box stands: its column from the left, the band (people, what runs, stores and systems of others), and the row in both. */
export const DesignMapPlace = z.strictObject({ column: z.number().int().min(0), band: z.enum(['top', 'middle', 'bottom']), row: z.number().int().min(0) })
export type DesignMapPlace = z.infer<typeof DesignMapPlace>

/** An item that is being worked on: it is in progress or in review, or an agent has it. */
export const DesignMapWork = z.strictObject({
  id: Id,
  key: z.string().max(32),
  title: z.string().max(300),
  status: z.enum(WORK_ITEM_STATUSES),
  /** The run of the agent that has it now; `needs_you`: it waits for a person. */
  run: z.enum(CLOUD_RUN_ACTIVE_STATUSES).nullable(),
})
export type DesignMapWork = z.infer<typeof DesignMapWork>

const Count = z.number().int().min(0)

export const DesignMapBox = z.strictObject({
  id: BoxId,
  kind: z.enum(DESIGN_MAP_KINDS),
  /** Whether it is a part that runs or a piece; a job inside a service is a piece of the kind `job`. */
  level: z.enum(['part', 'piece']),
  name: z.string().min(1).max(200),
  line: z.string().max(400).nullable(),
  /** The part a piece is in; null for a part, and for a piece that several share or that nobody placed. */
  parent: BoxId.nullable(),
  state: z.enum(DESIGN_MAP_STATES),
  /** Differences that wait for an answer, and places in the code that are not there; of a part with those of its pieces, each once. */
  differences: Count,
  /** How many of them are places in the code that its document names and that are not there. */
  missing: Count,
  /** Differences that somebody decided and whose sides do not agree yet. */
  decided: Count,
  /** When the places in the code were looked up, the longest ago. */
  checkedAt: Timestamp.nullable(),
  /** The items that people or agents work on now and that have to do with this box, those of an agent first. */
  work: z.array(DesignMapWork).max(DESIGN_MAP_LIMITS.work),
  workCount: Count,
  /** `show=tests`: the criteria of the specs whose design names this box, or that its document links; null where there are none. */
  tests: z.strictObject({ criteria: z.number().int().min(1), proved: Count, failed: Count }).nullable(),
  /** `show=changes`: whether its text is new or another one since the release, and how many of its items were finished since. */
  since: z.strictObject({ text: z.enum(['new', 'changed']).nullable(), done: Count }).nullable(),
  /** How many pieces a part has, and how many boxes use this one. */
  pieces: Count,
  usedBy: Count,
  /** The documents that say something about it, its own first; none when a document or the code only names it. */
  documents: z.array(DesignMapDocument).max(DESIGN_MAP_LIMITS.documents),
  /** Its name in the project's registry of components, for its page; null without one. */
  component: z.string().max(64).nullable(),
  /** `url`: where it is opened on its Git host, on the default branch; null when it is known not to be there, or its host cannot be opened. Absent from an older server. */
  code: z.array(z.strictObject({ repository: z.string().max(512).nullable(), path: z.string().max(1024), url: z.string().max(4096).nullable().optional() })).max(DESIGN_MAP_LIMITS.code),
  /**
   * DGN-1: the places in the code from which an agent concluded that there is such a box, until somebody confirms it. Absent: a person wrote or
   * confirmed it, or the files that build and start the system show it.
   */
  concludedFrom: z.array(z.strictObject({ repository: z.string().max(512).nullable(), path: z.string().max(1024), line: z.number().int().min(1).nullable(), url: z.string().max(4096).nullable() })).max(DESIGN_MAP_LIMITS.code).optional(),
  /** Which of its words the forms of the map can write (`specs.designMap.change`); who may is another question. */
  changes: z.array(z.enum(['name', 'line'])).max(2),
  place: DesignMapPlace,
})
export type DesignMapBox = z.infer<typeof DesignMapBox>

/** `from` depends on `to`; `word` says what for, when somebody wrote it. */
export const DesignMapArrow = z.strictObject({ from: BoxId, to: BoxId, word: z.string().max(80).nullable() })
export type DesignMapArrow = z.infer<typeof DesignMapArrow>

/** A decision, with the boxes whose documents it links or that link to it. */
export const DesignMapDecision = z.strictObject({ document: DesignMapDocument, status: z.string().max(40).nullable(), date: z.string().max(10).nullable(), boxes: Boxes })
export type DesignMapDecision = z.infer<typeof DesignMapDecision>

/** Why somebody has to look at a mark again: the day until which it stays is over, or nothing of its code is there any more. */
export const DESIGN_MARK_QUESTIONS = ['date_over', 'code_gone'] as const
export type DesignMarkQuestion = (typeof DESIGN_MARK_QUESTIONS)[number]

/**
 * "Do not touch": what the code does that looks wrong, and that somebody accepted (docs/specs/oddities.md), at the boxes whose code
 * it is in. Kept on purpose (`keep`), or not decided yet (null). What is to be fixed is no mark: its code is meant to change.
 */
export const DesignMapMark = z.strictObject({
  pointId: Id,
  /** Its number among the project's open points. */
  number: z.number().int().min(1),
  title: z.string().max(400),
  why: z.string().max(1000).nullable(),
  verdict: z.enum(['keep', 'fix']).nullable(),
  /** Who found it, and when. */
  by: z.string().max(200).nullable(),
  at: Timestamp,
  /** The day until which it is kept. */
  until: z.iso.date().nullable(),
  question: z.enum(DESIGN_MARK_QUESTIONS).nullable(),
  /** The number of the difference between code and documents that waits for an answer at the same lines. */
  difference: z.number().int().min(1).nullable(),
  boxes: Boxes,
})
export type DesignMapMark = z.infer<typeof DesignMapMark>

export const DesignMapFeature = z.strictObject({ document: DesignMapDocument, feature: z.string().max(200), boxes: Boxes })
export type DesignMapFeature = z.infer<typeof DesignMapFeature>

/** A difference between the code and a document, or between two (DFT-1): its page has the rest, for whoever may see it. */
export const DesignMapDifference = z.strictObject({
  /** Its number in the project, which its address has. */
  number: z.number().int().min(1),
  /** `waits`: somebody has to say which side is right. `decided`: somebody did, and the sides do not agree yet. */
  state: z.enum(['waits', 'decided']),
  /** It waits for the reader, or for somebody they stand in for. */
  isMine: z.boolean(),
  /** The boxes that its places are in; none when it is about no single box. */
  boxes: Boxes,
})
export type DesignMapDifference = z.infer<typeof DesignMapDifference>

/** A text of this level with suggestions that nobody answered yet: what they add is drawn when somebody accepts them. */
export const DesignMapWaiting = z.strictObject({
  document: DesignMapDocument,
  /** The first of them, whose review leads to the others. */
  suggestionId: Id,
  count: z.number().int().min(1),
})
export type DesignMapWaiting = z.infer<typeof DesignMapWaiting>

const BrokenFiles = z.array(z.strictObject({ repository: z.string().max(512), path: z.string().max(1024) })).max(DESIGN_MAP_LIMITS.broken)

/** DGN-1: the last long run that drew the map, and what may be missing since it could not be read. */
export const DesignMapRun = z.strictObject({
  id: Id,
  drawnAt: Timestamp,
  /** A long run made an overview of this map; else people did, and runs suggest there. */
  madeMap: z.boolean(),
  /** The parts that it knows, with those that wait as suggestions. */
  parts: Count,
  /** Connected repositories that could not be read, and how many the person who started the run may not open. */
  notRead: LinksElsewhere.shape.notRead,
  hidden: Count,
  /** Build and start files that do not read as what they are. */
  broken: BrokenFiles,
  /** Parts that had no room any more. */
  left: Count,
})
export type DesignMapRun = z.infer<typeof DesignMapRun>

export const DesignMapQuery = z.strictObject({
  level: z.string().trim().min(1).max(DESIGN_MAP_LIMITS.levelChars).default('system'),
  show: z.enum(DESIGN_MAP_SHOWS).default('state'),
})
export type DesignMapQuery = z.input<typeof DesignMapQuery>

export const DesignMap = z.strictObject({
  /** `system`, or the id of the part. */
  level: BoxId,
  /** The text of this level: the overviews of the system, or the documents of the part. */
  documents: z.array(DesignMapDocument).max(DESIGN_MAP_LIMITS.entries),
  /** Those of `documents` with suggestions that wait. */
  waiting: z.array(DesignMapWaiting).max(DESIGN_MAP_LIMITS.entries),
  boxes: z.array(DesignMapBox).max(DESIGN_MAP_LIMITS.boxes),
  arrows: z.array(DesignMapArrow).max(DESIGN_MAP_LIMITS.arrows),
  decisions: z.array(DesignMapDecision).max(DESIGN_MAP_LIMITS.entries),
  marks: z.array(DesignMapMark).max(DESIGN_MAP_LIMITS.entries),
  /** The designs of features, then those of specs, that name a box of this level; on the system's, every one. Without the finished specs that the designs of their features have taken in. */
  features: z.array(DesignMapFeature).max(DESIGN_MAP_LIMITS.entries),
  /** Designs of the project's own categories; on the system's level only. */
  others: z.array(DesignMapDocument).max(DESIGN_MAP_LIMITS.entries),
  /** The differences of this level: those that wait first, the reader's own before others, then the newest. The system's level has also those of no box. */
  differences: z.array(DesignMapDifference).max(DESIGN_MAP_LIMITS.differences),
  /** What the map can show of this project: without the Tests module there are no tests. */
  shows: z.array(z.enum(DESIGN_MAP_SHOWS)).max(DESIGN_MAP_SHOWS.length),
  /** `show=changes`: the release that the boxes are compared with; null when none of the whole project is frozen. */
  release: z.strictObject({ id: Id, name: z.string().max(100), at: Timestamp }).nullable(),
  /** What could not be read: what the boxes say of it is not known. */
  failed: z.array(z.enum(DESIGN_MAP_FACTS)).max(DESIGN_MAP_FACTS.length),
  /** There is more than a map holds: what is left out is in the documents. */
  truncated: z.boolean(),
  /** BIG-1: once little room is left for more designs; absent before. */
  room: RoomLeft.optional(),
  /** With `specs.full_depth`, on the system's level, once a long run drew the map (DGN-1). */
  run: DesignMapRun.optional(),
  /** DGN-5: with `specs.full_depth`, on the system's level: the features in the order of their tree, each with its design or the place of one. */
  byFeature: z.array(FeatureOfDesigns).optional(),
})
export type DesignMap = z.infer<typeof DesignMap>

/** One part of the code that became a suggestion: a new box, or arrows of one that is there. */
export const DesignMapSuggested = z.strictObject({
  suggestionId: Id,
  documentId: Id,
  name: z.string().max(200),
  kind: z.enum(DESIGN_MAP_KINDS),
  line: z.string().max(400).nullable(),
  /** True for a box that no document describes yet; false for one that gets arrows or places in the code. */
  isNew: z.boolean(),
  arrows: z.array(z.strictObject({ to: z.string().max(200), word: z.string().max(80).nullable() })).max(100),
  /** The files that show it. */
  seenIn: z.array(z.string().max(1600)).max(DESIGN_MAP_LIMITS.code),
})
export type DesignMapSuggested = z.infer<typeof DesignMapSuggested>

export const DesignMapFromCode = z.strictObject({
  /** The overview the new boxes are suggested in; null when there is nothing to suggest and no overview. */
  document: DesignMapDocument.nullable(),
  /** The project had no overview: this request made an empty one. */
  isDocumentNew: z.boolean(),
  suggested: z.array(DesignMapSuggested).max(DESIGN_MAP_LIMITS.proposed),
  /** Parts of the code that the map has with all their arrows, that wait for an answer to an earlier suggestion, and that somebody rejected. */
  known: Count,
  waiting: Count,
  rejected: Count,
  /** The connected repositories that were read, and those that could not be. */
  read: Count,
  notRead: LinksElsewhere.shape.notRead,
  /** With `specs.full_depth`: build and start files that do not read as what they are, so that what they start is not found. */
  broken: BrokenFiles.optional(),
  /** With `specs.full_depth`: how many connected repositories the person may not open: what they start is not found, and none is named. */
  hidden: Count.optional(),
  more: z.boolean(),
})
export type DesignMapFromCode = z.infer<typeof DesignMapFromCode>

/** One line of text: what is written over several lines would be another YAML, or another paragraph. */
const Line = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}\u2028\u2029]*$/u, 'must be one line')
const Name = Line(DESIGN_MAP_LIMITS.nameChars).min(1).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })

export const DesignMapChange = z.discriminatedUnion('what', [
  /** A new box: a part that runs, or a piece (`kind: piece`, or a job with `partOf`) of the part it is in; a piece without one is shared. */
  z.strictObject({
    what: z.literal('box'),
    name: Name,
    kind: z.enum(DESIGN_MAP_KINDS),
    line: Line(DESIGN_MAP_LIMITS.lineChars).nullable().default(null),
    partOf: BoxId.nullable().default(null),
  }),
  /** Other words of a box: what is not given stays, and `line: null` takes the line away. */
  z.strictObject({
    what: z.literal('words'),
    box: BoxId,
    name: Name.optional(),
    line: Line(DESIGN_MAP_LIMITS.lineChars).nullable().optional(),
  }),
  /** DGN-1: there is such a box, as an agent concluded: it is no conclusion any more. */
  z.strictObject({ what: z.literal('confirm'), box: BoxId }),
  /** `from` uses `to`, or sends something to it. */
  z.strictObject({ what: z.literal('arrow'), from: BoxId, to: BoxId, word: Line(DESIGN_MAP_LIMITS.wordChars).nullable().default(null) }),
])
export type DesignMapChange = z.infer<typeof DesignMapChange>
export type DesignMapChangeInput = z.input<typeof DesignMapChange>

export const DesignMapChanged = z.strictObject({
  /** `changed`: it is in the document. `suggested`: it waits there for somebody who may edit it. */
  result: z.enum(['changed', 'suggested']),
  document: DesignMapDocument,
  /** The project had no overview: this request made one. */
  isDocumentNew: z.boolean(),
  /** The box it is about, by the id that it has or will have. */
  box: BoxId,
  /** What waits; null for an edit. */
  suggestionId: Id.nullable(),
})
export type DesignMapChanged = z.infer<typeof DesignMapChanged>

/** A file of a mark, and its lines; without lines the whole file. */
export const DesignMarkPlace = z.strictObject({
  repository: z.string().max(512),
  path: z.string().max(1024),
  lineFrom: z.number().int().min(1).nullable(),
  lineTo: z.number().int().min(1).nullable(),
  /** It was there, and a push took it away. */
  isGone: z.boolean(),
})
export type DesignMarkPlace = z.infer<typeof DesignMarkPlace>

/** A mark as a design document shows it. */
export const DesignMark = DesignMapMark.omit({ boxes: true }).extend({
  /** It belongs to what the document as a whole is about; false when only to components of its blocks. */
  isOfDocument: z.boolean(),
  /** The components of the document's blocks that it belongs to, by their names there. Not the one that the document itself is about. */
  components: z.array(z.string().max(64)).max(DESIGN_MAP_LIMITS.entries),
  /** The places in the code that the reader may see. */
  places: z.array(DesignMarkPlace).max(DESIGN_MAP_LIMITS.markPlaces),
  /** It has places in code that the reader may not open: they are not named. */
  hasHiddenPlaces: z.boolean(),
})
export type DesignMark = z.infer<typeof DesignMark>

export const DesignMarksQuery = z
  .strictObject({ documentId: Id.optional(), component: z.string().trim().min(1).max(64).optional() })
  .refine((q) => (q.documentId === undefined) !== (q.component === undefined), { message: 'needs documentId or component, one of them' })
export type DesignMarksQuery = z.input<typeof DesignMarksQuery>
export const DesignMarks = z.strictObject({ items: z.array(DesignMark).max(DESIGN_MAP_LIMITS.entries) })
export type DesignMarks = z.infer<typeof DesignMarks>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })

export const SPECS_DESIGN_MAP_ROUTES = {
  'specs.designMap.get': defineRoute({
    id: 'specs.designMap.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-map',
    params: ProjectParams,
    query: DesignMapQuery,
    response: DesignMap,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.designMap.marks': defineRoute({
    id: 'specs.designMap.marks',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-map/marks',
    params: ProjectParams,
    query: DesignMarksQuery,
    response: DesignMarks,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.designMap.fromCode': defineRoute({
    id: 'specs.designMap.fromCode',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-map/from-code',
    params: ProjectParams,
    response: DesignMapFromCode,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.designMap.change': defineRoute({
    id: 'specs.designMap.change',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/design-map/changes',
    params: ProjectParams,
    body: DesignMapChange,
    response: DesignMapChanged,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
} as const
