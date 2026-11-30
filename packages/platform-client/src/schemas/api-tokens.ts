/**
 * API tokens (PLT-14): the scopes a token may hold, as WEB-15's personal token page and WEB-18's service token page
 * show them. platform-api's `src/authz/scopes.ts` maps each scope to the actions it allows; its unit test checks that
 * this list names the same scopes and that `minRole` is the lowest role allowed any of the scope's actions that not
 * every role has (viewer when every role has them all). A token's rights are always the intersection of its role and
 * its scopes, so below `minRole` the scope adds nothing a viewer could not do; at or above it, the role still decides
 * each action.
 */
import type { OrgRole } from './roles.ts'

export const API_TOKEN_SCOPE_NAMES = ['org:read', 'members:write', 'repos:read', 'workspaces:read', 'workspaces:write', 'audit:read', 'usage:read'] as const
export type ApiTokenScope = (typeof API_TOKEN_SCOPE_NAMES)[number]

export interface ApiTokenScopeInfo {
  scope: ApiTokenScope
  /** Where the page groups it. */
  area: 'organization' | 'members' | 'repositories' | 'workspaces' | 'audit' | 'usage'
  /** The en.json key of its one-line description. */
  descriptionKey: string
  /** The lowest role the scope is for (an editor's `members:write` token gets 403 on every members route). */
  minRole: OrgRole
}

export const API_TOKEN_SCOPES: readonly ApiTokenScopeInfo[] = [
  { scope: 'org:read', area: 'organization', descriptionKey: 'web.apiTokens.scopes.orgRead', minRole: 'viewer' },
  { scope: 'members:write', area: 'members', descriptionKey: 'web.apiTokens.scopes.membersWrite', minRole: 'admin' },
  { scope: 'repos:read', area: 'repositories', descriptionKey: 'web.apiTokens.scopes.reposRead', minRole: 'viewer' },
  { scope: 'workspaces:read', area: 'workspaces', descriptionKey: 'web.apiTokens.scopes.workspacesRead', minRole: 'viewer' },
  { scope: 'workspaces:write', area: 'workspaces', descriptionKey: 'web.apiTokens.scopes.workspacesWrite', minRole: 'editor' },
  { scope: 'audit:read', area: 'audit', descriptionKey: 'web.apiTokens.scopes.auditRead', minRole: 'admin' },
  { scope: 'usage:read', area: 'usage', descriptionKey: 'web.apiTokens.scopes.usageRead', minRole: 'admin' },
]
