/**
 * The routes of code imports (DBR-1.2; paths, bodies and answers in packages/platform-client/src/schemas/
 * specs-code-imports.ts), what a runner's Git asks (`git-http.ts`), and the jobs behind them.
 *
 * While the kill switch `specs.code_imports` is off nothing new is imported or compared and no runner fetches an import;
 * what is there can still be read and deleted.
 */
import {
  CODE_IMPORT_LIMITS,
  GIT_ADVERTISEMENT_TYPES,
  GIT_FETCH_RESULT_TYPE,
  type CodeImport,
  type SPECS_CODE_IMPORT_ROUTES,
} from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import type { SpecsContext } from '../store.ts'
import { askForComparison, COMPARE_ATTEMPTS, COMPARE_JOB, comparedSideChanged, compareImport, readComparison, type ComparisonEnv } from './comparison.ts'
import { advertisement, BadFetch, fetchAnswer, fetchRequest, importForWorkspace, type KeptImport } from './git-http.ts'
import { READ_ATTEMPTS, READ_JOB } from './object-class.ts'
import { addVersion, CODE_IMPORTS_FLAG, createImport, readVersion, removeImport, sweepImports, type CodeImportsEnv } from './service.ts'
import { codeImportResource, filesOf, importJson, importsOfProject, objectContent, readyVersion, requireImport, versionJson, versionLists, versionsOf } from './store.ts'
import { readImportToken } from './token.ts'

const UPLOADS: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: CODE_IMPORT_LIMITS.uploadsPerHour, windowSeconds: 3600 }]
/** A comparison may read thousands of files from a Git host. */
const COMPARISONS: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: 20, windowSeconds: 3600 }]
/** Runners of many workspaces may share an address. */
const FETCHES: RateLimitRule = { key: 'ip', limit: 600, windowSeconds: 60 }
const SWEEP_JOB = 'specs.code_imports.sweep'
const SWEEP_EVERY_SECONDS = 6 * 3600

export function codeImportsEnv(deps: AppDeps, specs?: SpecsContext): CodeImportsEnv {
  return {
    db: deps.db,
    objects: deps.objects,
    specs: specs ?? { audit: deps.auditSink, limits: deps.config.specs, now: deps.now, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    publicUrl: deps.config.publicUrl,
    enabled: (orgId) => deps.flags.isEnabled(CODE_IMPORTS_FLAG, { orgId }),
  }
}

export const comparisonEnv = (deps: AppDeps): ComparisonEnv => ({ ...coverageEnv(deps), importsEnabled: (orgId) => deps.flags.isEnabled(CODE_IMPORTS_FLAG, { orgId }) })

async function importAnswer(tx: OrgTx, importId: string): Promise<CodeImport> {
  return importJson(await requireImport(tx, importId), await versionsOf(tx, [importId]))
}

export function codeImportHandlers(deps: AppDeps): Handlers<typeof SPECS_CODE_IMPORT_ROUTES> {
  const env = (ctx: RequestContext) => codeImportsEnv(deps, specsContext(deps, ctx))
  /** 404 for an id that is there but in a project the caller may not see: the resolver answered that already. */
  const found = async (ctx: RequestContext, importId: string) => {
    const row = await requireImport(orgScope(ctx).tx, importId)
    traceProject(ctx, row.projectId)
    return row
  }

  /** The import a runner's Git asks for; 401 asks Git for its credentials, and 404 names nothing. */
  async function runnersImport(ctx: RequestContext, repository: string): Promise<KeptImport> {
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    const basic = /^basic ([A-Za-z0-9+/=]{1,3000})$/i.exec(ctx.headers.get('authorization') ?? '')
    const given = basic ? Buffer.from(basic[1]!, 'base64').toString('utf8') : ''
    const token = given.slice(given.indexOf(':') + 1)
    const claims = token ? await readImportToken(deps.keys, deps.config.publicUrl, token, deps.now()) : null
    if (!claims) throw new ApiError('unauthenticated', 'A runner reads an import with the token it gets for its workspace.', { headers: { 'WWW-Authenticate': 'Basic realm="Nexgile imports", charset="UTF-8"' } })
    if (!deps.flags.isEnabled(CODE_IMPORTS_FLAG, { orgId: claims.orgId })) throw new ApiError('feature_disabled', undefined, { details: { flag: CODE_IMPORTS_FLAG } })
    const kept = await deps.db.withOrg(claims.orgId, (tx) => importForWorkspace(tx, claims.workspaceId, repository), { name: 'specs.code_imports.fetch' })
    if (!kept) throw new ApiError('not_found', 'This workspace has no such import.')
    return kept
  }

  return {
    'specs.codeImports.list': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const rows = await importsOfProject(tx, params.projectId)
        const versions = await versionsOf(tx, rows.map((r) => r.id))
        return { items: rows.map((r) => importJson(r, versions)) }
      },
    },

    'specs.codeImports.create': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: UPLOADS,
      audit: { none: 'the job writes specs.code_import.version_added once the file was read' },
      async handle(ctx, { params, body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return createImport(orgScope(ctx).tx, env(ctx), actorOf(ctx), params.projectId, body)
      },
    },

    'specs.codeImports.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: codeImportResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const row = await found(ctx, params.importId)
        const versions = await versionsOf(orgScope(ctx).tx, [row.id])
        return { ...importJson(row, versions), versions: versions.map(versionJson) }
      },
    },

    'specs.codeImports.delete': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: codeImportResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await found(ctx, params.importId)
        await removeImport(orgScope(ctx).tx, env(ctx), actorOf(ctx), params.importId)
        return undefined
      },
    },

    'specs.codeImports.addVersion': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: codeImportResource },
      rateLimit: UPLOADS,
      audit: { none: 'the job writes specs.code_import.version_added once the file was read' },
      async handle(ctx, { params, body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        await found(ctx, params.importId)
        return addVersion(orgScope(ctx).tx, env(ctx), actorOf(ctx), params.importId, body)
      },
    },

    'specs.codeImports.version': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: codeImportResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await found(ctx, params.importId)
        const version = (await versionsOf(tx, [params.importId])).find((v) => v.number === params.number)
        if (!version) throw new ApiError('not_found')
        return { ...versionJson(version), ...(await versionLists(tx, version.id)) }
      },
    },

    'specs.codeImports.file': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: codeImportResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        await found(ctx, params.importId)
        const version = await readyVersion(tx, params.importId, query.commit)
        const sha = version?.treeSha ? (await filesOf(tx, params.importId, version.treeSha)).get(query.path) : undefined
        const content = sha ? await objectContent(tx, params.importId, sha, 'blob') : null
        if (!version?.commitSha || !content) throw new ApiError('not_found', 'The import has no such file.')
        const truncated = content.byteLength > CODE_IMPORT_LIMITS.shownBytes
        // cut at the end of a line, so no letter is cut in half
        const end = truncated ? content.lastIndexOf(0x0a, CODE_IMPORT_LIMITS.shownBytes) + 1 || CODE_IMPORT_LIMITS.shownBytes : content.byteLength
        return { path: query.path, version: version.number, commitSha: version.commitSha, sizeBytes: content.byteLength, text: new TextDecoder().decode(content.subarray(0, end)), truncated }
      },
    },

    'specs.codeImports.comparison': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: codeImportResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        await found(ctx, params.importId)
        return readComparison(orgScope(ctx).tx, params.importId)
      },
    },

    'specs.codeImports.compare': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: codeImportResource },
      rateLimit: COMPARISONS,
      audit: { none: 'a comparison reads the repositories of the project and changes nothing in it' },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await found(ctx, params.importId)
        if (!(await readyVersion(tx, params.importId))) throw new ApiError('conflict', 'The import has no version yet.', { details: { reason: 'no_version' } })
        await askForComparison(tx, deps.db, params.importId, new Date(deps.now()))
        return readComparison(tx, params.importId)
      },
    },

    'specs.codeImports.git.refs': {
      authz: { public: 'a runner’s Git: the token in its Authorization header is checked by the handler, which asks for one with a 401' },
      rateLimit: FETCHES,
      audit: null,
      async handle(ctx, { params, query }) {
        const kept = await runnersImport(ctx, params.repository)
        return { body: new Response(advertisement(query.service, kept.versions[0]?.commitSha ?? null) as Uint8Array<ArrayBuffer>).body!, contentType: GIT_ADVERTISEMENT_TYPES[query.service] }
      },
    },

    'specs.codeImports.git.fetch': {
      authz: { public: 'a runner’s Git: the token in its Authorization header is checked by the handler, which asks for one with a 401' },
      rateLimit: FETCHES,
      audit: { none: 'reads an import and changes nothing' },
      async handle(ctx, { params, bodyStream }) {
        const kept = await runnersImport(ctx, params.repository)
        const body = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        try {
          return { body: fetchAnswer(deps.db, kept, fetchRequest(body, ctx.headers.get('content-encoding'))), contentType: GIT_FETCH_RESULT_TYPE }
        } catch (error) {
          if (error instanceof BadFetch) throw new ApiError('bad_request', `Git: ${error.message}.`)
          throw error
        }
      },
    },
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ids = (payload: Record<string, unknown>, ...names: string[]): string[] =>
  names.map((name) => {
    const id = payload[name]
    if (typeof id !== 'string' || !UUID.test(id)) throw new Error(`the payload has no ${name}`)
    return id
  })

/** main.ts: the jobs of the worker role. */
export function registerCodeImportJobs(registry: JobRegistry, env: () => CodeImportsEnv, comparison: () => ComparisonEnv): void {
  if (registry.has(READ_JOB)) return
  registry.register(READ_JOB, {
    samplePayload: { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', versionId: '01a2273d-97a2-7000-9e62-918f72541c94' },
    maxAttempts: READ_ATTEMPTS,
    async handler(payload, ctx) {
      const [orgId, versionId] = ids(payload, 'orgId', 'versionId')
      await readVersion(env(), orgId!, versionId!, ctx)
    },
  })
  registry.register(COMPARE_JOB, {
    samplePayload: { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', importId: '01a2273d-97a2-7000-9e62-918f72541c94' },
    maxAttempts: COMPARE_ATTEMPTS,
    async handler(payload, ctx) {
      const [orgId, importId] = ids(payload, 'orgId', 'importId')
      await compareImport(comparison(), orgId!, importId!, ctx)
    },
  })
  registry.register(SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      await sweepImports(env(), ctx.now().getTime(), ctx.log)
    },
  })
}

/** A push to a repository of a project with an import: its routines may be other ones now. Worker role, main.ts. */
export function registerComparisonPushes(bus: GitEventBus, env: ComparisonEnv): () => void {
  return bus.subscribe('specs.code_imports.pushes', {}, async (e: GitEvent) => {
    const pushed = (e.provider === 'github' && e.event === 'push') || (e.provider === 'gitlab' && e.event === 'Push Hook')
    if (!pushed || !e.repositoryId || !env.importsEnabled(e.orgId)) return
    const gitRepositoryId = e.repositoryId
    await env.db.withOrg(
      e.orgId,
      async (tx) => {
        const [repo] = await tx.named('specs.code_imports.pushed_branch')<{ branch: string | null }>`select default_branch as branch from repositories where org_id = ${tx.orgId} and id = ${gitRepositoryId}`
        const ref = (e.payload as { ref?: unknown } | null)?.ref
        if (repo?.branch && ref === `refs/heads/${repo.branch}`) await comparedSideChanged(tx, env.db, { gitRepositoryId }, new Date(env.now()))
      },
      { name: 'specs.code_imports.pushes' },
    )
  })
}
