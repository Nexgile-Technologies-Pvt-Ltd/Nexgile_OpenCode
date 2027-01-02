/** Settings: Git and Automatic review. */
import { WIKI_DEFAULTS, type RouteResponse, type Routes } from '@nexgile/platform-client'
import type { SettingsValue } from '@nexgile/platform-client/schemas/settings-kinds'
import { lockGitSettings } from '../../git/git-settings.ts'
import { driver, everyPage, only, those, type Calls, type Found } from '../driver.ts'
import { sameText } from '../value.ts'
import { afterMade, needed, refused, said } from './shared.ts'

type Installation = RouteResponse<Routes['git.installations.list']>['items'][number]
const installation = (i: Installation): Found<SettingsValue<'git-connections'>> => ({
  id: i.id,
  value: {
    provider: i.provider,
    baseUrl: i.connection?.baseUrl ?? 'https://github.com',
    label: i.connection?.label ?? i.accountLogin,
    through: i.connection?.relay?.connectionId ? { connectionId: i.connection.relay.connectionId, source: i.connection.relay.source } : null,
  },
  about: {
    account: i.accountLogin,
    isSuspended: i.suspended,
    signIn: i.connection?.signIn ?? null,
    credentialState: i.connection?.credentialState ?? null,
    credentialExpiresAt: i.connection?.tokenExpiresAt ?? null,
    createdAt: i.createdAt,
  },
  // not the day of the last validation: that is every day another one, without anybody's change
  stamp: i.connection?.rotatedAt ?? null,
})

type SignIn = RouteResponse<Routes['git.signIns.list']>['servers'][number]
const signIn = (s: SignIn): Found<Omit<SettingsValue<'git-sign-ins'>, 'clientSecret'>> => ({
  id: s.app!.id,
  value: { baseUrl: s.baseUrl, clientId: s.app!.clientId, tenant: s.app!.tenant },
  about: { provider: s.provider, host: s.host, updatedAt: s.app!.updatedAt, people: s.app!.people },
  stamp: s.app!.updatedAt,
})
const saveSignIn = async (c: Calls, { baseUrl, clientId, clientSecret, tenant }: SettingsValue<'git-sign-ins'>): Promise<string> =>
  (await c.call('git.signIns.save', { body: { baseUrl, clientId, ...said({ clientSecret, tenant }) } })).app!.id

type Review = RouteResponse<Routes['reviews.overview']>['repositories'][number]
const review = ({ settings: { repositoryId, changedAt, version, ...value }, fullName, provider }: Review): Found<SettingsValue<'reviews'>> => ({ id: repositoryId, value, about: { repository: fullName, provider, changedAt }, seen: version })

type Rule = RouteResponse<Routes['reviews.approvals.overview']>['rules'][number]
const rule = (r: Rule): Found<SettingsValue<'approval-rules'>> => ({
  id: r.id,
  value: { repositoryId: r.repository.id, paths: r.paths, maxLines: r.maxLines, authors: r.authors, checks: r.checks, maxPerDay: r.maxPerDay, state: r.state },
  about: { repository: r.repository.fullName, approvesFrom: r.approvesFrom, waitsFor: r.waitsFor, changedAt: r.changedAt },
  seen: r.version,
})
const rules = async (c: Calls) => (await c.call('reviews.approvals.overview')).rules.map(rule)
const CONDITIONS = ['paths', 'maxLines', 'authors', 'checks', 'maxPerDay'] as const

type Template = RouteResponse<Routes['specs.repositoryTemplates.list']>['items'][number]
const template = (t: Template): Found<SettingsValue<'repository-templates'>> => ({
  id: t.id,
  value: { installationId: t.installationId, fullName: t.fullName, purpose: t.purpose, usableBy: t.usableBy },
  about: { provider: t.provider, host: t.host, updatedAt: t.updatedAt },
  seen: t.revision,
})

async function wiki(c: Calls, repositoryId: string): Promise<Found<SettingsValue<'repository-wikis'>>> {
  const { wiki: w } = await c.call('wiki.get', { params: { repositoryId } })
  return {
    id: repositoryId,
    value: w.settings ?? { isOn: false, pace: WIKI_DEFAULTS.pace, monthlyUsd: WIKI_DEFAULTS.monthlyUsd, audience: '', language: WIKI_DEFAULTS.language, leftOut: [], model: null },
    about: { repository: w.repository.fullName, provider: w.repository.provider, pages: w.pages.length, checkedAt: w.checkedAt },
    seen: w.version,
  }
}

const signingKeys = ({ key, next }: RouteResponse<Routes['git.signing.get']>): Found<SettingsValue<'signing-keys'>>[] =>
  [key, next].flatMap((k) =>
    k ? [{ id: k.id, value: { account: k.account ?? { name: '', email: '' } }, about: { fingerprint: k.fingerprint, publicKey: k.publicKey, kind: k.kind, origin: k.origin, state: k.state, signsFrom: k.signsFrom, endsAt: k.endsAt, createdAt: k.createdAt } }] : [],
  )

export const git = [
  only('git', {
    read: 'git.settings.get',
    write: 'git.settings.update',
    async get(c) {
      const s = await c.call('git.settings.get')
      return { value: { agentReadsPersonAccess: s.agentReadsPersonAccess, commits: { identity: s.commits?.identity ?? 'bot', required: s.commits?.required ?? false }, approveOwn: s.approveOwn ?? false, repositories: { by: s.repositories?.by ?? 'list' } }, about: { people: s.commits?.people ?? null, updatedAt: s.updatedAt } }
    },
    set: (c, value, _was, changed) => c.call('git.settings.update', { body: those(value, changed, 'agentReadsPersonAccess', 'commits', 'approveOwn', 'repositories') }),
  }),
  driver('git-connections', {
    routes: { read: ['git.installations.list'], create: ['git.connections.create'], change: ['git.connections.rotate', 'git.connections.repositories.add'], delete: ['git.installations.detach'] },
    list: async (c) => ({ items: (await c.call('git.installations.list')).items.map(installation) }),
    async create(c, { provider, baseUrl, label, through, access, cloneUrls }) {
      if (through) return (await c.call('git.connections.create', { body: { provider: 'relay', ...through, label } })).installation.id
      if (provider === 'github') refused('provider', 'cannot be github here: a person installs the app there')
      if (!access) needed('access', 'the server is asked with it')
      const { token, username, expiresAt, signIn: app } = access
      if (provider === 'azure_devops') return (await c.call('git.connections.create', { body: { provider, baseUrl, label, signIn: app ?? needed('access.signIn', 'Azure DevOps is signed in with it') } })).installation.id
      const key = token ?? needed('access.token', 'the server is signed in with it')
      if (provider === 'bitbucket') return (await c.call('git.connections.create', { body: { provider, baseUrl, label, token: key, expiresAt } })).installation.id
      return (await c.call('git.connections.create', { body: { provider, baseUrl, label, token: key, ...(username && { username }), ...(cloneUrls && { cloneUrls }) } })).installation.id
    },
    async change(c, was, { access, cloneUrls }) {
      if (access) await c.call('git.connections.rotate', { params: { installationId: was.id }, body: access })
      if (cloneUrls) await c.call('git.connections.repositories.add', { params: { installationId: was.id }, body: { cloneUrls } })
    },
    // the page has the person type the name of the account; here its id was given, with the tag of what was read
    delete: async (c, was) => void (await c.call('git.installations.detach', { params: { id: was.id }, body: { confirm: was.about!.account as string } })),
  }),
  driver('git-sign-ins', {
    routes: { read: ['git.signIns.list'], create: ['git.signIns.save'], change: ['git.signIns.save'], delete: ['git.signIns.remove'] },
    list: async (c) => ({ items: (await c.call('git.signIns.list')).servers.filter((s) => s.app).map(signIn) }) as { items: Found<SettingsValue<'git-sign-ins'>>[] },
    create: saveSignIn,
    async change(c, _was, value, changed) {
      if (!changed.has('clientSecret')) needed('clientSecret', 'what is kept can be read by nobody, so what belongs to it is written with it')
      await saveSignIn(c, value)
    },
    delete: async (c, was) => c.call('git.signIns.remove', { params: { signInId: was.id } }),
  }),
  driver('repositories', {
    routes: { read: ['repositories.list'], delete: ['git.connections.repositories.remove'] },
    async list(c) {
      const all = await everyPage((cursor) => c.call('repositories.list', { query: { limit: 100, whole: 'true', ...(cursor && { cursor }) } }))
      return { items: all.map((r) => ({ id: r.id, value: { fullName: r.fullName, host: r.host }, about: { provider: r.provider, connectionId: r.installationId, defaultBranch: r.defaultBranch, isPrivate: r.private, isArchived: r.archived, url: r.htmlUrl } })) }
    },
    // only of a server that cannot be asked which repositories it has: the page says so for the others
    delete: async (c, was) => void (await c.call('git.connections.repositories.remove', { params: { installationId: was.about!.connectionId as string, repositoryId: was.id } })),
  }),
  driver('reviews', {
    routes: { read: ['reviews.overview'], change: ['reviews.repositories.update'] },
    list: async (c) => ({ items: (await c.call('reviews.overview')).repositories.map(review) }),
    change: async (c, was, value) => void (await c.call('reviews.repositories.update', { params: { repositoryId: was.id }, body: { ...value, version: was.seen as number } })),
  }),
  driver('approval-rules', {
    routes: { read: ['reviews.approvals.overview'], create: ['reviews.approvals.rules.create', 'reviews.approvals.rules.update'], change: ['reviews.approvals.rules.update'], delete: ['reviews.approvals.rules.delete'] },
    list: async (c) => ({ items: await rules(c) }),
    // a repository can have several rules, and never the same one twice
    twin: async (c, { state: _, ...value }) => (await rules(c)).find(({ value: { state: _is, ...is } }) => sameText(is) === sameText(value))?.id ?? null,
    async create(c, { state, ...body }) {
      const made = await c.call('reviews.approvals.rules.create', { body })
      return afterMade(made.id, async () => state !== 'watch' && c.call('reviews.approvals.rules.update', { params: { ruleId: made.id }, body: { state, version: made.version } }))
    },
    change: async (c, was, value, changed) => void (await c.call('reviews.approvals.rules.update', { params: { ruleId: was.id }, body: { ...those(value, changed, ...CONDITIONS, 'state'), version: was.seen as number } })),
    delete: async (c, was) => c.call('reviews.approvals.rules.delete', { params: { ruleId: was.id }, query: { version: was.seen as number } }),
  }),
  only('wiki', {
    read: 'wiki.org.get',
    write: 'wiki.org.put',
    async get(c) {
      const { settings, version, monthUsd } = await c.call('wiki.org.get')
      return { value: settings, about: { monthUsd }, seen: version }
    },
    set: (c, value, was) => c.call('wiki.org.put', { body: { ...value, expectedVersion: was.seen as number } }),
  }),
  // two at most: the one that signs now, and the one that takes its place; those that signed before are over
  driver('signing-keys', {
    routes: { read: ['git.signing.get'], create: ['git.signing.add'], change: ['git.signing.update'], delete: ['git.signing.remove'] },
    list: async (c) => ({ items: signingKeys(await c.call('git.signing.get')) }),
    // a key of one's own, or one for a day to come, is never the one that is there
    twin: async (c, value) => (value.privateKey || value.changesAt ? null : (signingKeys(await c.call('git.signing.get')).find((k) => sameText(k.value.account).toLowerCase() === sameText(value.account).toLowerCase())?.id ?? null)),
    async create(c, value) {
      const { key } = await c.call('git.signing.get')
      const now = await c.call('git.signing.add', { body: { ...value, replaces: key?.id ?? null } })
      return (now.next ?? now.key)!.id
    },
    change: async (c, was, { account }) => void (await c.call('git.signing.update', { params: { keyId: was.id }, body: { account } })),
    delete: async (c, was) => void (await c.call('git.signing.remove', { params: { keyId: was.id } })),
  }),
  driver('comment-commands', {
    routes: { read: ['commentCommands.repositories.list', 'repositories.list'], change: ['commentCommands.repositories.update'] },
    async list(c) {
      const names = new Map((await everyPage((cursor) => c.call('repositories.list', { query: { limit: 100, ...(cursor && { cursor }) } }))).map((r) => [r.id, r.fullName]))
      const { repositories } = await c.call('commentCommands.repositories.list')
      return { items: repositories.map((r) => ({ id: r.repositoryId, value: { isOn: r.isOn, budgetUsd: r.budgetUsd, actsFor: r.actsFor?.userId ?? null }, about: { repository: names.get(r.repositoryId) ?? null, actsFor: r.actsFor?.name ?? null, changedAt: r.changedAt }, seen: r.version })) }
    },
    change: async (c, was, value, changed) => void (await c.call('commentCommands.repositories.update', { params: { repositoryId: was.id }, body: { ...those(value, changed, 'isOn', 'budgetUsd', 'actsFor'), version: was.seen as number } })),
  }),
  driver('repository-wikis', {
    routes: { read: ['wiki.list', 'wiki.get'], change: ['wiki.settings.put'] },
    async list(c, page) {
      const { items, nextCursor } = await c.call('wiki.list', { query: page })
      const found: Found<SettingsValue<'repository-wikis'>>[] = []
      for (const { repository } of items) found.push(await wiki(c, repository.id))
      return { items: found, nextCursor }
    },
    find: (c, id) => wiki(c, id),
    change: async (c, was, value) => void (await c.call('wiki.settings.put', { params: { repositoryId: was.id }, body: { ...value, expectedVersion: was.seen as number } })),
  }),
  driver('repository-templates', {
    routes: { read: ['specs.repositoryTemplates.list'], create: ['specs.repositoryTemplates.create'], change: ['specs.repositoryTemplates.update'], delete: ['specs.repositoryTemplates.delete'] },
    list: async (c) => ({ items: (await c.call('specs.repositoryTemplates.list')).items.map(template) }),
    create: async (c, value) => (await c.call('specs.repositoryTemplates.create', { body: value })).id,
    change: async (c, was, value) => void (await c.call('specs.repositoryTemplates.update', { params: { templateId: was.id }, body: { ...value, revision: was.seen as number } })),
    delete: async (c, was) => c.call('specs.repositoryTemplates.delete', { params: { templateId: was.id } }),
  }),
  only('repository-names', {
    read: 'specs.repositoryTemplates.list',
    write: 'specs.repositoryTemplates.rule',
    get: async (c) => ({ value: { nameRule: (await c.call('specs.repositoryTemplates.list')).nameRule } }),
    set: (c, value) => c.call('specs.repositoryTemplates.rule', { body: value }),
    lock: lockGitSettings,
  }),
]
