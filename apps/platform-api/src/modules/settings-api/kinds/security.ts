/** Settings: Secrets, Cloud sign-in, Network access, Previews, and Sign-in and data; and the findings in the code. */
import { CODE_SEARCHES, type CodeSearchKind, type RouteResponse, type Routes } from '@nexgile/platform-client'
import type { SettingsValue } from '@nexgile/platform-client/schemas/settings-kinds'
import { driver, everyPage, only, those, type Calls, type Found } from '../driver.ts'
import { needed, said } from './shared.ts'

type Secret = RouteResponse<Routes['secrets.org.list']>['items'][number]
// the hint of the page (the last characters of a value) is no business of a program
const secret = (s: Secret): Found<Omit<SettingsValue<'secrets'>, 'value'>> => ({
  id: s.id,
  value: { name: s.name, kind: s.kind, shareWithWorkspaces: s.shareWithWorkspaces, forBuilds: s.forBuilds ?? false, expiresAt: s.expiresAt },
  about: { createdAt: s.createdAt, updatedAt: s.updatedAt, lastUsedAt: s.lastUsedAt },
  stamp: s.updatedAt,
})
const secrets = async (c: Calls) => (await c.call('secrets.org.list')).items
const putSecret = async (c: Calls, { name, ...body }: SettingsValue<'secrets'>) => (await c.call('secrets.org.put', { params: { name }, body })).secret.id

type CloudSignIn = RouteResponse<Routes['cloudSignIns.list']>['items'][number]
const cloudSignIn = ({ id, name, settings, audience, minutes, outside, ...s }: CloudSignIn): Found<SettingsValue<'cloud-sign-ins'>> => ({
  id,
  value: { name, settings, audience, minutes, outside, repositoryIds: s.repositories.map((r) => r.id).sort(), ruleSetIds: s.ruleSets.map((r) => r.id).sort() },
  about: { repositories: s.repositories.map((r) => r.name), ruleSets: s.ruleSets.map((r) => r.name), lastUsedAt: s.lastUsedAt, threads: s.threads, updatedAt: s.updatedAt },
  seen: s.version,
})

type System = RouteResponse<Routes['network.systems.list']>['items'][number]
const system = (s: System): Found<SettingsValue<'network-systems'>> => ({
  id: s.id,
  value: { openFor: s.access.openFor, workspaceIds: s.access.workspaces.map((w) => w.id).sort(), repositoryIds: s.access.repositories.map((r) => r.id).sort(), ruleSetIds: s.access.ruleSets.map((r) => r.id).sort() },
  about: { name: s.name, relayId: s.relayId, kind: s.kind, address: s.address, isChanged: s.access.changed },
  seen: s.version,
})

type Source = RouteResponse<Routes['security.sources.list']>['items'][number]
const source = (s: Source): Found<SettingsValue<'security-sources'>> => ({
  id: s.id,
  value: { kind: s.kind, address: s.address, account: s.account, result: s.result, takesNew: s.takesNew, writesBack: s.writesBack, isPaused: s.isPaused },
  about: { name: s.name, hasKey: s.hasKey, problem: s.problem, lastReadAt: s.lastReadAt, projects: s.projects },
  seen: s.version,
})

/** Each kind of search of a repository has settings of its own: `<repository>-<search>`. */
const searchOf = (id: string) => ({ repositoryId: id.slice(0, 36), search: id.slice(37) as CodeSearchKind })
async function searchesOf(c: Calls, repositoryId: string): Promise<Found<SettingsValue<'security-searches'>>[]> {
  const { repository, searches } = await c.call('codeSearches.of', { params: { repositoryId } })
  return searches.map(({ search, settings: { version, changedAt, nextAt, ...value } }) => ({
    id: `${repositoryId}-${search}`,
    value,
    about: { name: `${repository.fullName} ${search}`, repository: repository.fullName, search, changedAt, nextAt },
    seen: version,
  }))
}
/** A page of repositories has several for each of them, so a cursor also says how many of the first repository were given. */
const SEARCHES_CURSOR = /^(\d)\.(.*)$/s

export const security = [
  driver('secrets', {
    routes: { read: ['secrets.org.list'], create: ['secrets.org.put'], change: ['secrets.org.put'], delete: ['secrets.org.delete'] },
    list: async (c) => ({ items: (await secrets(c)).map(secret) }) as { items: Found<SettingsValue<'secrets'>>[] },
    create: putSecret,
    async change(c, _was, value, changed) {
      if (!changed.has('value')) needed('value', 'a secret is written as a whole, and what is kept can be read by nobody')
      await putSecret(c, value)
    },
    delete: async (c, was) => c.call('secrets.org.delete', { params: { name: was.value.name } }),
    lock: (tx, id) => tx.named('settings_api.lock_secret')`select 1 from secrets where org_id = ${tx.orgId} and id = ${id} for no key update`,
  }),
  only('personal-secrets', {
    read: 'personalSecrets.rules',
    write: 'personalSecrets.setRules',
    async get(c) {
      const { version, updatedAt: _at, updatedBy: _by, ...value } = await c.call('personalSecrets.rules')
      return { value, seen: version }
    },
    set: (c, value, was) => c.call('personalSecrets.setRules', { body: { ...value, expectedVersion: was.seen as number } }),
  }),
  driver('cloud-sign-ins', {
    routes: { read: ['cloudSignIns.list'], create: ['cloudSignIns.create'], change: ['cloudSignIns.update'], delete: ['cloudSignIns.delete'] },
    list: async (c) => ({ items: (await c.call('cloudSignIns.list')).items.map(cloudSignIn) }),
    create: async (c, value) => (await c.call('cloudSignIns.create', { body: value })).id,
    change: async (c, was, value) => void (await c.call('cloudSignIns.update', { params: { signInId: was.id }, body: { ...value, expectedVersion: was.seen as number } })),
    delete: async (c, was) => c.call('cloudSignIns.delete', { params: { signInId: was.id }, query: { expectedVersion: was.seen as number } }),
  }),
  only('network', {
    read: 'orgs.egress.get',
    write: 'orgs.egress.set',
    async get(c) {
      const { allowedHosts } = await c.call('orgs.egress.get')
      return { value: { allowedHosts: [...allowedHosts].sort() }, seen: allowedHosts }
    },
    set: (c, value, was) => c.call('orgs.egress.set', { body: { ...value, expectedHosts: was.seen as string[] } }),
  }),
  driver('network-systems', {
    routes: { read: ['network.systems.list'], change: ['network.systems.setAccess'] },
    async list(c, page) {
      const { items, nextCursor } = await c.call('network.systems.list', { query: page })
      return { items: items.map(system), nextCursor }
    },
    find: async (c, id) => (await everyPage((cursor) => c.call('network.systems.list', { query: { limit: 100, ...(cursor && { cursor }) } }))).map(system).find((s) => s.id === id) ?? null,
    change: async (c, was, value) => void (await c.call('network.systems.setAccess', { params: { systemId: was.id }, body: { ...value, version: was.seen as number } })),
  }),
  only('containers', {
    read: 'orgs.containers.get',
    write: 'orgs.containers.set',
    async get(c) {
      const { version, places, ...value } = await c.call('orgs.containers.get')
      return { value, about: { places }, seen: version }
    },
    set: (c, value, was) => c.call('orgs.containers.set', { body: { ...value, version: was.seen as number } }),
  }),
  only('file-limit', {
    read: 'orgs.fileLimit.get',
    write: 'orgs.fileLimit.set',
    async get(c) {
      const { mb, mostMb } = await c.call('orgs.fileLimit.get')
      return { value: { mb }, about: { mostMb }, seen: mb }
    },
    set: (c, value, was) => c.call('orgs.fileLimit.set', { body: { ...value, was: was.seen as number | null } }),
  }),
  only('previews', {
    read: 'previews.rules',
    write: 'previews.saveRules',
    async get(c) {
      const { rules, revision, mostDays } = await c.call('previews.rules')
      return { value: rules, about: { mostDays }, seen: revision }
    },
    set: (c, value, was) => c.call('previews.saveRules', { body: { ...value, revision: was.seen as number } }),
  }),
  only('published-pages', {
    read: 'publications.rules',
    write: 'publications.saveRules',
    async get(c) {
      const { rules, revision, heldBack } = await c.call('publications.rules')
      return { value: rules, about: { heldBack }, seen: revision }
    },
    set: (c, value, was) => c.call('publications.saveRules', { body: { ...value, revision: was.seen as number } }),
  }),
  only('own-computers', {
    read: 'computers.rules',
    write: 'computers.saveRules',
    async get(c) {
      const { rules, revision, sharing } = await c.call('computers.rules')
      return { value: rules, about: { sharing }, seen: revision }
    },
    set: (c, value, was) => c.call('computers.saveRules', { body: { ...value, revision: was.seen as number } }),
  }),
  only('ssh-access', {
    read: 'tunnels.rules',
    write: 'tunnels.saveRules',
    async get(c) {
      const { rules, revision } = await c.call('tunnels.rules')
      return { value: rules, seen: revision }
    },
    set: (c, value, was) => c.call('tunnels.saveRules', { body: { ...value, revision: was.seen as number } }),
  }),
  only('shared-chats', {
    read: 'sharedChats.rules',
    write: 'sharedChats.saveRules',
    async get(c) {
      const { most, revision } = await c.call('sharedChats.rules')
      return { value: { most }, seen: revision }
    },
    set: (c, value, was) => c.call('sharedChats.saveRules', { body: { ...value, revision: was.seen as number } }),
  }),
  only('addresses', {
    read: 'addressList.get',
    write: 'addressList.set',
    async get(c) {
      const { mode, entries, anywhere, ask, version, since } = await c.call('addressList.get')
      return { value: { mode, entries, anywhere, ask }, about: { since }, seen: version }
    },
    set: (c, value, was) => c.call('addressList.set', { body: { ...value, version: was.seen as number } }),
  }),
  only('security', {
    read: 'security.settings.get',
    write: 'security.settings.set',
    async get(c) {
      const { version, changedAt, ...value } = await c.call('security.settings.get')
      return { value, about: { changedAt }, seen: version }
    },
    set: (c, value, was) => c.call('security.settings.set', { body: { ...value, version: was.seen as number } }),
  }),
  only('public-code', {
    read: 'publicCode.overview',
    write: 'publicCode.settings',
    async get(c) {
      const { version, changedAt, service, ...value } = (await c.call('publicCode.overview')).settings
      return { value, about: { service: service && { address: service.address, hasKey: service.hasKey, problem: service.problem }, changedAt }, seen: version }
    },
    set: (c, value, was) => c.call('publicCode.settings', { body: { ...value, version: was.seen as number } }),
  }),
  driver('security-sources', {
    routes: { read: ['security.sources.list'], create: ['security.sources.add', 'security.sources.change'], change: ['security.sources.change'], delete: ['security.sources.remove'] },
    list: async (c) => ({ items: (await c.call('security.sources.list')).items.map(source) }),
    async create(c, { isPaused, ...value }) {
      const { kind, takesNew } = value
      const { writesBack, ...rest } = said(value)
      // each kind of scanner has its own fields: the form of the page says which one is missing or too much
      const made = await c.call('security.sources.add', { body: { ...rest, kind, takesNew, ...((kind !== 'pipeline' || writesBack) && { writesBack }) } as never })
      if (isPaused) await c.call('security.sources.change', { params: { sourceId: made.id }, body: { version: made.version, isPaused } })
      return made.id
    },
    change: async (c, was, value, changed) => void (await c.call('security.sources.change', { params: { sourceId: was.id }, body: { version: was.seen as number, ...said(those(value, changed, 'key', 'result', 'takesNew', 'writesBack', 'isPaused')) } })),
    delete: async (c, was) => c.call('security.sources.remove', { params: { sourceId: was.id } }),
  }),
  driver('security-projects', {
    routes: { read: ['security.sources.list', 'security.sources.projects'], change: ['security.sources.project'] },
    async list(c) {
      const found: Found<SettingsValue<'security-projects'>>[] = []
      for (const { id: sourceId, name: source } of (await c.call('security.sources.list')).items) {
        const projects = await everyPage((cursor) => c.call('security.sources.projects', { params: { sourceId }, query: { limit: 100, ...(cursor && { cursor }) } }))
        found.push(...projects.map((p) => ({ id: p.id, value: { isOn: p.isOn, repositoryId: p.repository?.id ?? null }, about: { name: p.name, source, sourceId, branch: p.branch, repository: p.repository?.fullName ?? null } })))
      }
      return { items: found }
    },
    change: async (c, was, value) => void (await c.call('security.sources.project', { params: { sourceId: was.about!.sourceId as string, projectId: was.id }, body: value })),
  }),
  driver('security-searches', {
    routes: { read: ['repositories.list', 'codeSearches.of'], change: ['codeSearches.settings'] },
    async list(c, page) {
      const [, given = '0', cursor = ''] = SEARCHES_CURSOR.exec(page.cursor ?? '0.') ?? [undefined, '0', page.cursor]
      const skipped = Number(given)
      const limit = Math.max(1, Math.floor((page.limit + skipped) / CODE_SEARCHES.length))
      const { items, nextCursor } = await c.call('repositories.list', { query: { limit, ...(cursor && { cursor }) } })
      const found: Found<SettingsValue<'security-searches'>>[] = []
      for (const r of items) found.push(...(await searchesOf(c, r.id)))
      const end = skipped + page.limit
      return { items: found.slice(skipped, end), nextCursor: found.length > end ? `${end}.${cursor}` : nextCursor && `0.${nextCursor}` }
    },
    find: async (c, id) => (await searchesOf(c, searchOf(id).repositoryId)).find((s) => s.id === id) ?? null,
    change: async (c, was, value) => void (await c.call('codeSearches.settings', { params: searchOf(was.id), body: { ...value, version: was.seen as number } })),
  }),
]
