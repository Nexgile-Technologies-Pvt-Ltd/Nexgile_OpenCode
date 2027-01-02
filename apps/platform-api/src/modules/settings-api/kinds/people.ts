/** Settings: Members, Guests, Roles, and who comes in from the company's own domain. */
import { isOwner, type OrgRole, type RouteResponse, type Routes } from '@nexgile/platform-client'
import type { SettingsValue } from '@nexgile/platform-client/schemas/settings-kinds'
import { ApiError } from '../../../http/errors.ts'
import { driver, only, those, type Calls, type Found } from '../driver.ts'
import { afterOf, cursorOf } from '../value.ts'
import { inSteps, setOf } from './shared.ts'

type Member = RouteResponse<Routes['orgs.members.list']>['items'][number]
const member = (m: Member): Found<SettingsValue<'members'>> => ({
  id: m.userId,
  value: { role: m.role, endsOn: m.endsOn ?? null, studioApprover: m.studioApprover === true, auditor: m.auditor === true },
  about: { email: m.email ?? null, displayName: m.displayName, joinedAt: m.joinedAt, roleGroup: m.roleGroup ?? null, ownRoles: m.ownRoles ?? [] },
})

/** A program could lock everybody out in a second: who owns the organisation is decided by its owners on the page, and nobody's own role by their token. */
function notByCode(c: Calls, was: Found<SettingsValue<'members'>>, isAboutRole: boolean, to?: OrgRole): void {
  if (!isAboutRole) return
  const { principal } = c.ctx
  const no = (reason: string, message: string) => new ApiError('forbidden', message, { details: { reason } })
  if (isOwner(was.value.role) || isOwner(to)) throw no('owner', 'Who is an owner is decided on the page only.')
  if ('userId' in principal && principal.userId === was.id) throw no('own_role', 'Nobody changes their own role or leaves through the API.')
}

/** What the page shows of the sign-in through the company, without the text that proves a domain and without what a test said about a person. */
async function signOn(c: Calls): Promise<Found<SettingsValue<'single-sign-on'>>> {
  const domains = (await c.call('sso.domains.list')).items.map(({ domain, state, verifiedAt, missingSince }) => ({ domain, state, verifiedAt, missingSince }))
  const providers = (await c.call('sso.providers.list')).items.map(({ oidc, saml, ...p }) => ({
    ...{ displayName: p.displayName, kind: p.kind, state: p.state, enforced: p.enforced, jitEnabled: p.jitEnabled, defaultRole: p.defaultRole, groupRoles: p.groupRoles, sessionMaxHours: p.sessionMaxHours },
    ...{ attributeMap: p.attributeMap, testedAt: p.testedAt },
    oidc: oidc && { issuer: oidc.issuer, clientId: oidc.clientId },
    saml: saml && { idpEntityId: saml.idpEntityId, ssoUrl: saml.ssoUrl, certificates: saml.certificates },
  }))
  return { id: 'org', value: {}, about: { domains, providers } }
}

type GroupPage = RouteResponse<Routes['studio.groups.get']>
type Group = GroupPage['group']
/** A group with all its people, page by page. */
async function group(c: Calls, groupId: string): Promise<Found<SettingsValue<'groups'>>> {
  const read = (offset: number) => c.call('studio.groups.get', { params: { groupId }, query: { offset } })
  const first = await read(0)
  const people = first.people.map((p) => p.id)
  // the people of a group of the directory are listed too, and only the directory changes them
  for (let { total } = first; people.length < total; ) {
    const page = await read(people.length)
    if (page.people.length === 0) break
    people.push(...page.people.map((p) => p.id))
    total = page.total
  }
  const g = first.group
  return { id: g.id, value: { name: g.name, description: g.description, people: people.sort() }, about: { fromDirectory: g.fromDirectory, projects: g.projects, createdAt: g.createdAt } }
}
/** All groups, or those with these words. The directory of a large company sends thousands. */
async function groups(c: Calls, q?: string): Promise<Group[]> {
  const all: Group[] = []
  for (let total = Infinity; all.length < total; ) {
    const page = await c.call('studio.groups.list', { query: { offset: all.length, ...(q !== undefined && { q }) } })
    if (page.groups.length === 0) break
    all.push(...page.groups)
    total = page.total
  }
  return all
}
async function movePeople(c: Calls, groupId: string, was: readonly string[], to: readonly string[]): Promise<void> {
  const { come, go } = setOf(was, to)
  inSteps('people', come.length + go.length)
  for (const userId of come) await c.call('studio.groups.add', { params: { groupId, userId }, body: {} })
  for (const userId of go) await c.call('studio.groups.remove', { params: { groupId, userId }, body: {} })
}

type Role = RouteResponse<Routes['roles.list']>['own'][number]
const role = (r: Role): Found<SettingsValue<'roles'>> => ({
  id: r.id,
  value: { name: r.name, description: r.description, madeFrom: r.madeFrom, rights: [...r.rights].sort() } as SettingsValue<'roles'>,
  about: { people: r.holders.reach, createdAt: r.createdAt, updatedAt: r.updatedAt },
  seen: r.version,
})
const roles = async (c: Calls) => (await c.call('roles.list')).own

type Guests = SettingsValue<'guests'>

export const people = [
  driver('invitations', {
    routes: { read: ['orgs.invitations.list'], create: ['orgs.invitations.create'], delete: ['orgs.invitations.revoke'] },
    async list(c, page) {
      const { items, nextCursor } = await c.call('orgs.invitations.list', { query: page })
      return { items: items.map((i) => ({ id: i.id, value: { email: i.email, role: i.role }, about: { invitedBy: i.invitedBy, createdAt: i.createdAt, expiresAt: i.expiresAt, isExpired: i.expired } })), nextCursor }
    },
    // the link in the answer of the page is for the person who is invited, so it is not given on
    create: async (c, value) => (await c.call('orgs.invitations.create', { body: value })).invitation.id,
    delete: async (c, was) => c.call('orgs.invitations.revoke', { params: { invitationId: was.id } }),
  }),
  driver('members', {
    routes: { read: ['orgs.members.list'], change: ['orgs.members.update'], delete: ['orgs.members.remove'] },
    async list(c, page) {
      const { items, nextCursor } = await c.call('orgs.members.list', { query: page })
      return { items: items.map(member), nextCursor }
    },
    isLong: true,
    async find(c, id) {
      const [there] = (await c.call('orgs.members.list', { query: { userId: id } })).items
      return there ? member(there) : null
    },
    async change(c, was, value, changed) {
      notByCode(c, was, changed.has('role'), value.role)
      await c.call('orgs.members.update', { params: { userId: was.id }, body: those(value, changed, 'role', 'endsOn', 'studioApprover', 'auditor') })
    },
    async delete(c, was) {
      notByCode(c, was, true)
      await c.call('orgs.members.remove', { params: { userId: was.id } })
    },
    lock: (tx, id) => tx.named('settings_api.lock_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${id} for no key update`,
  }),
  driver('groups', {
    routes: {
      read: ['studio.groups.list', 'studio.groups.get'],
      create: ['studio.groups.create', 'studio.groups.add'],
      change: ['studio.groups.update', 'studio.groups.add', 'studio.groups.remove'],
      delete: ['studio.groups.delete'],
    },
    async list(c, { limit, cursor }) {
      // the people of a group are read group by group, so only of those on the page
      const after = cursor === undefined ? '' : afterOf(cursor)
      const all = (await groups(c)).sort((a, b) => (a.id < b.id ? -1 : 1)).filter((g) => g.id > after)
      const some = all.slice(0, limit)
      const items: Found<SettingsValue<'groups'>>[] = []
      for (const g of some) items.push(await group(c, g.id))
      return { items, nextCursor: all.length > limit ? cursorOf(some.at(-1)!.id) : null }
    },
    isLong: true,
    async find(c, id) {
      try {
        return await group(c, id)
      } catch (err) {
        if (err instanceof ApiError && err.code === 'not_found') return null
        throw err
      }
    },
    ids: async (c) => (await groups(c)).flatMap((g) => (g.fromDirectory ? [] : [g.id])),
    twin: async (c, { name }) => (await groups(c, name)).find((g) => !g.fromDirectory && g.name.toLowerCase() === name.toLowerCase())?.id ?? null,
    async create(c, value) {
      const made = await c.call('studio.groups.create', { body: { name: value.name, description: value.description } })
      await movePeople(c, made.group.id, [], value.people)
      return made.group.id
    },
    async change(c, was, value, changed) {
      if (changed.has('name') || changed.has('description')) await c.call('studio.groups.update', { params: { groupId: was.id }, body: those(value, changed, 'name', 'description') })
      if (changed.has('people')) await movePeople(c, was.id, was.value.people, value.people)
    },
    delete: async (c, was) => c.call('studio.groups.delete', { params: { groupId: was.id }, body: {} }),
    lock: (tx, id) => tx.named('settings_api.lock_group')`select 1 from org_groups where org_id = ${tx.orgId} and id = ${id} for no key update`,
  }),
  driver('roles', {
    routes: { read: ['roles.list'], create: ['roles.create'], change: ['roles.update'], delete: ['roles.delete'] },
    list: async (c) => ({ items: (await roles(c)).map(role) }),
    create: async (c, value) => (await c.call('roles.create', { body: value })).id,
    change: async (c, was, value, changed) => void (await c.call('roles.update', { params: { roleId: was.id }, body: { expectedVersion: was.seen as number, ...those(value, changed, 'name', 'description', 'rights') } })),
    // a role that somebody has stays, unless what they have instead is said on the page
    delete: async (c, was) => c.call('roles.delete', { params: { roleId: was.id }, query: { expectedVersion: was.seen as number } }),
  }),
  driver('role-holders', {
    routes: { read: ['roles.list', 'roles.holders'], create: ['roles.give'], delete: ['roles.take'] },
    async list(c) {
      const items: Found<SettingsValue<'role-holders'>>[] = []
      for (const r of await roles(c)) {
        for (let offset: number | null = 0; offset !== null; ) {
          const page: RouteResponse<Routes['roles.holders']> = await c.call('roles.holders', { params: { roleId: r.id }, query: { offset } })
          for (const h of page.items) if (h.grantId) items.push({ id: h.grantId, value: { roleId: r.id, holder: h.kind, holderId: h.id }, about: { role: r.name, name: h.name, email: h.email, at: h.at } })
          offset = page.nextOffset
        }
      }
      return { items }
    },
    async create(c, value) {
      await c.call('roles.give', { params: { roleId: value.roleId }, body: { to: [{ kind: value.holder, id: value.holderId }], only: false } })
      const [made] = await c.tx!.named('settings_api.grant')<{ id: string }>`select g.id from org_role_grants g where g.org_id = ${c.orgId} and g.role_id = ${value.roleId} and coalesce(g.user_id, g.group_id, g.directory_group_id, g.token_id) = ${value.holderId}`
      return made!.id
    },
    delete: async (c, was) => c.call('roles.take', { params: { roleId: was.value.roleId, grantId: was.id } }),
  }),
  only('guests', {
    read: 'guests.settings',
    write: 'guests.updateSettings',
    async get(c) {
      const { ssoEnforced, ...value } = await c.call('guests.settings')
      return { value: { ...value, allowedDomains: [...value.allowedDomains].sort() }, about: { ssoEnforced }, seen: value }
    },
    set: (c, value, was) => c.call('guests.updateSettings', { body: { ...value, expected: was.seen as Guests } }),
  }),
  only('company-domain', {
    read: 'orgs.domainJoin.get',
    write: 'orgs.domainJoin.set',
    get: async (c) => ({ value: await c.call('orgs.domainJoin.get') }),
    set: (c, value) => c.call('orgs.domainJoin.set', { body: value }),
  }),
  // read only. The key that proves a domain, and what a test sign-in said about a person, stay on the page
  driver('single-sign-on', {
    routes: { read: ['sso.domains.list', 'sso.providers.list'] },
    list: async (c) => ({ items: [await signOn(c)] }),
    find: async (c, id) => (id === 'org' ? signOn(c) : null),
  }),
]
