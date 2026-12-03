/**
 * API token scopes (PLT-14 step 4): each scope names the PLT-04 actions it lets a token take. A token's rights are the
 * intersection of its role (a personal token: its owner's current role; a service token: its `service_role`) and the
 * actions of its scopes; a scope never adds a right the role lacks.
 *
 * SPC-07 adds `specs:approve`, SPC-06 `specs:restore`, SAG-05 `feedback:write`, SAG-03 `skills:read` and
 * `skills:write`, each in its own pull request. `scopes.test.ts` checks the names (`^[a-z_]+:[a-z_]+$`), that every
 * action exists, and that `API_TOKEN_SCOPES` of packages/platform-client (what WEB-15 and WEB-18 show) lists the same
 * scopes.
 *
 * HND-06 adds the OAuth scopes `specs:read` and `specs:write` (`OAUTH_SCOPE_ACTIONS`, below): what an MCP client
 * signed in through OAuth may do as its person. They are kept apart from the API token scopes because no spec route
 * takes API tokens yet (WEB-15's token page would offer a scope that reaches nothing); a later issue that opens spec
 * routes to API tokens moves them into `SCOPES`. The same rules apply, and a name is never in both lists.
 *
 * A route names the scopes that reach it (`scopes` in packages/platform-client), so an action in a scope's list
 * matters only on that scope's routes:
 * - `workspaces:write` includes `workspace.list`: starting and stopping are authorised as `workspace.list` plus the
 *   workspace's own grant (PLT-07), so the scope that writes must also see the workspace;
 * - `usage:read` includes `org.read`: `plan.get` is authorised as `org.read` (every member reads the plan).
 */
import { API_TOKEN_SCOPE_NAMES, OAUTH_SCOPES, type ApiTokenScope, type OAuthScope } from '@nexgile/platform-client'
import { isAction, type Action } from './actions.ts'

export const SCOPES = {
  'org:read': ['org.read', 'member.list'],
  'members:write': ['member.invite', 'member.remove', 'member.role.update'],
  'repos:read': ['repo.list'],
  'workspaces:read': ['workspace.list'],
  'workspaces:write': ['workspace.list', 'workspace.create', 'workspace.manage'],
  'audit:read': ['audit.read'],
  'usage:read': ['usage.read', 'org.read'],
} as const satisfies Record<ApiTokenScope, readonly Action[]>

export const SCOPE_NAME = /^[a-z_]+:[a-z_]+$/

/**
 * The OAuth scopes (HND-06): `specs:read` for HND-01's read tools, `specs:write` for status, links, comments and
 * suggestions. As with API tokens, a client's rights are the intersection of its person's own rights (PLT-04, on
 * every call) and these actions.
 */
export const OAUTH_SCOPE_ACTIONS = {
  'specs:read': ['specs.project.view', 'specs.document.read'],
  'specs:write': ['specs.workItem.write', 'specs.document.comment', 'specs.document.suggest'],
} as const satisfies Record<OAuthScope, readonly Action[]>

export function isScope(value: unknown): value is ApiTokenScope {
  return typeof value === 'string' && Object.hasOwn(SCOPES, value)
}

export function isOAuthScope(value: unknown): value is OAuthScope {
  return typeof value === 'string' && Object.hasOwn(OAUTH_SCOPE_ACTIONS, value)
}

/** The actions a set of scopes allows, API token or OAuth scopes (unknown names allow nothing). */
export function actionsOfScopes(scopes: readonly string[]): ReadonlySet<Action> {
  const out = new Set<Action>()
  for (const s of scopes) {
    if (isScope(s)) for (const a of SCOPES[s]) out.add(a)
    else if (Object.hasOwn(OAUTH_SCOPE_ACTIONS, s)) for (const a of OAUTH_SCOPE_ACTIONS[s as OAuthScope]) out.add(a)
  }
  return out
}

/** Whether `scopes` let a token take `action`. */
export function scopesCover(scopes: readonly string[], action: Action): boolean {
  return actionsOfScopes(scopes).has(action)
}

/** Problems of the registry (the unit test asserts there are none; the binder refuses to start with any). */
export function scopeRegistryProblems(): string[] {
  const problems: string[] = []
  for (const [name, actions] of Object.entries(SCOPES) as Array<[string, readonly string[]]>) {
    if (!SCOPE_NAME.test(name)) problems.push(`scope "${name}" does not match ${SCOPE_NAME}`)
    if (actions.length === 0) problems.push(`scope "${name}" maps to no action`)
    for (const a of actions) if (!isAction(a)) problems.push(`scope "${name}" maps to the unknown action "${a}"`)
  }
  const listed = new Set<string>(API_TOKEN_SCOPE_NAMES)
  for (const name of Object.keys(SCOPES)) if (!listed.has(name)) problems.push(`scope "${name}" is missing from API_TOKEN_SCOPES`)
  for (const name of listed) if (!Object.hasOwn(SCOPES, name)) problems.push(`API_TOKEN_SCOPES lists "${name}", which SCOPES does not have`)
  for (const [name, actions] of Object.entries(OAUTH_SCOPE_ACTIONS) as Array<[string, readonly string[]]>) {
    if (!SCOPE_NAME.test(name)) problems.push(`OAuth scope "${name}" does not match ${SCOPE_NAME}`)
    if (Object.hasOwn(SCOPES, name)) problems.push(`"${name}" is both an API token scope and an OAuth scope`)
    if (actions.length === 0) problems.push(`OAuth scope "${name}" maps to no action`)
    for (const a of actions) if (!isAction(a)) problems.push(`OAuth scope "${name}" maps to the unknown action "${a}"`)
  }
  const oauthListed = new Set<string>(OAUTH_SCOPES)
  for (const name of Object.keys(OAUTH_SCOPE_ACTIONS)) if (!oauthListed.has(name)) problems.push(`OAuth scope "${name}" is missing from OAUTH_SCOPES`)
  for (const name of oauthListed) if (!Object.hasOwn(OAUTH_SCOPE_ACTIONS, name)) problems.push(`OAUTH_SCOPES lists "${name}", which OAUTH_SCOPE_ACTIONS does not have`)
  return problems
}
