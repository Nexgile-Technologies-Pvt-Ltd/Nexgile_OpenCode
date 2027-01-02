/**
 * The rules of the single sign-on settings page (PLT-18 step 9), kept apart from the page so they are tested without a
 * browser: which buttons a provider shows in each state, whether enforcement can be turned on, the result of a test
 * that came back to the page (`?test=succeeded` or `?test=failed&reason=<code>`), and the words for the refusals of
 * PLT-18's routes (by `code` and `details.reason`, never the English message).
 */
import { SIGN_IN_ERRORS, type SsoDomain, type SsoGroupRole, type SsoProvider } from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import { mergeLists } from '../keep-edits'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

export type ProviderAction = 'test' | 'metadata' | 'secret' | 'activate' | 'disable' | 'remove'

/**
 * The buttons of a provider: a draft is tested; a tested one is activated when no other is active; the active one can
 * be tested again and disabled; a disabled one can only be removed (add it again to use it). A SAML provider takes new
 * metadata until it is disabled: its signing certificates expire. So does the client secret of an OpenID Connect provider.
 */
export function providerActions(provider: Pick<SsoProvider, 'kind' | 'state'>, otherActive: boolean): ProviderAction[] {
  const metadata: ProviderAction[] = [provider.kind === 'saml' ? 'metadata' : 'secret']
  switch (provider.state) {
    case 'draft':
      return ['test', ...metadata, 'remove']
    case 'tested':
      return ['test', ...(otherActive ? [] : ['activate' as const]), ...metadata, 'remove']
    case 'active':
      return ['test', ...metadata, 'disable', 'remove']
    case 'disabled':
      return ['remove']
  }
}

/** The active provider, if any (the server keeps at most one). */
export function activeProviderOf(providers: readonly SsoProvider[]): SsoProvider | null {
  return providers.find(p => p.state === 'active') ?? null
}

/** Why enforcement cannot be turned on yet (the server answers the same as 409 `conflict`), or null. */
export function enforcementBlocker(providers: readonly SsoProvider[], domains: readonly Pick<SsoDomain, 'state'>[]): 'no_active_provider' | 'no_verified_domain' | null {
  if (!activeProviderOf(providers)) return 'no_active_provider'
  if (!domains.some(d => d.state === 'verified')) return 'no_verified_domain'
  return null
}

/**
 * What enforcement does right now. A provider keeps `enforced` when the last verified domain is removed or lapses, but
 * only the people at verified domains have to use it: `on_for_nobody` says so, instead of a promise that nothing keeps.
 */
export function enforcementState(provider: Pick<SsoProvider, 'enforced'>, domains: readonly Pick<SsoDomain, 'state'>[]): 'on' | 'on_for_nobody' | 'off' {
  if (!provider.enforced) return 'off'
  return domains.some(d => d.state === 'verified') ? 'on' : 'on_for_nobody'
}

/** What the page says for each. */
export const ENFORCEMENT_STATE_KEYS = {
  on: 'web.sso.enforcement.on',
  on_for_nobody: 'web.sso.enforcement.onForNobody',
  off: 'web.sso.enforcement.off',
} as const

export type TestOutcome = { outcome: 'succeeded' } | { outcome: 'failed'; reason: string }

/** The test that brought the owner back to the page (`?test=…`), or null. An unknown reason reads as `unknown`. */
export function testOutcomeFromQuery(search: string): TestOutcome | null {
  const params = new URLSearchParams(search)
  const test = params.get('test')
  if (test === 'succeeded') return { outcome: 'succeeded' }
  if (test !== 'failed') return null
  const reason = params.get('reason') ?? ''
  return { outcome: 'failed', reason: TEST_FAILURE_REASONS.has(reason) ? reason : 'unknown' }
}

/** The address without the test's result (other parameters and the fragment stay), or null if it has none. */
export function withoutTestReturn(href: string): string | null {
  const url = new URL(href)
  if (!url.searchParams.has('test')) return null
  for (const name of ['test', 'reason']) url.searchParams.delete(name)
  return `${url.pathname}${url.search}${url.hash}`
}

/** The reasons a test can fail with: the sign-in error codes, the SAML checks and a configuration changed meanwhile. */
export const TEST_FAILURE_REASONS: ReadonlySet<string> = new Set<string>([
  ...SIGN_IN_ERRORS,
  'signature_invalid',
  'audience_mismatch',
  'expired',
  'replayed',
  'not_in_response_to',
  'config_changed',
])

/** The words of a failed test's reason. */
export function testFailureKey(reason: string): string {
  return TEST_FAILURE_REASONS.has(reason) ? `web.sso.testFailed.${reason}` : 'web.sso.testFailed.unknown'
}

/** PLT-18's `conflict` reasons (domains, providers, settings) with their words. */
export const SSO_CONFLICT_KEYS: Readonly<Record<string, string>> = {
  domain_limit: 'web.sso.conflict.domain_limit',
  domain_exists: 'web.sso.conflict.domain_exists',
  provider_active: 'web.sso.conflict.provider_active',
  not_tested: 'web.sso.conflict.not_tested',
  active_provider_exists: 'web.sso.conflict.active_provider_exists',
  provider_disabled: 'web.sso.conflict.provider_disabled',
  provider_limit: 'web.sso.conflict.provider_limit',
  certificate_expiring: 'web.sso.conflict.certificate_expiring',
  no_active_provider: 'web.sso.conflict.no_active_provider',
  no_verified_domain: 'web.sso.conflict.no_verified_domain',
  token_limit: 'web.sso.conflict.token_limit',
}

/** The words of a test that worked: with "You can now turn this provider on" only where the page has that button. */
export function testSucceededKey(actions: readonly ProviderAction[]): string {
  return actions.includes('activate') ? 'web.sso.testSucceeded' : 'web.sso.testSucceededOnly'
}

/** The words for a refused call of the page: PLT-18's own codes and reasons first, then the settings pages' rules. */
export function ssoProblem(error: unknown): SettingsProblem {
  const code = codeOf(error)
  if (code === 'domain_taken') return { key: 'cloud.errors.domainTaken' }
  if (code === 'domain_not_allowed') return { key: 'cloud.errors.domainNotAllowed' }
  if (code === 'conflict') {
    const reason = reasonOf(error)
    if (reason && Object.hasOwn(SSO_CONFLICT_KEYS, reason)) return { key: SSO_CONFLICT_KEYS[reason]! }
  }
  if (code === 'quota_exceeded') return { key: 'web.sso.planNeeded', usageLink: true }
  const problem = settingsProblem(error)
  if (problem.fields?.includes('domain')) return { ...problem, key: 'web.sso.domains.refused' }
  if (problem.fields?.some(name => name.startsWith('groupRoles'))) return { ...problem, key: 'web.sso.groups.refused' }
  // What the server refused has a name: the owner reads which value it was and what it has to be
  const field = problem.fields?.find(name => name === 'oidcIssuer' || name.startsWith('saml'))
  if (field === 'oidcIssuer') return { ...problem, key: 'web.sso.providers.refused.issuer' }
  if (field) return { ...problem, key: 'web.sso.providers.refused.metadata' }
  return problem
}

/** Why a test could not begin: the server asks the issuer first, and names it when it does not answer as a provider. */
export function testStartProblem(error: unknown): SettingsProblem {
  const problem = ssoProblem(error)
  return problem.key === 'web.sso.providers.refused.issuer' ? { ...problem, key: testFailureKey('provider_unavailable') } : problem
}

/** The same for new metadata of a provider that is on, whose `provider_active` has words of its own. */
export function metadataProblem(problem: SettingsProblem | null): SettingsProblem | null {
  return problem?.key === SSO_CONFLICT_KEYS.provider_active ? { ...problem, key: 'web.sso.conflict.metadata_active' } : problem
}

/** A domain's state as the page names it. */
export const DOMAIN_STATE_KEYS: Readonly<Record<SsoDomain['state'], string>> = {
  pending: 'web.sso.domains.state.pending',
  verified: 'web.sso.domains.state.verified',
  lapsed: 'web.sso.domains.state.lapsed',
}

/** A provider's state as the page names it. */
export const PROVIDER_STATE_KEYS: Readonly<Record<SsoProvider['state'], string>> = {
  draft: 'web.sso.providers.state.draft',
  tested: 'web.sso.providers.state.tested',
  active: 'web.sso.providers.state.active',
  disabled: 'web.sso.providers.state.disabled',
}

/** The new provider form, before it is sent. */
export interface ProviderDraft {
  kind: 'oidc' | 'saml'
  displayName: string
  oidcIssuer: string
  oidcClientId: string
  oidcClientSecret: string
  /** Its last day at the identity provider (`YYYY-MM-DD`), or nothing. */
  oidcClientSecretEndsOn: string
  samlMetadataXml: string
}

export const EMPTY_DRAFT: ProviderDraft = { kind: 'oidc', displayName: '', oidcIssuer: '', oidcClientId: '', oidcClientSecret: '', oidcClientSecretEndsOn: '', samlMetadataXml: '' }

export type DraftField = 'displayName' | 'oidcIssuer' | 'oidcClientId' | 'oidcClientSecret' | 'oidcClientSecretEndsOn' | 'samlMetadataXml'

/** Whether there is metadata to send: something, and at most 256 KB (the server reads it). */
export function isMetadata(xml: string): boolean {
  return xml.trim().length > 0 && xml.length <= 262_144
}

/** The fields of the draft that are missing or too long (the server checks them again). */
export function draftFaults(draft: ProviderDraft, now: number): DraftField[] {
  const faults: DraftField[] = []
  const name = draft.displayName.trim()
  if (name.length === 0 || name.length > 80) faults.push('displayName')
  if (draft.kind === 'oidc') {
    if (!/^https?:\/\/\S+$/.test(draft.oidcIssuer.trim()) || draft.oidcIssuer.length > 2048) faults.push('oidcIssuer')
    if (draft.oidcClientId.trim().length === 0 || draft.oidcClientId.length > 512) faults.push('oidcClientId')
    if (draft.oidcClientSecret.length === 0 || draft.oidcClientSecret.length > 512) faults.push('oidcClientSecret')
    if (draft.oidcClientSecretEndsOn && draft.oidcClientSecretEndsOn < today(now)) faults.push('oidcClientSecretEndsOn')
  } else if (!isMetadata(draft.samlMetadataXml)) {
    faults.push('samlMetadataXml')
  }
  return faults
}

/** The body of `sso.providers.create` for a draft without faults. */
export function createBody(draft: ProviderDraft) {
  const attributeMap = { email: 'email', name: 'name' }
  if (draft.kind === 'oidc') {
    return { kind: 'oidc' as const, displayName: draft.displayName.trim(), oidcIssuer: draft.oidcIssuer.trim(), oidcClientId: draft.oidcClientId.trim(), oidcClientSecret: draft.oidcClientSecret, ...(draft.oidcClientSecretEndsOn && { oidcClientSecretEndsOn: draft.oidcClientSecretEndsOn }), attributeMap }
  }
  return { kind: 'saml' as const, displayName: draft.displayName.trim(), samlMetadataXml: draft.samlMetadataXml, attributeMap }
}

/** The day of a moment, as the service counts it (UTC). */
export const today = (now: number): string => new Date(now).toISOString().slice(0, 10)

/** From how many days before its end on the page says so aloud: the same as the first notice. */
const SOON_DAYS = 30

/** How a client secret with this last day stands: it goes on, ends soon, or is over. Null: no day is known. */
export function secretState(endsOn: string | null, now: number): 'ends' | 'soon' | 'ended' | null {
  if (!endsOn) return null
  if (endsOn < today(now)) return 'ended'
  return endsOn <= today(now + SOON_DAYS * 86_400_000) ? 'soon' : 'ends'
}

export type SecretFault = 'nothing' | 'over'

/** What is wrong with a new client secret and its day: neither is there, or the day is over. */
export function secretFault({ secret, endsOn }: { secret: string; endsOn: string }, now: number): SecretFault | null {
  if (endsOn && endsOn < today(now)) return 'over'
  return secret.trim() || endsOn ? null : 'nothing'
}

/** The body of `sso.providers.update` for it, the secret as typed. A new secret without a day has none: the day of the one before is not its own. */
export function secretBody({ secret, endsOn }: { secret: string; endsOn: string }) {
  return { ...(secret.trim() && { oidcClientSecret: secret }), ...(endsOn && { oidcClientSecretEndsOn: endsOn }) }
}

/** Hours a single sign-on session may last (the server's limits). */
export const SESSION_HOURS_MIN = 1
export const SESSION_HOURS_MAX = 168

/** A session lifetime the owner typed, or null when it is not a whole number of hours in range. */
export function sessionHours(value: string): number | null {
  if (!/^\d{1,3}$/.test(value.trim())) return null
  const n = Number.parseInt(value.trim(), 10)
  return n >= SESSION_HOURS_MIN && n <= SESSION_HOURS_MAX ? n : null
}

/** The settings of the provider that is on, as the owner is changing them. */
export interface SettingsDraft {
  jit: boolean
  role: 'editor' | 'viewer'
  groups: GroupsDraft
  hours: string
}

/** The groups that give roles (#1147), and the name of the claim or attribute they are in ('': the usual one). */
export interface GroupsDraft {
  rows: SsoGroupRole[]
  attribute: string
}

export function settingsDraft(active: SsoProvider | null): SettingsDraft {
  return {
    jit: active?.jitEnabled ?? false,
    role: active?.defaultRole ?? 'viewer',
    groups: { rows: active?.groupRoles ?? [], attribute: active?.attributeMap.groups ?? '' },
    hours: String(active?.sessionMaxHours ?? 24),
  }
}

/** Somebody else changed the groups meanwhile: theirs with the rows this person added, changed and took out. */
export function groupsOfBoth(mine: readonly SsoGroupRole[], before: readonly SsoGroupRole[], now: readonly SsoGroupRole[]): SsoGroupRole[] {
  const lines = (rows: readonly SsoGroupRole[]) => rows.map(({ group, role }) => JSON.stringify({ group: group.trim(), role }))
  return mergeLists(lines(mine), lines(before), lines(now)).map((line) => JSON.parse(line) as SsoGroupRole)
}

export type GroupFault = 'missing' | 'twice'
export const GROUP_FAULT_KEYS: Readonly<Record<GroupFault, string>> = { missing: 'web.sso.groups.fault.missing', twice: 'web.sso.groups.fault.twice' }

/** What is wrong with each line of the table, or null. The second of two lines with one group is the wrong one. */
export function groupFaults(rows: readonly SsoGroupRole[]): Array<GroupFault | null> {
  const names = rows.map(row => row.group.trim())
  return names.map((name, i) => (name === '' ? 'missing' : names.indexOf(name) < i ? 'twice' : null))
}

/** The groups of the last test that have no line yet. */
export function groupsToOffer(rows: readonly SsoGroupRole[], sent: readonly string[] | null | undefined): string[] {
  const have = new Set(rows.map(row => row.group.trim()))
  return (sent ?? []).filter(group => !have.has(group))
}

/** The table with a group that was picked from those offered: in the line that is still empty, else in a new one. */
export function withGroup(rows: readonly SsoGroupRole[], group: string): SsoGroupRole[] {
  const empty = rows.findIndex(row => row.group.trim() === '')
  return empty === -1 ? [...rows, { group, role: 'viewer' }] : rows.map((row, i) => (i === empty ? { ...row, group } : row))
}

/** What the owner changed, for `sso.settings.update`: only that, so that a colleague's change of something else stays. Null: nothing. */
export function settingsChanges(draft: SettingsDraft, active: SsoProvider) {
  const rows = draft.groups.rows.map(row => ({ group: row.group.trim(), role: row.role }))
  const attribute = draft.groups.attribute.trim() || null
  const hours = sessionHours(draft.hours)
  const body = {
    ...(draft.jit !== active.jitEnabled ? { jitEnabled: draft.jit } : {}),
    ...(draft.role !== active.defaultRole ? { defaultRole: draft.role } : {}),
    ...(JSON.stringify(rows) !== JSON.stringify(active.groupRoles.map(row => ({ group: row.group, role: row.role }))) ? { groupRoles: rows } : {}),
    ...(attribute !== (active.attributeMap.groups ?? null) ? { groupsAttribute: attribute } : {}),
    ...(hours !== null && hours !== active.sessionMaxHours ? { sessionMaxHours: hours } : {}),
  }
  return Object.keys(body).length > 0 ? body : null
}
