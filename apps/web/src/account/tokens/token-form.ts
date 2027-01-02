/**
 * The API token dialogs' rules (WEB-15 step 9), apart from React so they can be tested alone; WEB-18's service
 * tokens use them too.
 *
 * - Name: 1 to 80 characters (trimmed); unique among the person's active tokens there, which only the server knows
 *   (409 `name_taken`).
 * - Expiry: 7, 30, 90 (the default), 180 or 366 days, or a date from tomorrow up to 366 days ahead, sent as
 *   `expiresInDays`. A scope that a token has for a day at most (`mostDays`, CLI-10) leaves the days up to that, and no date.
 * - Scopes: PLT-14's `API_TOKEN_SCOPES`, grouped by area; a scope above the person's role is shown disabled, since
 *   the token would act with the intersection of both. An auditor has the audit log's with any role. At least one.
 * - Each refusal has its words (`tokenProblem`), and the dialog keeps what was typed.
 */
import type { z } from 'zod'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { API_TOKEN_EXPIRY_DAYS, API_TOKEN_SCOPES, ASK_NUMBERS_SCOPE, type ApiTokenNumberChoice, mostTokenDays, PERSONAL_TOKENS_MAX, scopeFits, type ApiToken, type ApiTokenScope, type ApiTokenScopeInfo, type CreatedApiToken, type MemberStanding, type OrgRole, type PlatformClient } from '@nexgile/platform-client'
import { codeOf, detailsOf, invalidFields, lastWords, reasonOf, retryAfterOf, statusOf } from '../../shell/errors'

/** The days to choose from: fewer with a scope that a token has only for a while. */
export const expiryDayChoices = (scopes: readonly ApiTokenScope[]): readonly number[] => {
  const most = mostTokenDays(scopes)
  const fits = EXPIRY_DAY_CHOICES.filter(days => days <= most)
  return most === API_TOKEN_EXPIRY_DAYS.max ? fits : [...fits, most]
}

/** What the form holds after the scopes changed: an expiry that is too late for them comes nearer, and goes back to the usual one once nothing asks for that. */
export function withScopes(values: TokenFormValues, scopes: ApiTokenScope[], now: Date): TokenFormValues {
  const [was, most] = [mostTokenDays(values.scopes), mostTokenDays(scopes)]
  if (was === most) return { ...values, scopes }
  if (most > was) return { ...values, scopes, expiry: { kind: 'days', days: DEFAULT_EXPIRY_DAYS } }
  const days = expiresInDays(values.expiry, now)
  return { ...values, scopes, expiry: days !== null && days <= most && values.expiry.kind === 'days' ? values.expiry : { kind: 'days', days: most } }
}

export const TOKEN_NAME_MAX = 80
export const EXPIRY_DAY_CHOICES = [7, 30, 90, 180, 366] as const
export const DEFAULT_EXPIRY_DAYS = API_TOKEN_EXPIRY_DAYS.default
/** Tokens that expire within this many days carry "Expires soon". */
export const EXPIRES_SOON_DAYS = 7

const DAY_MS = 86_400_000

/** A `201` answer: the token (shown once) and its row. */
export type CreatedToken = z.infer<typeof CreatedApiToken>

export type ExpiryChoice = { kind: 'days'; days: number } | { kind: 'date'; date: string }

export interface TokenFormValues {
  name: string
  scopes: ApiTokenScope[]
  expiry: ExpiryChoice
  /** The numbers of the company map that it may ask (USE-9), as far as some were chosen. */
  numbers?: ReadonlyArray<Required<ApiTokenNumberChoice>>
}

export function initialTokenForm(): TokenFormValues {
  return { name: '', scopes: [], expiry: { kind: 'days', days: DEFAULT_EXPIRY_DAYS } }
}

/** Whether something that a page kept is such a form. A tab that is open since an older version may have kept another one. */
export function isTokenForm(kept: unknown): kept is TokenFormValues {
  const { name, scopes, expiry, numbers } = (kept ?? {}) as Record<keyof TokenFormValues, unknown>
  if (typeof name !== 'string' || !Array.isArray(scopes) || !scopes.every(scope => typeof scope === 'string')) return false
  if (numbers !== undefined && !(Array.isArray(numbers) && numbers.every((one: Partial<ApiTokenNumberChoice> | null) => typeof one?.id === 'string' && Array.isArray(one.by) && one.by.every(by => typeof by === 'string')))) return false
  const { kind, days, date } = (expiry ?? {}) as Record<string, unknown>
  return (kind === 'days' && typeof days === 'number') || (kind === 'date' && typeof date === 'string')
}

/** Whether the scope would open anything that it is for: by the role, an extra right or an own role of the organisation. */
export const scopeAllowed = (info: Pick<ApiTokenScopeInfo, 'opens'>, who: MemberStanding): boolean => scopeFits(info, who)

/**
 * SGN-10: what a token of a guest with a role on a project can reach (platform-api's `GUEST_PROJECT_ROUTES`): the project's
 * specs, work items, tests and knowledge files. Any other scope would open nothing for them, so it is not offered.
 */
const GUEST_TOKEN_SCOPES: ReadonlySet<ApiTokenScope> = new Set<ApiTokenScope>(['specs:read', 'specs:write', 'knowledge:read'])

/** The scopes of a service token: without those that only make sense for somebody (Studio's, OPN-1). */
export const SERVICE_TOKEN_SCOPES: readonly ApiTokenScopeInfo[] = API_TOKEN_SCOPES.filter(info => !info.personalOnly)

/** The rights for threads (DOR-2). */
const THREAD_SCOPES: ReadonlySet<string> = new Set<ApiTokenScope>(['threads:read', 'threads:write'])
export const isForThreads = (token: Pick<ApiToken, 'scopes'>): boolean => token.scopes.some(scope => THREAD_SCOPES.has(scope))

/** The rights for the company map (CMP-1, USE-9). */
const MAP_SCOPES: ReadonlySet<string> = new Set<ApiTokenScope>(['company_map:read', 'company_map:write', ASK_NUMBERS_SCOPE])

/**
 * The scopes to choose from: Studio's while it takes tokens (`studio.gaps.opn`), those of own machines while the organisation has these
 * (`cloud.own_machines`), those of threads while they can be started from outside the app (`cloud.start_outside`), those of the company map while it is on (`cloud.company_map`), and those of the settings while a
 * program may keep them (`cloud.settings_api`, CLI-10). While the company map is off, the right to ask databases does not speak of it either.
 */
export const offeredScopes = (scopes: readonly ApiTokenScopeInfo[], on: { studio: boolean; machines: boolean; threads: boolean; settings: boolean; map: boolean }): readonly ApiTokenScopeInfo[] =>
  scopes.filter(({ area, scope }) => (area !== 'studio' || on.studio) && (area !== 'machines' || on.machines) && (area !== 'settings' || on.settings) && (!THREAD_SCOPES.has(scope) || on.threads) && (!MAP_SCOPES.has(scope) || on.map))
    .map((info) => (info.scope === 'data:read' && !on.map ? { ...info, descriptionKey: 'web.apiTokens.scopes.dataAskAlone' } : info))

/** Where the person can have API tokens: an organisation they belong to, or one whose guest they are with a role on a project. */
export interface TokenPlace {
  orgId: string
  name: string
  personal?: boolean
  role: OrgRole
  auditor?: boolean
  rights?: readonly string[]
  scopes: readonly ApiTokenScopeInfo[]
}

/** Their organisations, then those that have them as a guest of a project; a guest of single documents only has no tokens. */
export function tokenPlaces(
  memberships: ReadonlyArray<{ orgId: string; name: string; personal?: boolean; role: OrgRole; auditor?: boolean; rights?: readonly string[] }>,
  guestOrgs: ReadonlyArray<{ orgId: string; name: string; projects?: readonly unknown[] }>,
): TokenPlace[] {
  const guestScopes = API_TOKEN_SCOPES.filter(info => GUEST_TOKEN_SCOPES.has(info.scope))
  return [
    ...memberships.map(m => ({ orgId: m.orgId, name: m.name, personal: m.personal, role: m.role, ...(m.auditor && { auditor: true }), ...(m.rights && { rights: m.rights }), scopes: API_TOKEN_SCOPES })),
    ...guestOrgs
      .filter(g => (g.projects?.length ?? 0) > 0 && !memberships.some(m => m.orgId === g.orgId))
      // no organisation role: the lowest, which every scope of a guest is for
      .map(g => ({ orgId: g.orgId, name: g.name, role: 'viewer' as const, scopes: guestScopes })),
  ]
}

/**
 * The place that is chosen: the one the address names (`?org=`), else the session's own, else the first. The address holds
 * it because the choice has to outlive a sign-in again, which PLT-14 asks for before it makes a token: the new session
 * knows no organisation, and the token would be made in the first one.
 */
export function chosenPlace<P extends { orgId: string }>(places: readonly P[], search: string, currentOrgId: string | null | undefined): P | null {
  const named = new URLSearchParams(search).get('org')
  return places.find(p => p.orgId === named) ?? places.find(p => p.orgId === currentOrgId) ?? places[0] ?? null
}

/** The address of the tab with that place in it; without one while there is nothing to choose. */
export function addressWithPlace(address: { pathname: string; search: string; hash: string }, orgId: string | null): string {
  const query = new URLSearchParams(address.search)
  if (orgId === null) query.delete('org')
  else query.set('org', orgId)
  return `${address.pathname}${query.size > 0 ? `?${query}` : ''}${address.hash}`
}

/** The scopes by area, in PLT-14's order, without those whose token is made on a page of its own (the company's directory). */
export function scopeGroups(scopes: readonly ApiTokenScopeInfo[] = API_TOKEN_SCOPES): Array<{ area: ApiTokenScopeInfo['area']; scopes: ApiTokenScopeInfo[] }> {
  const groups: Array<{ area: ApiTokenScopeInfo['area']; scopes: ApiTokenScopeInfo[] }> = []
  for (const info of scopes) {
    if (info.madeElsewhere) continue
    const group = groups.find(g => g.area === info.area)
    if (group) group.scopes.push(info)
    else groups.push({ area: info.area, scopes: [info] })
  }
  return groups
}

function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function dayStart(day: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return null
  const at = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return localDay(at) === day ? at.getTime() : null
}

/** The first and last day a date expiry may name (`min` and `max` of the date field). */
export function expiryDateBounds(now: Date): { min: string; max: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return { min: localDay(new Date(today.getTime() + 1.5 * DAY_MS)), max: localDay(new Date(today.getTime() + (API_TOKEN_EXPIRY_DAYS.max + 0.5) * DAY_MS)) }
}

/** The `expiresInDays` of a choice, or null for a date that is not one, in the past or too far ahead. */
export function expiresInDays(choice: ExpiryChoice, now: Date): number | null {
  if (choice.kind === 'days') return Number.isInteger(choice.days) && choice.days >= API_TOKEN_EXPIRY_DAYS.min && choice.days <= API_TOKEN_EXPIRY_DAYS.max ? choice.days : null
  const at = dayStart(choice.date)
  if (at === null) return null
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const days = Math.round((at - today) / DAY_MS)
  return days >= API_TOKEN_EXPIRY_DAYS.min && days <= API_TOKEN_EXPIRY_DAYS.max ? days : null
}

export interface TokenFormProblems {
  name?: string
  scopes?: string
  expiry?: string
  numbers?: string
}

/** What the dialog says before sending anything (en.json keys). */
export function tokenFormProblems(values: TokenFormValues, who: MemberStanding, now: Date): TokenFormProblems {
  const problems: TokenFormProblems = {}
  const name = values.name.trim()
  if (!name) problems.name = 'web.apiTokens.create.nameRequired'
  // Counted in code points, as the server's zod `.max(80)` counts them (zod 4.6), so an emoji is one, not two
  else if ([...name].length > TOKEN_NAME_MAX) problems.name = 'web.apiTokens.create.nameTooLong'
  const allowed = values.scopes.filter(scope => {
    const info = API_TOKEN_SCOPES.find(s => s.scope === scope)
    return info && scopeAllowed(info, who)
  })
  if (allowed.length === 0) problems.scopes = 'web.apiTokens.create.scopesRequired'
  if (allowed.includes(ASK_NUMBERS_SCOPE) && !values.numbers?.length) problems.numbers = 'web.apiTokens.numbers.required'
  const days = expiresInDays(values.expiry, now)
  if (days === null) problems.expiry = 'web.apiTokens.create.expiryInvalid'
  else if (days > mostTokenDays(allowed)) problems.expiry = 'web.apiTokens.create.expiryTooLong'
  return problems
}

/** The body of `me.apiTokens.create` (and WEB-18's service token create, with its role). */
export function createTokenBody(values: TokenFormValues, who: MemberStanding, now: Date): { name: string; scopes: ApiTokenScope[]; expiresInDays: number; numbers?: ApiTokenNumberChoice[] } | null {
  if (Object.keys(tokenFormProblems(values, who, now)).length > 0) return null
  const scopes = API_TOKEN_SCOPES.filter(info => values.scopes.includes(info.scope) && scopeAllowed(info, who)).map(info => info.scope)
  return { name: values.name.trim(), scopes, expiresInDays: expiresInDays(values.expiry, now)!, ...(scopes.includes(ASK_NUMBERS_SCOPE) && { numbers: [...values.numbers!] }) }
}

export interface TokenProblem {
  key: string
  values?: Record<string, string | number>
  /** The field it is about: the dialog shows it under that field (`role`: WEB-18's Role select, shown by the page). */
  field?: 'name' | 'scopes' | 'expiry' | 'role' | 'numbers'
  /** The session sends the person to sign in again (`reauth_required`). */
  reauth?: boolean
  /** A plan limit (WEB-18's service tokens): the words get a link to the usage page. */
  usageLink?: boolean
}

/** The words for a refused create or revoke (PLT-14 step 7). */
export function tokenProblem(error: unknown): TokenProblem {
  const code = codeOf(error)
  const status = statusOf(error)
  if (code === 'reauth_required') return { key: 'web.apiTokens.error.reauth', reauth: true }
  if (code === 'conflict' || status === 409) {
    const reason = reasonOf(error)
    if (reason === 'token_limit') return { key: 'web.apiTokens.error.tokenLimit', values: { max: PERSONAL_TOKENS_MAX } }
    if (reason === 'name_taken') return { key: 'web.apiTokens.error.nameTaken', field: 'name' }
    if (reason === 'sso_enforced') return { key: 'web.apiTokens.error.ssoEnforced' }
  }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    if (fields.some(field => field.startsWith('numbers'))) return { key: 'web.apiTokens.numbers.changed', field: 'numbers' }
    if (fields.includes('scopes')) return { key: 'web.apiTokens.error.scopeUnknown', field: 'scopes' }
    if (fields.includes('name')) return { key: 'web.apiTokens.create.nameTooLong', field: 'name' }
    if (fields.includes('expiresInDays')) return { key: 'web.apiTokens.create.expiryInvalid', field: 'expiry' }
  }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  if (code === 'feature_disabled' && detailsOf(error).flag === 'cloud.company_map') return { key: 'web.apiTokens.error.mapOff', field: 'scopes' }
  if (code === 'feature_disabled') return { key: 'web.apiTokens.error.studioOff', field: 'scopes' }
  if (status === 403 || code === 'forbidden') return { key: 'web.apiTokens.error.notAllowed' }
  if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
  return lastWords(error)
}

/**
 * The name is taken, by the token that the press before made: nobody answered it (`lost`: the name of then), so its value was never seen, and the name is
 * not free before it is revoked.
 */
export const unseenToken = (problem: TokenProblem, name: string, lost: string | null): TokenProblem =>
  (problem.key === 'web.apiTokens.error.nameTaken' && lost === name ? { ...problem, key: 'web.apiTokens.error.nameUnseen' } : problem)

/** The tokens of one organisation the tab lists: not revoked, the soonest to expire first. */
export function tokensOf(items: readonly ApiToken[], orgId: string): ApiToken[] {
  return items.filter(token => token.orgId === orgId && token.state !== 'revoked').sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt) || a.name.localeCompare(b.name, shownLocale()))
}

/** An active token that expires within 7 days. */
export function expiresSoon(token: Pick<ApiToken, 'state' | 'expiresAt'>, now: Date): boolean {
  if (token.state !== 'active') return false
  const left = Date.parse(token.expiresAt) - now.getTime()
  return left >= 0 && left <= EXPIRES_SOON_DAYS * DAY_MS
}

/** Pages of `me.apiTokens.list` read at most (100 tokens each). */
export const TOKEN_LIST_PAGES_MAX = 20

/** Every token of the person, in every organisation (`me.apiTokens.list`, page after page). */
export async function loadMyTokens(client: Pick<PlatformClient, 'call'>): Promise<ApiToken[]> {
  const items: ApiToken[] = []
  let cursor: string | undefined
  for (let page = 0; page < TOKEN_LIST_PAGES_MAX; page++) {
    const answer = await client.call('me.apiTokens.list', { query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    items.push(...answer.items)
    if (!answer.nextCursor) break
    cursor = answer.nextCursor
  }
  return items
}

/** "Revoke" (`DELETE /api/v1/orgs/:orgId/me/api-tokens/:tokenId`). */
export async function revokeMyToken(client: Pick<PlatformClient, 'call'>, token: Pick<ApiToken, 'orgId' | 'id'>): Promise<void> {
  await client.call('me.apiTokens.revoke', { params: { orgId: token.orgId, tokenId: token.id } })
}
