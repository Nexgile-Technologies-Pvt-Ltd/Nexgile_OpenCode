/**
 * Accepting the legal documents (OPS-14, #475): `requireLegalAcceptance`, the one check that keeps a person who has not
 * accepted the current terms of service, acceptable use policy and privacy notice away from the API.
 *
 * - The binder (http/bind-routes.ts) calls it on every route a signed-in caller reaches (`auth` other than `public`),
 *   after the principal and token-scope checks and before the input is read, except the routes of
 *   `LEGAL_EXEMPT_ROUTES` (what the acceptance screen calls, and sign-out).
 * - The runner gateway's WebSocket upgrade (modules/gateway) calls it before the connection opens, so no RPC goes
 *   through. HND-01's `POST /mcp` is a binder route (auth `oauth`), so it is checked before any tool runs.
 *
 * It applies to a person: a session, an OAuth client acting for its person (HND-06) and a personal API token (PLT-14)
 * act as that person. A service token is an organisation's machine (its creator may leave), and runners, operators and
 * anonymous callers are no person, so they are never refused here. The answer is 403 `legal_not_accepted` with
 * `details.required` (`LegalNotAcceptedDetails`): each document to accept, its current version and its page.
 *
 * What a person must accept is `legalStatus` (packages/platform-client/src/legal.ts) over their rows in
 * `legal_acceptances`. Rows are only ever added and the published versions change only with a deploy, so once a person
 * is up to date they stay so for the life of the process: the gate remembers that (a bounded set, oldest dropped
 * first) and reads the table only for people it has not seen up to date. A refusal is never remembered, so an
 * acceptance on another instance counts at the next request.
 */
import {
  LEGAL_VERSIONS,
  legalDocumentPath,
  legalStatus,
  type AcceptedDocument,
  type AcceptedVersion,
  type LegalRequirement,
  type LegalVersion,
} from '@nexgile/platform-client'
import type { Db } from '@nexgile/db'
import type { Principal } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'

/**
 * Routes a person who has not accepted may still call: what the acceptance screen needs, what the first page after a first
 * sign-in shows beside it (which organisation their own address lets them join), and sign-out.
 */
export const LEGAL_EXEMPT_ROUTES: ReadonlySet<string> = new Set(['legal.required', 'legal.accept', 'me.company.get', 'auth.signOut'])

/** How many up-to-date people a gate remembers before it reads the table again for the oldest. */
export const LEGAL_GATE_CACHE_SIZE = 50_000

/** The person whose acceptance a principal needs, or null when the legal documents do not apply to it (file comment). */
export function legalSubject(principal: Principal): string | null {
  switch (principal.kind) {
    case 'user':
    case 'oauth':
      return principal.userId
    case 'api_token':
      return principal.tokenKind === 'personal' ? principal.userId : null
    default:
      return null
  }
}

/** Each document with its page, as the API answers it (`LegalRequirementSchema`). */
export function withPages(list: ReadonlyArray<{ document: AcceptedDocument; version: string }>): LegalRequirement[] {
  return list.map(({ document, version }) => ({ document, version, url: legalDocumentPath(document) }))
}

/** The versions a person accepted, read in their own transaction (row-level security on `app.user_id`). */
export async function readAcceptances(db: Db, userId: string): Promise<AcceptedVersion[]> {
  return db.withUser(
    userId,
    (tx) => tx.sql<AcceptedVersion>`select document, version from legal_acceptances where user_id = ${userId}`,
    { name: 'legal.read_acceptances' },
  )
}

export interface LegalGate {
  /** The published versions the gate checks against (legal.required and legal.accept answer with the same ones). */
  readonly versions: Record<AcceptedDocument, readonly LegalVersion[]>
  /** What the person must accept before using the API; empty when they are up to date. */
  required(userId: string): Promise<LegalRequirement[]>
  /** Drops what the gate remembers about a person (after an acceptance, or when tests reset the table). */
  forget(userId: string): void
}

export interface LegalGateOptions {
  db: Db
  /** The published versions; LEGAL_VERSIONS (tests pass their own, as a new version would be published). */
  versions?: Record<AcceptedDocument, readonly LegalVersion[]>
  cacheSize?: number
  /** The clock `legalStatus` gets; `required` does not depend on it. */
  now?: () => number
}

export function createLegalGate(options: LegalGateOptions): LegalGate {
  const versions = options.versions ?? LEGAL_VERSIONS
  const max = options.cacheSize ?? LEGAL_GATE_CACHE_SIZE
  const now = options.now ?? Date.now
  /** People seen up to date, oldest first (a Map keeps insertion order). */
  const upToDate = new Map<string, true>()
  return {
    versions,
    async required(userId) {
      if (upToDate.has(userId)) {
        // Seen again: make it the newest
        upToDate.delete(userId)
        upToDate.set(userId, true)
        return []
      }
      const status = legalStatus(await readAcceptances(options.db, userId), new Date(now()), versions)
      if (status.required.length > 0) return withPages(status.required)
      upToDate.set(userId, true)
      while (upToDate.size > max) upToDate.delete(upToDate.keys().next().value as string)
      return []
    },
    forget(userId) {
      upToDate.delete(userId)
    },
  }
}

/** A gate that refuses no one: the default of test/helpers/test-app.ts, whose tests are about other routes. */
export const ALLOW_ALL_LEGAL_GATE: LegalGate = Object.freeze({
  versions: LEGAL_VERSIONS,
  required: async () => [],
  forget: () => {},
})

/**
 * Throws 403 `legal_not_accepted` when the caller is a person (`legalSubject`) who has not accepted the current
 * versions, unless `routeId` is one of `LEGAL_EXEMPT_ROUTES`.
 */
export async function requireLegalAcceptance(gate: LegalGate, principal: Principal, routeId?: string): Promise<void> {
  if (routeId !== undefined && LEGAL_EXEMPT_ROUTES.has(routeId)) return
  const userId = legalSubject(principal)
  if (!userId) return
  const required = await gate.required(userId)
  if (required.length > 0) throw new ApiError('legal_not_accepted', undefined, { details: { required } })
}
