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
 * HND-06 adds the OAuth scopes `specs:read` and `specs:write`: what an MCP client signed in through OAuth may do as its
 * person. HND-04 opens the Specs MCP endpoint (`/mcp`) to personal API tokens, so both are in `SCOPES` too: one map of
 * actions, and `OAUTH_SCOPE_ACTIONS` names the part of it OAuth clients can ask for (`OAUTH_SCOPES`). SPC-14 adds
 * `specs.search` to `specs:read`: the search route (`GET /api/v1/orgs/:orgId/specs-search`) is the one REST route the
 * scope reaches.
 *
 * TST-1 adds `tests.read` to `specs:read` and `tests.write` and `tests.comment` to `specs:write` (the test case routes and
 * the MCP tools `list_test_cases` and `get_test_case`); deleting a case (`tests.manage`) has no scope.
 * SCP-4 adds `releases.read` to `specs:read`; planning, freezing and deleting a release have no scope.
 *
 * HND-05 adds the OAuth scope `workspaces:connect` (`workspace.connect`, and `workspace.list`): the desktop app opening a
 * cloud workspace through the runner gateway, which checks the scope itself, after listing the workspaces it may open
 * (`workspaces.list` names it). It is OAuth only (no API token connects a workspace) and
 * first-party only (`FIRST_PARTY_ONLY_OAUTH_SCOPES`: only Nexgile's own app may ask for it).
 *
 * DOR-3 adds the OAuth scopes `cowork:read` and `cowork:write`: threads of Cowork for other AI tools at `/mcp`. They are the API token
 * scopes `threads:read` and `threads:write` under the names that a person reads on the consent page (`SAME_AS_TOKEN_SCOPE`); a personal
 * API token with those has them at `/mcp` (mcp/auth.ts).
 *
 * CLI-2 opens the API for threads to `cowork:read` and `cowork:write` of our own program, and adds `cowork:approve`, which is first-party only: a
 * person answers in the terminal what a thread asks to be allowed. No API token has a scope for that.
 *
 * USE-8 adds the OAuth scopes `company_map:read`, `company_map:write` and `data:read`: the company map, and questions to the company's sources with its words, for
 * other AI tools at `/mcp`. They are the API token scopes of those names.
 *
 * A route names the scopes that reach it (`scopes` in packages/platform-client), so an action in a scope's list
 * matters only on that scope's routes:
 * - `workspaces:write` includes `workspace.list`: starting and stopping are authorised as `workspace.list` plus the
 *   workspace's own grant (PLT-07), so the scope that writes must also see the workspace;
 * - `usage:read` includes `org.read`: `plan.get` is authorised as `org.read` (every member reads the plan).
 */
import { API_TOKEN_SCOPE_NAMES, FIRST_PARTY_ONLY_OAUTH_SCOPES, OAUTH_SCOPES, type ApiTokenScope, type CoworkOAuthScope, type OAuthScope } from '@nexgile/platform-client'
import { isAction, type Action } from './actions.ts'

export const SCOPES = {
  'org:read': ['org.read', 'member.list'],
  'members:write': ['member.invite', 'member.remove', 'member.role.update'],
  'repos:read': ['repo.list'],
  // AUT-1: and the scheduled tasks of a workspace that the token's person works in: what came in for them, starting one again, and their addresses
  // MCH-3: environments too; what a build printed (`environment.manage`) is with `workspaces:write`
  'workspaces:read': ['workspace.list', 'workspace.tasks.read', 'environment.read'],
  'workspaces:write': ['workspace.list', 'workspace.create', 'workspace.manage', 'workspace.tasks.read', 'workspace.tasks.run', 'workspace.tasks.manage', 'environment.read', 'environment.manage'],
  'audit:read': ['audit.read'],
  'usage:read': ['usage.read', 'org.read'],
  // TST-1: reading test cases (`tests.read`) and writing and commenting on them (`tests.write`, `tests.comment`)
  'specs:read': ['specs.project.view', 'specs.document.read', 'specs.search', 'tests.read', 'releases.read'],
  'specs:write': ['specs.workItem.write', 'specs.document.comment', 'specs.document.suggest', 'tests.write', 'tests.comment'],
  // SAG-05: send feedback to a project's inbox (`POST …/spec-projects/:projectId/feedback`), as the product's own backend does
  'feedback:write': ['feedback.submit'],
  // SAG-03: the Skills Library. Review and its settings have no scope: they stay sessions only.
  'skills:read': ['skills.read'],
  'skills:write': ['skills.publish', 'skills.install'],
  // SRC-1: knowledge files. Writing includes seeing the files, folders and sources it changes (the routes that answer
  // their text, search and download, name `knowledge:read` only)
  'knowledge:read': ['knowledge.read'],
  'knowledge:write': ['knowledge.read', 'knowledge.manage'],
  // OPN-1: Studio for programs. Looking at a project belongs to every right, because each route takes exactly one of them; what a person
  // answers for (approving, the key, members) is in none
  'studio:read': ['studio.project.view'],
  'studio:write': ['studio.project.view', 'studio.project.create', 'studio.package.edit'],
  'studio:release': ['studio.project.view', 'studio.package.edit'],
  // SCN-1: what is weak in the code. Writing answers with what it changed, so it sees it too
  'security:read': ['security.read'],
  'security:write': ['security.read', 'security.write'],
  // AUT-6
  'incidents:read': ['incidents.read'],
  'incidents:write': ['incidents.read', 'incidents.write'],
  // the company's directory over SCIM; its token is made under Single sign-on, by an owner
  'directory:sync': ['directory.sync'],
  // MCH-9: the machines that the organisation connects itself
  'machines:read': ['machine.read'],
  'machines:write': ['machine.read', 'machine.manage'],
  // WIS-3: the wikis of repositories; whoever may see a repository may read its wiki (wiki/access.ts)
  'wiki:read': ['repo.list'],
  // WIS-1: the code index of the platform; whoever may see a repository may search its code (code-index/hosted/access.ts). Building and removing are for who connects repositories
  'code_index:read': ['repo.list'],
  'code_index:write': ['repo.list', 'git.installation.manage'],
  // WIS-4: the databases that a chat can ask, what is in them, and the record of the questions; only those that are open for the person of the token
  'data:read': ['data.ask'],
  // CMP-1: the company map. Writing is proposing: what a token sends is a draft, and no scope approves one. Its entries are also a kind of the settings API (USE-9), whose routes ask for
  // `org.read` besides
  'company_map:read': ['org.read', 'company_map.read'],
  'company_map:write': ['org.read', 'company_map.read', 'company_map.write'],
  // USE-9: only the numbers that a person chose for the token (company-map/numbers/). It reads nothing of the map, no connection and no note
  'company_map:ask': ['data.ask'],
  // PRQ-4: the pull requests of repositories; whoever may see a repository may read them (pull-requests/access.ts)
  'pull_requests:read': ['repo.list'],
  // CTL-3: the organisation's own roles, and who has them
  'roles:write': ['role.manage'],
  // CTL-6: the named sets of rules, and where each one holds
  'rules:write': ['rules.manage'],
  // DOR-2: threads from outside, in the workspaces that the token's person may open (`workspace.list`); starting and writing need an editor's right besides
  'threads:read': ['workspace.list'],
  'threads:write': ['workspace.list', 'cowork.threads.start'],
  // CLI-10: the settings of the organisation (modules/settings-api/). Only its own routes name them, and each kind asks for the scope of its area; reading some
  // of them takes the right to manage them, as on the page. `org.addresses.manage` and the like go through a fresh sign-in besides (`settings_protected:write`)
  'settings_general:read': ['org.read'],
  'settings_general:write': ['org.read', 'org.update'],
  'settings_people:read': ['org.read', 'member.list', 'member.invite', 'role.manage', 'guest.manage', 'studio.people.manage', 'org.sso.manage'],
  'settings_people:write': ['org.read', 'member.list', 'member.invite', 'member.remove', 'member.role.update', 'role.manage', 'guest.manage', 'studio.people.manage', 'org.sso.manage'],
  'settings_git:read': ['org.read', 'repo.list', 'git.installation.manage'],
  'settings_git:write': ['org.read', 'repo.list', 'git.installation.manage', 'org.update', 'wiki.manage'],
  'settings_secrets:read': ['org.read', 'secret.org.read'],
  'settings_secrets:write': ['org.read', 'secret.org.read', 'secret.org.manage'],
  'settings_network:read': ['org.read', 'org.update', 'org.addresses.manage'],
  'settings_network:write': ['org.read', 'org.update', 'org.addresses.manage'],
  'settings_tools:read': ['org.read', 'org.update', 'skills.review', 'knowledge.read', 'knowledge.connect', 'data.ask'],
  'settings_tools:write': ['org.read', 'org.update', 'secret.org.manage', 'billing.manage', 'skills.review', 'knowledge.read', 'knowledge.manage', 'knowledge.connect', 'data.ask', 'data.manage'],
  'settings_budgets:read': ['org.read', 'org.update', 'usage.read'],
  'settings_budgets:write': ['org.read', 'org.update', 'usage.read', 'budget.manage'],
  'settings_rules:read': ['org.read', 'rules.manage', 'knowledge.read', 'security.read'],
  'settings_rules:write': ['org.read', 'org.update', 'rules.manage', 'knowledge.read', 'knowledge.connect', 'test_data.real', 'security.read', 'security.manage'],
  'settings_workspaces:read': ['org.read', 'environment.read', 'machine.read', 'automations.read', 'incidents.read'],
  'settings_workspaces:write': ['org.read', 'environment.read', 'environment.manage', 'machine.read', 'machine.manage', 'automations.read', 'automations.manage', 'automations.pause', 'incidents.read', 'incidents.manage'],
  // in place of the fresh sign-in that the page asks a person for: with the scope of the area, and never by itself
  'settings_protected:write': ['org.read'],
} as const satisfies Record<ApiTokenScope, readonly Action[]>

export const SCOPE_NAME = /^[a-z_]+:[a-z_]+$/

/**
 * The OAuth scopes (HND-06): `specs:read` for HND-01's read tools, `specs:write` for status, links, comments and
 * suggestions, with the same actions as the API token scopes of those names; `workspaces:connect` (HND-05) for the
 * runner gateway, an OAuth-only scope. As with API tokens, a client's rights are the intersection of its person's own
 * rights (PLT-04, on every call) and these actions.
 */
export const OAUTH_SCOPE_ACTIONS = {
  'specs:read': SCOPES['specs:read'],
  'specs:write': SCOPES['specs:write'],
  // the desktop lists the workspaces it may open (as `workspaces:write` includes `workspace.list`)
  'workspaces:connect': ['workspace.list', 'workspace.connect'],
  // SAG-03: the desktop app's Skills Library calls (first-party only)
  'skills:read': SCOPES['skills:read'],
  'skills:write': SCOPES['skills:write'],
  // DOR-3: threads of Cowork from other AI tools
  'cowork:read': SCOPES['threads:read'],
  'cowork:write': SCOPES['threads:write'],
  // CLI-2: a person's answer from the terminal (first-party only); no API token has the like
  'cowork:approve': ['workspace.list', 'cowork.approve'],
  // USE-8: the company map and the company's sources from other AI tools. What somebody writes there is a proposal
  'company_map:read': SCOPES['company_map:read'],
  'company_map:write': SCOPES['company_map:write'],
  'data:read': SCOPES['data:read'],
} as const satisfies Record<OAuthScope, readonly Action[]>

/** An OAuth scope that opens the same as an API token scope of another name. */
export const SAME_AS_TOKEN_SCOPE = { 'cowork:read': 'threads:read', 'cowork:write': 'threads:write' } as const satisfies Record<CoworkOAuthScope, ApiTokenScope>

export function isScope(value: unknown): value is ApiTokenScope {
  return typeof value === 'string' && Object.hasOwn(SCOPES, value)
}

export function isOAuthScope(value: unknown): value is OAuthScope {
  return typeof value === 'string' && Object.hasOwn(OAUTH_SCOPE_ACTIONS, value)
}

/** The actions a set of scopes allows, API token or OAuth scopes (a name in both maps has the same actions; unknown names allow nothing). */
export function actionsOfScopes(scopes: readonly string[]): ReadonlySet<Action> {
  const out = new Set<Action>()
  for (const s of scopes) {
    if (isScope(s)) for (const a of SCOPES[s]) out.add(a)
    else if (isOAuthScope(s)) for (const a of OAUTH_SCOPE_ACTIONS[s]) out.add(a)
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
    // a name in both maps has the same actions; an OAuth-only scope is one only Nexgile's own apps may ask for, or has the actions of an API token's scope
    if (!Object.hasOwn(SCOPES, name)) {
      const same = (SAME_AS_TOKEN_SCOPE as Partial<Record<string, ApiTokenScope>>)[name]
      if (same) {
        if (SCOPES[same].join() !== actions.join()) problems.push(`OAuth scope "${name}" maps to other actions than "${same}"`)
      } else if (!(FIRST_PARTY_ONLY_OAUTH_SCOPES as readonly string[]).includes(name)) problems.push(`OAuth scope "${name}" is neither in SCOPES nor first-party only`)
    } else if (SCOPES[name as ApiTokenScope].join() !== actions.join()) problems.push(`OAuth scope "${name}" maps to other actions than in SCOPES`)
    if (actions.length === 0) problems.push(`OAuth scope "${name}" maps to no action`)
    for (const a of actions) if (!isAction(a)) problems.push(`OAuth scope "${name}" maps to the unknown action "${a}"`)
  }
  const oauthListed = new Set<string>(OAUTH_SCOPES)
  for (const name of Object.keys(OAUTH_SCOPE_ACTIONS)) if (!oauthListed.has(name)) problems.push(`OAuth scope "${name}" is missing from OAUTH_SCOPES`)
  for (const name of oauthListed) if (!Object.hasOwn(OAUTH_SCOPE_ACTIONS, name)) problems.push(`OAUTH_SCOPES lists "${name}", which OAUTH_SCOPE_ACTIONS does not have`)
  return problems
}
