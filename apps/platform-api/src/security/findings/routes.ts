/**
 * The routes of the page Security (SCN-1, `CODE_FINDING_ROUTES`; docs/cloud/security-findings.md). Every member reads, Editors and above change,
 * Owners and Admins say who may accept. Which repositories somebody sees is asked first (access.ts), outside a transaction, because the Git
 * host may be asked. Behind `cloud.findings`; an agent repairs only where threads may start from outside (`cloud.start_outside`) too.
 */
import type { CODE_FINDING_ROUTES } from '@nexgile/platform-client'
import { asUpkeep, type OrgTx } from '@nexgile/db'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { runExportFileName } from '../../testing/run-csv.ts'
import { startsOutside } from '../batches/env.ts'
import { mayOpenRepository, type OpenRepositories, openRepositories } from './access.ts'
import { codeAt } from './code.ts'
import { findingsCsv, titleOfKind } from './csv.ts'
import { takeRuns } from './file.ts'
import { findingsEnv } from './index.ts'
import { readRepair, startRepair } from './repair.ts'
import { readSarif, sarifFile } from './sarif.ts'
import { assign, endAccepted, saySettings, saySeverity, sayState } from './service.ts'
import { everyFinding, type Filter, listFindings, listGroups, type MayDo, readFinding, readNumbers, readSettings, rowsOf } from './store.ts'
import { byWhom, type FindingsEnv, repositoryOf } from './take.ts'
import { tellAssignee } from './tell.ts'
import type { FindingActor } from './types.ts'
import { actorOf, personOf } from './who.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each of them reads or writes thousands of rows. */
const FILES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

/** Each starts a thread, whose own limits come on top. */
const REPAIRS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }

const READ = { action: 'security.read', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const WRITE = { action: 'security.write', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const MANAGE = { action: 'security.manage', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const OWN_ROWS = { none: 'writes its own security.* audit rows in the transaction of the change (none when nothing changed)' } as const

export function codeFindingHandlers(deps: AppDeps): Handlers<typeof CODE_FINDING_ROUTES> {
  const env: FindingsEnv = findingsEnv(deps)
  const mayDo = (ctx: RequestContext): MayDo => ({ mayWrite: memberAllows(ctx.org!.standing, 'security.write'), mayManage: memberAllows(ctx.org!.standing, 'security.manage'), mayRepair: mayRepair(ctx) })
  /** The switch of the threads counts for the person. A token starts them at the door of the API. */
  function mayRepair(ctx: RequestContext): boolean {
    return ctx.principal.kind === 'user' && memberAllows(ctx.org!.standing, 'security.write') && startsOutside(deps, ctx.org!.orgId, personOf(ctx)!)
  }

  /** A transaction with the repositories that are open to whoever asks. Accepted ones that are over by now are open again before anybody reads. */
  async function withFindings<T>(ctx: RequestContext, name: string, work: (tx: OrgTx, open: OpenRepositories, userId: string | null) => Promise<T>): Promise<T> {
    const [orgId, userId] = [ctx.org!.orgId, personOf(ctx)]
    const open = await openRepositories(deps, { orgId, userId })
    return deps.db.withOrg(
      orgId,
      async (tx) => {
        await asUpkeep(tx, () => endAccepted(tx, env))
        return work(tx, open, userId)
      },
      { ...(userId ? { userId } : {}), name },
    )
  }
  const mayAccept = async (tx: OrgTx, { mayWrite, mayManage }: Pick<MayDo, 'mayWrite' | 'mayManage'>): Promise<boolean> => mayWrite && (mayManage || !(await readSettings(tx)).acceptNeedsAdmin)
  const one = async (ctx: RequestContext, tx: OrgTx, open: OpenRepositories, id: string) => 
    readFinding(tx, open, id, { userId: personOf(ctx), mayAccept: await mayAccept(tx, mayDo(ctx)), publicUrl: deps.config.publicOrigin })

  return {
    'security.findings.list': {
      authz: READ, rateLimit: READS, audit: null,
      handle: (ctx, { query: { limit, cursor, ...filter } }) => withFindings(ctx, 'security.findings.list', (tx, open, userId) => listFindings(tx, open, userId, filter, { limit, ...(cursor ? { cursor } : {}) })),
    },
    'security.findings.get': { authz: READ, rateLimit: READS, audit: null, handle: (ctx, { params }) => withFindings(ctx, 'security.findings.get', (tx, open) => one(ctx, tx, open, params.findingId)) },
    'security.findings.state': {
      authz: WRITE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { body }) =>
        withFindings(ctx, 'security.findings.state', async (tx, open) => {
          const ids = await sayState(tx, env, actorOf(ctx), open, body, mayDo(ctx).mayManage)
          return { items: await rowsOf(tx, open, ids) }
        }),
    },
    'security.findings.assign': {
      authz: WRITE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId, findingId }, body }) {
        const actor = actorOf(ctx)
        // whoever cannot open the repository could not even see what they are to look after
        const theirs = body.userId === null || body.userId === actor.userId ? null : await openRepositories(deps, { orgId, userId: body.userId })
        return withFindings(ctx, 'security.findings.assign', async (tx, open) => {
          const { isNew, repositoryName, repositoryId, version } = await assign(tx, env, actor, open, findingId, body)
          if (isNew && theirs?.ids && !theirs.ids.includes(repositoryId)) {
            throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.userId', message: 'may not open the repository of this finding' }] })
          }
          if (isNew) await tellAssignee(deps, tx, { findingId, repositoryName, version }, body.userId!, actor.userId)
          return one(ctx, tx, open, findingId)
        })
      },
    },
    'security.findings.severity': {
      authz: WRITE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params: { findingId }, body }) =>
        withFindings(ctx, 'security.findings.severity', async (tx, open) => {
          await saySeverity(tx, env, actorOf(ctx), open, findingId, body)
          return one(ctx, tx, open, findingId)
        }),
    },
    'security.repairs.start': {
      authz: WRITE, rateLimit: REPAIRS, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId }, body }) {
        const actor = actorOf(ctx)
        // the route takes no token, so somebody is signed in
        const userId = actor.userId!
        const open = await openRepositories(deps, { orgId, userId })
        const id = await startRepair(deps, env, open, { orgId, userId, actor, request: actor.meta }, body)
        return deps.db.withOrg(
          orgId,
          async (tx) => ({ items: await rowsOf(tx, open, body.findings.map((finding) => finding.id)), repair: (await readRepair(tx, { id }, { userId, publicUrl: deps.config.publicOrigin }))! }),
          { userId, name: 'security.repairs.start' },
        )
      },
    },
    'security.groups.list': {
      authz: READ, rateLimit: READS, audit: null,
      handle: (ctx, { query: { by, ...filter } }) => withFindings(ctx, 'security.groups.list', async (tx, open, userId) => ({ items: await listGroups(tx, open, userId, filter, by) })),
    },
    'security.numbers.get': { authz: READ, rateLimit: READS, audit: null, handle: (ctx, { query }) => withFindings(ctx, 'security.numbers.get', (tx, open) => readNumbers(tx, open, new Date(deps.now()), mayDo(ctx), query.area)) },
    'security.settings.get': { authz: READ, rateLimit: READS, audit: null, handle: (ctx, { params }) => deps.db.withOrg(params.orgId, readSettings, { name: 'security.settings.get' }) },
    'security.settings.set': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params, body }) => deps.db.withOrg(params.orgId, (tx) => saySettings(tx, env, actorOf(ctx), body), { name: 'security.settings.set' }),
    },
    'security.file.get': {
      authz: READ, rateLimit: FILES, audit: { none: 'security.findings_exported is recorded with the number of findings in the file' },
      async handle(ctx, { query: { format, separator, timeZone, ...filter } }) {
        const { rows, day, slug } = await withFindings(ctx, 'security.file.get', (tx, open, userId) => fileOf(tx, open, userId, format, filter, actorOf(ctx)))
        const pageOf = (id: string) => `${deps.config.publicOrigin}/o/${slug}/agents/security/${id}`
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return format === 'csv'
          ? { body: findingsCsv(rows, { pageOf, separator, timeZone }), contentType: 'text/csv; charset=utf-8', fileName: runExportFileName(`${slug} security findings ${day}`) }
          : { body: sarifFile(rows, { pageOf, titleOfKind }), contentType: 'application/sarif+json', fileName: `${slug}-security-findings-${day}.sarif` }
      },
    },
    'security.file.take': {
      authz: WRITE, rateLimit: FILES, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId }, query, bodyStream }) {
        const actor = actorOf(ctx)
        if (!(await mayOpenRepository(deps, { orgId, userId: actor.userId }, query.repositoryId))) throw new ApiError('not_found')
        const repository = await deps.db.withOrg(orgId, (tx) => repositoryOf(tx, query.repositoryId), { name: 'security.file.repository' })
        const runs = readSarif(new Uint8Array(await new Response(bodyStream).arrayBuffer()))
        return takeRuns({ db: deps.db, findings: env, logger: deps.logger, now: deps.now, codeAt: (id, of, place) => codeAt(deps, id, of, place) }, orgId, actor, repository, { ...query, isWhole: query.whole === 'true' }, runs)
      },
    },
  }

  async function fileOf(tx: OrgTx, open: OpenRepositories, userId: string | null, format: 'sarif' | 'csv', filter: Filter, actor: FindingActor) {
    const rows = await everyFinding(tx, open, userId, filter)
    await env.audit.record(
      {
        action: 'security.findings_exported', orgId: tx.orgId, target: { type: 'organization', id: tx.orgId }, outcome: 'success',
        details: { format, findings: rows.length, repositories: new Set(rows.map((row) => row.repositoryId)).size }, ...byWhom(actor),
      },
      tx,
    )
    const [org] = await tx.named('security.file.org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
    return { rows, slug: org!.slug, day: new Date(deps.now()).toISOString().slice(0, 10) }
  }
}
