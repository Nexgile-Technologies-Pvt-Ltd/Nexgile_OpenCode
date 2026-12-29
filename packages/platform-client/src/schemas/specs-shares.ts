/**
 * One document shared with one member of the organisation whose project role does not cover it (EDT-7).
 *
 * GET    /api/v1/orgs/:orgId/documents/:documentId/shares           specs.shares.list    specs.members.manage
 * PUT    /api/v1/orgs/:orgId/documents/:documentId/shares/:userId   specs.shares.put     specs.members.manage
 * DELETE /api/v1/orgs/:orgId/documents/:documentId/shares/:userId   specs.shares.remove  specs.members.manage
 * GET    /api/v1/orgs/:orgId/shared-documents                       specs.shares.mine    org.read (the caller's shares)
 * GET    /api/v1/orgs/:orgId/shared-documents/:documentId           specs.shares.mineGet specs.document.read (404 without a share)
 *
 * A share gives `viewer` or `commenter` on that document only: its text, its live editing (read-only), its comments,
 * suggestions, versions and images. Never the project or another of its documents, which answer 404 as before. An
 * organisation viewer counts as `viewer` whatever the share says. Only members of the organisation can be given a
 * share (422 `not_org_member`); a document has at most `SPECS_SHARE_LIMITS.perDocument` shares (422 `limit_reached`).
 * Removing a share closes the person's open live editing of the document within a few seconds (close code 4403).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'
import { AcceptRestricted } from './specs-restricted.ts'
import { SPEC_DOCUMENT_NAME_CHARS, SpecDocumentKindSchema, SpecDocumentLockSchema, SpecsActionSchema } from './specs.ts'

export const SPECS_SHARE_ROLES = ['commenter', 'viewer'] as const
export type SpecsShareRole = (typeof SPECS_SHARE_ROLES)[number]
export const SpecsShareRoleSchema = z.enum(SPECS_SHARE_ROLES)

export const SPECS_SHARE_LIMITS = {
  /** Shares of one document. */
  perDocument: 100,
} as const

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const ShareParams = z.strictObject({ orgId: Id, documentId: Id, userId: Id })

/** A share of a document, as its project's admins see it. */
export const SpecDocumentShare = z.strictObject({
  documentId: Id,
  userId: Id,
  /** The person's display name; null when they have none. */
  displayName: z.string().max(200).nullable(),
  role: SpecsShareRoleSchema,
  /** Who shared it; null once their account is gone. */
  sharedBy: Id.nullable(),
  sharedAt: Timestamp,
  updatedAt: Timestamp,
})
export type SpecDocumentShare = z.infer<typeof SpecDocumentShare>

export const SpecDocumentSharesList = z.strictObject({ items: z.array(SpecDocumentShare).max(SPECS_SHARE_LIMITS.perDocument) })
export type SpecDocumentSharesList = z.infer<typeof SpecDocumentSharesList>

export const PutSpecDocumentShareBody = z.strictObject({
  role: SpecsShareRoleSchema,
  /** As for a member of the project (`PutSpecProjectMemberBody.was`): what the person may do as far as the sender knows, null for nothing yet. */
  was: SpecsShareRoleSchema.nullable().optional(),
  /** TRC-9: the `mark` of the restricted sources that the person was told of (409 `confirmation_required`, `details.reason` `restricted_sources`). */
  acceptRestricted: AcceptRestricted,
})

/** A document shared with the caller ("Shared with me"). */
export const SharedDocument = z.strictObject({
  documentId: Id,
  projectId: Id,
  projectName: z.string().max(200),
  projectKey: z.string().max(6),
  /** The document's spec; null for a project's product, steering or design document. */
  specId: Id.nullable(),
  specTitle: z.string().max(200).nullable(),
  kind: SpecDocumentKindSchema,
  /** A project document's name (`product`, `tech`, …); null for a spec's document. */
  name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  title: z.string().max(200),
  lock: SpecDocumentLockSchema,
  /** The share's role as it counts for the caller (an organisation viewer: `viewer`). */
  role: SpecsShareRoleSchema,
  sharedBy: Id.nullable(),
  sharedByName: z.string().max(200).nullable(),
  sharedAt: Timestamp,
})
export type SharedDocument = z.infer<typeof SharedDocument>

/** One document shared with the caller, with what they may do on it (the shared document's page). */
export const SharedDocumentDetail = SharedDocument.extend({
  /** What the caller may do on this document: their project role's actions there, if any, and the share's. */
  allowed: z.array(SpecsActionSchema),
  /** PGE-7: it is a one-page summary: the links behind its statements are its sources. Absent for every other document. */
  onePage: z.literal(true).optional(),
})
export type SharedDocumentDetail = z.infer<typeof SharedDocumentDetail>

export const SharedDocumentsPage = Page(SharedDocument)
export type SharedDocumentsPage = z.infer<typeof SharedDocumentsPage>

export const SPECS_SHARE_ROUTES = {
  'specs.shares.list': defineRoute({
    id: 'specs.shares.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/shares',
    params: DocumentParams,
    response: SpecDocumentSharesList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.shares.put': defineRoute({
    id: 'specs.shares.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/documents/:documentId/shares/:userId',
    params: ShareParams,
    body: PutSpecDocumentShareBody,
    response: SpecDocumentShare,
    auth: 'session',
    scope: 'org',
  }),
  'specs.shares.remove': defineRoute({
    id: 'specs.shares.remove',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/documents/:documentId/shares/:userId',
    params: ShareParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.shares.mine': defineRoute({
    id: 'specs.shares.mine',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/shared-documents',
    params: z.strictObject({ orgId: Id }),
    query: PageQuery,
    response: SharedDocumentsPage,
    auth: 'session',
    scope: 'org',
  }),
  'specs.shares.mineGet': defineRoute({
    id: 'specs.shares.mineGet',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/shared-documents/:documentId',
    params: DocumentParams,
    response: SharedDocumentDetail,
    auth: 'session',
    scope: 'org',
  }),
} as const
