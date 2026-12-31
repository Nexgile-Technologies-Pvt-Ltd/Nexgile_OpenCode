/** The routes of the papers for an assessor (GRD-3, `STUDIO_RULE_PAPERS_ROUTES`), behind the switch `studio.gaps.saf`. Owners, Admins and auditors read them, Owners and Admins change them. */
import type { STUDIO_RULE_PAPERS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { contentDisposition } from '../../modules/storage/object-store.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { rulesActor as who } from './env.ts'
import { addPaper, deletePaper, findPaper, papersOf, setPoints, setState } from './papers.ts'
import { papersArchive } from './papers-archive.ts'
import { record } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Each makes some documents, and reads every file. */
const ARCHIVES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }

const AUDIT = { action: 'audit.read', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.rules.* audit row in the transaction of the change (none when nothing changed)' } as const

export function studioRulePapersHandlers(deps: AppDeps, releases: ReleaseEnv): Handlers<typeof STUDIO_RULE_PAPERS_ROUTES> {
  // the object store is there once the program has begun
  const env = () => ({ ...releases, db: deps.db, objects: deps.objects })
  return {
    'studio.rulePapers.page': {
      authz: AUDIT, rateLimit: READS, audit: null,
      handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        return papersOf(releases, orgScope(ctx).tx, who(ctx), params.set)
      },
    },
    'studio.rulePapers.setState': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => setState(releases, orgScope(ctx).tx, who(ctx), params.set, params.point, body) },
    'studio.rulePapers.addFile': {
      // the bytes come between two short transactions
      authz: { ...MANAGE, transaction: 'authz-only' }, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: (ctx, { params: { orgId, set }, query, bodyStream }) => addPaper(env(), who(ctx), { orgId, set, ...query, body: bodyStream ?? new Blob([]).stream() }),
    },
    'studio.rulePapers.file': {
      authz: { ...AUDIT, transaction: 'authz-only' }, rateLimit: READS, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId, set, fileId } }) {
        const actor = who(ctx)
        const { name } = await deps.db.withOrg(orgId, async (tx) => {
          const file = await findPaper(tx, set, fileId)
          await record(releases, tx, actor, 'studio.rules.papers_saved', { set, file: fileId, files: 1, states: 0 })
          return file
        }, { userId: actor.userId, name: 'studio.rule_papers.save_file' })
        ctx.responseHeaders.set('Content-Disposition', contentDisposition(name))
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        return { body: await deps.objects.read(orgId, fileId), contentType: 'application/octet-stream' }
      },
    },
    'studio.rulePapers.setPoints': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params: { set, fileId }, body }) => setPoints(releases, orgScope(ctx).tx, who(ctx), { set, id: fileId, ...body }) },
    'studio.rulePapers.delete': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { set, fileId } }) {
        await deletePaper(env(), orgScope(ctx).tx, who(ctx), set, fileId)
        return {}
      },
    },
    'studio.rulePapers.archive': {
      authz: { ...AUDIT, transaction: 'authz-only' }, rateLimit: ARCHIVES, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId, set }, query }) {
        const { name, body } = await papersArchive(env(), orgId, who(ctx), set, query)
        ctx.responseHeaders.set('Content-Disposition', contentDisposition(name))
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        return { body, contentType: 'application/zip' }
      },
    },
  }
}
