/**
 * The routes of Studio's projects (STU-2, `STUDIO_PROJECT_ROUTES`; docs/agents/projects.md). Every member may read; Owners, Admins and
 * Editors create, change, delete and bring back. A project of another organisation is 404.
 */
import { asUpkeep } from '@nexgile/db'
import type { STUDIO_PROJECT_ROUTES } from '@nexgile/platform-client'
import { STUDIO_PROJECT_LIMITS as L } from '@nexgile/platform-client'
import { auditActor } from '../../audit/route-hook.ts'
import { orgScope } from '../../authz/authorize.ts'
import type { ProjectStanding } from '../../authz/studio-project.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { decodeCursor } from '../../modules/orgs/store.ts'
import { contentDisposition } from '../../modules/storage/object-store.ts'
import { branchOfProject } from '../branches/service.ts'
import { compareProject } from '../comparison/service.ts'
import { studioEnv } from '../env.ts'
import { locksNow } from '../locks/check.ts'
import { lockJson } from '../locks/store.ts'
import { tellNamed } from '../notes/people.ts'
import { createProjectWith } from '../texts/service.ts'
import { copyProject } from './copy.ts'
import { downloadVersion } from './download.ts'
import { bringBackProject, createProject, deleteProject, knownVersion, openProject, restoreVersion, saveVersion, updateProject, type StudioActor } from './service.ts'
import { keepVersions, listSittings } from './sittings.ts'
import { changesOf, countOpenNotes, filesOf, goneBefore, listProjects, listVersions, projectJson, readFiles, versionJson } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Answers with all files of a package, or made of them. */
const PACKAGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** The canvas saves after each finished change of a person. */
const SAVES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const CREATE = { action: 'studio.project.create', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

/**
 * The person of the request: signed in, or the one to whom the API token belongs (OPN-1). What a token does counts as theirs, so they do not
 * approve it either. The record names the token.
 */
export function actorOf(ctx: RequestContext): StudioActor & { userId: string } {
  if (ctx.principal.kind !== 'user' && !(ctx.principal.kind === 'api_token' && ctx.principal.tokenKind === 'personal')) throw new ApiError('unauthenticated')
  const actor = auditActor(ctx.principal)
  return {
    userId: ctx.principal.userId,
    audit: { type: actor.actorType, id: actor.actorId },
    meta: { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null },
  }
}

/** Their place in the organisation, and what they may do in the project of the route (ORG-1). */
export function standingIn(ctx: RequestContext): ProjectStanding {
  // also on a route with `transaction: 'authz-only'`, whose handler has no transaction yet
  if (!ctx.org?.studioProject) throw new Error('this route is about no project of Studio')
  return { ...ctx.org.standing, studioProject: ctx.org.studioProject }
}

export function studioProjectHandlers(deps: AppDeps): Handlers<typeof STUDIO_PROJECT_ROUTES> {
  const env = studioEnv(deps)
  const hasNotes = (orgId: string, userId: string) => deps.flags.isEnabled('studio.gaps.flw', { orgId, userId })
  /** A version of a project that is not deleted. */
  const readable = async (ctx: RequestContext, projectId: string, version: number) => {
    const { tx } = orgScope(ctx)
    await openProject(tx, projectId)
    return { tx, version: await knownVersion(tx, projectId, version) }
  }

  return {
    'studio.projects.list': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query: { deleted, limit, cursor } }) {
        const { tx, orgId } = orgScope(ctx)
        const { rows, next } = await listProjects(tx, deleted === 'true' ? goneBefore(deps.now()) : null, { limit, after: decodeCursor(cursor) })
        const notes = deleted !== 'true' && hasNotes(orgId, actorOf(ctx).userId) ? await countOpenNotes(tx) : new Map<string, number>()
        const projects = rows.map(projectJson).map((project) => ({ ...project, ...(notes.has(project.id) && { openNotes: notes.get(project.id)! }) }))
        return { projects, limit: L.projects, nextCursor: next }
      },
    },
    'studio.projects.create': {
      authz: CREATE,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      handle(ctx, { body: { from, access, unitId, texts, ...input } }) {
        const { tx, orgId } = orgScope(ctx)
        const actor = actorOf(ctx)
        if (access !== undefined && !deps.flags.isEnabled('studio.gaps.org', { orgId, userId: actor.userId })) {
          throw new ApiError('feature_disabled', 'Projects for some people only are not open yet.', { details: { flag: 'studio.gaps.org' } })
        }
        if (texts.length > 0) {
          if (!deps.flags.isEnabled('studio.gaps.lib', { orgId, userId: actor.userId })) throw new ApiError('feature_disabled', 'Texts for new projects are not open yet.', { details: { flag: 'studio.gaps.lib' } })
          return createProjectWith(env, tx, actor, input, { access, unitId }, texts)
        }
        return from ? copyProject(env, tx, actor, from, { ...input, access, unitId }) : createProject(env, tx, actor, input, { access, unitId })
      },
    },
    'studio.projects.get': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const project = projectJson(await openProject(tx, params.projectId))
        const locks = await locksNow(env, tx, params.projectId)
        const branch = await branchOfProject(tx, standingIn(ctx), params.projectId)
        return { ...project, ...(branch && { branch }), ...(locks.length > 0 && { locks: locks.map((lock) => lockJson(lock, new Date(env.now()))) }) }
      },
    },
    'studio.projects.update': {
      authz: EDIT,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      handle: (ctx, { params, body }) => updateProject(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body),
    },
    'studio.projects.delete': {
      authz: CREATE,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteProject(env, orgScope(ctx).tx, actorOf(ctx), params.projectId)
        return undefined
      },
    },
    'studio.projects.bringBack': {
      authz: CREATE,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      handle: (ctx, { params }) => bringBackProject(env, orgScope(ctx).tx, actorOf(ctx), params.projectId),
    },
    'studio.versions.list': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        await openProject(tx, params.projectId)
        const rows = await listVersions(tx, params.projectId, query.before ?? null, query.limit + 1)
        return { versions: rows.slice(0, query.limit).map(versionJson), more: rows.length > query.limit }
      },
    },
    'studio.versions.sittings': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        await openProject(tx, params.projectId)
        const sittings = await listSittings(tx, params.projectId, query.before ?? null, query.limit + 1)
        return { sittings: sittings.slice(0, query.limit), more: sittings.length > query.limit }
      },
    },
    'studio.versions.save': {
      authz: EDIT,
      rateLimit: SAVES,
      audit: OWN_ROWS,
      async handle(ctx, { params, body }) {
        const { tx, orgId } = orgScope(ctx)
        const actor = actorOf(ctx)
        const saved = await saveVersion(env, tx, actor, params.projectId, body)
        if (hasNotes(orgId, actor.userId)) await tellNamed(deps, tx, actor, params.projectId, saved, body.files)
        return saved
      },
    },
    'studio.versions.get': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx, version } = await readable(ctx, params.projectId, params.version)
        return { version: versionJson(version), changes: await changesOf(tx, params.projectId, params.version) }
      },
    },
    'studio.versions.files': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = await readable(ctx, params.projectId, params.version)
        return { version: params.version, files: await filesOf(tx, params.projectId, params.version, { notes: true }) }
      },
    },
    'studio.versions.file': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = await readable(ctx, params.projectId, params.version)
        const [file] = await readFiles(tx, params.projectId, params.version, [query.path], { notes: true })
        if (!file) throw new ApiError('not_found', 'This version has no such file.')
        return file
      },
    },
    'studio.versions.package': {
      authz: VIEW,
      rateLimit: PACKAGES,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = await readable(ctx, params.projectId, params.version)
        return { version: params.version, files: await readFiles(tx, params.projectId, params.version, null, { notes: true }) }
      },
    },
    'studio.versions.download': {
      authz: { ...VIEW, transaction: 'authz-only' },
      rateLimit: PACKAGES,
      audit: { none: 'writes its own studio.version.downloaded row before the file is sent' },
      async handle(ctx, { params, query }) {
        const { name, file } = await downloadVersion(env, deps.db, actorOf(ctx), params, query.as)
        ctx.responseHeaders.set('Content-Disposition', contentDisposition(name))
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        return { body: new Response(file as Uint8Array<ArrayBuffer>).body!, contentType: query.as === 'zip' ? 'application/zip' : 'application/gzip' }
      },
    },
    'studio.versions.restore': {
      authz: EDIT,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      handle: (ctx, { params, body }) => restoreVersion(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.version, body),
    },
    'studio.versions.compare': {
      authz: VIEW,
      rateLimit: PACKAGES,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        await openProject(tx, params.projectId)
        const comparison = await compareProject(tx, actorOf(ctx).userId, params.projectId, query)
        // Somebody may keep the link. What one version changed is no state that a person chose, so it splits no line of the list
        const ends = comparison.versions.filter(({ version }) => version === comparison.from || version === comparison.to)
        const isStep = comparison.from === null || comparison.from === comparison.to || ends.some(({ previous }) => previous === comparison.from || previous === comparison.to)
        await asUpkeep(tx, () => keepVersions(tx, params.projectId, ends.map(({ version }) => version), isStep ? 'step' : 'comparison'))
        return comparison
      },
    },
  }
}
