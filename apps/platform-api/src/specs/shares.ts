/**
 * One document shared with one member of the organisation whose project role does not cover it (EDT-7): the
 * `specs.shares.*` routes (`packages/platform-client/src/schemas/specs-shares.ts`) and the functions behind them.
 *
 * - A project's owners and admins (`specs.members.manage`) list, give, change and take back the shares of a document
 *   of their project: `viewer` or `commenter`, to a member of the organisation (422 `not_org_member`), at most
 *   `SPECS_SHARE_LIMITS.perDocument` per document (422 `limit_reached`, `shares_per_document`).
 * - The rights check (`authz.ts`) adds a share's document actions to what the person's project role gives, on that
 *   document's own content only. Every change notifies the project's open live editing (`notifyRightsChanged`), so
 *   taking a share back closes the person's connection to the document within a few seconds (4403).
 * - "Shared with me" (`specs.shares.mine`) lists the caller's shares of live documents of live projects, newest first,
 *   with the role as it counts for them (an organisation viewer: `viewer`); `specs.shares.mineGet` answers one, with
 *   what the caller may do there (the shared document's page). A document they have no share of answers 404.
 *
 * Each change is recorded with `recordSpecsEvent` (activity and audit: `specs.document.shared`,
 * `specs.document.share_changed`, `specs.document.unshared`), with ids and roles only. Who gets one hears of it (`share-notice.ts`).
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_SHARE_LIMITS, type SPECS_SHARE_ROUTES, type SpecDocumentShare, type SharedDocument } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Who } from '../authz/own-roles.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { decodeCursor, encodeCursor } from '../modules/orgs/store.ts'
import { createSpecsNotifier } from '../notifications/producers.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { documentActions, shareRoleOf, type SpecsShareRole } from './authz.ts'
import { refuseOtherRole } from './changed-since.ts'
import { notifyRightsChanged } from './collab/rights.ts'
import { actorOf, documentResource, OWN_AUDIT, READS, sharedDocumentResource, specsContext, traceProject, WRITES } from './http.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from './store.ts'
import { askBeforeSending, askEnv } from './restricted/ways-out.ts'
import { tellShared } from './share-notice.ts'

type R = typeof SPECS_SHARE_ROUTES

// ── records ─────────────────────────────────────────────────────────────────

export interface ShareView {
  documentId: string
  userId: string
  displayName: string | null
  role: SpecsShareRole
  sharedBy: string | null
  sharedAt: Date
  updatedAt: Date
}

const SHARE_VIEW = (tx: OrgTx) => tx.fragment`
  ds.document_id as "documentId", ds.user_id as "userId", u.display_name as "displayName", ds.role,
  ds.shared_by as "sharedBy", ds.created_at as "sharedAt", ds.updated_at as "updatedAt"`

export function shareJson(s: ShareView): SpecDocumentShare {
  return { documentId: s.documentId, userId: s.userId, displayName: s.displayName, role: s.role, sharedBy: s.sharedBy, sharedAt: s.sharedAt.toISOString(), updatedAt: s.updatedAt.toISOString() }
}

/** A live document (not deleted, nor its spec) of the transaction's organisation: its project. */
async function liveDocument(tx: OrgTx, documentId: string): Promise<{ id: string; projectId: string; specId: string | null } | null> {
  const rows = await tx.named('specs.shares.document')<{ id: string; projectId: string; specId: string | null }>`
    select d.id, d.project_id as "projectId", d.spec_id as "specId"
    from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  return rows[0] ?? null
}

async function requireDocument(tx: OrgTx, documentId: string) {
  const doc = await liveDocument(tx, documentId)
  if (!doc) throw new ApiError('not_found')
  return doc
}

async function readShare(tx: OrgTx, documentId: string, userId: string): Promise<ShareView | null> {
  const rows = await tx.named('specs.shares.read')<ShareView>`
    select ${SHARE_VIEW(tx)} from spec_document_shares ds join users u on u.id = ds.user_id
    where ds.org_id = ${tx.orgId} and ds.document_id = ${documentId} and ds.user_id = ${userId}`
  return rows[0] ?? null
}

/** The shares of a document, oldest first (at most `SPECS_SHARE_LIMITS.perDocument`). */
export async function listShares(tx: OrgTx, documentId: string): Promise<ShareView[]> {
  return tx.named('specs.shares.list')<ShareView>`
    select ${SHARE_VIEW(tx)} from spec_document_shares ds join users u on u.id = ds.user_id
    where ds.org_id = ${tx.orgId} and ds.document_id = ${documentId}
    order by ds.created_at, ds.user_id
    limit ${SPECS_SHARE_LIMITS.perDocument}`
}

/** Changes to one document's shares run one at a time (the limit, and two changes of one person's share). */
async function lockShares(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.shares.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_document_shares:${tx.orgId}:${documentId}`}, 0))`
}

export interface PutShareResult {
  share: ShareView
  change: 'added' | 'role_changed' | 'unchanged'
}

/**
 * Share a document with `userId` as `role`, or change the role of their share. 404 when the document is gone,
 * 422 `not_org_member`, 422 `limit_reached` past `SPECS_SHARE_LIMITS.perDocument`.
 */
export async function putShare(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, userId: string, role: SpecsShareRole, was?: SpecsShareRole | null): Promise<PutShareResult> {
  const doc = await requireDocument(tx, documentId)
  const orgMember = await tx.named('specs.shares.org_member')<{ ok: number }>`select 1 as ok from memberships where org_id = ${tx.orgId} and user_id = ${userId}`
  if (orgMember.length === 0) throw new ApiError('not_org_member')
  await lockShares(tx, documentId)
  const before = await readShare(tx, documentId, userId)
  if (before?.role === role) return { share: before, change: 'unchanged' }
  refuseOtherRole(was, before?.role ?? null)
  const at = new Date(ctx.now())
  if (before) {
    await tx.named('specs.shares.update')`
      update spec_document_shares set role = ${role}, updated_at = ${at} where org_id = ${tx.orgId} and document_id = ${documentId} and user_id = ${userId}`
  } else {
    const [{ count }] = (await tx.named('specs.shares.count')<{ count: number }>`
      select count(*)::int as count from spec_document_shares where org_id = ${tx.orgId} and document_id = ${documentId}`) as [{ count: number }]
    if (count >= SPECS_SHARE_LIMITS.perDocument) throw limitReached(ctx, 'shares_per_document', SPECS_SHARE_LIMITS.perDocument)
    await tx.named('specs.shares.insert')`
      insert into spec_document_shares (org_id, project_id, document_id, user_id, role, shared_by, created_at, updated_at)
      values (${tx.orgId}, ${doc.projectId}, ${documentId}, ${userId}, ${role}, ${actor.userId}, ${at}, ${at})`
  }
  const common = { projectId: doc.projectId, objectType: 'user', objectId: userId, documentId, ...(doc.specId ? { specId: doc.specId } : {}), ...eventActor(actor), meta: actor.meta }
  if (before) {
    await recordSpecsEvent(tx, ctx, { ...common, verb: 'specs.document.share_changed', data: { project_id: doc.projectId, document_id: documentId, from: before.role, to: role } })
  } else {
    await recordSpecsEvent(tx, ctx, { ...common, verb: 'specs.document.shared', data: { project_id: doc.projectId, document_id: documentId, role } })
  }
  // SPC-02: open connections of the project are checked again once this commits (a Commenter made Viewer)
  await notifyRightsChanged(tx, doc.projectId)
  const share = await readShare(tx, documentId, userId)
  if (!share) throw new Error('specs: the share row was not written')
  return { share, change: before ? 'role_changed' : 'added' }
}

/** Take back the share of a document with `userId` (404 when there is none); their open live editing closes. */
export async function removeShare(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, userId: string): Promise<void> {
  const doc = await requireDocument(tx, documentId)
  await lockShares(tx, documentId)
  const before = await readShare(tx, documentId, userId)
  if (!before) throw new ApiError('not_found')
  await tx.named('specs.shares.delete')`delete from spec_document_shares where org_id = ${tx.orgId} and document_id = ${documentId} and user_id = ${userId}`
  await recordSpecsEvent(tx, ctx, {
    projectId: doc.projectId,
    verb: 'specs.document.unshared',
    objectType: 'user',
    objectId: userId,
    documentId,
    ...(doc.specId ? { specId: doc.specId } : {}),
    ...eventActor(actor),
    data: { project_id: doc.projectId, document_id: documentId, role: before.role },
    meta: actor.meta,
  })
  await notifyRightsChanged(tx, doc.projectId)
}

// ── "Shared with me" ────────────────────────────────────────────────────────

interface MineRow {
  documentId: string
  projectId: string
  projectName: string
  projectKey: string
  specId: string | null
  specTitle: string | null
  kind: SharedDocument['kind']
  name: string | null
  title: string
  lock: SharedDocument['lock']
  role: SpecsShareRole
  sharedBy: string | null
  sharedByName: string | null
  sharedAt: Date
  us: string
}

const MINE_COLUMNS = (tx: OrgTx) => tx.fragment`
  ds.document_id as "documentId", d.project_id as "projectId", p.name as "projectName", p.key as "projectKey",
  d.spec_id as "specId", s.title as "specTitle", d.kind, d.name, d.title, d.lock, ds.role, ds.shared_by as "sharedBy",
  su.display_name as "sharedByName", ds.created_at as "sharedAt", (extract(epoch from ds.created_at) * 1000000)::bigint::text as us`

/** The caller's shares that open: a live document (and spec) of a live project. */
const MINE_FROM = (tx: OrgTx, userId: string) => tx.fragment`
  from spec_document_shares ds
  join spec_documents d on d.id = ds.document_id and d.org_id = ds.org_id and d.deleted_at is null
  join spec_projects p on p.id = d.project_id and p.org_id = d.org_id and p.archived_at is null
  left join specs s on s.id = d.spec_id and s.org_id = d.org_id
  left join users su on su.id = ds.shared_by
  where ds.org_id = ${tx.orgId} and ds.user_id = ${userId} and (d.spec_id is null or s.deleted_at is null)`

function mineJson(r: MineRow, who: Who): SharedDocument {
  return {
    documentId: r.documentId,
    projectId: r.projectId,
    projectName: r.projectName,
    projectKey: r.projectKey,
    specId: r.specId,
    specTitle: r.specTitle,
    kind: r.kind,
    name: r.name,
    title: r.title,
    lock: r.lock,
    role: shareRoleOf(who, r.role) ?? 'viewer',
    sharedBy: r.sharedBy,
    sharedByName: r.sharedByName,
    sharedAt: r.sharedAt.toISOString(),
  }
}

/** The documents shared with `userId`, newest share first (keyset pages). */
export async function listMyShares(tx: OrgTx, userId: string, who: Who, page: { limit: number; cursor?: string | undefined }): Promise<{ items: SharedDocument[]; nextCursor: string | null }> {
  const after = decodeCursor(page.cursor)
  const rows = await tx.named('specs.shares.mine')<MineRow>`
    select ${MINE_COLUMNS(tx)} ${MINE_FROM(tx, userId)}
      and (${after?.us ?? null}::bigint is null
           or (ds.created_at, ds.document_id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by ds.created_at desc, ds.document_id desc
    limit ${page.limit + 1}`
  const more = rows.length > page.limit
  const items = rows.slice(0, page.limit)
  const last = items[items.length - 1]
  return { items: items.map((r) => mineJson(r, who)), nextCursor: more && last ? encodeCursor(last.us, last.documentId) : null }
}

/** One document shared with `userId`, or null (no share, or the document or its project is gone). */
export async function getMyShare(tx: OrgTx, userId: string, who: Who, documentId: string): Promise<SharedDocument | null> {
  const rows = await tx.named('specs.shares.mine_get')<MineRow>`select ${MINE_COLUMNS(tx)} ${MINE_FROM(tx, userId)} and ds.document_id = ${documentId}`
  return rows[0] ? mineJson(rows[0], who) : null
}

// ── routes ──────────────────────────────────────────────────────────────────

export function shareHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.shares.list': {
      // the project's owners and admins: `spec_document` alone, so a share never lets its holder see the others
      authz: { action: 'specs.members.manage', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, (await requireDocument(tx, params.documentId)).projectId)
        return { items: (await listShares(tx, params.documentId)).map(shareJson) }
      },
    },

    'specs.shares.put': {
      authz: { action: 'specs.members.manage', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        // TRC-9: who has it already is not asked about again. Who had it as far as the sender knows is refused by `putShare`
        if (!body.was && !(await readShare(tx, params.documentId, params.userId))) {
          const { projectId } = await requireDocument(tx, params.documentId)
          await askBeforeSending(tx, askEnv(deps), actor, 'share', projectId, { documentIds: [params.documentId] }, body.acceptRestricted)
        }
        const { share, change } = await putShare(tx, specsContext(deps, ctx), actor, params.documentId, params.userId, body.role, body.was)
        if (change === 'added') await tellShared(tx, createSpecsNotifier(deps.notifier), actor.userId, share)
        return shareJson(share)
      },
    },

    'specs.shares.remove': {
      authz: { action: 'specs.members.manage', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await removeShare(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.documentId, params.userId)
        return undefined
      },
    },

    'specs.shares.mine': {
      // every member may list; the list holds only their own shares
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, standing } = orgScope(ctx)
        return listMyShares(tx, actorOf(ctx).userId, standing, query)
      },
    },

    'specs.shares.mineGet': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: sharedDocumentResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, standing } = orgScope(ctx)
        const actor = actorOf(ctx)
        const shared = await getMyShare(tx, actor.userId, standing, params.documentId)
        if (!shared) throw new ApiError('not_found')
        traceProject(ctx, shared.projectId)
        const summary = shared.kind === 'product' ? await tx.named('specs.shares.one_page')`select 1 from document_summaries where org_id = ${tx.orgId} and document_id = ${params.documentId}` : []
        return { ...shared, allowed: await documentActions(tx, actor, params.documentId), ...(summary.length > 0 ? { onePage: true as const } : {}) }
      },
    },
  }
}
