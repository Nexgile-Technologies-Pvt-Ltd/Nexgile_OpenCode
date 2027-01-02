/**
 * What the Specs pages show to whom (SPC-16 "Role-aware UI"). The pages never decide access: they mirror the
 * project's `allowed` (SPC-01's answer for the person) and PLT-04's `ROLE_ACTIONS` for the organisation, and the
 * server decides every request.
 *
 * - New project: organisation owners, admins and editors (`specs.project.create`); never the view-only role.
 * - Settings tabs: Members for everyone who can see the project (without controls unless `members.manage`); General
 *   with `project.manage`; Repositories with `repositories.manage`; Drift checks (SAG-06) for everyone who can see the
 *   project (its settings without controls unless `project.manage`); Feedback form (SAG-05) for Editors and above. The
 *   address of a tab that a member's role does not open says who opens it (`settingsOpenedBy`); a guest gets the not-found page.
 * - Member rows: role and Remove with `members.manage`; the owner role (giving it, or changing an owner) only for a
 *   project owner (SPC-01's `owner_role_needs_owner`). The only owner keeps the role (`isOnlyOwner`; the server answers 409 `last_owner`).
 * - "Invite someone": organisation owners and admins (`member.invite`).
 */
import { canWorkIn, isOwner, leadsSpecs, memberAllows, roleAllows, SPECS_ROLES, type Member, type MemberStanding, type SpecProjectDetail, type SpecProjectMember, type SpecsAction, type SpecsRole } from '@nexgile/platform-client'
import type { SettingsTab } from './paths'

/** SAG-05: the project roles that triage feedback (the server's `feedback.triage`; `feedback/model.ts` `mayTriage`). */
export const FEEDBACK_TRIAGERS: readonly SpecsRole[] = ['owner', 'admin', 'editor']

/** Who may edit work items, and so be given one (`workItem.write`). */
export const WORK_ITEM_EDITORS: readonly SpecsRole[] = ['owner', 'admin', 'editor']

/** The role to choose people by for work: an organisation viewer is at most a Viewer here, whatever the project gives. */
export const roleThatCounts = (member: { role: SpecsRole; countsAs?: SpecsRole }): SpecsRole => member.countsAs ?? member.role

export function canCreateProject(who: MemberStanding): boolean {
  return memberAllows(who, 'specs.project.create')
}

/** The organisation's Invite (WEB-07's Members page, `#invite`). */
export function canInviteToOrg(who: MemberStanding): boolean {
  return memberAllows(who, 'member.invite')
}

export type ProjectRights = Pick<SpecProjectDetail, 'allowed' | 'myRole'>

export function projectAllows(project: Pick<SpecProjectDetail, 'allowed'>, action: SpecsAction): boolean {
  return project.allowed.includes(action)
}

/**
 * RPL-9: the person reads what only those read who write in a project, such as what people answered, and reads it still once its system was
 * switched off. What a page offers to change follows from `projectAllows(project, 'document.edit')` as everywhere.
 */
export function readsRecords(project: Pick<SpecProjectDetail, 'allowed' | 'readsRecords'>): boolean {
  return projectAllows(project, 'document.edit') || project.readsRecords === true
}

/** SGN-7: the person has a role on parts of the project only (`areas` names them). */
export function onPartsOnly(project: Pick<SpecProjectDetail, 'areas'>): boolean {
  return project.areas !== undefined
}

/**
 * The person is shown less than a member of the project: a part of it (SGN-7), or all of its work as a guest of the organisation
 * (SGN-10), and then nothing of its code, its settings, or what it asks of others.
 */
export function seesLess(project: Pick<SpecProjectDetail, 'areas' | 'guest'>): boolean {
  return onPartsOnly(project) || project.guest === true
}

/** Whether the person may rename, move and connect features: what a part is made of is for people with a role on all of the project. */
export function mayChangeFeatures(project: Pick<SpecProjectDetail, 'allowed' | 'areas'>): boolean {
  return projectAllows(project, 'document.edit') && !onPartsOnly(project)
}

/**
 * HLP-2: **New change** is there for whoever may make a page, and for a member who may only suggest: its page says who can give them the
 * role for it. A guest is not told to ask.
 */
export function seesNewChange(project: Pick<SpecProjectDetail, 'allowed' | 'areas' | 'guest'>): boolean {
  return projectAllows(project, 'spec.create') || (projectAllows(project, 'document.suggest') && !seesLess(project))
}

/** The settings tabs the person may open, in order. */
export function visibleSettingsTabs(project: Pick<SpecProjectDetail, 'allowed'> & Partial<Pick<SpecProjectDetail, 'myRole' | 'kind'>>): SettingsTab[] {
  const tabs: SettingsTab[] = []
  if (projectAllows(project, 'project.manage')) tabs.push('general')
  if (projectAllows(project, 'project.view')) tabs.push('members')
  // SGN-7: who works on a part of the project only (not on a programme, which has no features, nor in a personal space)
  if (projectAllows(project, 'members.manage') && project.kind !== 'programme') tabs.push('parts')
  // SGN-2.2: who from outside can open documents, for the people who may invite them (not in a personal space)
  if (projectAllows(project, 'members.manage')) tabs.push('guests')
  // RPO-12: every member reads which repositories are connected and who owns the code, and editors say who an owner is;
  // connecting and the folders need repositories.manage (the tab says so)
  if (projectAllows(project, 'project.view')) tabs.push('repositories')
  // SPC-12: the switches need project.manage, Re-scan repositories.manage
  if (projectAllows(project, 'project.manage') || projectAllows(project, 'repositories.manage')) tabs.push('pull-requests')
  // SAG-06: the list reads with project.view, the settings and Retry need project.manage
  if (projectAllows(project, 'project.view')) tabs.push('drift-checks')
  // SAG-05: the public form is set by the people who triage feedback (the server's `feedback.triage`)
  if (project.myRole && FEEDBACK_TRIAGERS.includes(project.myRole)) tabs.push('feedback-form')
  // DOC-5: every member reads the templates; project.manage edits them (the tab says so)
  if (projectAllows(project, 'project.view')) tabs.push('templates')
  // DSI-4: every member reads the terms; editors change the project's, organisation admins the organisation's
  if (projectAllows(project, 'project.view')) tabs.push('terms')
  // SCP-10: every member reads for which countries, customers or editions the text is; editors change the list (the tab says so)
  if (projectAllows(project, 'project.view')) tabs.push('variants')
  // SGN-1: every member reads the approval templates; project.manage chooses the project's (the tab says so)
  if (projectAllows(project, 'project.view')) tabs.push('approvals')
  // WI-4: every member reads the work item statuses; project.manage changes them (the tab says so)
  if (projectAllows(project, 'project.view')) tabs.push('statuses')
  // DOC-3: the project's design categories are added, changed and deleted by its admins
  if (projectAllows(project, 'project.manage')) tabs.push('design-categories')
  // #793: the test agent's test accounts are approved and set by the project's admins (the server's `tests.manage`)
  if (projectAllows(project, 'project.manage')) tabs.push('test-accounts')
  // IMP-10: everyone on the project reads who the security contacts are; its Owners change them (the tab says so)
  if (projectAllows(project, 'project.view')) tabs.push('security-contacts')
  // DSI-2: every member reads the rules and exceptions; what they may change is in the answer
  if (projectAllows(project, 'project.view')) tabs.push('standards')
  // IMP-5: every member reads the label, the date and the limit of urgent fixes; project.manage changes them
  if (projectAllows(project, 'project.view')) tabs.push('urgent-fixes')
  // SGN-5: every member reads whether other projects may send requests; project.manage changes it
  if (projectAllows(project, 'project.view')) tabs.push('requests')
  // SGN-4: which programmes the project is in, and what they may read, for its admins; a programme is in none
  if (projectAllows(project, 'project.manage') && project.kind !== 'programme') tabs.push('programmes')
  // JSY-1.1: every member reads what is copied from Jira; the organisation's Owners and Admins change it (the answer says so)
  if (projectAllows(project, 'project.view')) tabs.push('tickets')
  // DSI-5: the same for the files in Figma
  if (projectAllows(project, 'project.view')) tabs.push('figma')
  // SRC-17: every member reads where approved specs are published; project.manage chooses it (the tab says so)
  if (projectAllows(project, 'project.view')) tabs.push('publishing')
  return tabs
}

export interface MemberControls {
  /** The roles the row's select offers (its own role included); empty: the role is shown as text. */
  roleOptions: readonly SpecsRole[]
  canRemove: boolean
}

const NONE: MemberControls = { roleOptions: [], canRemove: false }

/** The controls of one member's row for the person looking (`viewer`, the project's answer for them). */
export function memberControls(viewer: ProjectRights, member: { role: SpecsRole }): MemberControls {
  if (!projectAllows(viewer, 'members.manage')) return NONE
  const owner = viewer.myRole === 'owner'
  // Only a project owner gives the owner role or changes an owner's role (SPC-01)
  if (member.role === 'owner' && !owner) return NONE
  return { roleOptions: SPECS_ROLES.filter(role => owner || role !== 'owner'), canRemove: true }
}

/**
 * Whether the project would be without an Owner when `member` stopped being one, as the server counts them: whose account is
 * deleted does not count, nor does somebody who may only view things in the organisation, beside an Owner who may do more.
 * `members` is everybody in the project.
 */
export function isOnlyOwner(member: Owner, members: readonly Owner[], personOf: (userId: string) => InOrg | undefined): boolean {
  if (member.role !== 'owner') return false
  const onlyViewsHere = (m: Owner) => {
    const person = personOf(m.userId)
    return person !== undefined && !canWorkIn(person, 'specs')
  }
  return !members.some(m => m.userId !== member.userId && m.role === 'owner' && !m.accountDeleted && (!onlyViewsHere(m) || onlyViewsHere(member)))
}
type Owner = Pick<SpecProjectMember, 'userId' | 'role' | 'accountDeleted'>
/** What the list of the organisation's members says about what somebody may do in Specs. */
export type InOrg = Pick<Member, 'role' | 'worksIn'>

/** The roles Add member offers. */
export function addableRoles(viewer: ProjectRights): readonly SpecsRole[] {
  if (!projectAllows(viewer, 'members.manage')) return []
  return SPECS_ROLES.filter(role => viewer.myRole === 'owner' || role !== 'owner')
}

/**
 * How the organisation shapes a person's project role (SPC-01, docs/specs/roles.md): an organisation owner or admin
 * acts as at least Admin on every project, the view-only role as at most Viewer.
 */
export type OrgRoleNote = 'orgOwner' | 'orgAdmin' | 'orgOwnRole' | 'orgViewer' | null

/** Whether a project role gives more than the organisation lets the person use, who has its view-only role alone: they only look. */
export function onlyViews(person: InOrg | undefined, role: SpecsRole): boolean {
  return person !== undefined && !canWorkIn(person, 'specs') && role !== 'viewer'
}

export function orgRoleNote(person: InOrg | undefined): OrgRoleNote {
  if (!person) return null
  if (leadsSpecs(person)) return isOwner(person.role) ? 'orgOwner' : roleAllows(person.role, 'specs.manage') ? 'orgAdmin' : 'orgOwnRole'
  return canWorkIn(person, 'specs') ? null : 'orgViewer'
}

/** The line under "Members": a programme is a project too, but nobody on its page calls it one. */
export function membersDescription(kind: SpecProjectDetail['kind'], manage: boolean): string {
  if (kind === 'programme') return manage ? 'specs.members.descriptionProgramme' : 'specs.members.descriptionProgrammeReadOnly'
  return manage ? 'specs.members.description' : 'specs.members.descriptionReadOnly'
}

/** Whose role opens a page: the project's Owners and Admins, or whoever writes in it. Nobody's: a page to write on, while the project can only be read. */
export type OpenedBy = 'managers' | 'editors' | 'nobody'

/** What the tabs above ask for, all of it. */
const MANAGES: SpecsAction[] = ['project.view', 'project.manage', 'members.manage', 'repositories.manage']
/** What of it is left to them in a project whose system was switched off (RPL-9). */
const MANAGES_RESTING: SpecsAction[] = ['project.view', 'members.manage']

/**
 * Who opens a tab of the settings that this member's role does not. Null for a tab that this project has for nobody, such as the parts of
 * a programme, and for whoever is shown less than a member: they are not told what else there is.
 */
export function settingsOpenedBy(project: Pick<SpecProjectDetail, 'allowed' | 'areas' | 'guest' | 'switchedOff'> & Partial<Pick<SpecProjectDetail, 'kind'>>, tab: SettingsTab): OpenedBy | null {
  if (seesLess(project) || !projectAllows(project, 'project.view')) return null
  const opensFor = (myRole: SpecsRole, allowed: SpecsAction[]) => visibleSettingsTabs({ ...project, myRole, allowed }).includes(tab)
  if (project.switchedOff) return opensFor('viewer', MANAGES_RESTING) ? 'managers' : opensFor('owner', MANAGES) ? 'nobody' : null
  if (opensFor('editor', ['project.view'])) return 'editors'
  return opensFor('owner', MANAGES) ? 'managers' : null
}
