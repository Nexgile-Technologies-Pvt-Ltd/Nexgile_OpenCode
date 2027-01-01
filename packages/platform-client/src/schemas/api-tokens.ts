/**
 * API tokens (PLT-14): the scopes a token may hold, as WEB-15's personal token page and WEB-18's service token page
 * show them, and the token routes (all `session`: a token cannot manage tokens). platform-api's `src/authz/scopes.ts` maps each scope to the actions it allows; its unit test checks that
 * this list names the same scopes and that `minRole` is the lowest role allowed any of the scope's actions that not
 * every role has (viewer when every role has them all, or when the actions are decided inside a resource, as the
 * spec project roles decide `specs:*`). A token's rights are always the intersection of its role and its scopes, so
 * below `minRole` the scope adds nothing a viewer could not do; at or above it, the role still decides each action.
 *
 * `specs:read` and `specs:write` (HND-04) reach the Specs MCP endpoint `/mcp`, for coding agents that cannot sign in
 * through OAuth; they are also the OAuth scopes of that endpoint (`OAUTH_SCOPES`, HND-06). `specs:read` also reaches
 * the search route `GET /api/v1/orgs/:orgId/specs-search` (SPC-14), as its person; `specs:read` and `specs:write` also
 * reach the test case routes (TST-1: read, and create, change and comment; deleting is session only).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ApiTokenNumberChoices, ASK_NUMBERS_SCOPE } from './api-token-numbers.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { memberAllows, type MemberStanding, type OrgRole } from './roles.ts'

export const API_TOKEN_SCOPE_NAMES = ['org:read', 'members:write', 'repos:read', 'workspaces:read', 'workspaces:write', 'audit:read', 'usage:read', 'specs:read', 'specs:write', 'feedback:write', 'skills:read', 'skills:write', 'knowledge:read', 'knowledge:write', 'studio:read', 'studio:write', 'studio:release', 'security:read', 'security:write', 'incidents:read', 'incidents:write', 'directory:sync', 'machines:read', 'machines:write', 'wiki:read', 'code_index:read', 'code_index:write', 'data:read', 'company_map:read', 'company_map:write', 'company_map:ask', 'roles:write', 'rules:write', 'pull_requests:read', 'threads:read', 'threads:write', 'settings_general:read', 'settings_general:write', 'settings_people:read', 'settings_people:write', 'settings_git:read', 'settings_git:write', 'settings_secrets:read', 'settings_secrets:write', 'settings_network:read', 'settings_network:write', 'settings_tools:read', 'settings_tools:write', 'settings_budgets:read', 'settings_budgets:write', 'settings_rules:read', 'settings_rules:write', 'settings_workspaces:read', 'settings_workspaces:write', 'settings_protected:write'] as const
export type ApiTokenScope = (typeof API_TOKEN_SCOPE_NAMES)[number]

export interface ApiTokenScopeInfo {
  scope: ApiTokenScope
  /** Where the page groups it. */
  area: 'organization' | 'members' | 'repositories' | 'workspaces' | 'audit' | 'usage' | 'specs' | 'studio' | 'machines' | 'settings'
  /** The en.json key of its one-line description. */
  descriptionKey: string
  /** The lowest role the scope is for (an editor's `members:write` token gets 403 on every members route). */
  minRole: OrgRole
  /** What it is for, where not every member may do it: the actions of which somebody needs one, whichever role gives it (CTL-3). */
  opens?: readonly string[]
  /** Only for a token of a person: what it does counts as theirs, so a token that belongs to nobody has no use for it. */
  personalOnly?: true
  /** Made on a page of its own and never offered with the others: a token with it can end the membership of an owner. */
  madeElsewhere?: true
  /** A token with it lasts at most so many days, and whoever asks for every scope does not get this one (CLI-10). */
  mostDays?: number
}

export const API_TOKEN_SCOPES: readonly ApiTokenScopeInfo[] = [
  { scope: 'org:read', area: 'organization', descriptionKey: 'web.apiTokens.scopes.orgRead', minRole: 'viewer' },
  { scope: 'members:write', area: 'members', descriptionKey: 'web.apiTokens.scopes.membersWrite', minRole: 'admin', opens: ['member.invite', 'member.remove', 'member.role.update'] },
  { scope: 'repos:read', area: 'repositories', descriptionKey: 'web.apiTokens.scopes.reposRead', minRole: 'viewer' },
  { scope: 'workspaces:read', area: 'workspaces', descriptionKey: 'web.apiTokens.scopes.workspacesRead', minRole: 'viewer' },
  { scope: 'workspaces:write', area: 'workspaces', descriptionKey: 'web.apiTokens.scopes.workspacesWrite', minRole: 'editor', opens: ['workspace.create', 'workspace.manage', 'environment.manage'] },
  { scope: 'audit:read', area: 'audit', descriptionKey: 'web.apiTokens.scopes.auditRead', minRole: 'admin', opens: ['audit.read'] },
  { scope: 'usage:read', area: 'usage', descriptionKey: 'web.apiTokens.scopes.usageRead', minRole: 'admin', opens: ['usage.read'] },
  { scope: 'specs:read', area: 'specs', descriptionKey: 'web.apiTokens.scopes.specsRead', minRole: 'viewer' },
  { scope: 'specs:write', area: 'specs', descriptionKey: 'web.apiTokens.scopes.specsWrite', minRole: 'viewer' },
  { scope: 'feedback:write', area: 'specs', descriptionKey: 'web.apiTokens.scopes.feedbackWrite', minRole: 'viewer' },
  // SAG-03: the Skills Library (publishing is for Editors and above; every member reads and installs for themselves)
  { scope: 'skills:read', area: 'specs', descriptionKey: 'web.apiTokens.scopes.skillsRead', minRole: 'viewer' },
  { scope: 'skills:write', area: 'specs', descriptionKey: 'web.apiTokens.scopes.skillsWrite', minRole: 'editor', opens: ['skills.publish'] },
  // SRC-1: knowledge files (the spec project's role decides, as for `specs:*`; the organisation's own files: owners and admins write)
  { scope: 'knowledge:read', area: 'specs', descriptionKey: 'web.apiTokens.scopes.knowledgeRead', minRole: 'viewer' },
  { scope: 'knowledge:write', area: 'specs', descriptionKey: 'web.apiTokens.scopes.knowledgeWrite', minRole: 'viewer' },
  // OPN-1: Studio for programs (studio-rights.ts). The person's right on each project decides besides
  { scope: 'studio:read', area: 'studio', descriptionKey: 'web.apiTokens.scopes.studioRead', minRole: 'viewer', personalOnly: true },
  { scope: 'studio:write', area: 'studio', descriptionKey: 'web.apiTokens.scopes.studioWrite', minRole: 'editor', opens: ['studio.project.create', 'studio.package.edit'], personalOnly: true },
  { scope: 'studio:release', area: 'studio', descriptionKey: 'web.apiTokens.scopes.studioRelease', minRole: 'editor', opens: ['studio.package.edit'], personalOnly: true },
  // SCN-1: the security findings of the repositories that the token's person may open; a service token reads as its role does
  { scope: 'security:read', area: 'repositories', descriptionKey: 'web.apiTokens.scopes.securityRead', minRole: 'viewer' },
  { scope: 'security:write', area: 'repositories', descriptionKey: 'web.apiTokens.scopes.securityWrite', minRole: 'editor', opens: ['security.write'] },
  // AUT-6: the incidents of the Specs projects that the token's person may read; a service token reads as its role does
  { scope: 'incidents:read', area: 'specs', descriptionKey: 'web.apiTokens.scopes.incidentsRead', minRole: 'viewer' },
  { scope: 'incidents:write', area: 'specs', descriptionKey: 'web.apiTokens.scopes.incidentsWrite', minRole: 'editor', opens: ['incidents.write'] },
  // the company's directory over SCIM (directory.ts): the owners make its token under Single sign-on
  { scope: 'directory:sync', area: 'members', descriptionKey: 'web.apiTokens.scopes.directorySync', minRole: 'admin', opens: ['directory.sync'], madeElsewhere: true },
  // MCH-9: the organisation's own machines (own-machines.ts). Not part of `workspaces:write`: whoever pairs a machine decides where code runs
  { scope: 'machines:read', area: 'machines', descriptionKey: 'web.apiTokens.scopes.machinesRead', minRole: 'admin', opens: ['machine.read'] },
  { scope: 'machines:write', area: 'machines', descriptionKey: 'web.apiTokens.scopes.machinesWrite', minRole: 'admin', opens: ['machine.read', 'machine.manage'] },
  // WIS-3: a scope of its own, because a wiki says what is in the code; `repos:read` gives the names of the repositories only
  { scope: 'wiki:read', area: 'repositories', descriptionKey: 'web.apiTokens.scopes.wikiRead', minRole: 'viewer' },
  // WIS-1: scopes of their own, because the search shows lines of the code; `repos:read` gives the names of the repositories only
  { scope: 'code_index:read', area: 'repositories', descriptionKey: 'web.apiTokens.scopes.codeIndexRead', minRole: 'viewer' },
  { scope: 'code_index:write', area: 'repositories', descriptionKey: 'web.apiTokens.scopes.codeIndexWrite', minRole: 'admin', opens: ['git.installation.manage'] },
  // WIS-4: what a chat can ask, and the record of the questions. USE-2, USE-8: with the company map it asks too, as its person does (`companyMap.ask`, `data_ask` at `/mcp`)
  { scope: 'data:read', area: 'organization', descriptionKey: 'web.apiTokens.scopes.dataAsk', minRole: 'editor', opens: ['data.ask'] },
  // CMP-1: what counts in the company map, of the sources that the token's person may ask; and drafts for it. No scope approves one
  { scope: 'company_map:read', area: 'organization', descriptionKey: 'web.apiTokens.scopes.companyMapRead', minRole: 'viewer' },
  { scope: 'company_map:write', area: 'organization', descriptionKey: 'web.apiTokens.scopes.companyMapWrite', minRole: 'editor', opens: ['company_map.write'] },
  // USE-9: only the numbers that were chosen for the token (api-token-numbers.ts)
  { scope: 'company_map:ask', area: 'organization', descriptionKey: 'web.apiTokens.scopes.companyMapAsk', minRole: 'editor', opens: ['data.ask'] },
  // PRQ-4: a scope of its own, because a difference is code
  { scope: 'pull_requests:read', area: 'repositories', descriptionKey: 'web.apiTokens.scopes.pullRequestsRead', minRole: 'viewer' },
  // CTL-3: the organisation's own roles. Not part of `members:write`: whoever gives a role decides what others may do
  { scope: 'roles:write', area: 'members', descriptionKey: 'web.apiTokens.scopes.rolesWrite', minRole: 'admin', opens: ['role.manage'] },
  // CTL-6: the named sets of rules, and where each one holds
  { scope: 'rules:write', area: 'organization', descriptionKey: 'web.apiTokens.scopes.rulesWrite', minRole: 'admin', opens: ['rules.manage'] },
  // DOR-2: the threads of the workspaces that the token's person may open (cowork-threads-api.ts). A service token has them only in the workspaces that an
  // administrator named for it. Not part of `workspaces:write`: whoever starts a thread spends money and writes code
  { scope: 'threads:read', area: 'workspaces', descriptionKey: 'web.apiTokens.scopes.threadsRead', minRole: 'viewer' },
  { scope: 'threads:write', area: 'workspaces', descriptionKey: 'web.apiTokens.scopes.threadsWrite', minRole: 'editor', opens: ['cowork.threads.start'] },
  // CLI-10: the settings of the organisation (settings-api.ts), read and written apart, area by area. No older scope opens one of them, and what a person has to sign in again for has a scope of its own
  { scope: 'settings_general:read', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsGeneralRead', minRole: 'viewer' },
  { scope: 'settings_general:write', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsGeneralWrite', minRole: 'admin', opens: ['org.update'] },
  { scope: 'settings_people:read', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsPeopleRead', minRole: 'admin', opens: ['member.invite', 'role.manage', 'guest.manage', 'studio.people.manage', 'org.sso.manage'] },
  { scope: 'settings_people:write', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsPeopleWrite', minRole: 'admin', opens: ['member.invite', 'member.remove', 'member.role.update', 'role.manage', 'guest.manage', 'studio.people.manage', 'org.sso.manage'] },
  { scope: 'settings_git:read', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsGitRead', minRole: 'viewer' },
  { scope: 'settings_git:write', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsGitWrite', minRole: 'admin', opens: ['git.installation.manage', 'org.update', 'wiki.manage'] },
  { scope: 'settings_secrets:read', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsSecretsRead', minRole: 'admin', opens: ['secret.org.read'] },
  { scope: 'settings_secrets:write', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsSecretsWrite', minRole: 'admin', opens: ['secret.org.read', 'secret.org.manage'] },
  { scope: 'settings_network:read', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsNetworkRead', minRole: 'admin', opens: ['org.update', 'org.addresses.manage'] },
  { scope: 'settings_network:write', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsNetworkWrite', minRole: 'admin', opens: ['org.update', 'org.addresses.manage'] },
  { scope: 'settings_tools:read', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsToolsRead', minRole: 'viewer' },
  { scope: 'settings_tools:write', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsToolsWrite', minRole: 'admin', opens: ['org.update', 'secret.org.manage', 'billing.manage', 'skills.review', 'knowledge.connect', 'data.manage'] },
  { scope: 'settings_budgets:read', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsBudgetsRead', minRole: 'admin', opens: ['org.update', 'usage.read'] },
  { scope: 'settings_budgets:write', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsBudgetsWrite', minRole: 'admin', opens: ['org.update', 'usage.read', 'budget.manage'] },
  { scope: 'settings_rules:read', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsRulesRead', minRole: 'viewer' },
  { scope: 'settings_rules:write', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsRulesWrite', minRole: 'admin', opens: ['org.update', 'rules.manage', 'knowledge.connect', 'test_data.real', 'security.manage'] },
  { scope: 'settings_workspaces:read', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsWorkspacesRead', minRole: 'viewer' },
  { scope: 'settings_workspaces:write', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsWorkspacesWrite', minRole: 'admin', opens: ['environment.manage', 'machine.read', 'machine.manage', 'automations.pause', 'incidents.manage'] },
  { scope: 'settings_protected:write', area: 'settings', descriptionKey: 'web.apiTokens.scopes.settingsProtectedWrite', minRole: 'admin', opens: ['org.addresses.manage', 'org.sso.manage', 'git.installation.manage', 'skills.review'], mostDays: 1 },
]

/** What a program that asks for every scope gets: not what a token has for a day only. */
export const EVERYDAY_TOKEN_SCOPES: readonly ApiTokenScope[] = API_TOKEN_SCOPES.filter((info) => info.mostDays === undefined).map((info) => info.scope)
/** For how many days a token with these scopes may be made. */
export const mostTokenDays = (scopes: readonly string[]): number => Math.min(API_TOKEN_EXPIRY_DAYS.max, ...API_TOKEN_SCOPES.flatMap((info) => (info.mostDays !== undefined && scopes.includes(info.scope) ? [info.mostDays] : [])))

/** Whether a scope would open anything for them that it is for. A token never has more than its person (or, a service token, its role). */
export const scopeFits = (info: Pick<ApiTokenScopeInfo, 'opens'>, who: MemberStanding): boolean => !info.opens || info.opens.some((action) => memberAllows(who, action))

/** The scopes somebody may choose for a token. */
export const ApiTokenScopeSchema = z.enum(API_TOKEN_SCOPE_NAMES).refine((s) => !API_TOKEN_SCOPES.some((info) => info.scope === s && info.madeElsewhere), { message: 'is made under Single sign-on' })
export const API_TOKEN_KINDS = ['personal', 'service'] as const
export const API_TOKEN_ROLES = ['admin', 'editor', 'viewer'] as const
export const API_TOKEN_REVOKE_REASONS = ['revoked', 'member_removed', 'org_deleted', 'user_disabled'] as const
/** Days a new token lasts: 1 to 366, 90 when not given. Every token expires. */
export const API_TOKEN_EXPIRY_DAYS = { min: 1, max: 366, default: 90 } as const
/** Active personal tokens of one person in one organisation; service tokens follow the plan's `api_tokens.service.max` (PLT-11). */
export const PERSONAL_TOKENS_MAX = 20

export const ApiTokenName = z.string().trim().min(1).max(80).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const ApiTokenScopes = z
  .array(ApiTokenScopeSchema)
  .min(1)
  .max(API_TOKEN_SCOPE_NAMES.length)
  .refine((s) => new Set(s).size === s.length, { message: 'must not repeat a scope' })
const ExpiresInDays = z.number().int().min(API_TOKEN_EXPIRY_DAYS.min).max(API_TOKEN_EXPIRY_DAYS.max).default(API_TOKEN_EXPIRY_DAYS.default)

const Person = z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() })

export const ApiToken = z.strictObject({
  id: Id,
  orgId: Id,
  kind: z.enum(API_TOKEN_KINDS),
  name: z.string().max(80),
  /** The first 8 characters (`ngp_AbCd`); the secret is never shown again. */
  displayPrefix: z.string().regex(/^ng[ps]_[A-Za-z0-9_-]{4}$/),
  scopes: z.array(z.string().max(40)),
  /** A service token's role; null for a personal token (it acts with its owner's current role). */
  role: z.enum(API_TOKEN_ROLES).nullable(),
  /** A personal token's owner; null for a service token. */
  owner: Person.nullable(),
  /** Who created it; null once that person's account was deleted (OPS-07), which also revoked their service tokens. */
  createdBy: Person.nullable(),
  /** Whether the creator is still a member (a service token keeps working when they leave). */
  creatorIsMember: z.boolean(),
  createdAt: Timestamp,
  expiresAt: Timestamp,
  lastUsedAt: Timestamp.nullable(),
  state: z.enum(['active', 'expired', 'revoked']),
  revokedAt: Timestamp.nullable(),
  revokedReason: z.enum(API_TOKEN_REVOKE_REASONS).nullable(),
})
export type ApiToken = z.infer<typeof ApiToken>

export const ApiTokensPage = Page(ApiToken)

const lastsTooLong = { message: 'is too long for one of these scopes: settings_protected:write is for one day', path: ['expiresInDays'] }
const lastsAsAllowed = (b: { scopes: readonly string[]; expiresInDays: number }): boolean => b.expiresInDays <= mostTokenDays(b.scopes)

/** The numbers of the company map that it may ask (USE-9): with `company_map:ask`, and only with it. */
const numbers = ApiTokenNumberChoices.optional()
const numbersFit = { message: `are chosen with the scope ${ASK_NUMBERS_SCOPE}, and only with it`, path: ['numbers'] }
const haveNumbers = (b: { scopes: readonly string[]; numbers?: unknown }): boolean => b.scopes.includes(ASK_NUMBERS_SCOPE) === (b.numbers !== undefined)

/** A token of the organisation acts with its role. One with a role that may not ask a database would be made, and then get no value. */
const roleAsks = (b: { scopes: readonly string[]; role: (typeof API_TOKEN_ROLES)[number] }): boolean => !b.scopes.includes(ASK_NUMBERS_SCOPE) || memberAllows({ role: b.role }, 'data.ask')
const roleAsksNot = { message: `may not ask a database, so a token with ${ASK_NUMBERS_SCOPE} would get no value: choose editor or admin`, path: ['role'] }

export const CreatePersonalTokenBody = z.strictObject({ name: ApiTokenName, scopes: ApiTokenScopes, expiresInDays: ExpiresInDays, numbers }).refine(lastsAsAllowed, lastsTooLong).refine(haveNumbers, numbersFit)
export const CreateServiceTokenBody = z.strictObject({
  name: ApiTokenName,
  scopes: ApiTokenScopes.refine((scopes) => !API_TOKEN_SCOPES.some(({ scope, personalOnly }) => personalOnly && scopes.includes(scope)), { message: 'holds a scope that is only for the token of a person' }),
  role: z.enum(API_TOKEN_ROLES), expiresInDays: ExpiresInDays, numbers }).refine(lastsAsAllowed, lastsTooLong).refine(haveNumbers, numbersFit).refine(roleAsks, roleAsksNot)

/** The only answer that holds the token (`Cache-Control: no-store`). */
export const CreatedApiToken = z.strictObject({ token: z.string().regex(/^ng[ps]_[A-Za-z0-9_-]{49}$/), apiToken: ApiToken })

const OrgParams = z.strictObject({ orgId: Id })
const TokenParams = z.strictObject({ orgId: Id, tokenId: Id })
const SECRET_IN_ANSWER = 'the answer holds the token, which is never stored'

export const API_TOKEN_ROUTES = {
  'me.apiTokens.list': defineRoute({
    id: 'me.apiTokens.list',
    method: 'GET',
    path: '/api/v1/me/api-tokens',
    query: PageQuery,
    response: ApiTokensPage,
    auth: 'session',
    scope: 'user',
  }),
  'me.apiTokens.create': defineRoute({
    id: 'me.apiTokens.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/me/api-tokens',
    params: OrgParams,
    body: CreatePersonalTokenBody,
    response: CreatedApiToken,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: { refuse: SECRET_IN_ANSWER },
  }),
  'me.apiTokens.revoke': defineRoute({
    id: 'me.apiTokens.revoke',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/me/api-tokens/:tokenId',
    params: TokenParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.apiTokens.list': defineRoute({
    id: 'orgs.apiTokens.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/api-tokens',
    params: OrgParams,
    query: PageQuery.extend({ kind: z.enum(API_TOKEN_KINDS).optional() }),
    response: ApiTokensPage,
    auth: 'session',
    scope: 'org',
  }),
  'orgs.apiTokens.create': defineRoute({
    id: 'orgs.apiTokens.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/api-tokens',
    params: OrgParams,
    body: CreateServiceTokenBody,
    response: CreatedApiToken,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: { refuse: SECRET_IN_ANSWER },
  }),
  'orgs.apiTokens.revoke': defineRoute({
    id: 'orgs.apiTokens.revoke',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/api-tokens/:tokenId',
    params: TokenParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
