/**
 * The routes of "Copied from public code?" (SCN-7, `PUBLIC_CODE_ROUTES`; docs/cloud/public-code-check.md). Every member reads, Owners and Admins say what
 * happens with which licence and whether an outside service is asked. A service gets something of the organisation's code, so naming one takes a
 * person who has just signed in and who says yes to it. What somebody sees is about the repositories that they may open. Behind `cloud.public_code_check`.
 */
import type { OrgTx } from '@nexgile/db'
import { PUBLIC_CODE_LIMITS, type PUBLIC_CODE_ROUTES } from '@nexgile/platform-client'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { requireRecentAuth } from '../../modules/identity/recent-auth.ts'
import { decodeCursor, encodeCursor } from '../../modules/orgs/store.ts'
import { slugForFile } from '../../modules/orgs/file-name.ts'
import { runExportFileName } from '../../testing/run-csv.ts'
import { openOf } from '../findings/access.ts'
import { byWhom } from '../findings/take.ts'
import { actorOf, personOf } from '../findings/who.ts'
import { checksCsv } from './csv.ts'
import { publicCodeEnv } from './env.ts'
import { checkedRepositories, putService, putSettings, readChecks, readSettings, removeService } from './store.ts'
import { checkJson, overviewOf } from './view.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const FILES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 600 }
const RECENT_AUTH_SECONDS = 300

const READ = { action: 'security.read', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const MANAGE = { action: 'security.manage', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const OWN_ROWS = { none: 'writes its own public_code.* audit rows in the transaction of the change (none when nothing changed)' } as const

const wrong = (field: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path: `body.${field}`, message }] })

/** The address of a server, without what does not belong to it. */
function serverAddress(address: string): string {
  const { protocol, username, password, origin, pathname } = new URL(address)
  if (protocol !== 'https:' || username || password) throw wrong('address', 'must begin with https:// and hold no name and no password')
  return `${origin}${pathname.replace(/\/+$/, '')}`
}

export function publicCodeHandlers(deps: AppDeps): Handlers<typeof PUBLIC_CODE_ROUTES> {
  const env = publicCodeEnv(deps)
  const mayManage = (ctx: RequestContext): boolean => ctx.principal.kind === 'user' && memberAllows(ctx.org!.standing, 'security.manage')
  const inOrg = <T>(ctx: RequestContext, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => {
    const userId = personOf(ctx)
    return deps.db.withOrg(ctx.org!.orgId, work, { ...(userId ? { userId } : {}), name })
  }
  /** Of the repositories with a check, or of this one, those that whoever asks may open. */
  async function openHere(ctx: RequestContext, repositoryId?: string): Promise<readonly string[] | null> {
    const asked = repositoryId ? [repositoryId] : await inOrg(ctx, 'publicCode.repositories', checkedRepositories)
    return (await openOf(deps, { orgId: ctx.org!.orgId, userId: personOf(ctx) }, asked)).ids
  }
  async function overview(ctx: RequestContext) {
    const [open, set] = await Promise.all([openHere(ctx), env.sets.now()])
    return inOrg(ctx, 'publicCode.overview', (tx) => overviewOf(tx, set, open, deps.now(), mayManage(ctx)))
  }
  const changedMeanwhile = (version: number): ApiError => new ApiError('conflict', 'Somebody changed these settings since you opened them.', { details: { reason: 'changed_meanwhile', version } })

  return {
    'publicCode.overview': { authz: READ, rateLimit: READS, audit: null, handle: overview },
    'publicCode.settings': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { body: { version, ...said } }) {
        const next = { ...said, allowed: [...new Map(said.allowed.map((name) => [name.toLowerCase(), name])).values()] }
        await inOrg(ctx, 'publicCode.settings', async (tx) => {
          const before = await readSettings(tx, { lock: true })
          if (version !== before.version) throw changedMeanwhile(before.version)
          const kept = { isOn: before.isOn, rules: before.rules, waitsForCheck: before.waitsForCheck, allowed: before.allowed }
          if (Bun.deepEquals(kept, next)) return
          const actor = actorOf(ctx)
          await putSettings(tx, next, { userId: actor.userId, at: new Date(deps.now()) })
          await env.audit.record(
            {
              action: 'public_code.settings_changed', orgId: tx.orgId, target: { type: 'organization', id: tx.orgId }, outcome: 'success',
              details: { is_on: next.isOn, ...next.rules, waits_for_check: next.waitsForCheck, allowed: next.allowed.length }, ...byWhom(actor),
            },
            tx,
          )
        })
        return overview(ctx)
      },
    },
    'publicCode.service': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { body }) {
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        const address = serverAddress(body.address)
        await inOrg(ctx, 'publicCode.service', async (tx) => {
          const before = await readSettings(tx, { lock: true })
          if (body.version !== before.version) throw changedMeanwhile(before.version)
          // a key goes to no other server than the one that it was entered for
          if (body.key === undefined && before.hasKey && before.serviceAddress !== address) throw wrong('key', 'is needed again: the address is another one')
          const actor = actorOf(ctx)
          await putService(tx, env.encryptForOrg, { address, key: body.key === undefined && before.hasKey ? undefined : (body.key ?? null) }, { userId: actor.userId!, at: new Date(deps.now()) })
          await env.audit.record(
            {
              action: 'public_code.service_set', orgId: tx.orgId, target: { type: 'organization', id: tx.orgId }, outcome: 'success',
              details: { host: new URL(address).host, signs_in: body.key === undefined ? before.hasKey : body.key !== null }, ...byWhom(actor),
            },
            tx,
          )
        })
        return overview(ctx)
      },
    },
    'publicCode.removeService': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx) {
        await inOrg(ctx, 'publicCode.removeService', async (tx) => {
          const before = await readSettings(tx, { lock: true })
          if (before.serviceAddress === null) return
          const actor = actorOf(ctx)
          await removeService(tx, { userId: actor.userId!, at: new Date(deps.now()) })
          await env.audit.record(
            { action: 'public_code.service_removed', orgId: tx.orgId, target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { host: new URL(before.serviceAddress).host }, ...byWhom(actor) },
            tx,
          )
        })
        return overview(ctx)
      },
    },
    'publicCode.checks': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { query: { limit, cursor, ...filter } }) {
        const before = decodeCursor(cursor)
        const open = await openHere(ctx, filter.repositoryId)
        return inOrg(ctx, 'publicCode.checks', async (tx) => {
          const rows = await readChecks(tx, { ...filter, open, before, limit: limit + 1 })
          const last = rows[limit - 1]
          return { items: rows.slice(0, limit).map(checkJson), nextCursor: rows.length > limit && last ? encodeCursor(last.us, last.id) : null }
        })
      },
    },
    'publicCode.file': {
      authz: READ, rateLimit: FILES, audit: { none: 'public_code.exported is recorded with the number of checks in the file' },
      async handle(ctx, { query: { separator, timeZone, ...filter } }) {
        const open = await openHere(ctx, filter.repositoryId)
        const actor = actorOf(ctx)
        const { checks, slug } = await inOrg(ctx, 'publicCode.file', async (tx) => {
          const rows = await readChecks(tx, { ...filter, open, limit: PUBLIC_CODE_LIMITS.exported })
          await env.audit.record({ action: 'public_code.exported', orgId: tx.orgId, target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { checks: rows.length }, ...byWhom(actor) }, tx)
          return { checks: rows.map(checkJson), slug: await slugForFile(tx) }
        })
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: checksCsv(checks, { separator, timeZone }), contentType: 'text/csv; charset=utf-8', fileName: runExportFileName(`${slug} public code checks ${new Date(deps.now()).toISOString().slice(0, 10)}`) }
      },
    },
  }
}
