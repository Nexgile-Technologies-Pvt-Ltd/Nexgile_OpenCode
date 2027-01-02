/**
 * The pages of the Console, in the order of the navigation. To add one: a line here, and a component that takes `ConsolePageProps` and
 * begins with `<Page title=…>` of `src/ui/Page.tsx`. Its code is loaded when somebody opens it.
 */
import type { ComponentType } from 'react'
import { API_ROUTES, type RouteId } from '../api/routes.ts'
import type { Answer } from '../api/client.ts'
import { type TextKey, withLateTexts } from '../i18n/index.ts'

type NamedClass = NonNullable<Answer<'me.get'>['areas'][number]['classes']>[number]
export type Feature = NonNullable<Answer<'area.get'>['features']>[number]

export interface AreaOfMe {
  id: string
  name: string
  roles: readonly string[]
  /** Whether there are starts and runs that they see: whoever has only a role that a package names may have none. */
  sees: { starts: boolean; runs: boolean; /** Whether there is a knowledge base for them, or they may make one. Left out where the area has none of it. */ bases?: boolean | undefined; /** Whether they see the alerts, or were told of one. Left out where the area has none. */ alerts?: boolean | undefined; /** Whether they are an administrator, where the page "Studio" is on. Left out elsewhere. */ studio?: boolean | undefined; /** Nexgile runs this Runtime for you, and they see who of its support may look inside. */ help?: boolean | undefined }
  /** The new parts that are on in this area. */
  features?: readonly Feature[] | undefined
  /** What a case or a file can have there of a class such as PROTECTED, from the lowest to the highest. Left out: the area has no rules for them. */
  classes?: ReadonlyArray<NamedClass> | undefined
  /** Whoever runs this Runtime looks there whether it works. Nobody has work in it. */
  isCheck?: true | undefined
  /** The settings say that it is there for tests, and its pages say so (ui/ForTests.tsx). */
  isForTests?: true | undefined
}

export interface ConsolePageProps {
  area: AreaOfMe
  /** The person who is signed in. */
  me: { id: string; name: string }
  /** The parts of the address after the page: `['a1']` for `areas/finance/inbox/a1`. */
  rest: readonly string[]
}

/** What people do every day, what the agents know, and what an administrator sets up seldom. */
export const PAGE_GROUPS = ['work', 'knowledge', 'setUp'] as const
export type PageGroup = (typeof PAGE_GROUPS)[number]

export interface ConsolePage {
  /** In the address: `areas/finance/<path>`. Emails and other pages point to it, so it stays. */
  path: string
  title: TextKey
  /** Under which heading it stands in the navigation. The pages of a group stand together in `PAGES`, in the order of the groups. */
  group: PageGroup
  /** Who sees it in the navigation: whoever may call this route. */
  needs: RouteId
  /** And only when there is something on it for them. The page opens all the same by its address. */
  sees?: keyof AreaOfMe['sees']
  /** And only in an area where this part is on, or one of these. Elsewhere the page is not there, also not by its address. */
  feature?: Feature | readonly Feature[]
  /** Where this part is on, everybody with a role in the area sees it, for what is about themselves. */
  forAll?: Feature
  /** A part of it has a switch and roles of its own: whoever may see this part sees the page too, with this part alone. */
  or?: Pick<ConsolePage, 'needs' | 'feature'>
  /** Links lead to it, and the navigation does not have it. A path: that page of the navigation is marked while it is open. */
  isByLink?: true | string
  /** Its code, and `withLateTexts` when it has texts that a start does not load (`src/i18n/late.ts`). */
  load(): Promise<ComponentType<ConsolePageProps>>
}

export const PAGES: readonly ConsolePage[] = [
  { path: 'overview', title: 'overview.title', group: 'work', needs: 'area.get', load: async () => (await withLateTexts(import('./Overview.tsx'), 'classes', 'content', 'content.change', 'content.checks', 'content.clouds', 'content.fit', 'content.harm', 'content.kind', 'content.limit', 'content.mark', 'content.notPossible', 'content.onlyTopics', 'content.organization', 'content.packages', 'content.readable', 'content.sources', 'judged', 'overview', 'proofs.last', 'rules', 'severity', 'shell.nobodyElse')).Overview },
  { path: 'inbox', title: 'inbox.title', group: 'work', needs: 'inbox.list', load: async () => (await withLateTexts(import('./Inbox.tsx'), 'away', 'content.kind', 'elsewhere', 'files', 'inbox.agent', 'inbox.ask', 'inbox.changes', 'inbox.data', 'inbox.decide', 'inbox.done', 'inbox.earlier', 'inbox.field', 'inbox.files', 'inbox.hand', 'inbox.limit', 'inbox.list', 'inbox.lost', 'inbox.no', 'inbox.now', 'inbox.problem', 'inbox.question', 'inbox.said', 'inbox.sentences', 'inbox.sight', 'inbox.state', 'inbox.values', 'inbox.what', 'inbox.when', 'inbox.why', 'runs.content', 'runs.head', 'unsure')).Inbox },
  { path: 'runs', title: 'runs.title', group: 'work', needs: 'runs.list', sees: 'runs', load: async () => (await withLateTexts(import('./Runs.tsx'), 'problems', 'runs.list', 'runs.waits')).Runs },
  { path: 'quality', title: 'quality.title', group: 'work', needs: 'quality.list', feature: 'quality', load: async () => (await import('./Quality.tsx')).Quality },
  { path: 'agents', title: 'agents.title', group: 'work', needs: 'agents.list', load: async () => (await withLateTexts(import('./Agents.tsx'), 'agents', 'agents.door', 'agents.forThem', 'agents.level', 'agents.limit', 'agents.list', 'agents.personal', 'agents.problem', 'agents.release', 'agents.stop', 'agents.stop.covers', 'agents.tool', 'content.kind', 'inbox.limit', 'runs.list')).Agents },
  { path: 'releases', title: 'releases.title', group: 'work', needs: 'releases.changes', load: async () => (await withLateTexts(import('./Releases.tsx'), 'agents', 'agents.change', 'agents.changes', 'agents.door', 'agents.forThem', 'agents.install', 'agents.limit', 'agents.personal', 'agents.problem', 'agents.release', 'agents.stop', 'agents.stop.covers', 'agents.studio', 'agents.tool', 'content.kind', 'inbox.limit', 'inbox.list', 'outside')).Releases },
  { path: 'cost', title: 'agents.cost', group: 'work', needs: 'costs.list', load: async () => (await withLateTexts(import('./Cost.tsx'), 'agents.cost', 'agents.problem', 'agents.stop', 'agents.stop.covers', 'alerts', 'budgets', 'changes', 'content.kind', 'problems.to', 'setting', 'settingsOff', 'usage')).Cost },
  { path: 'problems', title: 'problems.title', group: 'work', needs: 'troubles.list', load: async () => (await withLateTexts(import('./Problems.tsx'), 'access', 'agents.problem', 'agents.stop', 'agents.stop.covers', 'content.harm', 'content.kind', 'content.mark', 'judged', 'problems', 'problems.about', 'problems.run', 'problems.to', 'problems.together', 'rules', 'runs.again', 'runs.asker', 'runs.fact', 'runs.problem', 'severity')).Problems },
  { path: 'promises', title: 'promises.title', group: 'work', needs: 'promises.list', feature: 'organization_rules', load: async () => (await withLateTexts(import('./Promises.tsx'), 'agents.list', 'promises')).Promises },
  { path: 'danger', title: 'danger.title', group: 'work', needs: 'danger_reports.list', feature: 'organization_rules', load: async () => (await withLateTexts(import('./Danger.tsx'), 'agents.list', 'danger', 'danger.says')).Danger },
  { path: 'starts', title: 'starts.title', group: 'work', needs: 'starts.list', sees: 'starts', load: async () => (await withLateTexts(import('./Starts.tsx'), 'addresses', 'runs.list', 'starts', 'starts.app')).Starts },
  { path: 'tools', title: 'tools.title', group: 'work', needs: 'tools.list_changes', load: async () => (await withLateTexts(import('./Tools.tsx'), 'access', 'tools')).Tools },
  { path: 'sources', title: 'sources.title', group: 'work', needs: 'sources.list_changes', load: async () => (await withLateTexts(import('./Sources.tsx'), 'access', 'sources', 'wrong')).Sources },
  { path: 'conversations', title: 'chat.title', group: 'work', needs: 'conversations.agents', feature: 'chat', isByLink: true, load: async () => (await withLateTexts(import('./Conversation.tsx'), 'chat', 'chat.delete', 'chat.rename', 'files', 'files.password', 'inbox.field', 'runs.budget', 'runs.reads', 'runs.sentences', 'sending', 'sentences', 'wrong')).Conversation },
  { path: 'knowledge-bases', title: 'bases.title', group: 'knowledge', needs: 'knowledge_bases.list', sees: 'bases', feature: 'knowledge', load: async () => (await withLateTexts(import('./KnowledgeBases.tsx'), 'bases', 'files', 'inside', 'sending')).KnowledgeBases },
  { path: 'files', title: 'areaFiles.title', group: 'knowledge', needs: 'files.space', feature: 'files', load: async () => (await withLateTexts(import('./Files.tsx'), 'agents.list', 'alerts', 'areaFiles', 'content.change', 'content.kind', 'files', 'settingsOff', 'shell.nobodyElse')).Files },
  { path: 'file', title: 'areaFiles.title', group: 'knowledge', needs: 'files.page', feature: 'files', isByLink: 'files', load: async () => (await withLateTexts(import('./File.tsx'), 'files', 'paper', 'pieces', 'reads')).OneFile },
  { path: 'page-reading', title: 'reads.title', group: 'knowledge', needs: 'page_reading.get', feature: ['files', 'knowledge'], isByLink: 'files', load: async () => (await withLateTexts(import('./PageReading.tsx'), 'pieces', 'reads', 'settingsOff')).PageReading },
  { path: 'pages', title: 'documents.title', group: 'knowledge', needs: 'pages.list', load: async () => (await withLateTexts(import('./Documents.tsx'), 'documents', 'files', 'inbox.files', 'inbox.values', 'unsure')).Documents },
  { path: 'memory', title: 'memory.title', group: 'knowledge', needs: 'memory.list', forAll: 'memory', load: async () => (await withLateTexts(import('./Memory.tsx'), 'changes', 'files', 'inbox.files', 'inbox.values', 'keeps', 'memories', 'memories.owners', 'memory', 'memoryService', 'setting', 'settingsOff', 'unsure')).Memory },
  { path: 'connections', title: 'connections.title', group: 'setUp', needs: 'connections.list', feature: ['a2a', 'connections', 'mcp'], load: async () => (await withLateTexts(import('./Connections.tsx'), 'changes', 'connect', 'connect.app', 'connect.kind', 'connect.list', 'connections', 'connections.account', 'connections.actions', 'connections.actions.first', 'connections.actions.wayBack', 'connections.ask', 'connections.setUp')).Connections },
  { path: 'checks-of-everything', title: 'proofs.title', group: 'setUp', needs: 'proofs.list', feature: ['connections', 'models', 'outside_index'], isByLink: 'connections', load: async () => (await import('./ChecksOfEverything.tsx')).ChecksOfEverything },
  { path: 'secrets', title: 'secrets.title', group: 'setUp', needs: 'secrets.list', feature: 'connections', load: async () => (await withLateTexts(import('./Secrets.tsx'), 'changes', 'connect', 'connect.field', 'secrets')).Secrets },
  { path: 'models', title: 'models.title', group: 'setUp', needs: 'models.list', feature: 'models', load: async () => (await import('./Models.tsx')).Models },
  { path: 'channels', title: 'channels.title', group: 'setUp', needs: 'my_channel_links.list', feature: 'channels', load: async () => (await withLateTexts(import('./Channels.tsx'), 'access', 'agents.list', 'changes', 'channels', 'choices', 'connect', 'connect.field', 'inbox.list', 'runs.list', 'setting', 'unsure')).Channels },
  { path: 'limits', title: 'budgets.title', group: 'setUp', needs: 'budgets.list', feature: 'budgets', load: async () => (await withLateTexts(import('./Limits.tsx'), 'agents.stop', 'agents.stop.covers', 'alerts', 'budgets', 'changes', 'inbox.field', 'inbox.lost', 'setting', 'settingsOff', 'unsure')).Limits },
  { path: 'alerts', title: 'alerts.title', group: 'setUp', needs: 'alerts.list', sees: 'alerts', feature: 'alerts', load: async () => (await withLateTexts(import('./Alerts.tsx'), 'agents', 'agents.stop', 'agents.stop.covers', 'alerts', 'alerts.found', 'alerts.kind', 'budgets', 'changes', 'content.harm', 'content.kind', 'content.mark', 'judged', 'rules', 'runs.list', 'setting', 'settingsOff', 'severity', 'tries.why', 'unsure')).Alerts },
  { path: 'programs', title: 'programs.title', group: 'setUp', needs: 'webhooks.list', feature: 'programs', or: { needs: 'guard.use', feature: 'organization_rules' }, load: async () => (await withLateTexts(import('./Programs.tsx'), 'agents', 'box', 'changes', 'content', 'content.fit', 'content.harm', 'content.kind', 'content.mark', 'content.packages', 'guard', 'judged', 'outside', 'programs', 'rules', 'runs.list', 'setting', 'severity', 'unsure')).Programs },
  { path: 'public-agents', title: 'public.title', group: 'setUp', needs: 'public_agents.list', feature: 'public_agents', load: async () => (await withLateTexts(import('./PublicAgents.tsx'), 'agents', 'box', 'public', 'runs.list', 'unsure')).PublicAgents },
  { path: 'outside', title: 'outside.title', group: 'setUp', needs: 'outside_rules.get', feature: 'flows', load: async () => (await withLateTexts(import('./Outside.tsx'), 'box', 'outside', 'outside.always', 'outside.design', 'outside.domain', 'outside.domains', 'outside.forbid', 'outside.front', 'outside.kinds', 'runs.list')).Outside },
  { path: 'sealed-box', title: 'box.title', group: 'setUp', needs: 'outside_places.get', feature: ['sealed_box', 'computers'], load: async () => (await withLateTexts(import('./SealedBox.tsx'), 'box', 'places', 'settingsOff', 'websearch')).SealedBox },
  { path: 'changes', title: 'changes.title', group: 'setUp', needs: 'settings.list', feature: 'settings', load: async () => (await withLateTexts(import('./Changes.tsx'), 'agents.list', 'changes', 'changes.over', 'runs.head', 'runs.list', 'setting', 'shell.nobodyElse')).Changes },
  { path: 'evidence', title: 'evidence.title', group: 'setUp', needs: 'evidence.get', feature: 'organization_rules', load: async () => (await withLateTexts(import('./Evidence.tsx'), 'access', 'agents.list', 'changes', 'evidence', 'help', 'runs.content', 'runs.list', 'setting')).Evidence },
  { path: 'requests', title: 'requests.title', group: 'setUp', needs: 'person_requests.list', feature: 'organization_rules', load: async () => (await withLateTexts(import('./Requests.tsx'), 'agents.list', 'inbox.field', 'judged', 'requests', 'runs.list')).Requests },
  { path: 'studio', title: 'studio.title', group: 'setUp', needs: 'studio.page', sees: 'studio', load: async () => (await withLateTexts(import('./Studio.tsx'), 'changes', 'setting', 'settingsOff', 'shell.nobodyElse', 'studio')).Studio },
  { path: 'help', title: 'help.title', group: 'setUp', needs: 'help_doors.list', sees: 'help', load: async () => (await withLateTexts(import('./Help.tsx'), 'help')).Help },
  { path: 'access', title: 'access.title', group: 'setUp', needs: 'people.list', load: async () => (await withLateTexts(import('./Access.tsx'), 'access', 'agents', 'agents.list', 'away', 'content.change', 'identities', 'inbox.field', 'inbox.list', 'keys', 'memories.owners', 'nightRest', 'runs.list', 'schedules', 'settingsOff', 'shell.nobodyElse', 'traces', 'workTime')).Access },
  { path: 'new-parts', title: 'newParts.title', group: 'setUp', needs: 'new_parts.list', load: async () => (await withLateTexts(import('./NewParts.tsx'), 'newParts', 'runs.head', 'shell.nobodyElse')).NewParts },
]

/** What the Console shows. What somebody may do, the Runtime decides with each request. */
export function maySee(page: Pick<ConsolePage, 'needs'>, roles: readonly string[]): boolean {
  const needed = API_ROUTES[page.needs].roles
  return needed === null || needed.some((role) => (role === '*' ? roles.length > 0 : roles.includes(role)))
}

export const isHere = ({ feature }: Pick<ConsolePage, 'feature'>, { features }: Pick<AreaOfMe, 'features'>): boolean => feature === undefined || [feature].flat().some((one) => features?.includes(one))

/** Whether this address has a page for somebody with these roles. */
export const mayOpen = (page: Pick<ConsolePage, 'needs' | 'feature' | 'forAll' | 'or'>, area: Pick<AreaOfMe, 'roles' | 'features'>): boolean =>
  (isHere(page, area) && (maySee(page, area.roles) || (page.forAll !== undefined && area.roles.length > 0 && isHere({ feature: page.forAll }, area)))) || (page.or !== undefined && mayOpen(page.or, area))

export const isInNavigation = (page: Pick<ConsolePage, 'needs' | 'sees' | 'feature' | 'forAll' | 'isByLink' | 'or'>, area: Pick<AreaOfMe, 'roles' | 'sees' | 'features'>): boolean => !page.isByLink && mayOpen(page, area) && (page.sees === undefined || area.sees[page.sees] === true)

/** Whoever has a role of the Runtime sees all runs of the area and everything that starts them. A role that only a package names shows the runs in the name of its person. */
export const seesAllRuns = (roles: readonly string[]): boolean => maySee({ needs: 'area.get' }, roles)

/** Whether the pages for employees are there (`src/work`): whoever has a role in the area may talk with its agents, where that is on. */
export const hasWork = (area: Pick<AreaOfMe, 'features'>): boolean => isHere({ feature: 'chat' }, area)
/** The last one here, or the only one in which there is work. Undefined: the person chooses. */
export function areaToStartIn<Area extends Pick<AreaOfMe, 'id' | 'isCheck'>>(areas: readonly Area[], last: string | null): Area | undefined {
  const [first, ...others] = areas.toSorted((a, b) => Number(a.isCheck ?? false) - Number(b.isCheck ?? false))
  return areas.find(({ id }) => id === last) ?? (others.every(({ isCheck }) => isCheck) ? first : undefined)
}
/** Whoever has only roles that a package names works on the pages for employees, and does not begin on those for whoever looks after the area. */
export const beginsAtWork = (area: Pick<AreaOfMe, 'features' | 'roles'>): boolean => hasWork(area) && !seesAllRuns(area.roles)
