/**
 * Sign in with a code (RFC 8628, CLI-1, docs/cloud/oauth.md): for a program that can open no browser, or whose browser is on another computer.
 *
 * - `POST /api/v1/oauth/device_authorization`: the program gets a code for itself (`ngdc_…`) and one of eight letters for the person. Only
 *   Nexgile's own programs may (`unauthorized_client` for any other): whoever can begin such a sign-in can also send the letters to somebody else
 *   and hope that they allow it.
 * - `/oauth/device`: the person, signed in, types the letters. They stand for an `oauth_requests` row like any other, so the consent page, the
 *   decision, the grant, single sign-on and the audit log are the same as for a sign-in in the browser. The page asks also when the grant covers
 *   everything, because whoever began is not in this browser, and it says from where the program asked.
 * - `POST /api/v1/oauth/token` with `grant_type=urn:ietf:params:oauth:grant-type:device_code`: the program asks every five seconds.
 *
 * The switch is `cloud.terminal_program`. While it is on for nobody, the server names no such sign-in and gives no code; a code is taken only from a
 * person who has an organisation in which it is on.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { DEVICE_USER_CODE_LENGTH, DEVICE_USER_CODE_SIGNS, OAUTH_WEB_PATHS, readAddress, shownDeviceUserCode, TERMINAL_PROGRAM_FLAG, withoutBidiControls, writeAddress, type Address, type OAuthClientKind, type OAuthConsentRequest, type OAuthDeviceAuthorization, type OAuthResourcePath } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import type { Db } from '@nexgile/db'
import type { AppDeps } from '../../http/deps.ts'
import type { McpStore } from '../../mcp/store.ts'
import type { Logger } from '../../observability/logger.ts'
import { findClientIn } from './clients.ts'
import { issuerOf } from './metadata.ts'
import { resolveResources, resolveScopes } from './resources.ts'
import { DEVICE_REDIRECT, holderRefusal, insertRequest, issuePair, ofNewer, orderedResources, orderedScopes, recordClientInfo, type Holder, type IssuedPair } from './store.ts'
import type { FormRead } from './token.ts'
import { isTurnedOn, type ToolScopes, turnedOffWords } from './tool-scopes.ts'
import { CODE_TTL_SECONDS, familyEnd, hashCredential, newCredential, REQUEST_TTL_SECONDS, type TokenLifetimes } from './tokens.ts'

/** How often a program may ask for its answer, and by how much that grows when it asks earlier (RFC 8628 §3.5). */
export const DEVICE_INTERVAL_SECONDS = 5
/** Codes for programs from one address in ten minutes: an office signs in behind one. */
export const DEVICE_CODES_PER_IP = 60
/** Codes that one person types in ten minutes. There are 25,600,000,000 of them. */
export const DEVICE_CODES_TYPED = 20
/** A program that asks a little early is not told to slow down: its clock and ours are not the same. */
const EARLY_MS = 1000

export const isDeviceRequest = (request: { redirectUri: string }): boolean => request.redirectUri === DEVICE_REDIRECT

/** Whether the person has an organisation in which the terminal program is on. */
export async function maySignInWithACode({ flags }: Pick<AppDeps, 'flags'>, store: Pick<McpStore, 'organisations'>, userId: string): Promise<boolean> {
  if (!flags.isOpenForAnybody(TERMINAL_PROGRAM_FLAG)) return false
  return (await store.organisations(userId, SPECS_MCP_LIMITS.organisations)).some(({ id }) => flags.isEnabled(TERMINAL_PROGRAM_FLAG, { orgId: id, userId }))
}

/** What a program calls itself: one line, without signs that make it read as something else. */
export function programOf(userAgent: string | null): string | null {
  return withoutBidiControls(userAgent ?? '').replace(/\p{C}+/gu, ' ').trim().slice(0, 200).trim() || null
}

const newUserCode = (): string => Array.from({ length: DEVICE_USER_CODE_LENGTH }, () => DEVICE_USER_CODE_SIGNS[randomInt(DEVICE_USER_CODE_SIGNS.length)]!).join('')

export interface BeginDeps {
  db: Db
  publicUrl: string
  isOpen: boolean
  turnedOn: ToolScopes
  log: Logger
  now: Date
  askedFrom: Address | null
  userAgent: string | null
}

export type BeginAnswer = { ok: true; body: OAuthDeviceAuthorization } | { ok: false; error: 'invalid_request' | 'invalid_client' | 'unauthorized_client' | 'invalid_scope' | 'invalid_target'; description: string }

/** The first step: two codes, and a request that waits for the person who types one of them. */
export async function beginDevice(deps: BeginDeps, form: Extract<FormRead, { ok: true }>): Promise<BeginAnswer> {
  const refuse = (error: Extract<BeginAnswer, { ok: false }>['error'], description: string): BeginAnswer => {
    deps.log.info('OAuth sign-in with a code refused', { event: 'oauth_device_refused', error, client_id: form.get('client_id')?.slice(0, 200) })
    return { ok: false, error, description }
  }
  if (!deps.isOpen) return refuse('unauthorized_client', 'Signing in with a code is turned off here.')
  const clientId = form.get('client_id')
  if (!clientId || clientId.length > 200) return refuse('invalid_request', 'client_id is required.')
  return deps.db.system(
    'oauth.clients',
    async (tx): Promise<BeginAnswer> => {
      const client = await findClientIn(tx, clientId)
      if (!client || client.disabledAt) return refuse('invalid_client', 'This client is not known here, or it is turned off.')
      if (client.kind !== 'first_party') return refuse('unauthorized_client', "Only Nexgile's own programs may sign in with a code.")
      const resources = resolveResources(deps.publicUrl, form.all('resource'), client.allowedResources)
      if (!resources.ok) return refuse(resources.error, resources.description)
      const wanted = resolveScopes(form.get('scope'), client.kind)
      if (!wanted.ok) return refuse(wanted.error, wanted.description)
      // our own programs ask the company map (USE-2), and none of them reads it or writes into it
      const scopes = wanted.scopes.filter((scope) => isTurnedOn(scope, { ...deps.turnedOn, map: deps.turnedOn.map.filter((one) => one === 'data:read') }))
      if (scopes.length === 0) return refuse('invalid_scope', turnedOffWords(wanted.scopes))

      const deviceCode = newCredential('device')
      // nobody has the verifier of this challenge: the request is answered to whoever holds the device code, and never with a code in an address
      const requestId = await insertRequest(tx, { clientId, redirectUri: DEVICE_REDIRECT, scopes, resources: resources.resources, state: null, codeChallenge: randomBytes(32).toString('base64url'), now: deps.now })
      const expiresAt = new Date(deps.now.getTime() + REQUEST_TTL_SECONDS * 1000)
      for (let i = 0; i < 5; i++) {
        const userCode = newUserCode()
        const made = await tx.named('oauth.device.create')`
          insert into oauth_device_codes (device_hash, request_id, user_code, asked_from, program, created_at, expires_at, interval_seconds)
          values (${hashCredential(deviceCode)}, ${requestId}, ${userCode}, ${deps.askedFrom ? writeAddress(deps.askedFrom) : null}::inet, ${programOf(deps.userAgent)},
            ${deps.now}, ${expiresAt}, ${DEVICE_INTERVAL_SECONDS})
          on conflict (user_code) do nothing
          returning 1`
        if (made.length === 0) continue
        deps.log.info('OAuth sign-in with a code begun', { event: 'oauth_device', client_id: clientId, oauth_request_id: requestId })
        const page = `${issuerOf(deps.publicUrl)}${OAUTH_WEB_PATHS.device}`
        const shown = shownDeviceUserCode(userCode)
        return { ok: true, body: { device_code: deviceCode, user_code: shown, verification_uri: page, verification_uri_complete: `${page}?code=${shown}`, expires_in: REQUEST_TTL_SECONDS, interval: DEVICE_INTERVAL_SECONDS } }
      }
      throw new Error('no user code was free')
    },
    { name: 'oauth.device.begin' },
  )
}

/** The request that a typed code stands for; null when there is none that still waits. */
export async function requestOfUserCode(db: Db, userCode: string, now: Date): Promise<string | null> {
  const [row] = await db.system(
    'oauth.clients',
    (tx) => tx.named('oauth.device.typed')<{ request_id: string }>`
      select d.request_id from oauth_device_codes d join oauth_requests r on r.id = d.request_id
      where d.user_code = ${userCode} and d.expires_at > ${now} and r.decided_at is null`,
    { name: 'oauth.device.typed' },
  )
  return row?.request_id ?? null
}

/** Whether two addresses are the same place: of version 6 the network counts, since each computer changes the rest by itself. Null: one of them is not known, or they can not be compared. */
export function isSamePlace(a: Address | null, b: Address | null): boolean | null {
  if (!a || !b || a.version !== b.version) return null
  return a.version === 4 ? a.value === b.value : a.value >> 64n === b.value >> 64n
}

/** What the consent page says about the program that waits. `you`: the address of the browser. */
export async function deviceOf(db: Db, requestId: string, you: Address | null): Promise<NonNullable<OAuthConsentRequest['device']> | null> {
  const [row] = await db.system(
    'oauth.clients',
    (tx) => tx.named('oauth.device.of_request')<{ user_code: string; asked_from: string | null; program: string | null; created_at: Date }>`
      select user_code, host(asked_from) as asked_from, program, created_at from oauth_device_codes where request_id = ${requestId}`,
    { name: 'oauth.device.of_request' },
  )
  if (!row) return null
  const from = row.asked_from === null ? null : readAddress(row.asked_from)
  return { userCode: shownDeviceUserCode(row.user_code), askedFrom: row.asked_from, isHere: isSamePlace(from, you), askedAt: row.created_at.toISOString(), program: row.program }
}

/** What the program hears instead of tokens (RFC 8628 §3.5). */
export type DeviceError = 'authorization_pending' | 'slow_down' | 'access_denied' | 'expired_token' | 'invalid_grant' | 'invalid_target'

export type DeviceResult =
  | { ok: true; pair: IssuedPair; grantId: string; clientKind: OAuthClientKind; userId: string }
  | { ok: false; error: DeviceError; description: string; reason: string }

const refused = (error: DeviceError, description: string, reason: string = error): DeviceResult => ({ ok: false, error, description, reason })

interface DeviceRow {
  request_id: string
  expires_at: Date
  interval_seconds: number
  asked_at: Date | null
  used_at: Date | null
  family_id: string | null
  client_id: string
  resources: string[]
  allowed_resources: string[]
  decision: 'allow' | 'deny' | null
  decided_at: Date | null
  client_kind: OAuthClientKind
  client_disabled_at: Date | null
  grant_id: string | null
  scopes: string[] | null
  user_id: string | null
  grant_revoked_at: Date | null
  user_inactive: boolean | null
}

/** `grant_type=urn:ietf:params:oauth:grant-type:device_code`. A code used a second time ends what the first use gave, as for any other code. */
export async function exchangeDeviceCode(db: Db, x: { deviceCode: string; clientId: string; resource: OAuthResourcePath | null; now: Date; lifetimes: TokenLifetimes; userAgent: string | null }): Promise<DeviceResult> {
  const hash = hashCredential(x.deviceCode)
  return db.system(
    'oauth.verify',
    async (tx): Promise<DeviceResult> => {
      const [d] = await tx.named('oauth.device.find')<DeviceRow>`
        select d.request_id, d.expires_at, d.interval_seconds, d.asked_at, d.used_at, d.family_id,
          r.client_id, r.resources, r.decision, r.decided_at,
          cl.kind as client_kind, cl.disabled_at as client_disabled_at, cl.allowed_resources,
          k.grant_id, k.scopes, g.user_id, g.revoked_at as grant_revoked_at,
          (u.disabled_at is not null or u.suspended_at is not null or u.deleted_at is not null) as user_inactive
        from oauth_device_codes d
        join oauth_requests r on r.id = d.request_id
        join oauth_clients cl on cl.id = r.client_id
        left join oauth_codes k on k.request_id = r.id
        left join oauth_grants g on g.id = k.grant_id
        left join users u on u.id = g.user_id
        where d.device_hash = ${hash}
        for update of d`
      if (!d) return refused('invalid_grant', 'The device code is not valid.', 'unknown_device_code')
      if (d.client_id !== x.clientId) return refused('invalid_grant', 'The device code was given to another client.', 'client_mismatch')
      if (d.used_at) {
        await tx.named('oauth.family.revoke')`update oauth_tokens set revoked_at = ${x.now} where family_id = ${d.family_id} and revoked_at is null`
        return refused('invalid_grant', 'The device code was already used.', 'code_reused')
      }
      if (d.client_disabled_at) return refused('invalid_grant', 'The client is turned off.', 'client_disabled')
      // allowed in the last seconds counts, also when the program asks just after the end
      const isAllowedLate = d.decision === 'allow' && d.decided_at !== null && x.now.getTime() - d.decided_at.getTime() <= CODE_TTL_SECONDS * 1000
      if (d.expires_at <= x.now && !isAllowedLate) return refused('expired_token', 'The code has expired. Begin the sign-in again.')
      if (d.decision === 'deny') return refused('access_denied', 'The sign-in was refused.')
      if (d.decision === null) {
        const isEarly = d.asked_at !== null && x.now.getTime() - d.asked_at.getTime() < d.interval_seconds * 1000 - EARLY_MS
        const interval = isEarly ? Math.min(d.interval_seconds + DEVICE_INTERVAL_SECONDS, 60) : d.interval_seconds
        await tx.named('oauth.device.asked')`update oauth_device_codes set asked_at = ${x.now}, interval_seconds = ${interval} where device_hash = ${hash}`
        return isEarly ? refused('slow_down', `Ask every ${interval} seconds.`) : refused('authorization_pending', 'Nobody has answered yet.')
      }
      if (!d.grant_id || !d.scopes || !d.user_id) return refused('invalid_grant', 'The grant can no longer be used.', 'grant_gone')
      const held = holderRefusal({ user_id: d.user_id, grant_revoked_at: d.grant_revoked_at, client_kind: d.client_kind, client_disabled_at: d.client_disabled_at, user_inactive: d.user_inactive === true } satisfies Holder)
      if (held) return refused('invalid_grant', 'The grant can no longer be used.', held)
      const usable = orderedResources(d.resources.filter((r) => d.allowed_resources.includes(r)))
      const resource = x.resource ?? (d.resources.find((r) => (usable as string[]).includes(r)) as OAuthResourcePath | undefined)
      if (!resource || !usable.includes(resource)) return refused('invalid_target', 'The sign-in did not ask for this resource.', 'resource_not_requested')
      const familyId = randomUUID()
      await tx.named('oauth.device.use')`update oauth_device_codes set used_at = ${x.now}, family_id = ${familyId} where device_hash = ${hash}`
      const pair = await issuePair(tx, { grantId: d.grant_id, familyId, resource, scopes: orderedScopes(d.scopes), kept: ofNewer(d.scopes), familyEnd: familyEnd(x.now, x.lifetimes), now: x.now, lifetimes: x.lifetimes })
      await recordClientInfo(tx, d.grant_id, x.userAgent)
      return { ok: true, pair, grantId: d.grant_id, clientKind: d.client_kind, userId: d.user_id }
    },
    { name: 'oauth.token.device' },
  )
}
