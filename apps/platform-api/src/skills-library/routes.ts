/**
 * The Skills Library routes (SAG-03 steps 3 and 11). Rights are PLT-04's role actions: `skills.read` (every member),
 * `skills.publish` (Editors and above), `skills.review` (Admins and Owners: review, deprecation, For everyone and the
 * settings), `skills.install` (every member); a `/api` token needs `skills:read` or `skills:write` (PLT-14, HND-06),
 * and review and the settings take a session only. A member of another organisation gets 404 for every route.
 *
 * - Publishing from a cloud workspace and installing in one also need access to that workspace (PLT-07): any access
 *   to publish from it, more than a workspace Viewer's to change what its sessions load.
 * - Loosening the settings (review off, or scan level `warn`) needs an Owner (403 otherwise) who signed in within 10
 *   minutes (401 `reauth_required`).
 * - The kill switch `specs.skills_library` gates both publish routes and both install routes (403 `feature_disabled`
 *   from the binder); while it is off, what desktop apps load (`skills.library.mine`) is an empty list with revision
 *   `disabled`, so they remove their library skills at the next sync.
 *
 * Every change writes its own audit row in its transaction (service.ts), so a refusal or a repeat that changes nothing
 * writes none.
 */
import { isOwner, type SKILLS_LIBRARY_ROUTES } from '@nexgile/platform-client'
import { memberIdOf, orgScope, scopesOf } from '../authz/authorize.ts'
import { memberAllows } from '../authz/policy.ts'
import { scopesCover } from '../authz/scopes.ts'
import { auditActor } from '../audit/route-hook.ts'
import type { Handlers, RateLimitRule } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { requireRecentAuth } from '../modules/identity/recent-auth.ts'
import { allowed } from '../modules/runners/handlers.ts'
import { workspaceView } from '../modules/runners/store.ts'
import {
  changeForEveryone,
  changeSettings,
  deprecateSkill,
  exportFromWorkspace,
  installSkill,
  listSkills,
  publishVersion,
  reviewSkillVersion,
  skillDetail,
  uninstallSkill,
  visibleVersion,
  type LibraryActor,
  type LibraryEnv,
} from './service.ts'
import { librarySettings, librarySkillList } from './store.ts'

type R = typeof SKILLS_LIBRARY_ROUTES

/** Step 11: per person. */
const PUBLISHES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 3600 }
const REVIEWS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 3600 }
const INSTALLS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const DOWNLOADS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 3600 }
const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

/** A download link lives 5 minutes (PLT-17's default), as an attachment. */
const DOWNLOAD_SECONDS = 300

const OWN_ROWS = 'writes its own skills.* audit row in the transaction of the change (none when nothing changed)'

export const SKILLS_LIBRARY_FLAG = 'specs.skills_library'

/** The caller as the library sees them: who acts, whether they see every version, and the audit row's actor. */
export function libraryActor(ctx: RequestContext): LibraryActor {
  const userId = memberIdOf(ctx.principal)
  if (!userId || !ctx.org) throw new ApiError('unauthenticated')
  const scopes = scopesOf(ctx.principal)
  // Review has no scope: a token never sees the pending versions of others.
  const reviewer = memberAllows(ctx.org.standing, 'skills.review') && (scopes === null || scopesCover(scopes, 'skills.review'))
  const actor = auditActor(ctx.principal)
  return {
    userId,
    reviewer,
    auditActor: { type: actor.actorType, id: actor.actorId },
    meta: { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null },
  }
}

export function skillsLibraryHandlers(deps: AppDeps): Handlers<R> {
  const env = (ctx: RequestContext): LibraryEnv => ({
    db: deps.db,
    objects: deps.objects,
    audit: deps.auditSink,
    notifier: deps.notifier,
    metrics: { publish: deps.metrics.skillsLibraryPublish, bundleBytes: deps.metrics.skillsLibraryBundleBytes },
    log: ctx.log,
  })

  /** The workspace as the caller sees it, if their access allows `need`; 404 for a workspace they cannot see. */
  const checkWorkspace = async (ctx: RequestContext, orgId: string, workspaceId: string, need: 'any' | 'operate') => {
    const actor = libraryActor(ctx)
    return deps.db.withOrg(
      orgId,
      async (tx) => {
        const view = await workspaceView(tx, workspaceId, actor.userId, ctx.org!.standing)
        if (!view) throw new ApiError('not_found')
        allowed(view, need)
        return view
      },
      { userId: actor.userId, name: 'skills_library.workspace' },
    )
  }

  return {
    'skills.library.publish': {
      // The tar is read and checked outside a transaction; the version is written in its own (service.ts).
      authz: { action: 'skills.publish', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: PUBLISHES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, query, bodyStream }) {
        const tar = bodyStream ? new Uint8Array(await new Response(bodyStream).arrayBuffer()) : new Uint8Array()
        return publishVersion(env(ctx), libraryActor(ctx), { orgId: params.orgId, tar, from: { kind: 'desktop', source: query.source } })
      },
    },

    'skills.library.publishFromWorkspace': {
      // The runner is called outside a transaction.
      authz: { action: 'skills.publish', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: PUBLISHES,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        const actor = libraryActor(ctx)
        const view = await checkWorkspace(ctx, params.orgId, params.workspaceId, 'any')
        if (view.state !== 'running') throw new ApiError('conflict', 'Start the workspace first: its runner sends the skill.', { details: { reason: 'workspace_not_running' } })
        const { tar, from } = await exportFromWorkspace({ runnerCalls: deps.runnerCalls }, { orgId: params.orgId, workspaceId: params.workspaceId }, actor.userId, body, ctx.log)
        return publishVersion(env(ctx), actor, { orgId: params.orgId, tar, from })
      },
    },

    'skills.library.list': {
      authz: { action: 'skills.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        return { skills: await listSkills(orgScope(ctx).tx, libraryActor(ctx), query) }
      },
    },

    'skills.library.get': {
      authz: { action: 'skills.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return skillDetail(orgScope(ctx).tx, libraryActor(ctx), params.skillId)
      },
    },

    'skills.library.update': {
      authz: { action: 'skills.review', orgFrom: 'params.orgId' },
      rateLimit: REVIEWS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params, body }) {
        return { skill: await changeForEveryone(env(ctx), orgScope(ctx).tx, libraryActor(ctx), params.skillId, body.forEveryone) }
      },
    },

    'skills.library.bundle': {
      // A redirect: the decision has its own transaction and the handler reads in one of its own.
      authz: { action: 'skills.read', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: DOWNLOADS,
      audit: null,
      // The link is the storage service's own signed URL, whose origin depends on the driver, region and bucket.
      dynamicRedirect: { reason: "PLT-17's signed download URL of the version's bundle, made by the objects service (never from input)" },
      async handle(ctx, { params }) {
        const actor = libraryActor(ctx)
        const object = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const v = await visibleVersion(tx, actor, params.skillId, params.version)
            return deps.objects.find(tx, v.objectId)
          },
          { userId: actor.userId, name: 'skills_library.bundle' },
        )
        if (!object) throw new ApiError('not_found')
        const link = await deps.objects.signDownload(object, { expiresInSeconds: DOWNLOAD_SECONDS })
        return { location: link.url, allowOrigin: new URL(link.url).origin }
      },
    },

    'skills.library.approve': {
      authz: { action: 'skills.review', orgFrom: 'params.orgId' },
      rateLimit: REVIEWS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        return reviewSkillVersion(env(ctx), orgScope(ctx).tx, libraryActor(ctx), { skillId: params.skillId, version: params.version, decision: 'approved' })
      },
    },

    'skills.library.reject': {
      authz: { action: 'skills.review', orgFrom: 'params.orgId' },
      rateLimit: REVIEWS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        return reviewSkillVersion(env(ctx), orgScope(ctx).tx, libraryActor(ctx), { skillId: params.skillId, version: params.version, decision: 'rejected' })
      },
    },

    'skills.library.deprecate': {
      authz: { action: 'skills.review', orgFrom: 'params.orgId' },
      rateLimit: REVIEWS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        return { skill: await deprecateSkill(env(ctx), orgScope(ctx).tx, libraryActor(ctx), params.skillId) }
      },
    },

    'skills.library.settings.get': {
      authz: { action: 'skills.review', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        return librarySettings(orgScope(ctx).tx)
      },
    },

    'skills.library.settings.update': {
      authz: { action: 'skills.review', orgFrom: 'params.orgId' },
      rateLimit: REVIEWS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { body }) {
        const scope = orgScope(ctx)
        return changeSettings(env(ctx), scope.tx, libraryActor(ctx), body, () => {
          if (!isOwner(scope.standing)) throw new ApiError('forbidden', 'Only an Owner can turn review off or let high scan findings through.', { details: { reason: 'owner_required' } })
          requireRecentAuth(ctx, 600)
        })
      },
    },

    'skills.library.workspaceInstall': {
      authz: { action: 'skills.install', orgFrom: 'params.orgId' },
      rateLimit: INSTALLS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const actor = libraryActor(ctx)
        const view = await workspaceView(tx, params.workspaceId, actor.userId, orgScope(ctx).standing)
        if (!view) throw new ApiError('not_found')
        allowed(view, 'operate')
        return { install: await installSkill(env(ctx), tx, actor, { skillId: params.skillId, workspaceId: params.workspaceId }) }
      },
    },

    'skills.library.workspaceUninstall': {
      authz: { action: 'skills.install', orgFrom: 'params.orgId' },
      rateLimit: INSTALLS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        const tx = orgScope(ctx).tx
        const actor = libraryActor(ctx)
        const view = await workspaceView(tx, params.workspaceId, actor.userId, orgScope(ctx).standing)
        if (!view) throw new ApiError('not_found')
        allowed(view, 'operate')
        await uninstallSkill(env(ctx), tx, actor, { skillId: params.skillId, workspaceId: params.workspaceId })
        return undefined
      },
    },

    'skills.library.meInstall': {
      authz: { action: 'skills.install', orgFrom: 'params.orgId' },
      rateLimit: INSTALLS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        return { install: await installSkill(env(ctx), orgScope(ctx).tx, libraryActor(ctx), { skillId: params.skillId, workspaceId: null }) }
      },
    },

    'skills.library.meUninstall': {
      authz: { action: 'skills.install', orgFrom: 'params.orgId' },
      rateLimit: INSTALLS,
      audit: { none: OWN_ROWS },
      async handle(ctx, { params }) {
        await uninstallSkill(env(ctx), orgScope(ctx).tx, libraryActor(ctx), { skillId: params.skillId, workspaceId: null })
        return undefined
      },
    },

    'skills.library.mine': {
      authz: { action: 'skills.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const actor = libraryActor(ctx)
        // The kill switch: an empty list every desktop app applies at its next sync.
        if (!deps.flags.isEnabled(SKILLS_LIBRARY_FLAG, { orgId: params.orgId, userId: actor.userId })) return { revision: 'disabled', skills: [] }
        return librarySkillList(orgScope(ctx).tx, { userId: actor.userId })
      },
    },
  }
}
