/** Settings: Usage (budgets), Rule sets, and Knowledge (what may be read, and how). */
import type { RouteResponse, Routes } from '@nexgile/platform-client'
import type { SettingsValue } from '@nexgile/platform-client/schemas/settings-kinds'
import { lockKnowledge } from '../../../knowledge/lock.ts'
import { lockSpend } from '../../usage/spend.ts'
import { driver, everyPage, only, those, type Calls, type Found } from '../driver.ts'
import { ApiError } from '../../../http/errors.ts'
import { afterMade, needed, refused } from './shared.ts'

type Budget = RouteResponse<Routes['budgets.list']>['budgets'][number]
const budget = (b: Budget): Found<SettingsValue<'budgets'>> => ({
  id: b.id,
  value: { scope: b.scope, userId: b.user?.id ?? null, work: b.work, period: b.period, amountUsd: b.amountUsd, warnPercent: b.warnPercent },
  about: { user: b.user?.name ?? null, usedUsd: b.usedUsd, state: b.state, resetsAt: b.resetsAt, updatedAt: b.updatedAt },
  seen: b.version,
})

type GroupBudget = RouteResponse<Routes['budgets.groups']>['items'][number]
const groupBudget = (b: GroupBudget): Found<SettingsValue<'group-budgets'>> => ({
  id: b.id,
  value: { groupId: b.group.id, share: b.share, work: b.work, period: b.period, amountUsd: b.amountUsd, warnPercent: b.warnPercent, ownerId: b.owner?.id ?? null },
  about: { group: b.group.name, usedUsd: b.usedUsd, state: b.state, resetsAt: b.resetsAt, updatedAt: b.updatedAt },
  seen: b.version,
})

type RuleSet = RouteResponse<Routes['ruleSets.list']>['items'][number]
const ruleSet = (s: RuleSet): Found<SettingsValue<'rule-sets'>> => ({ id: s.id, value: { name: s.name, description: s.description, ready: s.ready, rules: s.rules }, about: { places: s.places.counts, createdAt: s.createdAt, updatedAt: s.updatedAt }, seen: s.version })
const ruleSets = async (c: Calls) => (await c.call('ruleSets.list')).items

type Place = RouteResponse<Routes['ruleSets.places']>['items'][number]
async function places(c: Calls, set: RuleSet): Promise<Found<SettingsValue<'rule-places'>>[]> {
  const found: Place[] = []
  for (let offset: number | null = 0; offset !== null; ) {
    const page: RouteResponse<Routes['ruleSets.places']> = await c.call('ruleSets.places', { params: { setId: set.id }, query: { offset } })
    found.push(...page.items)
    offset = page.nextOffset
  }
  return found.map((p) => ({ id: p.placeId, value: { setId: set.id, place: p.kind, placeId: p.id, workspaceId: p.kind === 'task' ? p.about.workspaceId : null }, about: { set: set.name, name: p.name, at: p.at } }))
}
const everyPlace = async (c: Calls) => {
  const all: Found<SettingsValue<'rule-places'>>[] = []
  for (const set of await ruleSets(c)) all.push(...(await places(c, set)))
  return all
}

/** A switch that an organisation has once, with the only field `enabled`. */
type Switches = 'orgs.refuseSecretFiles' | 'orgs.keepRecordings' | 'orgs.realTestData' | 'orgs.acceptOneByOne'
const aSwitch = (kind: 'secret-files' | 'recordings' | 'real-test-data' | 'accept-one-by-one', of: Switches) =>
  only(kind, { read: `${of}.get`, write: `${of}.set`, get: async (c) => ({ value: await c.call(`${of}.get`) }), set: (c, value) => c.call(`${of}.set`, { body: value }) })

type Labels = RouteResponse<Routes['specs.knowledgeLabels.list']>
const label = (l: Labels['labels'][number]): Found<SettingsValue<'labels'>> => ({
  id: l.id,
  value: { name: l.name, origin: l.origin, rule: l.rule, connections: [...l.connections].sort(), asks: l.asks },
  about: { files: l.files, isMade: l.added, seenAs: l.seenAs ?? null },
})

/** The connections are named with the rule that needs them, and with no other. */
function forConnections(rule: SettingsValue<'labels'>['rule'], connections: readonly string[] | undefined) {
  if (rule === 'connections') return { connections: [...(connections ?? [])] }
  return connections?.length ? refused('connections', 'belongs to the rule "connections" alone') : {}
}

type Several = RouteResponse<Routes['budgets.several']>['items'][number]
const choice = (p: Several): Found<SettingsValue<'group-choices'>> => ({
  id: p.user.id,
  value: { groupId: p.isChosen ? p.countsIn : null },
  about: { name: p.user.name, countsIn: p.countsIn, groups: p.groups.map((g) => ({ id: g.id, name: g.name })) },
})

type ApprovalTemplate = RouteResponse<Routes['specs.approvalTemplates.list']>['items'][number]
const approvalTemplate = ({ id, name, policy, ...about }: ApprovalTemplate): Found<SettingsValue<'approval-templates'>> => ({ id, value: { name, policy }, about, seen: policy })

type MessageRule = RouteResponse<Routes['messageRules.get']>['items'][number]
const messageRule = (r: MessageRule): Found<SettingsValue<'message-rules'>> => ({
  id: r.id,
  value: { name: r.name, what: r.what, then: r.then, on: r.on, setId: r.set?.id ?? null },
  about: { set: r.set?.name ?? null, foundThisWeek: r.week, createdAt: r.createdAt, updatedAt: r.updatedAt },
  seen: r.version,
})

type Plugin = RouteResponse<Routes['orgPlugins.list']>['plugins'][number]
const plugin = (p: Plugin): Found<SettingsValue<'plugins'>> => {
  const { from } = p
  const at = from.kind === 'repository' ? { address: from.address, ref: from.ref, path: from.path } : { address: from.kind === 'nowhere' ? from.address : null, ref: null, path: '' }
  return {
    id: p.id,
    value: { name: p.name, ...at, standing: p.standing },
    about: {
      description: p.description, from: from.kind, marketplace: from.kind === 'marketplace' ? { id: from.id, name: from.name } : null,
      version: p.used?.version ?? null, number: p.used?.number ?? null, newer: p.news && { version: p.news.version, number: p.news.number }, problem: p.problem?.words ?? null, updatedAt: p.updatedAt,
    },
    seen: p.revision,
  }
}

type Marketplace = RouteResponse<Routes['orgPlugins.rules']>['marketplaces'][number]
const marketplace = (m: Marketplace): Found<SettingsValue<'plugin-marketplaces'>> => ({
  id: m.id,
  value: { address: m.address, standing: m.standing },
  about: { name: m.name, state: m.state, plugins: m.plugins, waiting: m.news, leftOut: m.leftOut.length, problem: m.problem?.words ?? null, readAt: m.readAt },
  seen: m.revision,
})

export const rules = [
  driver('budgets', {
    routes: { read: ['budgets.list', 'budgets.people'], create: ['budgets.create'], change: ['budgets.update'], delete: ['budgets.delete'] },
    async list(c) {
      const ofPeople = await everyPage((cursor) => c.call('budgets.people', { query: { ...(cursor && { cursor }) } }))
      return { items: [...(await c.call('budgets.list')).budgets, ...ofPeople].map(budget) }
    },
    create: async (c, { userId, ...value }) => (await c.call('budgets.create', { body: { ...value, ...(userId && { userId }) } })).budget.id,
    change: async (c, was, value, changed) => void (await c.call('budgets.update', { params: { budgetId: was.id }, body: { expectedVersion: was.seen as number, ...those(value, changed, 'period', 'amountUsd', 'warnPercent') } })),
    delete: async (c, was) => c.call('budgets.delete', { params: { budgetId: was.id }, query: { expectedVersion: was.seen as number } }),
  }),
  driver('group-budgets', {
    routes: { read: ['budgets.groups'], create: ['budgets.groups.create'], change: ['budgets.groups.update'], delete: ['budgets.groups.delete'] },
    list: async (c) => ({ items: (await everyPage((cursor) => c.call('budgets.groups', { query: { ...(cursor && { cursor }) } }))).map(groupBudget) }),
    create: async (c, value) => (await c.call('budgets.groups.create', { body: value })).budget.id,
    change: async (c, was, value, changed) => void (await c.call('budgets.groups.update', { params: { budgetId: was.id }, body: { expectedVersion: was.seen as number, ...those(value, changed, 'period', 'amountUsd', 'warnPercent', 'ownerId') } })),
    delete: async (c, was) => c.call('budgets.groups.delete', { params: { budgetId: was.id }, query: { expectedVersion: was.seen as number } }),
  }),
  // only of people whose groups have several budgets for each person: for the others there is nothing to choose
  driver('group-choices', {
    routes: { read: ['budgets.several'], change: ['budgets.several.choose'] },
    list: async (c) => ({ items: (await everyPage((cursor) => c.call('budgets.several', { query: { ...(cursor && { cursor }) } }))).map(choice) }),
    change: async (c, was, value) => void (await c.call('budgets.several.choose', { params: { userId: was.id }, body: value })),
    lock: lockSpend,
  }),
  only('budget-raises', { read: 'budgets.rule', write: 'budgets.rule.set', get: async (c) => ({ value: await c.call('budgets.rule') }), set: (c, value) => c.call('budgets.rule.set', { body: value }), lock: lockSpend }),
  only('agent-limits', {
    read: 'ai.agentLimits.get',
    write: 'ai.agentLimits.put',
    async get(c) {
      const { own, defaults, min, max, version, updatedAt } = (await c.call('ai.agentLimits.get')).agentLimits
      return { value: own, about: { defaults, min, max, updatedAt }, seen: version }
    },
    set: (c, value, was) => c.call('ai.agentLimits.put', { body: { expectedVersion: was.seen as number, own: value } }),
  }),
  driver('rule-sets', {
    routes: { read: ['ruleSets.list'], create: ['ruleSets.create'], change: ['ruleSets.update'], delete: ['ruleSets.delete'] },
    list: async (c) => ({ items: (await ruleSets(c)).map(ruleSet) }),
    create: async (c, value) => (await c.call('ruleSets.create', { body: value })).id,
    change: async (c, was, value, changed) => void (await c.call('ruleSets.update', { params: { setId: was.id }, body: { expectedVersion: was.seen as number, ...those(value, changed, 'name', 'description', 'rules') } })),
    // a set that some place has stays: take it away there first
    delete: async (c, was) => c.call('ruleSets.delete', { params: { setId: was.id }, query: { expectedVersion: was.seen as number } }),
  }),
  driver('rule-places', {
    routes: { read: ['ruleSets.list', 'ruleSets.places'], create: ['ruleSets.give'], delete: ['ruleSets.take'] },
    list: async (c) => ({ items: await everyPlace(c) }),
    async create(c, value) {
      const { place, placeId, workspaceId, setId } = value
      const to = place === 'task' ? { kind: place, id: placeId, workspaceId: workspaceId ?? needed('workspaceId', 'a task has a name in its workspace only') } : { kind: place, id: placeId }
      await c.call('ruleSets.give', { params: { setId }, body: { to: [to as never] } })
      return (await everyPlace(c)).find((p) => p.value.setId === setId && p.value.place === place && p.value.placeId === placeId && p.value.workspaceId === workspaceId)!.id
    },
    delete: async (c, was) => c.call('ruleSets.take', { params: { setId: was.value.setId, placeId: was.id } }),
  }),
  driver('message-rules', {
    routes: { read: ['messageRules.get'], create: ['messageRules.create'], change: ['messageRules.update'], delete: ['messageRules.delete'] },
    list: async (c) => ({ items: (await c.call('messageRules.get')).items.map(messageRule) }),
    // the secret of a service in the answer of the page is for the person who enters it there: they make a new one on the page
    create: async (c, value) => (await c.call('messageRules.create', { body: value })).rule.id,
    async change(c, was, value, changed) {
      const looks = (changed.has('what') || changed.has('then')) && { looks: { what: value.what, then: value.then } }
      await c.call('messageRules.update', { params: { ruleId: was.id }, body: { expectedVersion: was.seen as number, ...those(value, changed, 'name', 'on', 'setId'), ...looks } })
    },
    delete: async (c, was) => c.call('messageRules.delete', { params: { ruleId: was.id }, query: { expectedVersion: was.seen as number } }),
  }),
  only('message-rules-for-all', {
    read: 'messageRules.get',
    write: 'messageRules.forAll',
    async get(c) {
      const { version, ...value } = (await c.call('messageRules.get')).forAll
      return { value, seen: version }
    },
    set: (c, value, was) => c.call('messageRules.forAll', { body: { ...value, expectedVersion: was.seen as number } }),
  }),
  only('plugin-rules', {
    read: 'orgPlugins.rules',
    write: 'orgPlugins.setRules',
    async get(c) {
      const { allowed, revision, counts, changedAt } = await c.call('orgPlugins.rules')
      return { value: { allowed }, about: { plugins: counts, changedAt }, seen: revision }
    },
    set: (c, value, was) => c.call('orgPlugins.setRules', { body: { ...value, expectedVersion: was.seen as number } }),
  }),
  driver('plugins', {
    routes: { read: ['orgPlugins.list', 'orgPlugins.get'], create: ['orgPlugins.fromRepository', 'orgPlugins.forbid', 'orgPlugins.update'], change: ['orgPlugins.update'], delete: ['orgPlugins.remove'] },
    async list(c, { cursor }) {
      const offset = cursor === undefined ? 0 : Number(cursor)
      const { plugins, total } = await c.call('orgPlugins.list', { query: { offset } })
      const next = offset + plugins.length
      return { items: plugins.map(plugin), nextCursor: plugins.length > 0 && next < total ? String(next) : null }
    },
    async find(c, id) {
      try {
        return plugin((await c.call('orgPlugins.get', { params: { pluginId: id } })).plugin)
      } catch (err) {
        if (err instanceof ApiError && err.code === 'not_found') return null
        throw err
      }
    },
    twin: async (c, { name }) => (await c.call('orgPlugins.list', { query: { q: name } })).plugins.find((p) => p.name === name)?.id ?? null,
    async create(c, { name, address, ref, path, standing }) {
      if (standing === 'forbidden') {
        // nobody reads the files of what nobody may use
        if (ref !== null || path !== '') refused(ref === null ? 'path' : 'ref', 'says where the files of a plugin are, and those of a forbidden one are not read')
        return (await c.call('orgPlugins.forbid', { body: { name, ...(address !== null && { address }) } })).id
      }
      if (address === null) needed('address', 'a plugin that somebody may use comes from a repository here. One out of a file is added on the page')
      const made = await c.call('orgPlugins.fromRepository', { body: { address, ...(ref !== null && { ref }), ...(path !== '' && { path }) } })
      const { from, news } = made.plugin
      return afterMade(made.plugin.id, async () => {
        if (made.plugin.name !== name) refused('name', `is "${made.plugin.name}" in the files of this plugin`)
        if (from.kind === 'repository' && from.path !== path) refused('path', `is "${from.path}": the plugin stands in this folder`)
        if (standing !== null) await c.call('orgPlugins.update', { params: { pluginId: made.plugin.id }, body: { standing, ...(news && { use: news.number }), expectedVersion: made.plugin.revision } })
      })
    },
    // which version is used says a person who saw what it does: with a standing it is the one that was read first
    async change(c, was, { standing }) {
      const { number, newer } = was.about as { number: number | null; newer: { number: number } | null }
      await c.call('orgPlugins.update', { params: { pluginId: was.id }, body: { standing, ...(standing !== null && standing !== 'forbidden' && number === null && newer && { use: newer.number }), expectedVersion: was.seen as number } })
    },
    delete: async (c, was) => c.call('orgPlugins.remove', { params: { pluginId: was.id }, query: { expectedVersion: was.seen as number } }),
  }),
  driver('plugin-marketplaces', {
    routes: { read: ['orgPlugins.rules'], create: ['orgPlugins.addMarketplace'], change: ['orgPlugins.updateMarketplace'], delete: ['orgPlugins.removeMarketplace'] },
    list: async (c) => ({ items: (await c.call('orgPlugins.rules')).marketplaces.map(marketplace) }),
    async create(c, { address, standing }) {
      if (standing === 'allowed') refused('standing', 'allows the plugins that were read, and nothing is read yet: make it without one, and allow it once `about.state` is "read"')
      return (await c.call('orgPlugins.addMarketplace', { body: { address, forbid: standing === 'forbidden' } })).id
    },
    change: async (c, was, { standing }) => void (await c.call('orgPlugins.updateMarketplace', { params: { marketplaceId: was.id }, body: { standing, expectedVersion: was.seen as number } })),
    delete: async (c, was) => c.call('orgPlugins.removeMarketplace', { params: { marketplaceId: was.id }, query: { expectedVersion: was.seen as number } }),
  }),
  only('personal-data', {
    read: 'orgs.personalData.get',
    write: 'orgs.personalData.set',
    async get(c) {
      const { policy, checking } = await c.call('orgs.personalData.get')
      return { value: policy, about: { checking }, seen: policy }
    },
    set: (c, value, was) => c.call('orgs.personalData.set', { body: { policy: value, expected: was.seen as typeof value } }),
  }),
  aSwitch('secret-files', 'orgs.refuseSecretFiles'),
  aSwitch('recordings', 'orgs.keepRecordings'),
  aSwitch('real-test-data', 'orgs.realTestData'),
  aSwitch('accept-one-by-one', 'orgs.acceptOneByOne'),
  driver('labels', {
    routes: { read: ['specs.knowledgeLabels.list'], create: ['specs.knowledgeLabels.create'], change: ['specs.knowledgeLabels.update'], delete: ['specs.knowledgeLabels.delete'] },
    list: async (c) => ({ items: (await c.call('specs.knowledgeLabels.list')).labels.map(label) }),
    async create(c, { origin, rule, connections, ...value }) {
      if (origin === 'microsoft') refused('origin', 'can be own or confluence here: a label of Microsoft is made there')
      return (await c.call('specs.knowledgeLabels.create', { body: { ...value, ...forConnections(rule, connections), origin, rule: rule ?? needed('rule', 'only a label that comes from elsewhere has none') } })).label.id
    },
    async change(c, was, value, changed) {
      const how = changed.has('rule') || changed.has('connections') ? { rule: value.rule, ...forConnections(value.rule, value.connections) } : {}
      await c.call('specs.knowledgeLabels.update', { params: { labelId: was.id }, body: { ...those(value, changed, 'name', 'asks'), ...how } })
    },
    delete: async (c, was) => c.call('specs.knowledgeLabels.delete', { params: { labelId: was.id } }),
    lock: lockKnowledge,
  }),
  only('label-defaults', {
    read: 'specs.knowledgeLabels.list',
    write: 'specs.knowledgeLabels.settings',
    async get(c) {
      const { defaultRule, everyConfluenceLabel } = await c.call('specs.knowledgeLabels.list')
      return { value: { defaultRule, everyConfluenceLabel } }
    },
    set: (c, value, _was, changed) => c.call('specs.knowledgeLabels.settings', { body: those(value, changed, 'defaultRule', 'everyConfluenceLabel') }),
    lock: lockKnowledge,
  }),
  driver('approval-templates', {
    routes: { read: ['specs.approvalTemplates.list'], create: ['specs.approvalTemplates.create'], change: ['specs.approvalTemplates.update'], delete: ['specs.approvalTemplates.delete'] },
    list: async (c) => ({ items: (await c.call('specs.approvalTemplates.list')).items.map(approvalTemplate) }),
    create: async (c, value) => (await c.call('specs.approvalTemplates.create', { body: value })).id,
    change: async (c, was, value, changed) => void (await c.call('specs.approvalTemplates.update', { params: { templateId: was.id }, body: { ...those(value, changed, 'name', 'policy'), expected: was.seen as typeof value.policy } })),
    delete: async (c, was) => c.call('specs.approvalTemplates.delete', { params: { templateId: was.id } }),
  }),
  only('standards', {
    read: 'specs.standards.get',
    write: 'specs.standards.settings',
    async get(c) {
      const { enabled, dailyCostUsd, kinds, version } = await c.call('specs.standards.get')
      return { value: { enabled, dailyCostUsd, kinds: [...kinds].sort() }, seen: version }
    },
    set: (c, value, was) => c.call('specs.standards.settings', { body: { ...value, version: was.seen as number } }),
  }),
]
