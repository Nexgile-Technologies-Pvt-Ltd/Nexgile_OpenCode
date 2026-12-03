/**
 * A fake of PLT-14's personal token routes (WEB-15 step 9) for the unit tests: `me.apiTokens.list`, `.create` and
 * `.revoke` with PLT-14's documented shapes and refusals (`reauth_required`, 409 `token_limit` and `name_taken`, 400
 * `validation_failed` on an unknown scope, a refused `Idempotency-Key`). Answers are plain `{ status, body }`, for the
 * recorded `fetch` of `shell/__tests__/fake-fetch.ts`.
 */
import { API_TOKEN_SCOPE_NAMES, PERSONAL_TOKENS_MAX, type ApiToken } from '@nexgile/platform-client'

export interface FakeTokenRequest {
  method: string
  path: string
  headers: Record<string, string>
  body: unknown
}

export interface FakeTokenAnswer {
  status: number
  body?: unknown
}

export interface FakeApiTokensOptions {
  userId: string
  displayName?: string | null
  now?: () => Date
  /** Answer every create with `reauth_required` (no sign-in in the last 15 minutes). */
  reauth?: boolean
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'
const DAY_MS = 86_400_000

function secret(n: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(n))
  return Array.from(bytes, b => ALPHABET[b % ALPHABET.length]).join('')
}

function fakeId(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
}

function error(status: number, code: string, details?: unknown): FakeTokenAnswer {
  return { status, body: { error: { code, message: `${code} (fake)`, requestId: 'req_fake_tokens', ...(details === undefined ? {} : { details }) } } }
}

export function fakeApiTokens(options: FakeApiTokensOptions) {
  const now = options.now ?? (() => new Date())
  const tokens: ApiToken[] = []
  /** The secrets the fake handed out (tests check they are never kept anywhere else). */
  const secrets = new Map<string, string>()
  let next = 0x7a0
  const person = { userId: options.userId, displayName: options.displayName ?? null }

  function handle(request: FakeTokenRequest): FakeTokenAnswer | null {
    const url = new URL(request.path, 'http://fake')
    if (request.method === 'GET' && url.pathname === '/api/v1/me/api-tokens') {
      return { status: 200, body: { items: tokens.filter(t => t.owner?.userId === options.userId), nextCursor: null } }
    }
    const create = /^\/api\/v1\/orgs\/([^/]+)\/me\/api-tokens$/.exec(url.pathname)
    if (request.method === 'POST' && create) {
      if (request.headers['idempotency-key']) return error(400, 'validation_failed', [{ path: 'headers.idempotency-key', message: 'Not accepted here.' }])
      if (options.reauth) return { status: 401, body: { error: { code: 'reauth_required', message: 'reauth (fake)', requestId: 'req_fake_tokens', details: { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2F' } } } }
      const orgId = create[1]!
      const body = request.body as { name?: string; scopes?: string[]; expiresInDays?: number }
      const unknown = (body.scopes ?? []).findIndex(s => !(API_TOKEN_SCOPE_NAMES as readonly string[]).includes(s))
      if (unknown >= 0) return error(400, 'validation_failed', [{ path: `body.scopes.${unknown}`, message: 'Unknown scope.' }])
      const mine = tokens.filter(t => t.orgId === orgId && t.state === 'active' && t.owner?.userId === options.userId)
      const name = (body.name ?? '').trim()
      if (mine.some(t => t.name === name)) return error(409, 'conflict', { reason: 'name_taken' })
      if (mine.length >= PERSONAL_TOKENS_MAX) return error(409, 'conflict', { reason: 'token_limit' })
      const token = `ngp_${secret(49)}`
      const at = now()
      const row: ApiToken = {
        id: fakeId(next++),
        orgId,
        kind: 'personal',
        name,
        displayPrefix: token.slice(0, 8),
        scopes: body.scopes ?? [],
        role: null,
        owner: person,
        createdBy: person,
        creatorIsMember: true,
        createdAt: at.toISOString(),
        expiresAt: new Date(at.getTime() + (body.expiresInDays ?? 90) * DAY_MS).toISOString(),
        lastUsedAt: null,
        state: 'active',
        revokedAt: null,
        revokedReason: null,
      }
      tokens.push(row)
      secrets.set(row.id, token)
      return { status: 201, body: { token, apiToken: row } }
    }
    const revoke = /^\/api\/v1\/orgs\/([^/]+)\/me\/api-tokens\/([^/]+)$/.exec(url.pathname)
    if (request.method === 'DELETE' && revoke) {
      const row = tokens.find(t => t.orgId === revoke[1] && t.id === revoke[2] && t.owner?.userId === options.userId)
      if (!row) return error(404, 'not_found')
      row.state = 'revoked'
      row.revokedAt = now().toISOString()
      row.revokedReason = 'revoked'
      return { status: 204 }
    }
    return null
  }

  return { handle, tokens, secrets }
}
