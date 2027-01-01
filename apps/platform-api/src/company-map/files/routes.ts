/**
 * The routes of the company map as files (USE-9, `COMPANY_MAP_FILE_ROUTES`; docs/cloud/company-map-as-code.md). Everybody who reads the map gets what they may see of it, and whoever may write brings files
 * in, by themselves or with a token that may propose. Reading and writing thousands of files happens on a thread, so no route here holds a transaction.
 */
import type { COMPANY_MAP_FILE_ROUTES, CompanyMapKey } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { memberIdOf, orgScope } from '../../authz/authorize.ts'
import { memberNow } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { contentDisposition } from '../../modules/storage/object-store.ts'
import { openSources, type Viewer } from '../access.ts'
import { forFile } from '../papers/hide.ts'
import { withoutClosedParts } from '../parts.ts'
import { deciderOf, doerOf } from '../routes.ts'
import { record } from '../service.ts'
import { readTexts } from '../store.ts'
import { viewerOf } from '../viewer.ts'
import { closedFor } from '../view.ts'
import { withoutQuotes } from '../../studio/ontology/view.ts'
import { compareFiles, takeFiles, type BringingIn, type FilesEnv } from './bring-in.ts'
import type { FiledEntry } from './format.ts'
import { keep, keptOne, keptPage, leave } from './kept.ts'
import { MapFiles } from './thread.ts'

const READ = { action: 'company_map.read', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const WRITE = { action: 'company_map.write', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
/** One entry is a matter of milliseconds. It happens in the transaction of the request, so that the settings API can try it and take it back. */
const READ_ONE = { action: 'company_map.read', orgFrom: 'params.orgId' } as const
const WRITE_ONE = { action: 'company_map.write', orgFrom: 'params.orgId' } as const
/** Thousands of files each time. */
const FILES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** Terraform asks ten at a time. */
const ENTRIES: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** As the settings API has it for a person. */
const SAID: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const OWN_ROWS = { none: 'writes its own company_map.* rows in the transaction of the change (none when nothing changed)' } as const
const keyOf = ({ kind, entryId }: { kind: CompanyMapKey['kind']; entryId: string }): CompanyMapKey => ({ kind, id: entryId })

/** Who it is, with the rights of this moment: a file takes seconds to read, and somebody can lose a right meanwhile. */
function viewerNowOf(ctx: RequestContext): (tx: OrgTx) => Promise<Viewer> {
  const viewer = viewerOf(ctx)
  const { principal } = ctx
  const gone = () => new ApiError('forbidden', 'You may not write in the company map any more.')
  return async (tx) => {
    if (principal.kind === 'api_token') {
      const [token] = await tx.named('company_map.token_now')<{ id: string }>`select id from api_tokens where org_id = ${tx.orgId} and id = ${principal.tokenId} and revoked_at is null`
      if (!token) throw gone()
    }
    const standing = viewer.userId === null ? viewer.standing : await memberNow(tx, viewer.userId)
    if (!standing || !memberAllows(standing, 'company_map.write')) throw gone()
    return { ...viewer, standing }
  }
}

/** What was approved, as this person sees it. The words of documents that they may not read are not in it. */
async function approvedFor(tx: OrgTx, viewer: Viewer): Promise<FiledEntry[]> {
  const open = await openSources(tx, viewer)
  const texts = await readTexts(tx, open)
  const shown = await withoutClosedParts(tx, open, 'texts', texts)
  const entries: FiledEntry[] = []
  for (const [index, text] of texts.entries()) {
    const content = forFile(shown[index]!.content)
    entries.push({ kind: text.kind, id: content.id, area: text.area, content: text.documents || viewer.userId === null ? withoutQuotes(content, await closedFor(tx, viewer, text, [content])) : content })
  }
  return entries
}

export function companyMapFileHandlers(deps: AppDeps, files = new MapFiles()): Handlers<typeof COMPANY_MAP_FILE_ROUTES> {
  const env: FilesEnv = { audit: deps.auditSink, now: deps.now, db: deps.db, files }
  deps.lifecycle.onShutdown('company_map.files', () => files.close())
  const bringingIn = (ctx: RequestContext, orgId: string): BringingIn => ({
    orgId, writer: memberIdOf(ctx.principal), doer: doerOf(ctx), decider: ctx.principal.kind === 'user' ? deciderOf(ctx) : null, viewerNow: viewerNowOf(ctx),
  })
  /** The code says something, whoever sends it: nobody has compared it with anything, so it waits as what a token sends. */
  const saying = (ctx: RequestContext, orgId: string): BringingIn => ({ orgId, writer: memberIdOf(ctx.principal), doer: doerOf(ctx), decider: null, viewerNow: async () => viewerOf(ctx) })
  const bytesOf = async (body: ReadableStream<Uint8Array> | undefined): Promise<Uint8Array> => new Uint8Array(await new Response(body ?? null).arrayBuffer())
  return {
    'companyMapFiles.get': {
      authz: READ, rateLimit: FILES, audit: { none: 'company_map.files_given is written before the files are sent' },
      async handle(ctx, { params: { orgId }, query: { as } }) {
        const viewer = viewerOf(ctx)
        const entries = await deps.db.withOrg(orgId, (tx) => approvedFor(tx, viewer), { name: 'company_map_files.read' })
        const archive = await files.write(entries, as)
        await deps.db.withOrg(orgId, (tx) => record(env, tx, doerOf(ctx), 'company_map.files_given', { entries: entries.length }), { name: 'company_map_files.given' })
        ctx.responseHeaders.set('Content-Disposition', contentDisposition(`company-map.${as}`))
        return { body: new Response(archive as Uint8Array<ArrayBuffer>).body!, contentType: as === 'zip' ? 'application/zip' : 'application/gzip' }
      },
    },
    'companyMapFiles.compare': {
      authz: WRITE, rateLimit: FILES, audit: { none: 'changes nothing: it says what the files would change' },
      handle: async (ctx, { params, bodyStream }) => compareFiles(env, bringingIn(ctx, params.orgId), await bytesOf(bodyStream)),
    },
    'companyMapFiles.take': {
      authz: WRITE, rateLimit: FILES, audit: { none: 'writes its own company_map.drafts_put row in the transaction of the change (none when nothing changed)' },
      handle: async (ctx, { params, query, bodyStream }) => takeFiles(env, bringingIn(ctx, params.orgId), await bytesOf(bodyStream), query),
    },
    'companyMapFiles.entries': { authz: READ_ONE, rateLimit: ENTRIES, audit: null, handle: (ctx, { query }) => keptPage(orgScope(ctx).tx, viewerOf(ctx), query) },
    'companyMapFiles.entry': { authz: READ_ONE, rateLimit: ENTRIES, audit: null, handle: (ctx, { params }) => keptOne(orgScope(ctx).tx, viewerOf(ctx), keyOf(params)) },
    'companyMapFiles.keep': { authz: WRITE_ONE, rateLimit: SAID, audit: OWN_ROWS, handle: (ctx, { params, body }) => keep(env, orgScope(ctx).tx, saying(ctx, params.orgId), keyOf(params), body.content) },
    'companyMapFiles.leave': { authz: WRITE_ONE, rateLimit: SAID, audit: OWN_ROWS, handle: (ctx, { params }) => leave(env, orgScope(ctx).tx, saying(ctx, params.orgId), keyOf(params)) },
  }
}
