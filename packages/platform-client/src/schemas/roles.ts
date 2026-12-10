/**
 * Organisation roles and what each one may do without a resource grant (PLT-04).
 *
 * The server decides with `authorize()` (apps/platform-api/src/authz/policy.ts); this table is for clients, which
 * cannot import the server: the web app hides the pages and buttons a role cannot use (WEB-07 `allowedPages`).
 * It is kept by hand next to `policy.ts`, and `apps/platform-api/src/authz/__tests__/role-actions.test.ts` fails when
 * the two differ, so a change of the matrix edits both files in one commit.
 */
import { z } from 'zod'

export const ORG_ROLES = ['owner', 'admin', 'editor', 'viewer'] as const
export type OrgRole = (typeof ORG_ROLES)[number]
export const OrgRoleSchema = z.enum(ORG_ROLES)

/** Roles an invitation can give: owners are made only by an ownership transfer. */
export const INVITABLE_ROLES = ['admin', 'editor', 'viewer'] as const
export type InvitableRole = (typeof INVITABLE_ROLES)[number]
export const InvitableRoleSchema = z.enum(INVITABLE_ROLES)

/**
 * `specs.search` (SPC-14): every member may search; the search keeps to the projects their project roles let them view.
 * `skills.read` and `skills.install` (SAG-03): every member reads the Skills Library and installs a skill for their own
 * desktop apps (installing in a cloud workspace also needs access to it).
 */
const EVERY_MEMBER = ['org.read', 'member.list', 'member.leave', 'repo.list', 'workspace.list', 'specs.search', 'skills.read', 'skills.install'] as const
const ADMINS = [
  'org.update',
  'member.invite',
  'member.remove',
  'member.role.update',
  'git.installation.manage',
  'secret.org.manage',
  'audit.read',
  'usage.read',
  'api_token.service.manage',
  'workspace.manage',
  'org.export',
  'automations.pause',
  // SAG-03: approve, reject and deprecate library skills, For everyone (the settings that weaken review also need an owner)
  'skills.review',
] as const

/** Creating a workspace (PLT-07) and a spec project (SPC-01), publishing a skill (SAG-03): every role but the view-only one. */
const WRITERS = ['workspace.create', 'specs.project.create', 'skills.publish'] as const

/** The actions each role has on its organisation without a resource grant, sorted. */
export const ROLE_ACTIONS: Readonly<Record<OrgRole, readonly string[]>> = {
  owner: [...EVERY_MEMBER, ...ADMINS, ...WRITERS, 'org.delete', 'org.restore', 'org.transfer', 'billing.manage', 'org.sso.manage'].sort(),
  admin: [...EVERY_MEMBER, ...ADMINS, ...WRITERS].sort(),
  editor: [...EVERY_MEMBER, ...WRITERS].sort(),
  viewer: [...EVERY_MEMBER].sort(),
}

/** True when `role` may do `action` on its organisation without a resource grant. */
export function roleAllows(role: OrgRole, action: string): boolean {
  return ROLE_ACTIONS[role].includes(action)
}
