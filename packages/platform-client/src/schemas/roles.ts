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
 * `studio.project.view` (STU-1): every member sees Studio's projects.
 * `environment.read` (MCH-3): every member sees which environments there are and how old their builds are, not what the builds printed.
 * `security.read` (SCN-1): every member sees the security findings of the repositories that they may open.
 */
const EVERY_MEMBER = ['org.read', 'member.list', 'member.leave', 'repo.list', 'workspace.list', 'environment.read', 'specs.search', 'skills.read', 'skills.install', 'studio.project.view', 'security.read'] as const
const ADMINS = [
  'org.update',
  'member.invite',
  'member.remove',
  'member.role.update',
  // SGN-2: see every guest, end their access, and set the rules for them
  'guest.manage',
  'git.installation.manage',
  'knowledge.connect',
  // SRC-19: delete a knowledge file for legal reasons, and read what was removed
  'knowledge.erase',
  'secret.org.manage',
  'audit.read',
  'usage.read',
  // CTL-1: say what the organisation and its people may spend
  'budget.manage',
  'api_token.service.manage',
  // the company's directory over SCIM: its token has this role; a person never calls it
  'directory.sync',
  'workspace.manage',
  // MCH-9: the machines that the organisation connects itself
  'machine.read',
  'machine.manage',
  // MCH-3: environments that are built ahead: add, change, build and delete them, and read what a build printed
  'environment.manage',
  'org.export',
  'automations.pause',
  // WIS-3: what the wiki of a repository says, how often and for how much it is written
  'wiki.manage',
  // SAG-03: approve, reject and deprecate library skills, For everyone (the settings that weaken review also need an owner)
  'skills.review',
  // STU-1: approve an entry of the business map and a release (never of a version they edited), connect Runtimes
  'studio.entry.approve',
  'studio.release.approve',
  'studio.runtime.manage',
  'studio.git.manage',
  'studio.store.approve',
  // LIB-2: a version of a skill, for all projects
  'studio.skill.approve',
  // ORG-1: make groups, find projects that only some people see, and say what a new project is
  'studio.people.manage',
  // SCN-1: who may accept a security finding, and who is told of a new one
  'security.manage',
] as const

/** Creating a workspace (PLT-07), changing a page of a repository's wiki (WIS-3) and a spec project (SPC-01), publishing a skill (SAG-03), building in Studio (STU-1), saying who sees a project there that they manage (ORG-1), locking it (ORG-4), looking after a unit that they manage (ORG-3) and saying what becomes of a security finding (SCN-1): every role but the view-only one. */
const WRITERS = ['workspace.create', 'wiki.edit', 'specs.project.create', 'skills.publish', 'studio.project.create', 'studio.package.edit', 'studio.project.lock', 'studio.project.share', 'studio.unit.manage', 'security.write'] as const

/** The actions each role has on its organisation without a resource grant, sorted. */
export const ROLE_ACTIONS: Readonly<Record<OrgRole, readonly string[]>> = {
  owner: [...EVERY_MEMBER, ...ADMINS, ...WRITERS, 'org.delete', 'org.restore', 'org.transfer', 'billing.manage', 'org.sso.manage', 'studio.store.give', 'studio.hosted.order', 'test_data.real'].sort(),
  admin: [...EVERY_MEMBER, ...ADMINS, ...WRITERS].sort(),
  editor: [...EVERY_MEMBER, ...WRITERS].sort(),
  viewer: [...EVERY_MEMBER].sort(),
}

/** True when `role` may do `action` on its organisation without a resource grant. */
export function roleAllows(role: OrgRole, action: string): boolean {
  return ROLE_ACTIONS[role].includes(action)
}

/**
 * What a member of any role may do when an administrator lets them approve in Studio (`studioApprover` of a member and of a
 * membership): decide about entries of the business map and test cases, approve a release that they changed nothing in, and
 * approve apps for the store and skills for the library, and lock a project that they approve in. For the people who answer for a decision and do not run the organisation, such as a head of finance.
 */
export const STUDIO_APPROVER_ACTIONS: readonly string[] = ['studio.entry.approve', 'studio.project.lock', 'studio.release.approve', 'studio.skill.approve', 'studio.store.approve']

/**
 * What a member of any role may do when an administrator makes them an auditor (`auditor` of a member and of a membership): read
 * the audit log, export it, and let a program read it with an API token of theirs. For an auditor or somebody of the security
 * team, who should change nothing.
 */
export const AUDITOR_ACTIONS: readonly string[] = ['audit.read']

/** Who somebody is in the organisation: their role, and the rights an administrator gave them on top of it. */
export interface MemberStanding {
  role: OrgRole
  studioApprover?: boolean | undefined
  auditor?: boolean | undefined
}

/** A role alone, or a member with their extra rights. */
export const standingOf = (who: OrgRole | MemberStanding): MemberStanding => (typeof who === 'string' ? { role: who } : who)

/** `roleAllows` for a member, whose extra rights hold with any role. */
export function memberAllows(member: MemberStanding, action: string): boolean {
  return roleAllows(member.role, action)
    || (member.studioApprover === true && STUDIO_APPROVER_ACTIONS.includes(action))
    || (member.auditor === true && AUDITOR_ACTIONS.includes(action))
}

/**
 * What nobody may do in a personal space (ADR 0014), whatever their role: it has one member, its owner, so there is
 * nobody to invite, remove or hand it to, no domain to sign in through, no second person who could approve a release of
 * Studio (STU-1), and it is deleted with its owner's account, not by itself. The server refuses these with 403 `forbidden`, `details.reason: 'personal_space'` (`decide()` reads
 * this list; `role-actions.test.ts` checks every name is an action); the web app hides their pages and buttons.
 */
export const PERSONAL_SPACE_BLOCKED_ACTIONS: readonly string[] = ['directory.sync', 'guest.manage', 'member.invite', 'member.remove', 'member.role.update', 'org.delete', 'org.sso.manage', 'org.transfer', 'studio.people.manage', 'studio.project.lock', 'studio.project.share', 'studio.release.approve', 'studio.unit.manage']

/** True when `action` is possible in a personal space at all (the role still has to allow it). */
export function personalSpaceAllows(action: string): boolean {
  return !PERSONAL_SPACE_BLOCKED_ACTIONS.includes(action)
}
