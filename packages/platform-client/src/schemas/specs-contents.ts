/**
 * DOC-7: the specification of a project in parts (docs/specs/spec-folders.md, docs/adr/0035-specification-in-folders.md): its specs
 * and its product, steering and system design documents in folders, folders in folders, in an order the team chooses.
 *
 * Under /api/v1/orgs/:orgId/spec-projects/:projectId/contents:
 *
 * GET    (nothing more)         specs.contents.get           specs.document.read
 * GET    /headings              specs.contents.headings      specs.document.read   the headings of the documents that are asked for
 * GET    /tree                  specs.contents.tree          specs.document.read   PGE-4: everything down to single requirements, with the open flags
 * GET    /tree/search           specs.contents.search        specs.document.read   PGE-4: the parts of documents whose name or text has some words
 * POST   /folders               specs.contents.addFolder     specs.document.edit (201)
 * PATCH  /folders/:folderId     specs.contents.changeFolder  specs.document.edit   its name and what it is for
 * DELETE /folders/:folderId     specs.contents.deleteFolder  specs.document.edit   what is in it moves up; nothing else is deleted
 * POST   /move                  specs.contents.move          specs.document.edit   folders, specs and documents, several at once
 * POST   /arrange               specs.contents.arrange       specs.document.edit   a whole structure in one step, with new specs
 *
 * - Folders and what is in them share one order (`position`, `@nexgile/spec-model/order-key`). `@nexgile/spec-model/spec-contents`
 *   numbers them, the same way everywhere: `2.1.3` is the third thing in the first folder of the second.
 * - What is in no folder has `folderId` null. A feature has its own tree and a contract belongs to its spec: neither goes in a folder.
 * - Every change answers all folders and places as they are then (`ContentsTree`).
 * - Refusals: 409 `tree_invalid` with `details.reason` `cycle`, `too_deep` (`details.max`) or `not_sibling`; 409 `name_taken` for a folder beside
 *   one of its name, in any case; 422 `limit_reached` (`folders_per_project`); 404 for anything that is not in the project.
 * - Somebody with a role on a part of the project sees what is theirs and the folders on the way to it (`partial`), and changes nothing.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { PageDepth } from './specs-page-depth.ts'
import { RoomLeft } from './specs-room.ts'
import { Spec, SpecDesignLevelSchema, SpecDocumentKindSchema, SpecFlowSchema, SPEC_STARTER_TEMPLATES, SpecTypeSchema } from './specs.ts'

/** The first five are those of `@nexgile/spec-model/spec-contents`; a test keeps them equal. */
export const SPEC_CONTENTS_LIMITS = {
  /** Levels of folders; one at the top is level 1. */
  depth: 5,
  /** Folders of one project (422 `limit_reached`, `folders_per_project`). */
  folders: 300,
  nameChars: 120,
  descriptionChars: 1_000,
  positionChars: 64,
  /** Folders, specs and documents that one request moves or puts somewhere. */
  entries: 500,
  /** Folders of one structure (`arrange`). */
  arrangeFolders: 100,
  /** New specs of one structure. */
  arrangeSpecs: 50,
  /** Documents whose headings one request asks for, and the headings it gets of each. */
  headingDocuments: 60,
  headings: 300,
} as const

/** The kinds of the project's own documents that go into a folder. */
export const CONTENTS_DOCUMENTS = ['product', 'steering', 'system_design'] as const
/** What the activity and the audit log say about a change (`specs.contents.changed`). */
export const CONTENTS_CHANGES = ['folder_added', 'folder_renamed', 'folder_described', 'folder_deleted', 'moved', 'arranged'] as const
export type ContentsChange = (typeof CONTENTS_CHANGES)[number]
/** Why a change is refused (409 `tree_invalid`, `details.reason`). */
export const CONTENTS_REFUSALS = ['cycle', 'too_deep', 'not_sibling'] as const

const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const TEXT = /^(?:[^\p{Cc}]|[\t\n\r])*$/u
const FolderName = z.string().trim().min(1).max(SPEC_CONTENTS_LIMITS.nameChars).regex(NO_CONTROLS, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const FolderDescription = z.string().trim().max(SPEC_CONTENTS_LIMITS.descriptionChars).regex(TEXT, { message: 'must not contain control characters other than line breaks and tabs' })
const Position = z.string().max(SPEC_CONTENTS_LIMITS.positionChars)

export const SpecFolder = z.strictObject({
  id: Id,
  /** Null: at the top. */
  parentId: Id.nullable(),
  position: Position,
  name: z.string().max(SPEC_CONTENTS_LIMITS.nameChars),
  /** What belongs in it; null for none, and for somebody with a part of the project. */
  description: z.string().max(SPEC_CONTENTS_LIMITS.descriptionChars).nullable(),
  updatedAt: Timestamp,
})
export type SpecFolder = z.infer<typeof SpecFolder>

/** Where a spec or a document is; one that is in no folder is not in the list. */
export const ContentsPlace = z.strictObject({ kind: z.enum(['spec', 'document']), id: Id, folderId: Id, position: Position })
export type ContentsPlace = z.infer<typeof ContentsPlace>

export const ContentsTree = z.strictObject({ folders: z.array(SpecFolder).max(SPEC_CONTENTS_LIMITS.folders * 2), places: z.array(ContentsPlace) })
export type ContentsTree = z.infer<typeof ContentsTree>

export const ContentsSpec = Spec.extend({
  /** Its work items: Canceled ones do not count in `total`. */
  workItems: z.strictObject({ total: z.number().int().min(0), done: z.number().int().min(0) }),
  /** Every phase approved and every work item Done or Canceled, one Done at least. */
  finished: z.boolean(),
})
export type ContentsSpec = z.infer<typeof ContentsSpec>

/** A document of the project itself. */
export const ContentsDocument = z.strictObject({
  id: Id,
  kind: z.enum(CONTENTS_DOCUMENTS),
  name: z.string().max(64),
  title: z.string().max(200),
  updatedAt: Timestamp,
})
export type ContentsDocument = z.infer<typeof ContentsDocument>

export const SpecContents = z.strictObject({
  /** False while the kill switch `specs.folders` is off: everything can be read and nothing changes. */
  enabled: z.boolean(),
  mayEdit: z.boolean(),
  /** The person has a role on a part of the project only: the numbers would not be those that everybody else sees. */
  partial: z.boolean(),
  tree: ContentsTree,
  specs: z.array(ContentsSpec),
  documents: z.array(ContentsDocument),
  /** BIG-1: how much room the project has left for features; only once little is left, and never when `partial`. */
  room: RoomLeft.optional(),
})
export type SpecContents = z.infer<typeof SpecContents>

// ---- headings ----

const MAX_IDS = SPEC_CONTENTS_LIMITS.headingDocuments
/** `?documents=<id>,<id>`: of specs and of the project, at most {@link SPEC_CONTENTS_LIMITS.headingDocuments}. */
const IdList = z
  .string()
  .max(MAX_IDS * 37)
  .transform((s) => s.split(','))
  .pipe(z.array(Id).min(1).max(MAX_IDS))

export const DocumentHeadings = z.strictObject({
  documentId: Id,
  specId: Id.nullable(),
  kind: SpecDocumentKindSchema,
  revision: z.number().int().min(1),
  /** In the order of the text, without the title of the document; `block` is what its page opens at (`?block=`), as for a search result. */
  headings: z.array(z.strictObject({ level: z.number().int().min(1).max(6), text: z.string().max(300), block: z.number().int().min(0) })).max(SPEC_CONTENTS_LIMITS.headings),
  /** Headings that are not in the list. */
  more: z.number().int().min(0),
})
export type DocumentHeadings = z.infer<typeof DocumentHeadings>
/** A document that is not there, or that the person does not see, is left out. */
export const ContentsHeadings = z.strictObject({ documents: z.array(DocumentHeadings).max(MAX_IDS) })
export type ContentsHeadings = z.infer<typeof ContentsHeadings>

// ---- the tree beside a document (PGE-4) ----

/** The first two are those of `@nexgile/spec-model/document-parts`; a test keeps them equal. */
export const SPEC_TREE_LIMITS = {
  /** Requirements, or headings, that are listed of one document. */
  parts: 500,
  partTitleChars: 300,
  searchChars: 200,
  /** Documents that a search answers. */
  found: 200,
} as const

/**
 * What is open on something: comments of a kind that nobody settled, differences that wait for a decision, and questions without an
 * answer (open points, and what was asked about a source). `mine`: those of them that wait for the reader.
 */
export const OpenFlags = z.strictObject({ open: z.number().int().min(0), mine: z.number().int().min(0) })
export type OpenFlags = z.infer<typeof OpenFlags>

/** A requirement of a document, or a heading of one without requirements. */
export const DocumentPart = z.strictObject({
  /** Its anchor, which the address of the page has after a `#`: `REQ-SAV-001`, `3`, `#words-we-use`. */
  id: z.string().min(1).max(200),
  /** `001` of `REQ-SAV-001`; null for a heading. */
  number: z.string().max(80).nullable(),
  title: z.string().max(SPEC_TREE_LIMITS.partTitleChars),
  /** Absent: nothing is open on it. */
  openFlags: OpenFlags.optional(),
})
export type DocumentPart = z.infer<typeof DocumentPart>

const WithParts = z.strictObject({
  id: Id,
  /** What is open on the document, wherever it is in it. */
  openFlags: OpenFlags,
  /** Changes of its text that somebody or an agent suggested and that nobody accepted or rejected yet. Absent: none. */
  suggestions: z.number().int().min(1).optional(),
  /** How complete it is (DPH-6): of a feature, and of the requirements of a change. Absent: the switch `specs.full_depth` is off, or nobody could count it. */
  depth: PageDepth.optional(),
  parts: z.array(DocumentPart).max(SPEC_TREE_LIMITS.parts),
  /** Parts that are not in the list. */
  more: z.number().int().min(0),
})

export const TreeSpecDocument = WithParts.extend({
  kind: SpecDocumentKindSchema,
  /** Whether its phase is approved; null where nobody has to approve it. */
  agreed: z.boolean().nullable(),
})
export type TreeSpecDocument = z.infer<typeof TreeSpecDocument>

export const TreeSpec = z.strictObject({
  id: Id,
  slug: z.string().max(64),
  title: z.string().max(200),
  type: SpecTypeSchema,
  /** What is open on it and on its documents, each thing once, without what is open only on its design: the designs have a tree of their own. */
  openFlags: OpenFlags,
  documents: z.array(TreeSpecDocument),
  /** DPH-7: the features of the tree that it changes; absent for a spec without one, and everywhere while a feature is not the one page (`onePage`). */
  featureIds: z.array(Id).optional(),
})
export type TreeSpec = z.infer<typeof TreeSpec>

export const TreeDocument = WithParts.extend({
  kind: z.enum(CONTENTS_DOCUMENTS),
  name: z.string().max(64),
  title: z.string().max(200),
  /** MAP-4: the feature that this is the design of; absent for every other document. */
  featureId: Id.optional(),
})
export type TreeDocument = z.infer<typeof TreeDocument>

export const TreeFeature = WithParts.extend({
  name: z.string().max(64),
  title: z.string().max(200),
  /** The feature that it is below; null at the top, also for one whose parent is not there for the reader. */
  parentId: Id.nullable(),
  position: Position,
})
export type TreeFeature = z.infer<typeof TreeFeature>

export const SpecTree = z.strictObject({
  enabled: z.boolean(),
  mayEdit: z.boolean(),
  partial: z.boolean(),
  /** False when the flags could not be counted: every number is 0 then, and nobody knows. */
  counted: z.boolean(),
  tree: ContentsTree,
  specs: z.array(TreeSpec),
  documents: z.array(TreeDocument),
  /** Without those that the product no longer has. */
  features: z.array(TreeFeature),
  /** DGN-5: the features without a design, each with the place of one. Absent: the switch `specs.full_depth` is off, and the designs of the features stand in one list. */
  designPlaces: z.array(z.strictObject({ featureId: Id, name: z.string().max(64) })).optional(),
  /** DPH-7: each name stands in the tree once: the features stand at its top, and a change below the feature that it changes. */
  onePage: z.literal(true).optional(),
})
export type SpecTree = z.infer<typeof SpecTree>

const SearchWords = z.string().trim().min(1).max(SPEC_TREE_LIMITS.searchChars).regex(NO_CONTROLS, { message: 'must not contain control characters' })
export const TreeSearch = z.strictObject({
  /** The documents that have a part with all of the words, by id, and the anchors of those parts. */
  documents: z.array(z.strictObject({ id: Id, parts: z.array(z.string().max(200)).max(SPEC_TREE_LIMITS.parts) })).max(SPEC_TREE_LIMITS.found),
  /** Documents that are not in the list. */
  more: z.number().int().min(0),
})
export type TreeSearch = z.infer<typeof TreeSearch>

// ---- changes ----

export const ContentsEntry = z.strictObject({ kind: z.enum(['folder', 'spec', 'document']), id: Id })
export type ContentsEntry = z.infer<typeof ContentsEntry>
const ContentsLeaf = z.strictObject({ kind: z.enum(['spec', 'document']), id: Id })

const oneSide = (b: { before?: unknown; after?: unknown }) => b.before === undefined || b.after === undefined
const ONE_SIDE = { message: 'before and after do not go together' }

export const AddSpecFolderBody = z
  .strictObject({
    name: FolderName,
    description: FolderDescription.nullable().optional(),
    /** Null: at the top. */
    parentId: Id.nullable().default(null),
    /** Beside which one; neither: last. */
    before: ContentsEntry.optional(),
    after: ContentsEntry.optional(),
    /** What goes into the new folder at once. */
    entries: z.array(ContentsEntry).max(SPEC_CONTENTS_LIMITS.entries).optional(),
  })
  .refine(oneSide, ONE_SIDE)
export type AddSpecFolderBody = z.infer<typeof AddSpecFolderBody>

export const ChangeSpecFolderBody = z
  .strictObject({
    name: FolderName.optional(),
    /** Null or empty: none. */
    description: FolderDescription.nullable().optional(),
    /** What the person saw of what they change. When somebody else has written something else there since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. */
    was: z.strictObject({ name: z.string().max(SPEC_CONTENTS_LIMITS.nameChars).optional(), description: z.string().max(SPEC_CONTENTS_LIMITS.descriptionChars).nullable().optional() }).optional(),
  })
  .refine((b) => b.name !== undefined || b.description !== undefined, { message: 'names nothing to change' })
export type ChangeSpecFolderBody = z.infer<typeof ChangeSpecFolderBody>

export const MoveContentsBody = z
  .strictObject({
    entries: z.array(ContentsEntry).min(1).max(SPEC_CONTENTS_LIMITS.entries),
    /** The folder they go to. Null: the top for a folder, and out of its folder for a spec or a document. */
    to: Id.nullable(),
    before: ContentsEntry.optional(),
    after: ContentsEntry.optional(),
  })
  .refine(oneSide, ONE_SIDE)
export type MoveContentsBody = z.infer<typeof MoveContentsBody>

/** A new spec of a structure; the fields are those of `specs.specs.create`. */
export const ArrangeSpec = z.strictObject({
  name: z.string().trim().min(1).max(200).regex(NO_CONTROLS, { message: 'must not contain control characters' }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  type: SpecTypeSchema.default('feature'),
  flow: SpecFlowSchema.optional(),
  designLevel: SpecDesignLevelSchema.optional(),
  template: z.enum(SPEC_STARTER_TEMPLATES).optional(),
  description: z.string().max(10_000).regex(TEXT, { message: 'must not contain control characters other than line breaks and tabs' }).optional(),
})
export type ArrangeSpec = z.infer<typeof ArrangeSpec>

export const ArrangeFolder = z.strictObject({
  /** The folder it goes into: its index among those before it in this list; null for `to`. */
  parent: z.number().int().min(0).nullable().default(null),
  name: FolderName,
  /** Kept as it is where the folder is there already and has one. */
  description: FolderDescription.optional(),
  /** Specs and documents of the project that go into it, after what is there. */
  entries: z.array(ContentsLeaf).max(SPEC_CONTENTS_LIMITS.entries).default([]),
  /** Specs that are made in it, after those. */
  specs: z.array(ArrangeSpec).max(SPEC_CONTENTS_LIMITS.arrangeSpecs).default([]),
})
export type ArrangeFolder = z.infer<typeof ArrangeFolder>

/**
 * Folders with what goes into them. A folder of the same name in the same place is used and not made again, so a structure can be
 * applied twice. All of it is done or nothing.
 */
export const ArrangeContentsBody = z
  .strictObject({ to: Id.nullable().default(null), folders: z.array(ArrangeFolder).min(1).max(SPEC_CONTENTS_LIMITS.arrangeFolders) })
  .superRefine((b, ctx) => {
    b.folders.forEach((f, i) => {
      if (f.parent !== null && f.parent >= i) ctx.addIssue({ code: 'custom', path: ['folders', i, 'parent'], message: 'must be a folder before this one' })
    })
    if (b.folders.reduce((n, f) => n + f.specs.length, 0) > SPEC_CONTENTS_LIMITS.arrangeSpecs) ctx.addIssue({ code: 'custom', path: ['folders'], message: `makes more than ${SPEC_CONTENTS_LIMITS.arrangeSpecs} specs` })
    if (b.folders.reduce((n, f) => n + f.entries.length, 0) > SPEC_CONTENTS_LIMITS.entries) ctx.addIssue({ code: 'custom', path: ['folders'], message: `places more than ${SPEC_CONTENTS_LIMITS.entries} specs and documents` })
  })
export type ArrangeContentsBody = z.infer<typeof ArrangeContentsBody>

export const SpecFolderAdded = ContentsTree.extend({ folderId: Id })
export type SpecFolderAdded = z.infer<typeof SpecFolderAdded>
/** What `arrange` did. */
export const ContentsArranged = ContentsTree.extend({
  foldersMade: z.number().int().min(0),
  /** The new specs, in the order of the body. */
  specsMade: z.array(Id).max(SPEC_CONTENTS_LIMITS.arrangeSpecs),
})
export type ContentsArranged = z.infer<typeof ContentsArranged>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const FolderParams = ProjectParams.extend({ folderId: Id })
const CONTENTS = '/api/v1/orgs/:orgId/spec-projects/:projectId/contents'
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_CONTENTS_ROUTES = {
  'specs.contents.get': defineRoute({ id: 'specs.contents.get', method: 'GET', path: CONTENTS, params: ProjectParams, response: SpecContents, ...session }),
  'specs.contents.headings': defineRoute({ id: 'specs.contents.headings', method: 'GET', path: `${CONTENTS}/headings`, params: ProjectParams, query: z.strictObject({ documents: IdList }), response: ContentsHeadings, ...session }),
  'specs.contents.tree': defineRoute({ id: 'specs.contents.tree', method: 'GET', path: `${CONTENTS}/tree`, params: ProjectParams, response: SpecTree, ...session }),
  'specs.contents.search': defineRoute({ id: 'specs.contents.search', method: 'GET', path: `${CONTENTS}/tree/search`, params: ProjectParams, query: z.strictObject({ q: SearchWords }), response: TreeSearch, ...session }),
  'specs.contents.addFolder': defineRoute({ id: 'specs.contents.addFolder', method: 'POST', path: `${CONTENTS}/folders`, params: ProjectParams, body: AddSpecFolderBody, response: SpecFolderAdded, status: 201, idempotency: 'supported', ...session }),
  'specs.contents.changeFolder': defineRoute({ id: 'specs.contents.changeFolder', method: 'PATCH', path: `${CONTENTS}/folders/:folderId`, params: FolderParams, body: ChangeSpecFolderBody, response: ContentsTree, ...session }),
  'specs.contents.deleteFolder': defineRoute({ id: 'specs.contents.deleteFolder', method: 'DELETE', path: `${CONTENTS}/folders/:folderId`, params: FolderParams, response: ContentsTree, ...session }),
  'specs.contents.move': defineRoute({ id: 'specs.contents.move', method: 'POST', path: `${CONTENTS}/move`, params: ProjectParams, body: MoveContentsBody, response: ContentsTree, idempotency: 'supported', ...session }),
  'specs.contents.arrange': defineRoute({ id: 'specs.contents.arrange', method: 'POST', path: `${CONTENTS}/arrange`, params: ProjectParams, body: ArrangeContentsBody, response: ContentsArranged, idempotency: 'supported', ...session }),
} as const
