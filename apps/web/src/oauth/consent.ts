/**
 * The pure parts of HND-06's consent and error pages (`/oauth/consent?request=<id>`, `/oauth/error?code=<code>`) and of `/oauth/device` (CLI-1):
 * reading the address, the message key of each case, and the problems of the two consent calls.
 */
import { isCoworkOAuthScope, isMapOAuthScope, OAUTH_ERROR_PAGE_CODES, OAUTH_SCOPES, type OAuthErrorPageCode, type OAuthScope } from '@nexgile/platform-client'
import { codeOf, retryAfterOf, statusOf, unexpected, type Unexpected } from '../shell/errors'

/** What each scope lets the app do, in plain words. */
export const OAUTH_SCOPE_KEYS: Readonly<Record<OAuthScope, string>> = {
  'specs:read': 'web.oauth.scope.specsRead',
  'specs:write': 'web.oauth.scope.specsWrite',
  'workspaces:connect': 'web.oauth.scope.workspacesConnect',
  'skills:read': 'web.oauth.scope.skillsRead',
  'skills:write': 'web.oauth.scope.skillsWrite',
  'cowork:read': 'web.oauth.scope.coworkRead',
  'cowork:write': 'web.oauth.scope.coworkWrite',
  'cowork:approve': 'web.oauth.scope.coworkApprove',
  'company_map:read': 'web.oauth.scope.companyMapRead',
  'company_map:write': 'web.oauth.scope.companyMapWrite',
  'data:read': 'web.oauth.scope.dataRead',
}

/** The error page's message for each `code`. */
export const OAUTH_ERROR_PAGE_KEYS: Readonly<Record<OAuthErrorPageCode, string>> = {
  invalid_request: 'web.oauth.error.invalidRequest',
  unknown_client: 'web.oauth.error.unknownClient',
  client_disabled: 'web.oauth.error.clientDisabled',
  client_document: 'web.oauth.error.clientDocument',
  registration_disabled: 'web.oauth.error.registrationDisabled',
  invalid_redirect_uri: 'web.oauth.error.invalidRedirectUri',
  request_expired: 'web.oauth.error.requestExpired',
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The `request` id of the consent page's address, or null. */
export function consentRequestId(search: string): string | null {
  const id = new URLSearchParams(search).get('request')
  return id && UUID.test(id) ? id.toLowerCase() : null
}

/** The `code` of the error page's address (`invalid_request` for anything unknown). */
export function errorPageCode(search: string): OAuthErrorPageCode {
  const code = new URLSearchParams(search).get('code')
  return (OAUTH_ERROR_PAGE_CODES as readonly string[]).includes(code ?? '') ? (code as OAuthErrorPageCode) : 'invalid_request'
}

const READS: ReadonlySet<OAuthScope> = new Set(['specs:read', 'cowork:read', 'company_map:read', 'data:read'])
const CHANGES: ReadonlySet<OAuthScope> = new Set(['specs:write', 'cowork:write', 'company_map:write'])
/**
 * The scopes of **Allow read only**: offered when the app asks to change something (`specs:write`, `cowork:write`, `company_map:write`) and to read, so a
 * person can try it without letting it change anything; null otherwise.
 */
export function readOnlyScopes(requested: readonly OAuthScope[]): OAuthScope[] | null {
  const reads = requested.filter((scope) => READS.has(scope))
  return reads.length > 0 && requested.some((scope) => CHANGES.has(scope)) ? reads : null
}

/**
 * USE-8: of the company map and the company's sources a person allows each right by itself. Without the map the other two are of no use: a question is asked with the names that it has,
 * and a proposal changes what stands there.
 */
export function chosenWithout(left: ReadonlySet<OAuthScope>, requested: readonly OAuthScope[]): OAuthScope[] {
  const noMap = left.has('company_map:read')
  return requested.filter((scope) => !left.has(scope) && !(noMap && isMapOAuthScope(scope)))
}

export type ScopeArea = 'map' | 'cowork' | 'specs'
export interface ScopeGroup<S> {
  area: ScopeArea
  scopes: S[]
}
const areaOf = (scope: OAuthScope): ScopeArea => (isMapOAuthScope(scope) ? 'map' : isCoworkOAuthScope(scope) ? 'cowork' : 'specs')
/** DOR-3, USE-8: what a tool asks for in the company map and with threads of Cowork, those first. */
export function scopeGroups<S extends { scope: OAuthScope }>(scopes: readonly S[]): ScopeGroup<S>[] {
  return (['map', 'cowork', 'specs'] as const).map((area) => ({ area, scopes: scopes.filter(({ scope }) => areaOf(scope) === area) })).filter((group) => group.scopes.length > 0)
}

/** The requested scopes in the order the page lists them. */
export function orderedScopes(scopes: readonly { scope: OAuthScope; granted: boolean }[]) {
  return OAUTH_SCOPES.flatMap((s) => scopes.filter((x) => x.scope === s))
}

export type ConsentProblem =
  | { kind: 'gone' }
  | { kind: 'notRequested' }
  | { kind: 'rateLimited'; seconds: number }
  | Unexpected

/** A refusal of `oauth.requests.get` or `oauth.requests.decide` (a 401 is the session's: it signs the tab in again). */
export function consentProblem(error: unknown): ConsentProblem {
  const code = codeOf(error)
  if (code === 'not_found' || code === 'validation_failed') return { kind: 'gone' }
  if (code === 'scope_not_requested') return { kind: 'notRequested' }
  if (statusOf(error) === 429) return { kind: 'rateLimited', seconds: retryAfterOf(error) }
  return unexpected(error)
}

/** Nothing can be tried again with this request: the person begins in the app once more. */
export const isOverWith = ({ kind }: ConsentProblem): boolean => kind === 'gone' || kind === 'notRequested'

/** What can be wrong with a code that somebody typed (CLI-1). */
export type DeviceProblem = Extract<ConsentProblem, { kind: 'rateLimited' | 'unexpected' }> | { kind: 'noCode' | 'unknown' | 'off' }

export function deviceProblem(error: unknown): DeviceProblem {
  if (codeOf(error) === 'feature_disabled') return { kind: 'off' }
  const problem = consentProblem(error)
  return problem.kind === 'rateLimited' || problem.kind === 'unexpected' ? problem : { kind: 'unknown' }
}

/** What a problem says: one of `keys`, or that nobody answered (then there is no reference for support). */
export function problemWords(keys: Readonly<Partial<Record<string, string>>>, problem: ConsentProblem | DeviceProblem): { key: string; values?: Record<string, string | number> } {
  if (problem.kind === 'unexpected' && !problem.words.values) return problem.words
  return { key: keys[problem.kind]!, values: 'seconds' in problem ? { seconds: problem.seconds } : 'words' in problem ? problem.words.values : undefined }
}

export const DEVICE_PROBLEM_KEYS: Readonly<Record<DeviceProblem['kind'], string>> = {
  noCode: 'web.oauth.device.noCode',
  unknown: 'web.oauth.device.unknown',
  off: 'web.oauth.device.off',
  rateLimited: 'web.oauth.consent.rateLimited',
  unexpected: 'web.oauth.consent.unexpected',
}

export const CONSENT_PROBLEM_KEYS: Readonly<Record<ConsentProblem['kind'], string>> = {
  gone: 'web.oauth.consent.gone',
  notRequested: 'web.oauth.errors.scopeNotRequested',
  rateLimited: 'web.oauth.consent.rateLimited',
  unexpected: 'web.oauth.consent.unexpected',
}
