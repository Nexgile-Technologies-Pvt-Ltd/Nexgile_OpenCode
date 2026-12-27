/**
 * The two routes of the acceptance screen (OPS-14, #475; packages/platform-client/src/schemas/legal.ts):
 *
 *   legal.required  GET  /api/v1/legal/required   what the person must accept, the changes to show, the CSRF token
 *   legal.accept    POST /api/v1/legal/accept     accepts `[{ document, version }]`
 *
 * Both are in `LEGAL_EXEMPT_ROUTES`, so a person who has not accepted reaches them. `legal.accept` refuses a version
 * that is not the current one with 409 `legal_version_outdated` (`details.current`), stores one row per person,
 * document and version (accepting it again adds nothing and keeps the first time), writes `legal.accepted` for each
 * new row in the same transaction, and answers what is still to accept. The versions are the gate's
 * (`deps.legal.versions`: LEGAL_VERSIONS in the process).
 */
import { currentLegalVersion, legalStatus, type AcceptedDocument, type ROUTES } from '@nexgile/platform-client'
import type { Db } from '@nexgile/db'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { sessionOf } from '../modules/identity/sessions.ts'
import { cut } from '../modules/identity/store.ts'
import { readGuestOrgs } from '../specs/guests/documents.ts'
import { csrfTokenFor } from '../modules/identity/tokens.ts'
import { readAcceptances, withPages } from './acceptance.ts'

type Routes = typeof ROUTES

const AUDIT_ITSELF = 'legal.accept writes one legal.accepted row per document it stores, in the same transaction'

interface StoredRow {
  document: AcceptedDocument
  version: string
  accepted_at: Date
}

/** Who somebody is that belongs nowhere yet; null for a member and for a guest, who has a page to go to. */
async function newcomerOf(db: Db, userId: string): Promise<{ email: string | null; displayName: string | null } | null> {
  const [person] = await db.withUser(
    userId,
    (tx) => tx.named('legal.newcomer')<{ primary_email: string | null; display_name: string | null }>`
      select primary_email::text as primary_email, display_name from users u
      where u.id = ${userId} and u.deleted_at is null and not exists (select 1 from memberships m where m.user_id = u.id)`,
    { name: 'legal.newcomer' },
  )
  if (!person || (await readGuestOrgs(db, userId)).items.length > 0) return null
  return { email: person.primary_email, displayName: person.display_name }
}

export function legalHandlers(deps: AppDeps): {
  'legal.required': HandlerDef<Routes['legal.required']>
  'legal.accept': HandlerDef<Routes['legal.accept']>
} {
  const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'
  /** The person's own session, or 401 (the binder already refused callers that are not a signed-in person). */
  const session = (ctx: RequestContext) => {
    const s = sessionOf(ctx.principal)
    if (!s) throw new ApiError('unauthenticated')
    return s
  }
  const status = async (userId: string) => legalStatus(await readAcceptances(deps.db, userId), new Date(deps.now()), deps.legal.versions)

  return {
    'legal.required': {
      authz: signedIn,
      rateLimit: { key: 'user', limit: 120, windowSeconds: 60 },
      audit: null,
      async handle(ctx) {
        const s = session(ctx)
        const accepted = await readAcceptances(deps.db, s.userId)
        const { required, updated } = legalStatus(accepted, new Date(deps.now()), deps.legal.versions)
        const newcomer = required.length > 0 && accepted.length === 0 ? await newcomerOf(deps.db, s.userId) : null
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { required: withPages(required), updated: withPages(updated), csrfToken: csrfTokenFor(s.token), ...(newcomer ? { newcomer } : {}) }
      },
    },

    'legal.accept': {
      authz: signedIn,
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: AUDIT_ITSELF },
      async handle(ctx, { body }) {
        const s = session(ctx)
        const outdated = body.filter((item) => item.version !== currentLegalVersion(item.document, deps.legal.versions).version)
        if (outdated.length > 0) {
          const current = outdated.map((item) => ({ document: item.document, version: currentLegalVersion(item.document, deps.legal.versions).version }))
          throw new ApiError('legal_version_outdated', undefined, { details: { current: withPages(current) } })
        }
        const now = new Date(deps.now())
        const userAgent = cut(ctx.headers.get('user-agent'), 512)
        const accepted = await deps.db.withUser(
          s.userId,
          async (tx) => {
            const out: StoredRow[] = []
            for (const item of body) {
              const [added] = await tx.sql<StoredRow>`
                insert into legal_acceptances (user_id, document, version, accepted_at) values (${s.userId}, ${item.document}, ${item.version}, ${now})
                on conflict (user_id, document, version) do nothing
                returning document, version, accepted_at`
              if (added) {
                await deps.auditSink.record(
                  {
                    action: 'legal.accepted',
                    orgId: null,
                    actor: { type: 'user', id: s.userId },
                    target: { type: 'user', id: s.userId },
                    outcome: 'success',
                    details: { document: item.document, version: item.version },
                    ip: ctx.clientIp,
                    userAgent,
                    requestId: ctx.requestId,
                  },
                  tx,
                )
                out.push(added)
                continue
              }
              const [kept] = await tx.sql<StoredRow>`
                select document, version, accepted_at from legal_acceptances where user_id = ${s.userId} and document = ${item.document} and version = ${item.version}`
              if (kept) out.push(kept)
            }
            return out
          },
          { name: 'legal.accept' },
        )
        deps.legal.forget(s.userId)
        const { required } = await status(s.userId)
        return {
          accepted: accepted.map((row) => ({ document: row.document, version: row.version, acceptedAt: new Date(row.accepted_at).toISOString() })),
          required: withPages(required),
        }
      },
    },
  }
}
