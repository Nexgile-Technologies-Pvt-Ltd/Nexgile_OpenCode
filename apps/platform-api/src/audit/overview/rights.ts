/**
 * Which events give somebody more than they had (SEE-6): the action, what it says about the right, and who got it. A right that is taken away or made smaller is
 * none, and neither is joining, unless as an Admin. A new action that widens a right gets a line here; `parts.test.ts` goes through all actions about rights.
 */
import { AUDIT_ACTIONS, type AuditAction } from '../catalogue.ts'

/** The words for them are `web.settings.audit.look.right.<name>`. */
export const GIVEN_RIGHTS = [
  'owner', 'admin', 'editor', 'approve', 'auditor', 'token_admin', 'program_more', 'support',
  'invited_admin', 'group',
  'repository',
  'project_release', 'project_manage', 'project_everybody', 'unit_release', 'unit_people', 'unit_manage', 'spec_admin', 'spec_owner',
] as const
export type GivenRightName = (typeof GIVEN_RIGHTS)[number]

type Details = Readonly<Record<string, unknown>>
interface Given {
  right: GivenRightName
  /** The id of whoever got it. Null: nobody by name. */
  to: string | null
}

const ORG = ['viewer', 'editor', 'admin', 'owner'] as const
const SPEC = ['viewer', 'commenter', 'editor', 'admin', 'owner'] as const
const PROJECT = ['look', 'change', 'release', 'manage'] as const
const UNIT = ['look', 'change', 'release', 'people', 'manage'] as const

/** `to`, when it is more than `from`. */
function more<Right extends string>(order: readonly Right[], from: unknown, to: unknown): Right | null {
  const [before, after] = [order.indexOf(from as Right), order.indexOf(to as Right)]
  return after > before ? order[after]! : null
}
const role = (from: unknown, to: unknown): GivenRightName | null => {
  const now = more(ORG, from, to)
  return now === 'viewer' ? null : now
}
const joined = (d: Details, target: string | null) => one(d.role === 'admin' || d.role === 'owner' ? d.role : null, target)
const specRole = (now: string | null): GivenRightName | null => (now === 'admin' ? 'spec_admin' : now === 'owner' ? 'spec_owner' : null)
function one(right: GivenRightName | null, to: string | null): Given | null {
  return right ? { right, to } : null
}

const READ: Partial<Record<AuditAction, (details: Details, target: string | null) => Given | null>> = {
  'member.role_changed': (d, target) => one(role(d.from, d.to), target),
  'sso.member.role_changed': (d, target) => one(role(d.from, d.to), target),
  // Whoever is invited as an Admin has no name here yet, so it is told when they are invited: `invitation.accepted` is their own event.
  'invitation.created': (d) => one(d.role === 'admin' ? 'invited_admin' : null, null),
  'join_request.accepted': joined,
  'sso.member.jit_added': joined,
  'directory.member_added': joined,
  'org.transferred': (_, target) => one('owner', target),
  'member.studio_approver_changed': (d, target) => one(d.to === true ? 'approve' : null, target),
  'member.auditor_changed': (d, target) => one(d.to === true ? 'auditor' : null, target),
  'api_token.created': (d) => one(d.kind === 'service' && d.role === 'admin' ? 'token_admin' : null, null),
  'oauth.grant_extended': () => one('program_more', null),
  'studio.hosted.help_opened': () => one('support', null),
  'studio.access.given': (d) => {
    const now = more(PROJECT, d.was, d.may)
    return one(now === 'release' ? 'project_release' : now === 'manage' ? 'project_manage' : null, d.kind === 'person' && typeof d.whoId === 'string' ? d.whoId : null)
  },
  'studio.access.let_in': (d) => {
    const now = more(PROJECT, d.was, d.may)
    return one(now === 'release' ? 'project_release' : now === 'manage' ? 'project_manage' : null, null)
  },
  'studio.access.set': (d) => one(d.was === 'people' && d.access === 'everyone' ? 'project_everybody' : null, null),
  'studio.unit.given': (d) => {
    const now = more(UNIT, d.was, d.may)
    return one(now === 'release' ? 'unit_release' : now === 'people' ? 'unit_people' : now === 'manage' ? 'unit_manage' : null, d.kind === 'person' && typeof d.whoId === 'string' ? d.whoId : null)
  },
  // What a group may do in projects and units, everybody in it may do.
  'studio.group.person_added': (d) => one('group', typeof d.userId === 'string' ? d.userId : null),
  // CTL-5: the Git server says that they may not read it, and an owner let them use it in one workspace
  'workspace.repositories_allowed': (d) => one(Array.isArray(d.added) && d.added.length > 0 ? 'repository' : null, typeof d.user_id === 'string' ? d.user_id : null),
  'specs.member.added': (d, target) => one(specRole(more(SPEC, null, d.role)), target),
  'specs.member.role_changed': (d, target) => one(specRole(more(SPEC, d.from, d.to)), target),
}

export const WIDENING_ACTIONS: readonly string[] = Object.keys(READ).filter((action) => action in AUDIT_ACTIONS)

export const givenBy = (action: string, details: Details, target: string | null): Given | null => READ[action as AuditAction]?.(details, target) ?? null
