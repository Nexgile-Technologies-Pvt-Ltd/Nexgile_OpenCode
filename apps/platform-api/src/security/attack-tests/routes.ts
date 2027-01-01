/**
 * The routes of the page Attack test (SCN-6, `ATTACK_TEST_ROUTES`; docs/cloud/attack-tests.md). Every member reads. Owners and admins add and
 * prove targets and start runs; an owner alone accepts the agreement, with a fresh sign-in (recent-auth.ts); Editors too may stop a run. Behind `cloud.attack_tests`, together with the list of findings.
 */
import type { OrgTx } from '@nexgile/db'
import { ATTACK_TEST_LIMITS, type ATTACK_TEST_ROUTES } from '@nexgile/platform-client'
import { isServiceToken, memberIdOf } from '../../authz/authorize.ts'
import { auditActor } from '../../audit/route-hook.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { requireRecentAuth } from '../../modules/identity/recent-auth.ts'
import { mayOpenRepository } from '../findings/index.ts'
import { openOf } from '../findings/access.ts'
import type { FindingActor } from '../findings/types.ts'
import { attackTestEnv } from './env.ts'
import { acceptAgreement, addTarget, placeTarget, recheckHoles, removeTargetById, startRun, stopRun, verifyTarget } from './service.ts'
import { holesOf, listRequests, listRuns, listTargets, readAgreement, readRun, readTarget, type RunRow, type TargetRow } from './store.ts'
import { agreementJson, holeJson, requestJson, runJson, runRowJson, targetJson } from './view.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each one reaches the target's own network to look for the proof. */
const NETWORK: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const READ = { action: 'security.read', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const WRITE = { action: 'security.write', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const MANAGE = { action: 'security.manage', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const AGREE = { action: 'security.attack.agree', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
const OWN_ROWS = { none: 'writes its own attack_test.* audit rows in the transaction of the change' } as const

const personOf = ({ principal }: RequestContext): string | null => (isServiceToken(principal) ? null : memberIdOf(principal))
const actorOf = (ctx: RequestContext): FindingActor => {
  const { actorType, actorId } = auditActor(ctx.principal)
  return { userId: personOf(ctx), audit: { type: actorType, id: actorId }, meta: { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null } }
}

interface Cursor {
  at: string
  id: string
}
const cursorOf = (row: { createdAt: Date; id: string }): string => Buffer.from(JSON.stringify({ at: row.createdAt.toISOString(), id: row.id } satisfies Cursor)).toString('base64url')
function readCursor(cursor: string): { at: Date; id: string } {
  try {
    const c = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as Cursor
    if (!Number.isNaN(Date.parse(c.at)) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(c.id)) return { at: new Date(c.at), id: c.id }
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not one that this list gave' }] })
}

export function attackTestHandlers(deps: AppDeps): Handlers<typeof ATTACK_TEST_ROUTES> {
  const env = attackTestEnv(deps)
  const inOrg = <T>(ctx: RequestContext, name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => {
    const userId = personOf(ctx)
    return deps.db.withOrg(ctx.org!.orgId, work, { ...(userId ? { userId } : {}), name })
  }
  const mustTarget = async (ctx: RequestContext, targetId: string) => {
    const row = await inOrg(ctx, 'attackTests.target', (tx) => readTarget(tx, targetId))
    if (!row) throw new ApiError('not_found', 'The target was not found.')
    return row
  }
  const mustRun = async (ctx: RequestContext, runId: string): Promise<RunRow> => {
    const row = await inOrg(ctx, 'attackTests.run', (tx) => readRun(tx, runId))
    if (!row) throw new ApiError('not_found', 'The run was not found.')
    return row
  }

  /** The targets as this person sees them: the name of a repository only when they may open it. */
  const seenBy = async (ctx: RequestContext, rows: readonly TargetRow[]) => {
    const ids = [...new Set(rows.flatMap((row) => row.repositoryId ?? []))]
    const open = ids.length === 0 ? null : (await openOf(deps, { orgId: ctx.org!.orgId, userId: personOf(ctx) }, ids)).ids
    return rows.map((row) => targetJson(row, (id) => open === null || open.includes(id.toLowerCase())))
  }
  /** A repository that they may not open is not there. */
  const mustOpen = async (ctx: RequestContext, repositoryId: string | null): Promise<void> => {
    if (repositoryId !== null && !(await mayOpenRepository(deps, { orgId: ctx.org!.orgId, userId: personOf(ctx) }, repositoryId))) throw new ApiError('not_found', 'The repository was not found.')
  }

  return {
    'attackTests.targets.list': {
      authz: READ, rateLimit: READS, audit: null,
      handle: async (ctx) => seenBy(ctx, await inOrg(ctx, 'attackTests.targets', listTargets)),
    },
    'attackTests.targets.add': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId }, body }) {
        const repositoryId = body.repositoryId ?? null
        await mustOpen(ctx, repositoryId)
        const made = await addTarget(env, orgId, { address: body.address, proof: body.proof, repositoryId }, actorOf(ctx))
        return { proof: made.proof, proofAt: made.proofAt, token: made.token }
      },
    },
    'attackTests.targets.get': {
      authz: READ, rateLimit: READS, audit: null,
      handle: async (ctx, { params: { targetId } }) => (await seenBy(ctx, [await mustTarget(ctx, targetId)]))[0]!,
    },
    'attackTests.targets.remove': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId, targetId } }) {
        await removeTargetById(env, orgId, targetId, actorOf(ctx))
        return { ok: true as const }
      },
    },
    'attackTests.targets.verify': {
      authz: MANAGE, rateLimit: NETWORK, audit: OWN_ROWS,
      handle: async (ctx, { params: { orgId, targetId } }) => (await seenBy(ctx, [await verifyTarget(env, orgId, targetId, actorOf(ctx))]))[0]!,
    },
    'attackTests.targets.place': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId, targetId }, body: { repositoryId } }) {
        await mustOpen(ctx, repositoryId)
        return (await seenBy(ctx, [await placeTarget(env, orgId, targetId, repositoryId, actorOf(ctx))]))[0]!
      },
    },
    'attackTests.agreement.get': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { params: { targetId } }) {
        await mustTarget(ctx, targetId)
        const row = await inOrg(ctx, 'attackTests.agreement', (tx) => readAgreement(tx, targetId))
        return row ? agreementJson(row) : null
      },
    },
    'attackTests.agreement.accept': {
      authz: AGREE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params: { orgId, targetId }, body }) {
        requireRecentAuth(ctx, ATTACK_TEST_LIMITS.acceptAuthAgeSeconds)
        await mustTarget(ctx, targetId)
        const saved = await acceptAgreement(env, orgId, targetId, { addresses: body.addresses, window: body.window, ratePerSecond: body.ratePerSecond, accounts: body.accounts, ...(body.secrets !== undefined && { secrets: body.secrets }), contact: body.contact, version: body.version }, actorOf(ctx))
        return agreementJson(saved)
      },
    },
    'attackTests.list': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { query: { cursor, status, targetId, q } }) {
        const before = cursor === undefined ? null : readCursor(cursor)
        return inOrg(ctx, 'attackTests.list', async (tx) => {
          const rows = await listRuns(tx, { q: q ?? null, status: status ?? null, targetId: targetId ?? null, before, limit: ATTACK_TEST_LIMITS.perPage + 1 })
          const shown = rows.slice(0, ATTACK_TEST_LIMITS.perPage)
          return { items: shown.map(runRowJson), nextCursor: rows.length > ATTACK_TEST_LIMITS.perPage ? cursorOf(shown.at(-1)!) : null }
        })
      },
    },
    'attackTests.start': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: async (ctx, { params: { orgId }, body }) => runJson(await startRun(env, orgId, { targetId: body.targetId, checks: body.checks, limitUsd: body.limitUsd }, actorOf(ctx))),
    },
    'attackTests.recheck': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: async (ctx, { params: { orgId }, body }) => runJson(await recheckHoles(env, orgId, { runId: body.runId, holeIds: body.holeIds }, actorOf(ctx))),
    },
    'attackTests.get': {
      authz: READ, rateLimit: READS, audit: null,
      handle: async (ctx, { params: { runId } }) => runJson(await mustRun(ctx, runId)),
    },
    'attackTests.stop': {
      authz: WRITE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle: async (ctx, { params: { orgId, runId } }) => runJson(await stopRun(env, orgId, runId, actorOf(ctx))),
    },
    'attackTests.holes': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { params: { orgId, runId } }) {
        await mustRun(ctx, runId)
        const rows = await inOrg(ctx, 'attackTests.holes', (tx) => holesOf(tx, runId))
        const places = [...new Set(rows.flatMap((row) => row.listedIn ?? []))]
        const open = places.length === 0 ? null : (await openOf(deps, { orgId, userId: personOf(ctx) }, places)).ids
        return { items: rows.map((row) => holeJson(row, row.listedIn !== null && (open === null || open.includes(row.listedIn)))) }
      },
    },
    'attackTests.requests': {
      authz: READ, rateLimit: READS, audit: null,
      async handle(ctx, { params: { runId }, query: { cursor } }) {
        await mustRun(ctx, runId)
        const afterSeq = cursor === undefined ? null : Number(Buffer.from(cursor, 'base64url').toString())
        if (afterSeq !== null && !(Number.isInteger(afterSeq) && afterSeq >= 0 && afterSeq < 2 ** 31)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not one that this list gave' }] })
        return inOrg(ctx, 'attackTests.requests', async (tx) => {
          const rows = await listRequests(tx, runId, { afterSeq, limit: 1_000 + 1 })
          const shown = rows.slice(0, 1_000)
          return { items: shown.map(requestJson), nextCursor: rows.length > 1_000 ? Buffer.from(String(shown.at(-1)!.seq)).toString('base64url') : null }
        })
      },
    },
  }
}
