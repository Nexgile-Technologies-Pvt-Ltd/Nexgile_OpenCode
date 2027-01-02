/**
 * What every specs handler shares (SPC-01 steps 4 to 7): the rate limits, the service context of a request, the
 * actor of a change, the resources the routes declare to `authorize()`, and the JSON of each answer.
 */
import type { SpecDocumentRow, SpecProjectRow } from '@nexgile/db'
import type { SpecProjectDetail, SpecWorkflow } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { ResourceRef } from '../authz/authorize.ts'
import { COMPANY_MAP_FLAG } from '../company-map/flag.ts'
import { actingPerson } from '../http/acting.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { cut } from '../modules/identity/store.ts'
import { areasOf, hasParts } from './areas/store.ts'
import { allowedSpecsActions, combineRoles, heldActionsOn, type SpecsRole, worksInSpecs } from './authz.ts'
import type { OrgTx } from '@nexgile/db'
import { seesFindings } from './finding-access.ts'
import { switchedOffJson } from './parity/closing/switched-off.ts'
import { unfinishedCopyOf } from './project-copy-record.ts'
import type { MemberView, RepositoryView, SpecView } from './reads.ts'
import { unreadJson } from './repo-sync/unread.ts'
import { isSignedIn } from './signatures/keep.ts'
import type { SpecsChangeActor, SpecsContext } from './store.ts'

/** The `audit` of every specs write route: `recordSpecsEvent` writes the audit row with the change. */
export const OWN_AUDIT = 'the specs module writes its own audit rows (specs.*) in the transaction of each change'

/** Step 7, per person: reads 600 a minute, writes 120 a minute, and at most 30 new specs an hour. */
export const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
export const WRITES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
export const SPEC_CREATES: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: 30, windowSeconds: 3600 }]

/** The service context of one request: the audit sink, the configured limits and the clock, counting refusals. */
export function specsContext(deps: AppDeps, ctx: RequestContext): SpecsContext {
  return {
    audit: deps.auditSink,
    limits: deps.config.specs,
    now: deps.now,
    mapIsOn: (orgId) => deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId }),
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Specs limit reached', { event: 'specs.limit_reached', limit })
    },
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
}

/** The person the request acts for, with the request's id, address and user agent for the audit row. */
export function actorOf(ctx: RequestContext): SpecsChangeActor {
  return {
    userId: actingPerson(ctx),
    source: 'person',
    meta: { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) },
  }
}

/**
 * The span of a request on a project carries the project's id (`nexgile.spec_project.id`, next to the binder's
 * `nexgile.org.id`). `specsHandlers` sets it from a `:projectId` path; the routes of a spec, a document or a key set it
 * from the row they read.
 */
export function traceProject(ctx: RequestContext, projectId: string): void {
  ctx.spanAttributes['nexgile.spec_project.id'] = projectId
}

/** Logs `specs.member.last_owner_refused` for a 409 `last_owner`, then throws the error on. */
export function noteLastOwner(ctx: RequestContext, projectId: string) {
  return (err: unknown): never => {
    if (err instanceof ApiError && err.code === 'last_owner') ctx.log.info('Last owner kept', { event: 'specs.member.last_owner_refused', project_id: projectId })
    throw err
  }
}

type Params<K extends string> = { params: { orgId: string } & Record<K, string> }

export const projectResource = (i: Params<'projectId'>): ResourceRef => ({ type: 'spec_project', id: i.params.projectId, orgId: i.params.orgId })
/** SPJ-2: a project archived or live (the restore route; a purged one answers 404 like one that does not exist). */
export const anyProjectResource = (i: Params<'projectId'>): ResourceRef => ({ type: 'spec_project_any', id: i.params.projectId, orgId: i.params.orgId })
/** RPL-9: a project for a route that only reads: what somebody reads by the right to edit, they read still while nobody may edit (`spec_project_record`). */
export const projectRecordResource = (i: Params<'projectId'>): ResourceRef => ({ type: 'spec_project_record', id: i.params.projectId, orgId: i.params.orgId })
/** KB-3: the project event stream's project, also the organisation's knowledge project (`spec_project_events`). */
export const projectEventsResource = (i: Params<'projectId'>): ResourceRef => ({ type: 'spec_project_events', id: i.params.projectId, orgId: i.params.orgId })
/** SCP-7: the project of a list of demands, also the organisation's knowledge project, where its own lists are. */
export const demandProjectResource = (i: Params<'projectId'>): ResourceRef => ({ type: 'spec_project_demands', id: i.params.projectId, orgId: i.params.orgId })
export const projectKeyResource = (i: Params<'key'>): ResourceRef => ({ type: 'spec_project_key', id: i.params.key, orgId: i.params.orgId })
export const specResource = (i: Params<'specId'>): ResourceRef => ({ type: 'spec', id: i.params.specId, orgId: i.params.orgId })
export const documentResource = (i: Params<'documentId'>): ResourceRef => ({ type: 'spec_document', id: i.params.documentId, orgId: i.params.orgId })
/** The document where a share of it counts too (EDT-7): the routes of the document's own content (`specs/authz.ts`). */
export const sharedDocumentResource = (i: Params<'documentId'>): ResourceRef => ({ type: 'spec_document_shared', id: i.params.documentId, orgId: i.params.orgId })
/** DOC-3: a design category, by its project. */
export const categoryResource = (i: Params<'categoryId'>): ResourceRef => ({ type: 'spec_design_category', id: i.params.categoryId, orgId: i.params.orgId })

const iso = (d: Date) => d.toISOString()

export function projectJson(p: SpecProjectRow) {
  return {
    id: p.id,
    key: p.key,
    name: p.name,
    description: p.description,
    visibility: p.visibility,
    ...(p.kind === 'programme' ? { kind: p.kind } : {}),
    ...(p.speakerNames === false ? { speakerNames: false as const } : {}),
    createdBy: p.createdBy,
    createdAt: iso(p.createdAt),
    updatedAt: iso(p.updatedAt),
  }
}

/** The project with the caller's effective role and what it allows (read in `tx`). 404 when the caller has no role. */
export async function projectDetailJson(tx: OrgTx, userId: string, p: SpecProjectRow, now = Date.now()): Promise<z.input<typeof SpecProjectDetail>> {
  const { role, allowed, areas, guest } = await allowedSpecsActions(tx, { userId }, { id: p.id, orgId: p.orgId, visibility: p.visibility })
  if (!role) throw new ApiError('not_found')
  // RPL-9: its system was switched off, and what took its place
  const switchedOff = (await switchedOffJson(tx, userId, [p.id])).get(p.id)
  // SGN-7: with a role on parts of the project: which these are, and not what the project says about all of it
  if (areas) return { ...projectJson(p), description: null, ...(switchedOff ? { switchedOff } : {}), myRole: role, allowed, areas: await areasOf(tx, p.id, userId) }
  // IMP-10: whether the app shows the caller the project's security findings page
  const findings = await seesFindings(tx, p.id, userId)
  const parts = allowed.includes('document.edit') && (await hasParts(tx, p.id))
  const staysStored = allowed.includes('project.delete') && (await isSignedIn(tx, p.id))
  const readsRecords = switchedOff && (await heldActionsOn(tx, { userId }, { id: p.id, orgId: p.orgId, visibility: p.visibility })).includes('document.edit')
  // #2408: it is a copy, and not whole; nothing comes into a project that is read only
  const unfinishedCopy = allowed.includes('project.delete') && !switchedOff ? await unfinishedCopyOf(tx, userId, p, now) : null
  return { ...projectJson(p), ...(switchedOff ? { switchedOff } : {}), ...(readsRecords ? { readsRecords: true as const } : {}), myRole: role, allowed, ...(findings ? { securityFindings: true as const } : {}), ...(parts ? { hasParts: true as const } : {}), ...(staysStored ? { staysStored: true as const } : {}), ...(unfinishedCopy ? { unfinishedCopy } : {}), ...(guest ? { guest } : {}) }
}

export function memberJson(m: MemberView) {
  // whoever deleted their account can be given nothing any more, as somebody who may only look
  const countsAs = m.gone ? 'viewer' : m.who && !worksInSpecs(m.who) ? combineRoles(m.who, m.role, 'private') : null
  return { userId: m.userId, displayName: m.displayName, role: m.role, ...(countsAs && countsAs !== m.role ? { countsAs } : {}), ...(m.gone ? { accountDeleted: true as const } : {}), addedBy: m.addedBy, addedAt: iso(m.addedAt), updatedAt: iso(m.updatedAt) }
}

export function repositoryJson(r: RepositoryView) {
  return {
    id: r.id,
    gitRepositoryId: r.gitRepositoryId,
    fullName: r.fullName,
    provider: r.provider,
    defaultBranch: r.defaultBranch,
    removed: r.removed,
    unread: unreadJson(r),
    ...(r.archived ? { archived: true as const } : {}),
    specsRoot: r.specsRoot,
    steeringRoot: r.steeringRoot,
    agentReads: r.agentReads,
    agentReadsChosen: r.agentReadsChosen,
    workspaceId: r.workspaceId,
    connectedBy: r.connectedBy,
    codePage: r.codePage,
    connectedAt: iso(r.connectedAt),
  }
}

export function specJson({ spec, documents }: SpecView) {
  return {
    id: spec.id,
    projectId: spec.projectId,
    slug: spec.slug,
    title: spec.title,
    type: spec.type,
    workflow: spec.workflow as z.input<typeof SpecWorkflow>,
    repositoryId: spec.repositoryId,
    documents: documents.map((d) => ({ id: d.id, kind: d.kind, title: d.title, revision: d.revision, sizeBytes: d.sizeBytes, updatedAt: iso(d.updatedAt) })),
    createdBy: spec.createdBy,
    createdAt: iso(spec.createdAt),
    updatedAt: iso(spec.updatedAt),
  }
}

export function documentJson(d: SpecDocumentRow) {
  return {
    id: d.id,
    projectId: d.projectId,
    specId: d.specId,
    kind: d.kind,
    name: d.name,
    title: d.title,
    markdown: d.markdown,
    markdownSha256: d.markdownSha256,
    sizeBytes: d.sizeBytes,
    revision: d.revision,
    lock: d.lock,
    createdAt: iso(d.createdAt),
    updatedAt: iso(d.updatedAt),
  }
}
