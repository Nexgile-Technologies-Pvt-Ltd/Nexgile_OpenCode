/**
 * Every action a route or handler can ask `authorize()` about (PLT-04 step 2). An action not in `ACTIONS` does not
 * compile. Adding one: add it here, give it its row in `POLICY` (policy.ts), and, when a role has it without a
 * resource grant, add it to `ROLE_ACTIONS` in packages/platform-client/src/schemas/roles.ts in the same commit
 * (authz/__tests__/role-actions.test.ts compares the two). docs/cloud/organisations-and-roles.md has the steps.
 */

/** Actions a role has on its organisation (the ✓ cells of the matrix). */
export const ROLE_ACTION_NAMES = [
  'org.read',
  'org.update',
  'org.delete',
  'org.transfer',
  'member.list',
  'member.leave',
  'member.invite',
  'member.remove',
  'member.role.update',
  'repo.list',
  'git.installation.manage',
  'secret.org.manage',
  'audit.read',
  'usage.read',
  'api_token.service.manage',
  'billing.manage',
  'workspace.list',
  'workspace.create',
  'workspace.manage',
] as const

/** Actions only a resource grant gives (PLT-07 registers the `workspace` resolver). */
export const RESOURCE_ONLY_ACTION_NAMES = ['workspace.connect', 'workspace.secret.manage'] as const

export const ACTIONS = [...ROLE_ACTION_NAMES, ...RESOURCE_ONLY_ACTION_NAMES] as const

export type Action = (typeof ACTIONS)[number]

const ACTION_SET: ReadonlySet<string> = new Set(ACTIONS)

export function isAction(value: unknown): value is Action {
  return typeof value === 'string' && ACTION_SET.has(value)
}
