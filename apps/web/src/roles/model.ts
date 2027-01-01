/** What the page "Roles" and "What may this person do?" show and send (CTL-3, docs/cloud/roles.md): pure functions of what the platform answers. */
import {
  BUILT_IN_ROLES, groupOf, isRight, RIGHT_GROUPS, RIGHT_IDS, withoutRight, withTaken,
  type BuiltInRole, type CreateRoleBody, type MemberRights, type OwnRole, type OwnRoleList, type RightGroup, type RightId, type RoleHolder, type UpdateRoleBody,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import { settingsProblem, type SettingsProblem } from '../settings/settings-errors'
import { codeOf, detailsOf, invalidPaths, reasonOf } from '../shell/errors'
import { holdsWords } from '../shell/find-words'

export const ROLES_FLAG = 'cloud.own_roles'

/** The query of the page's address that names the role which it shows. */
export const ROLE_QUERY = 'role'

export const BUILT_IN_WORDS: Record<BuiltInRole, { name: string; about: string }> = {
  owner: { name: 'web.orgs.role.owner', about: 'web.roles.builtIn.owner' },
  admin: { name: 'web.orgs.role.admin', about: 'web.roles.builtIn.admin' },
  editor: { name: 'web.orgs.role.editor', about: 'web.roles.builtIn.editor' },
  viewer: { name: 'web.orgs.role.viewer', about: 'web.roles.builtIn.viewer' },
  auditor: { name: 'web.settings.members.rights.auditor.is', about: 'web.roles.builtIn.auditor' },
  studio_approver: { name: 'web.settings.members.rights.studio.is', about: 'web.roles.builtIn.studioApprover' },
}
export const GROUP_WORDS: Record<RightGroup, string> = {
  cowork: 'web.roles.group.cowork',
  workspaces: 'web.roles.group.workspaces',
  specs: 'web.roles.group.specs',
  knowledge: 'web.roles.group.knowledge',
  studio: 'web.roles.group.studio',
  people: 'web.roles.group.people',
  organisation: 'web.roles.group.organisation',
  security: 'web.roles.group.security',
  money: 'web.roles.group.money',
}

/** The rights by group, in the order of the list. */
export const RIGHTS_BY_GROUP: ReadonlyArray<{ group: RightGroup; rights: readonly RightId[] }> = RIGHT_GROUPS.map(group => ({ group, rights: RIGHT_IDS.filter(id => groupOf(id) === group) }))

/** The switch of the company map (#2424). */
export const MAP_FLAG = 'cloud.company_map'
const isOfMap = (id: RightId): boolean => id.startsWith('company_map.')
/** The rights that are not shown: while the company map is off nobody can use those in it. One that an own role has (`has`) is shown nevertheless, so that no role keeps a right which nobody sees. */
export const unseenRights = (isMapOn: boolean, has: readonly RightId[] = []): ReadonlySet<RightId> => new Set(isMapOn ? [] : RIGHT_IDS.filter(id => isOfMap(id) && !has.includes(id)))

const isBuiltIn = (id: string): id is BuiltInRole => (BUILT_IN_ROLES as readonly string[]).includes(id)

export type ShownRole = { kind: 'builtIn'; id: BuiltInRole; rights: readonly RightId[]; people: number } | { kind: 'own'; id: string; role: OwnRole }

/** The role that the address names; without one, or when it is gone, the first own one, else Editor. */
export function shownRole(list: OwnRoleList, asked: string | null): ShownRole {
  const own = list.own.find(role => role.id === asked) ?? (asked !== null && isBuiltIn(asked) ? undefined : list.own[0])
  if (own) return { kind: 'own', id: own.id, role: own }
  const id = asked !== null && isBuiltIn(asked) ? asked : 'editor'
  const built = list.builtIn.find(role => role.id === id)
  return { kind: 'builtIn', id, rights: (built?.rights ?? []).filter(isRight), people: built?.people ?? 0 }
}

/** Whether the address names a role that is not there any more. */
export const isGone = (list: OwnRoleList, asked: string | null): boolean => asked !== null && !isBuiltIn(asked) && !list.own.some(role => role.id === asked)

/** What is changed in a role and not saved yet. */
export interface RoleForm {
  name: string
  description: string
  rights: readonly RightId[]
}
export const formOf = (role: Pick<OwnRole, 'name' | 'description' | 'rights'>): RoleForm => ({ name: role.name, description: role.description, rights: RIGHT_IDS.filter(id => role.rights.includes(id)) })

const sameRights = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every(id => b.includes(id))

/** Only what differs from the role as it was read; null: nothing does. */
export function changesOf(form: RoleForm, was: OwnRole): z.input<typeof UpdateRoleBody> | null {
  const before = formOf(was)
  const name = form.name.trim()
  const description = form.description.trim()
  const changes = {
    ...(name !== before.name ? { name } : {}),
    ...(description !== before.description ? { description } : {}),
    ...(sameRights(form.rights, before.rights) ? {} : { rights: [...form.rights] }),
  }
  return Object.keys(changes).length === 0 ? null : { expectedVersion: was.version, ...changes }
}

/** What somebody else saved meanwhile, with the person's own changes on top of it: a right that they turned on or off stays so, and the rest is as saved. */
export function onTopOf(form: RoleForm, was: OwnRole, now: OwnRole): RoleForm {
  const [before, saved] = [formOf(was), formOf(now)]
  const on = form.rights.filter(id => !before.rights.includes(id))
  const off = before.rights.filter(id => !form.rights.includes(id))
  return {
    name: form.name.trim() === before.name ? saved.name : form.name,
    description: form.description.trim() === before.description ? saved.description : form.description,
    rights: off.reduce<readonly RightId[]>((rights, id) => withoutRight(rights, id), withTaken([...saved.rights, ...on])),
  }
}

/** A right turned on or off, with the others that go with it: what it takes along, or what cannot be without it. */
export function turned(rights: readonly RightId[], id: RightId, isOn: boolean): { rights: readonly RightId[]; along: readonly RightId[] } {
  const next = isOn ? withTaken([...rights, id]) : withoutRight(rights, id)
  const along = (isOn ? next.filter(one => !rights.includes(one)) : rights.filter(one => !next.includes(one))).filter(one => one !== id)
  return { rights: next, along }
}

/** The rights that would be new in the role with this one, and that the person does not have: they cannot give it. A right that the saved role has can be turned on again. */
export function lackedFor(id: RightId, saved: readonly string[], mine: readonly string[]): RightId[] {
  return withTaken([id]).filter(one => !saved.includes(one) && !mine.includes(one))
}

/** The rights of a role that the person does not have, so that they cannot give the role to anybody. */
export const lackedOf = (rights: readonly string[], mine: readonly string[]): RightId[] => rights.filter(isRight).filter(id => !mine.includes(id))

export interface NewRoleForm {
  name: string
  description: string
  /** A built-in role, the id of an own one, or '' for none. */
  from: string
}
/** The rights that a new role starts with: those of the other role, without the ones that the person does not have. */
/** While the company map is off a new role starts without the rights in it: whoever makes it does not see them, and does not give them either. */
export function startOf(from: string, list: OwnRoleList, isMapOn: boolean): { rights: RightId[]; leftOut: RightId[] } {
  const unseen = unseenRights(isMapOn)
  const theirs = (from === '' ? [] : (list.own.find(role => role.id === from)?.rights ?? list.builtIn.find(role => role.id === from)?.rights ?? [])).filter(isRight).filter(id => !unseen.has(id))
  const leftOut = lackedOf(theirs, list.mine)
  return { rights: leftOut.reduce<RightId[]>((rights, id) => withoutRight(rights, id), withTaken(theirs)), leftOut }
}
export const createBody = (form: NewRoleForm, rights: readonly RightId[]): z.input<typeof CreateRoleBody> => ({
  name: form.name.trim(),
  description: form.description.trim(),
  madeFrom: form.from === '' ? null : (form.from as BuiltInRole),
  rights: [...rights],
})

const plain = (text: string): string => text.normalize('NFKC').toLowerCase()
export const matches = (name: string, search: string): boolean => holdsWords(search, name)

/** Two names that would be the same for the platform. */
export const isTaken = (name: string, list: OwnRoleList, except?: string): boolean => {
  const same = (one: string) => one.normalize('NFC').toLowerCase() === name.trim().normalize('NFC').toLowerCase()
  return list.own.some(role => role.id !== except && same(role.name)) || BUILT_IN_ROLES.some(id => same(id) || same(id.replace('_', ' ')))
}

export interface RoleProblem extends SettingsProblem {
  /** Somebody else saved the role meanwhile. */
  isConflict?: boolean
  /** The name is the reason. */
  isName?: boolean
  /** The rights that the person does not have. */
  lacked?: readonly RightId[]
  /** The role is given to somebody: they have to get something instead. */
  isInUse?: boolean
}

export function roleProblem(error: unknown): RoleProblem {
  const reason = reasonOf(error)
  if (reason === 'version_conflict') return { key: 'web.roles.problem.changedElsewhere', isConflict: true }
  if (reason === 'name_taken') return { key: 'web.roles.problem.nameTaken', isName: true }
  if (reason === 'role_in_use') return { key: 'web.roles.problem.inUse', isInUse: true }
  if (reason === 'holder_not_found') return { key: 'web.roles.problem.holderGone', gone: true }
  if (reason === 'grant_gone') return { key: 'web.roles.problem.grantGone', gone: true }
  if (reason === 'right_missing') {
    const { rights } = detailsOf(error)
    return { key: 'web.roles.problem.rightMissing', lacked: Array.isArray(rights) ? rights.filter(isRight) : [] }
  }
  if (codeOf(error) === 'limit_reached') return { key: 'web.roles.problem.tooMany' }
  if (codeOf(error) === 'feature_disabled') return { key: 'web.roles.switchedOff' }
  const problem = settingsProblem(error)
  if (problem.fields?.includes('name')) return { key: 'web.roles.problem.name', isName: true }
  if (invalidPaths(error).includes('query.instead')) return { key: 'web.roles.problem.insteadGone' }
  return problem.gone ? { ...problem, key: 'web.roles.problem.gone' } : problem
}

/** Who has a role, without a name of a holder that has none. */
export const holderName = (holder: Pick<RoleHolder, 'name' | 'email'>): string => holder.name || holder.email || ''

/** The rights of a person by group, each with what gives it; none: they do not have it. */
export function rightsOf(answer: MemberRights, isMapOn: boolean): Array<{ group: RightGroup; has: number; rights: Array<{ id: RightId; from: MemberRights['rights'][number]['from'] }> }> {
  const from = new Map(answer.rights.map(({ right, from }) => [right, from]))
  const unseen = unseenRights(isMapOn)
  return RIGHTS_BY_GROUP.map(({ group, rights }) => {
    const all = rights.filter(id => !unseen.has(id)).map(id => ({ id, from: from.get(id) ?? [] }))
    return { group, has: all.filter(one => one.from.length > 0).length, rights: all }
  })
}
