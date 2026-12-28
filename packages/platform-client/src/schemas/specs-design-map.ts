/**
 * The map of a project's system (MAP-1): which boxes, inside which box, joined by which arrows, with which words.
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/design-map?level=system|<part>   specs.designMap.get        specs.document.read
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/design-map/from-code             specs.designMap.fromCode   specs.document.suggest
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
 * - **`place`** is where the box stands, the same for the same boxes and arrows: of a piece, inside its part.
 * - `from-code` reads the connected repositories (start files, services of compose files and manifests, what a package
 *   depends on) and suggests each part and arrow that the map does not have, one suggestion for each part, in the overview
 *   or in the part's own document. Nothing is on the map before somebody accepts it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { LinksElsewhere } from './specs-design-docs.ts'
import { DesignScopeSchema } from './specs-project-docs.ts'

export const DESIGN_MAP_KINDS = ['person', 'application', 'service', 'job', 'store', 'outside', 'piece'] as const
export type DesignMapKind = (typeof DESIGN_MAP_KINDS)[number]

/**
 * What is known of a box and the code: every place its document names is there (`matches`), some are not (`differs`), nobody
 * looked yet or it names none (`not_checked`), or it has no document (`not_written`). Of a part, also what its pieces have.
 */
export const DESIGN_MAP_STATES = ['matches', 'differs', 'not_checked', 'not_written'] as const
export type DesignMapState = (typeof DESIGN_MAP_STATES)[number]

export const DESIGN_MAP_LIMITS = {
  boxes: 1000,
  arrows: 5000,
  /** Documents and places in the code of one box. */
  documents: 10,
  code: 20,
  /** Decisions, marks and designs of features, each. */
  entries: 500,
  levelChars: 200,
  /** What "Update from the code" suggests in one request; `more` says that there is more. */
  proposed: 40,
  fromCodePerMinute: 6,
} as const

const BoxId = z.string().min(1).max(DESIGN_MAP_LIMITS.levelChars)
const Boxes = z.array(BoxId).max(DESIGN_MAP_LIMITS.boxes)

/** A document behind a box, with what its address in the web app is made of. */
export const DesignMapDocument = z.strictObject({
  id: Id,
  title: z.string().max(200),
  /** The scope of a design of the system; null for the design of a feature. */
  scope: DesignScopeSchema.nullable(),
  /** The name of a design of the system; null for the design of a feature, whose spec is `spec`. */
  name: z.string().max(64).nullable(),
  spec: z.string().max(64).nullable(),
})
export type DesignMapDocument = z.infer<typeof DesignMapDocument>

/** Where a box stands: its column from the left, the band (people, what runs, stores and systems of others), and the row in both. */
export const DesignMapPlace = z.strictObject({ column: z.number().int().min(0), band: z.enum(['top', 'middle', 'bottom']), row: z.number().int().min(0) })
export type DesignMapPlace = z.infer<typeof DesignMapPlace>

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
  /** Places in the code that its document names and that are not there. */
  differences: z.number().int().min(0),
  /** When the places in the code were looked up, the longest ago. */
  checkedAt: Timestamp.nullable(),
  /** How many pieces a part has, and how many boxes use this one. */
  pieces: z.number().int().min(0),
  usedBy: z.number().int().min(0),
  /** The documents that say something about it, its own first; none when a document or the code only names it. */
  documents: z.array(DesignMapDocument).max(DESIGN_MAP_LIMITS.documents),
  /** Its name in the project's registry of components, for its page; null without one. */
  component: z.string().max(64).nullable(),
  code: z.array(z.strictObject({ repository: z.string().max(512).nullable(), path: z.string().max(1024) })).max(DESIGN_MAP_LIMITS.code),
  place: DesignMapPlace,
})
export type DesignMapBox = z.infer<typeof DesignMapBox>

/** `from` depends on `to`; `word` says what for, when somebody wrote it. */
export const DesignMapArrow = z.strictObject({ from: BoxId, to: BoxId, word: z.string().max(80).nullable() })
export type DesignMapArrow = z.infer<typeof DesignMapArrow>

/** A decision, with the boxes whose documents it links or that link to it. */
export const DesignMapDecision = z.strictObject({ document: DesignMapDocument, status: z.string().max(40).nullable(), date: z.string().max(10).nullable(), boxes: Boxes })
export type DesignMapDecision = z.infer<typeof DesignMapDecision>

/**
 * "Do not touch": what the code does that looks wrong, and that somebody accepted (docs/specs/oddities.md), at the boxes whose code
 * it is in. Kept on purpose (`keep`), to be put right by its own work (`fix`), or not decided yet (null).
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
  boxes: Boxes,
})
export type DesignMapMark = z.infer<typeof DesignMapMark>

export const DesignMapFeature = z.strictObject({ document: DesignMapDocument, feature: z.string().max(200), boxes: Boxes })
export type DesignMapFeature = z.infer<typeof DesignMapFeature>

export const DesignMapQuery = z.strictObject({ level: z.string().trim().min(1).max(DESIGN_MAP_LIMITS.levelChars).default('system') })
export type DesignMapQuery = z.input<typeof DesignMapQuery>

export const DesignMap = z.strictObject({
  /** `system`, or the id of the part. */
  level: BoxId,
  /** The text of this level: the overviews of the system, or the documents of the part. */
  documents: z.array(DesignMapDocument).max(DESIGN_MAP_LIMITS.entries),
  boxes: z.array(DesignMapBox).max(DESIGN_MAP_LIMITS.boxes),
  arrows: z.array(DesignMapArrow).max(DESIGN_MAP_LIMITS.arrows),
  decisions: z.array(DesignMapDecision).max(DESIGN_MAP_LIMITS.entries),
  marks: z.array(DesignMapMark).max(DESIGN_MAP_LIMITS.entries),
  /** The designs of features that name a box of this level; on the system's, every one. */
  features: z.array(DesignMapFeature).max(DESIGN_MAP_LIMITS.entries),
  /** Designs of the project's own categories; on the system's level only. */
  others: z.array(DesignMapDocument).max(DESIGN_MAP_LIMITS.entries),
  /** There is more than a map holds: what is left out is in the documents. */
  truncated: z.boolean(),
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

const Count = z.number().int().min(0)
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
  more: z.boolean(),
})
export type DesignMapFromCode = z.infer<typeof DesignMapFromCode>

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
} as const
