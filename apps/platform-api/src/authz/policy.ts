/**
 * The permission matrix (PLT-04 step 2): which organisation roles may do each action without a resource grant.
 * `'resource'` marks an action that only a registered resource grant resolver can give (authorize.ts).
 *
 * The client copy is `ROLE_ACTIONS` in packages/platform-client/src/schemas/roles.ts; role-actions.test.ts fails
 * when the two differ, so a change of the matrix edits both files in one commit. Rules that depend on the target
 * person (an admin cannot change, remove or invite owners; the last owner stays) are checked by the members and
 * invitations handlers after `authorize()` allowed the action.
 */
import { AUDITOR_ACTIONS, ORG_ROLES, rightsOpen, standingOf, STUDIO_APPROVER_ACTIONS, type MemberStanding, type OrgRole } from '@nexgile/platform-client'
import { SPECS_RESOURCE_ACTION_NAMES, type Action } from './actions.ts'

const ALL: readonly OrgRole[] = ORG_ROLES
const ADMINS: readonly OrgRole[] = ['owner', 'admin']
const WRITERS: readonly OrgRole[] = ['owner', 'admin', 'editor']
const OWNER: readonly OrgRole[] = ['owner']

/** Every action inside a spec project comes from the project's resolvers (src/specs/authz.ts), never from the role alone. */
const SPECS_RESOURCE_POLICY = Object.fromEntries(SPECS_RESOURCE_ACTION_NAMES.map((a) => [a, 'resource'])) as Record<(typeof SPECS_RESOURCE_ACTION_NAMES)[number], 'resource'>

export const POLICY: Readonly<Record<Action, readonly OrgRole[] | 'resource'>> = {
  'org.read': ALL,
  'member.list': ALL,
  'repo.list': ALL,
  'workspace.list': ALL,
  // Removing yourself from an organisation needs no role.
  'member.leave': ALL,
  'org.update': ADMINS,
  'org.delete': OWNER,
  'org.restore': OWNER,
  'org.transfer': OWNER,
  'org.export': ADMINS,
  'member.invite': ADMINS,
  'member.remove': ADMINS,
  'member.role.update': ADMINS,
  // CTL-3
  'role.manage': ADMINS,
  // CTL-6
  'rules.manage': ADMINS,
  'guest.manage': ADMINS,
  'git.installation.manage': ADMINS,
  'knowledge.connect': ADMINS,
  'knowledge.erase': ADMINS,
  'secret.org.read': ADMINS,
  'secret.org.manage': ADMINS,
  'audit.read': ADMINS,
  'usage.read': ADMINS,
  // CTL-1: budgets in money for the organisation and its people
  'budget.manage': ADMINS,
  'api_token.service.manage': ADMINS,
  'billing.manage': OWNER,
  'org.sso.manage': OWNER,
  // CTL-4: from which addresses the organisation is reached
  'org.addresses.manage': ADMINS,
  // CTL-10: what an installation for one organisation lets out, and its versions
  'org.installation.manage': ADMINS,
  // CTL-9: the key in its own cloud account under which its data lies
  'org.customer_key.read': ADMINS,
  'org.customer_key.manage': OWNER,
  'test_data.real': OWNER,
  'directory.sync': ADMINS,
  'workspace.create': WRITERS,
  'workspace.manage': ADMINS,
  'workspace.repository.allow': OWNER,
  'machine.read': ADMINS,
  'machine.manage': ADMINS,
  'environment.read': ALL,
  'environment.manage': ADMINS,
  'workspace.connect': 'resource',
  'workspace.secret.manage': 'resource',
  'workspace.tasks.read': 'resource',
  'workspace.tasks.run': 'resource',
  'workspace.tasks.manage': 'resource',
  'specs.project.create': WRITERS,
  'specs.work': WRITERS,
  'specs.manage': ADMINS,
  'specs.search': ALL,
  'automations.pause': ADMINS,
  'wiki.manage': ADMINS,
  'wiki.edit': WRITERS,
  'data.manage': ADMINS,
  'data.ask': WRITERS,
  // CMP-1
  'company_map.read': ALL,
  'company_map.write': WRITERS,
  'company_map.approve': ADMINS,
  // SAG-03: installing in a cloud workspace also needs access to the workspace (src/skills-library/routes.ts).
  'skills.read': ALL,
  'skills.publish': WRITERS,
  'skills.review': ADMINS,
  'skills.install': ALL,
  // STU-1: a release also needs somebody who did not edit the version (src/studio/rights.ts).
  'studio.project.view': ALL,
  'studio.project.create': WRITERS,
  'studio.package.edit': WRITERS,
  'studio.entry.approve': ADMINS,
  'studio.release.approve': ADMINS,
  'studio.runtime.manage': ADMINS,
  'studio.store.approve': ADMINS,
  // LIB-4: whether projects of the organisation go to other organisations at all
  'studio.store.give': OWNER,
  // PRQ-9: whether a rule of the organisation may approve a pull request at all; whoever may change the rules closes it
  'review.approvals.unlock': OWNER,
  // RDY-6: what costs money each month, ends a Runtime with everything in it, or takes everything along
  'studio.hosted.order': OWNER,
  // LIB-2: never of a version of a skill that they wrote something in (studio/skills/service.ts)
  'studio.skill.approve': ADMINS,
  'studio.git.manage': ADMINS,
  // ORG-1: on a project that they manage (authz/studio-project.ts)
  'studio.project.share': WRITERS,
  // ORG-4: on a project that they manage, or whose releases they approve (studio/locks/service.ts)
  'studio.project.lock': WRITERS,
  // ORG-3: a unit that they manage (studio/units/service.ts)
  'studio.unit.manage': WRITERS,
  'studio.people.manage': ADMINS,
  // SCN-1
  'security.read': ALL,
  'security.write': WRITERS,
  'security.manage': ADMINS,
  'security.attack.agree': OWNER,
  'incidents.read': ALL,
  'incidents.write': WRITERS,
  'incidents.manage': ADMINS,
  // CTL-3: in a workspace that they were let into (modules/runners/access.ts)
  'cowork.threads.start': WRITERS,
  'cowork.comment': WRITERS,
  'cowork.approve': WRITERS,
  'cowork.merge': WRITERS,
  'cowork.files.change': WRITERS,
  'cowork.terminal': WRITERS,
  'cowork.browser.use': WRITERS,
  'cowork.browser.sign_ins': WRITERS,
  'cowork.sources.use': WRITERS,
  'cowork.settings': WRITERS,
  ...SPECS_RESOURCE_POLICY,
  // SAG-02: a project's files follow the project role, the organisation's files the organisation role (src/knowledge/authz.ts).
  'knowledge.read': 'resource',
  'knowledge.manage': 'resource',
  'knowledge.decide': 'resource',
  // SAG-05: a project's feedback follows the project role (src/feedback/authz.ts).
  'feedback.read': 'resource',
  'feedback.triage': 'resource',
  'feedback.submit': 'resource',
  // SAG-04: a project's automations follow the project role (src/automations/authz.ts).
  'automations.read': 'resource',
  'automations.manage': 'resource',
  // TST-1: a project's tests follow the project role (src/testing/authz.ts).
  'tests.read': 'resource',
  'tests.comment': 'resource',
  'tests.write': 'resource',
  'tests.manage': 'resource',
  // SCP-4: a project's releases follow the project role (src/specs/releases/authz.ts).
  'releases.read': 'resource',
  'releases.write': 'resource',
  'releases.delete': 'resource',
}

/** True when `role` may do `action` on its organisation without a resource grant. */
export function roleAllows(role: OrgRole, action: Action): boolean {
  const roles = POLICY[action]
  return roles !== 'resource' && roles.includes(role)
}

/**
 * Who somebody is in the organisation: their role, what an administrator gave them on top of it (`memberships.studio_approver`,
 * `memberships.auditor`), and the rights of the organisation's own roles that they have (own-roles.ts).
 */
export type Standing = MemberStanding

/** `roleAllows` for a person: the extra rights (`STUDIO_APPROVER_ACTIONS`, `AUDITOR_ACTIONS`) and own roles hold with any role. */
export function memberAllows(who: OrgRole | Standing, action: Action): boolean {
  const { role, studioApprover, auditor, rights } = standingOf(who)
  return roleAllows(role, action)
    || (studioApprover === true && STUDIO_APPROVER_ACTIONS.includes(action))
    || (auditor === true && AUDITOR_ACTIONS.includes(action))
    || (rights !== undefined && rightsOpen(rights, action))
}

/** The built-in roles that have `action`, for a statement that asks it of many people at once (own-roles.ts `memberMay`). */
export function rolesWith(action: Action): OrgRole[] {
  return ORG_ROLES.filter((role) => roleAllows(role, action))
}

/** The actions `role` has without a resource grant, sorted (compared with ROLE_ACTIONS). */
export function actionsOfRole(role: OrgRole): Action[] {
  return (Object.keys(POLICY) as Action[]).filter((action) => roleAllows(role, action)).sort()
}
