/**
 * Row types of the specs tables (SPC-01, migration 0012_specs_core.sql), as Bun's client returns them with the
 * camelCase names the specs module selects (`select key, created_at as "createdAt" …`). Queries are written with
 * `tx.sql` inside `Db.withOrg` (no query builder until D7 picks one); these types are what those queries return.
 */

export type SpecsRoleName = 'owner' | 'admin' | 'editor' | 'commenter' | 'viewer'
export type SpecProjectVisibility = 'private' | 'organisation'
/** What a project is: a project of people, the organisation's knowledge (KB-3), or a programme (SGN-4). */
export type SpecProjectKind = 'project' | 'org_knowledge' | 'programme' | 'private'
export type SpecDocumentKindName = 'requirements' | 'bugfix' | 'design' | 'tasks' | 'product' | 'steering' | 'system_design' | 'skill' | 'feature' | 'contract'
export type SpecDocumentVersionKind = 'auto' | 'named' | 'approval' | 'import' | 'export' | 'restore' | 'baseline'
export type SpecActivitySource = 'person' | 'agent' | 'automation' | 'mcp' | 'api' | 'github' | 'system'

export interface SpecProjectRow {
  id: string
  orgId: string
  key: string
  name: string
  description: string | null
  visibility: SpecProjectVisibility
  kind: SpecProjectKind
  /** KNW-4: whether cards and sources name who said something in a meeting. */
  speakerNames: boolean
  /** The keys it had before, the last one at the end. */
  formerKeys: string[]
  nextItemNumber: number
  createdBy: string | null
  archivedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface SpecProjectMemberRow {
  orgId: string
  projectId: string
  userId: string
  role: SpecsRoleName
  addedBy: string | null
  createdAt: Date
  updatedAt: Date
}

export interface SpecProjectRepositoryRow {
  id: string
  orgId: string
  projectId: string
  gitRepositoryId: string
  specsRoot: string
  steeringRoot: string
  workspaceId: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

export interface SpecRow {
  id: string
  orgId: string
  projectId: string
  slug: string
  title: string
  type: 'feature' | 'bugfix'
  /** A `SpecWorkflowState` of packages/spec-model without `sessionId`. */
  workflow: Record<string, unknown>
  repositoryId: string | null
  createdBy: string | null
  deletedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface SpecDocumentRow {
  id: string
  orgId: string
  projectId: string
  /** null for a project-level document. */
  specId: string | null
  kind: SpecDocumentKindName
  /** The slug of a project-level document, the file name of a contract (DSI-1); null for a spec's other documents. */
  name: string | null
  title: string
  markdown: string
  markdownSha256: string
  sizeBytes: number
  /** bigint in PostgreSQL; Bun returns it as a string past 2^53, so it is read as `revision::int8::text` and parsed. */
  revision: number
  lock: 'none' | 'approved'
  deletedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface SpecDocumentVersionRow {
  id: string
  orgId: string
  documentId: string
  projectId: string
  kind: SpecDocumentVersionKind
  name: string | null
  state: Uint8Array | null
  markdown: string
  markdownSha256: string
  createdBy: string | null
  source: Record<string, unknown> | null
  createdAt: Date
}

export interface SpecActivityRow {
  /** bigserial, as text (it can pass 2^53). */
  id: string
  orgId: string
  projectId: string
  actorUserId: string | null
  source: SpecActivitySource
  sourceRef: string | null
  chainDepth: number
  verb: string
  objectType: string
  objectId: string
  specId: string | null
  /** The event stream's type when the change named one (SPC-02 step 11), else null. */
  eventType: string | null
  /** The document the event is about, if any. */
  documentId: string | null
  data: Record<string, unknown>
  at: Date
}

// ── SPC-02: co-editing (migration 0024_specs_collab.sql) ────────────────────

export type SpecDocumentUpdateSource = 'person' | 'server'
export type SpecCollabAccess = 'write' | 'read'

export interface SpecDocumentUpdateRow {
  /** bigint identity, as text (it can pass 2^53). */
  id: string
  orgId: string
  documentId: string
  update: Uint8Array
  actorUserId: string | null
  source: SpecDocumentUpdateSource
  sourceRef: Record<string, unknown> | null
  createdAt: Date
}

export interface SpecDocumentSnapshotRow {
  id: string
  orgId: string
  documentId: string
  /** The last update the snapshot covers, as text; '0' for the snapshot seeded from the Markdown. */
  uptoUpdateId: string
  state: Uint8Array
  createdAt: Date
}

export interface SpecDocClientRow {
  orgId: string
  documentId: string
  /** The Yjs client id (a 53-bit number). */
  clientId: number
  userId: string
  firstSeenAt: Date
}

export interface SpecCollabTicketRow {
  /** SHA-256 hex of the ticket. */
  ticketHash: string
  orgId: string
  documentId: string
  userId: string
  sessionId: string
  access: SpecCollabAccess
  expiresAt: Date
  usedAt: Date | null
  createdAt: Date
}
