/**
 * KNW-2 (#1941): pages inside pages (docs/specs/knowledge.md#pages-inside-pages). A place is a project, the caller's private area in one
 * (its id in place of the project's), or `org` for the organisation's own knowledge.
 *
 * GET    /api/v1/orgs/:orgId/knowledge-places/:placeId/tree                          specs.knowledge.tree.level
 * POST   /api/v1/orgs/:orgId/knowledge-places/:placeId/tree/pages                    specs.knowledge.tree.createPage (201)
 * PUT    /api/v1/orgs/:orgId/knowledge-places/:placeId/tree/folders/:folderId/page   specs.knowledge.tree.write
 * POST   /api/v1/orgs/:orgId/knowledge-places/:placeId/tree/moves                    specs.knowledge.tree.move
 * POST   /api/v1/orgs/:orgId/knowledge-places/:placeId/tree/copies                   specs.knowledge.tree.copy (201)
 * GET    /api/v1/orgs/:orgId/knowledge-places/:placeId/tree/inside                   specs.knowledge.tree.inside
 * GET    /api/v1/orgs/:orgId/knowledge-places/:placeId/tree/deletions                specs.knowledge.tree.deleted
 * POST   /api/v1/orgs/:orgId/knowledge-places/:placeId/tree/deletions                specs.knowledge.tree.delete (201)
 * POST   /api/v1/orgs/:orgId/knowledge-places/:placeId/tree/deletions/:deletionId/restore   specs.knowledge.tree.restore
 * DELETE /api/v1/orgs/:orgId/knowledge-places/:placeId/tree/deletions/:deletionId    specs.knowledge.tree.purge (204)
 *
 * A folder can have a page of its own, which then has below it what is in the folder. So a folder is a page without text:
 * `write` gives it one, and a page that gets its first page below becomes the page of a new folder in its place. Neither changes
 * an id, so every link and address stays. What is in the tree is named by its file (`fileId`), or, for a folder without text, by
 * its folder.
 *
 * There are five levels, of folders and pages together (409 `tree_invalid`, `details.reason` `too_deep`), and nothing goes into itself
 * (`cycle`). What people put in an order keeps it; the rest follows by name, folders first.
 *
 * `copy` makes a second one of something with everything below it, as it is now. What only some people may open, and what a source brought,
 * stays behind and is counted.
 *
 * `delete` deletes something with everything below it, once the person was told how much that is (`inside`), and all of it can be brought
 * back together for 30 days.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, NAME_CURSOR_CHARS, Timestamp } from './common.ts'
import { PersonalDataReason } from './personal-data.ts'
import { KNOWLEDGE_NOTE_MAX_BYTES, KnowledgeFile, KnowledgeFileNeed, KnowledgeName } from './specs-knowledge.ts'

export const KNOWLEDGE_TREE_PAGE_MAX = 200

/** What stands somewhere in the tree. */
export const KnowledgeTreeRef = z.union([z.strictObject({ fileId: Id }), z.strictObject({ folderId: Id })])
export type KnowledgeTreeRef = z.infer<typeof KnowledgeTreeRef>

export const KnowledgeTreeItem = z.strictObject({
  /** `folder`: nothing is written in it. `page`: a note, with or without pages below it. `file`: an uploaded or copied one. */
  kind: z.enum(['folder', 'page', 'file']),
  /** The page or file; null for a folder without text. */
  fileId: Id.nullable(),
  /** The folder that holds what is below it; null for a page or a file with nothing below. */
  folderId: Id.nullable(),
  /** The page's document in the editor. */
  documentId: Id.nullable(),
  name: z.string(),
  contentType: KnowledgeFile.shape.contentType.nullable(),
  status: KnowledgeFile.shape.status.nullable(),
  /** What the caller sees right below it; of what was asked `of`. */
  below: z.number().int().min(0),
  /** KNW-1: why the page or file needs somebody; null: nothing is the matter. */
  needs: KnowledgeFileNeed.nullable(),
  /** It comes from a connected source, which keeps it: it is not moved or renamed here, and holds no own pages. */
  connected: z.boolean(),
})
export type KnowledgeTreeItem = z.infer<typeof KnowledgeTreeItem>

const Many = z.number().int().min(0)
/** KNW-1: how it stands with all files of the place that the caller sees: how many are being read, and how many need somebody, by the reason. */
export const KnowledgePlaceState = z.strictObject({ reading: Many, needs: z.strictObject({ secret: Many, unread: Many, personal_data: Many, old: Many }) })
export type KnowledgePlaceState = z.infer<typeof KnowledgePlaceState>

export const KnowledgeTreeLevel = z.strictObject({
  /** From the top down to the folder or page whose level this is; empty for the top. */
  path: z.array(z.strictObject({ fileId: Id.nullable(), folderId: Id, name: z.string() })),
  items: z.array(KnowledgeTreeItem).max(KNOWLEDGE_TREE_PAGE_MAX),
  /** Pages right here that only other people may read. */
  hidden: z.number().int().min(0),
  /** Why no page can be made right here: the fifth level is reached, or a connected source keeps the folder. */
  noPages: z.enum(['too_deep', 'connected']).nullable(),
  /** With the first page of the top; null otherwise. */
  place: KnowledgePlaceState.nullable(),
  nextCursor: z.string().nullable(),
})
export type KnowledgeTreeLevel = z.infer<typeof KnowledgeTreeLevel>

export const KnowledgeTreeLevelQuery = z.strictObject({
  /** The folder, or the folder of a page; absent: the top. */
  in: Id.optional(),
  /**
   * KNW-1: `ours`: what people of the place keep, without the files and folders that a connected source brought. A source's id: its files
   * alone, with the folders on the way to them. Absent: everything. A folder with both is in both, each time with what belongs there.
   */
  of: z.union([z.literal('ours'), Id]).optional(),
  limit: z.coerce.number().int().min(1).max(KNOWLEDGE_TREE_PAGE_MAX).default(KNOWLEDGE_TREE_PAGE_MAX),
  cursor: z.string().max(NAME_CURSOR_CHARS).optional(),
})
export type KnowledgeTreeLevelQuery = z.infer<typeof KnowledgeTreeLevelQuery>

/** Below what it goes, and after which one there. */
const Place = {
  /** A folder, or a page (which gets its first page below it this way); null: the top. */
  under: KnowledgeTreeRef.nullable(),
  /** Right after this one, which is there; null: as the first; absent: as the last. */
  after: KnowledgeTreeRef.nullable().optional(),
}

export const KnowledgeTreeMoveBody = z.strictObject({
  item: KnowledgeTreeRef,
  ...Place,
  /**
   * It may leave a page that only some people may open, so that others can open it where it goes: 409 `conflict` with `details.reason`
   * `would_open` without it.
   */
  openToAll: z.boolean().optional(),
})
export type KnowledgeTreeMoveBody = z.infer<typeof KnowledgeTreeMoveBody>

export const KnowledgeTreeMoved = z.strictObject({
  item: KnowledgeTreeItem,
  /** The folder it is in now; null: the top. A page that got its first page below it has one from now on. */
  folderId: Id.nullable(),
})
export type KnowledgeTreeMoved = z.infer<typeof KnowledgeTreeMoved>

const Markdown = z.string().max(KNOWLEDGE_NOTE_MAX_BYTES)

export const KnowledgeTreePageBody = z.strictObject({
  /** Taken with a number behind it when a file or page of the place has this name already. */
  name: KnowledgeName,
  markdown: Markdown.default(''),
  keepPersonalData: PersonalDataReason.optional(),
  ...Place,
})
export type KnowledgeTreePageBody = z.input<typeof KnowledgeTreePageBody>

export const KnowledgeTreeWriteBody = z.strictObject({ markdown: Markdown.default(''), keepPersonalData: PersonalDataReason.optional() })
export type KnowledgeTreeWriteBody = z.input<typeof KnowledgeTreeWriteBody>

export const KnowledgeTreePage = z.strictObject({
  file: KnowledgeFile,
  /** Its document in the editor; null while notes are plain files (`specs.knowledge_documents` is off). */
  documentId: Id.nullable(),
  /** The folder it is in; for `write`, the one whose page it is. */
  folderId: Id.nullable(),
})
export type KnowledgeTreePage = z.infer<typeof KnowledgeTreePage>

/** How much there is, the page, folder or file itself included. A folder that is a page counts as a page. */
export const KnowledgeTreeCounts = z.strictObject({ pages: z.number().int().min(0), files: z.number().int().min(0), folders: z.number().int().min(0) })
export type KnowledgeTreeCounts = z.infer<typeof KnowledgeTreeCounts>

export const KnowledgeTreeInsideQuery = z
  .strictObject({ fileId: Id.optional(), folderId: Id.optional() })
  .refine((q) => (q.fileId === undefined) !== (q.folderId === undefined), { message: 'name either fileId or folderId' })
export type KnowledgeTreeInsideQuery = z.input<typeof KnowledgeTreeInsideQuery>

export const KnowledgeTreeInside = z.strictObject({
  /** What the caller may open of it. */
  counts: KnowledgeTreeCounts,
  /** Pages and files in it that only other people may open. */
  hidden: z.number().int().min(0),
  /**
   * Why it is not deleted together, or null when it can be: something in it is only for other people (`hidden`), a connected source keeps
   * something in it (`connected`), or a file in it proves an entry of a document's earlier history (`proof`).
   */
  refused: z.enum(['hidden', 'connected', 'proof']).nullable(),
})
export type KnowledgeTreeInside = z.infer<typeof KnowledgeTreeInside>

/** So much is copied together. */
export const KNOWLEDGE_COPY_MAX_ITEMS = 200
export const KNOWLEDGE_COPY_MAX_BYTES = 200 * 1024 * 1024

export const KnowledgeTreeCopyBody = z.strictObject({ item: KnowledgeTreeRef, ...Place })
export type KnowledgeTreeCopyBody = z.infer<typeof KnowledgeTreeCopyBody>

export const KnowledgeTreeCopied = z.strictObject({
  /** The copy. A name that is taken has a number behind it. */
  item: KnowledgeTreeItem,
  /** The folder it is in; null: the top. */
  folderId: Id.nullable(),
  /** What was copied. */
  counts: KnowledgeTreeCounts,
  /** Pages and files in it that only other people may open: they are not in the copy. */
  hidden: z.number().int().min(0),
  /**
   * What the caller sees and the copy does not have: what only some people may open, what a source brought, a recording, and what is still
   * being read, could not be read or waits for a decision about personal data.
   */
  leftOut: z.number().int().min(0),
})
export type KnowledgeTreeCopied = z.infer<typeof KnowledgeTreeCopied>

export const KNOWLEDGE_DELETED_DAYS = 30
export const KNOWLEDGE_DELETIONS_PAGE_MAX = 100

/** What somebody deleted together. */
export const KnowledgeDeletion = z.strictObject({
  id: Id,
  /** The page, folder or file that was deleted, with everything below it. */
  kind: KnowledgeTreeItem.shape.kind,
  name: z.string(),
  counts: KnowledgeTreeCounts,
  deletedBy: z.strictObject({ id: Id, name: z.string() }).nullable(),
  deletedAt: Timestamp,
  /** Until then it can be brought back. */
  goneAt: Timestamp,
})
export type KnowledgeDeletion = z.infer<typeof KnowledgeDeletion>

export const KnowledgeTreeDeleteBody = z.strictObject({
  item: KnowledgeTreeRef,
  /** What the person was told: 409 `conflict` with `details.reason` `changed` and the new `details.counts` when it is another number by now. */
  counts: KnowledgeTreeCounts,
})
export type KnowledgeTreeDeleteBody = z.infer<typeof KnowledgeTreeDeleteBody>

export const KnowledgeDeletionsQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(KNOWLEDGE_DELETIONS_PAGE_MAX).default(50),
  cursor: z.string().max(200).optional(),
})
export type KnowledgeDeletionsQuery = z.input<typeof KnowledgeDeletionsQuery>

export const KnowledgeTreeRestoreBody = z.strictObject({
  /**
   * The person said that others may open it. Asked for when it was below a page that only some people may open and would not be there any
   * more, for example because it goes to the top: 409 `conflict` with `details.reason` `would_open` without it.
   */
  openToAll: z.boolean().default(false),
})
export type KnowledgeTreeRestoreBody = z.input<typeof KnowledgeTreeRestoreBody>

export const KnowledgeTreeRestored = z.strictObject({
  item: KnowledgeTreeItem,
  /** The folder it is in; null: the top. */
  folderId: Id.nullable(),
  /** The folder it was in is gone, holds as many levels as it may, or cannot hold it any more: it is at the top now. */
  movedToTop: z.boolean(),
  /** How many of its pages and files have a number behind their name now, because the name was taken meanwhile. */
  renamed: z.number().int().min(0),
})
export type KnowledgeTreeRestored = z.infer<typeof KnowledgeTreeRestored>

/** A project's id, the id of the caller's private area in one, or `org`. */
export const KnowledgePlaceId = z.union([Id, z.literal('org')])
const PlaceParams = z.strictObject({ orgId: Id, placeId: KnowledgePlaceId })
const DeletionParams = z.strictObject({ orgId: Id, placeId: KnowledgePlaceId, deletionId: Id })
const reads = { method: 'GET', auth: 'session_or_token', scopes: ['knowledge:read'], scope: 'org' } as const
const writes = { auth: 'session_or_token', scopes: ['knowledge:write'], scope: 'org' } as const

export const KNOWLEDGE_TREE_ROUTES = {
  /** One level, 200 at a time. */
  'specs.knowledge.tree.level': defineRoute({ id: 'specs.knowledge.tree.level', path: '/api/v1/orgs/:orgId/knowledge-places/:placeId/tree', params: PlaceParams, query: KnowledgeTreeLevelQuery, response: KnowledgeTreeLevel, ...reads }),
  /** 409 `tree_invalid` (`too_deep`), or `conflict` with `details.reason`: `connected` (a source keeps the folder), `neighbour_moved` (`after` is not there any more). */
  'specs.knowledge.tree.createPage': defineRoute({ id: 'specs.knowledge.tree.createPage', path: '/api/v1/orgs/:orgId/knowledge-places/:placeId/tree/pages', params: PlaceParams, body: KnowledgeTreePageBody, response: KnowledgeTreePage, status: 201, method: 'POST', maxBodyBytes: 2 * KNOWLEDGE_NOTE_MAX_BYTES, idempotency: 'supported', ...writes }),
  /** Gives the folder a page. A folder that has one keeps it, and the answer is that page: asking twice makes one. */
  'specs.knowledge.tree.write': defineRoute({ id: 'specs.knowledge.tree.write', path: '/api/v1/orgs/:orgId/knowledge-places/:placeId/tree/folders/:folderId/page', params: z.strictObject({ orgId: Id, placeId: KnowledgePlaceId, folderId: Id }), body: KnowledgeTreeWriteBody, response: KnowledgeTreePage, method: 'PUT', maxBodyBytes: 2 * KNOWLEDGE_NOTE_MAX_BYTES, ...writes }),
  /** Moves it with everything below it. 409 `tree_invalid` (`cycle`, `too_deep`), or `conflict` with `details.reason`: `connected`, `neighbour_moved`, `would_open`. */
  'specs.knowledge.tree.move': defineRoute({ id: 'specs.knowledge.tree.move', path: '/api/v1/orgs/:orgId/knowledge-places/:placeId/tree/moves', params: PlaceParams, body: KnowledgeTreeMoveBody, response: KnowledgeTreeMoved, method: 'POST', idempotency: 'supported', ...writes }),
  /**
   * Copies it with everything below it, as it is now: a page gets a document of its own, and nothing of the history, the comments and the
   * links goes along. 409 `tree_invalid` (`too_deep`), or `conflict` with `details.reason`: `connected`, `neighbour_moved`, `limited` (only
   * some people may open it), `not_ready`, `changed` (somebody goes on writing in it); 422 `limit_reached` (`knowledge_copy_items`, `knowledge_copy_bytes`).
   */
  'specs.knowledge.tree.copy': defineRoute({ id: 'specs.knowledge.tree.copy', path: '/api/v1/orgs/:orgId/knowledge-places/:placeId/tree/copies', params: PlaceParams, body: KnowledgeTreeCopyBody, response: KnowledgeTreeCopied, status: 201, method: 'POST', idempotency: 'supported', ...writes }),
  /** How much would be deleted, for the question before. */
  'specs.knowledge.tree.inside': defineRoute({ id: 'specs.knowledge.tree.inside', path: '/api/v1/orgs/:orgId/knowledge-places/:placeId/tree/inside', params: PlaceParams, query: KnowledgeTreeInsideQuery, response: KnowledgeTreeInside, ...reads }),
  /** What can be brought back here, the last first; without what holds something that the caller may not open. For who may bring it back. */
  'specs.knowledge.tree.deleted': defineRoute({ id: 'specs.knowledge.tree.deleted', path: '/api/v1/orgs/:orgId/knowledge-places/:placeId/tree/deletions', params: PlaceParams, query: KnowledgeDeletionsQuery, response: z.strictObject({ items: z.array(KnowledgeDeletion), nextCursor: z.string().nullable() }), method: 'GET', ...writes }),
  /** Deletes it with everything below it. 409 `conflict` with `details.reason`: `changed`, `hidden`, `connected`; 409 `file_is_proof`. */
  'specs.knowledge.tree.delete': defineRoute({ id: 'specs.knowledge.tree.delete', path: '/api/v1/orgs/:orgId/knowledge-places/:placeId/tree/deletions', params: PlaceParams, body: KnowledgeTreeDeleteBody, response: z.strictObject({ deletion: KnowledgeDeletion }), status: 201, method: 'POST', idempotency: 'supported', ...writes }),
  /** Brings all of it back, where it was, or at the top. 409 `conflict` with `details.reason` `would_open`, 422 `limit_reached`. */
  'specs.knowledge.tree.restore': defineRoute({ id: 'specs.knowledge.tree.restore', path: '/api/v1/orgs/:orgId/knowledge-places/:placeId/tree/deletions/:deletionId/restore', params: DeletionParams, body: KnowledgeTreeRestoreBody, response: KnowledgeTreeRestored, method: 'POST', idempotency: 'supported', ...writes }),
  /** Deletes it for good now. */
  'specs.knowledge.tree.purge': defineRoute({ id: 'specs.knowledge.tree.purge', path: '/api/v1/orgs/:orgId/knowledge-places/:placeId/tree/deletions/:deletionId', params: DeletionParams, response: z.undefined(), status: 204, method: 'DELETE', ...writes }),
} as const
