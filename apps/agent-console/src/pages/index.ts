/**
 * The pages of the Console, in the order of the navigation. To add one: a line here, and a component that takes `ConsolePageProps` and
 * begins with `<Page title=…>` of `src/ui/Page.tsx`. Its code is loaded when somebody opens it.
 */
import type { ComponentType } from 'react'
import { API_ROUTES, type RouteId } from '../api/routes.ts'
import type { Answer } from '../api/client.ts'
import { type TextKey, withLateTexts } from '../i18n/index.ts'

export type Feature = NonNullable<Answer<'area.get'>['features']>[number]

export interface AreaOfMe {
  id: string
  name: string
  roles: readonly string[]
  /** Whether there are starts and runs that they see: whoever has only a role that a package names may have none. */
  sees: { starts: boolean; runs: boolean; /** Whether there is a knowledge base for them, or they may make one. Left out where the area has none of it. */ bases?: boolean | undefined; /** Whether they see the alerts, or were told of one. Left out where the area has none. */ alerts?: boolean | undefined }
  /** The new parts that are on in this area. */
  features?: readonly Feature[] | undefined
}

export interface ConsolePageProps {
  area: AreaOfMe
  /** The person who is signed in. */
  me: { id: string; name: string }
  /** The parts of the address after the page: `['a1']` for `areas/finance/inbox/a1`. */
  rest: readonly string[]
}

export interface ConsolePage {
  /** In the address: `areas/finance/<path>`. Emails and other pages point to it, so it stays. */
  path: string
  title: TextKey
  /** Who sees it in the navigation: whoever may call this route. */
  needs: RouteId
  /** And only when there is something on it for them. The page opens all the same by its address. */
  sees?: keyof AreaOfMe['sees']
  /** And only in an area where this part is on, or one of these. Elsewhere the page is not there, also not by its address. */
  feature?: Feature | readonly Feature[]
  /** Where this part is on, everybody with a role in the area sees it, for what is about themselves. */
  forAll?: Feature
  /** Links lead to it, and the navigation does not have it. */
  isByLink?: true
  /** Its code, and `withLateTexts` when it has texts that a start does not load (`src/i18n/late.ts`). */
  load(): Promise<ComponentType<ConsolePageProps>>
}

export const PAGES: readonly ConsolePage[] = [
  { path: 'overview', title: 'overview.title', needs: 'area.get', load: async () => (await withLateTexts(import('./Overview.tsx'), 'content.change', 'content.checks', 'content.clouds', 'content.kind', 'content.limit', 'content.notPossible', 'content.organization', 'content.packages', 'content.readable', 'part')).Overview },
  { path: 'inbox', title: 'inbox.title', needs: 'inbox.list', load: async () => (await withLateTexts(import('./Inbox.tsx'), 'content.kind', 'documents', 'inbox.data', 'inbox.list', 'inbox.now', 'inbox.question', 'inbox.sentences', 'inbox.sight', 'inbox.together', 'inbox.unknown', 'inside', 'runs.story', 'sentences')).Inbox },
  { path: 'runs', title: 'runs.title', needs: 'runs.list', sees: 'runs', load: async () => (await withLateTexts(import('./Runs.tsx'), 'inside', 'runs.proof', 'runs.story')).Runs },
  { path: 'quality', title: 'quality.title', needs: 'quality.list', feature: 'quality', load: async () => (await withLateTexts(import('./Quality.tsx'), 'caseTests', 'changes', 'quality', 'setting')).Quality },
  { path: 'agents', title: 'agents.title', needs: 'agents.list', load: async () => (await withLateTexts(import('./Agents.tsx'), 'agents.door', 'agents.limit', 'agents.release', 'agents.tool', 'content.kind')).Agents },
  { path: 'releases', title: 'agents.releases', needs: 'releases.changes', load: async () => (await withLateTexts(import('./Releases.tsx'), 'agents.change', 'agents.changes', 'agents.door', 'agents.install', 'agents.limit', 'agents.release', 'agents.tool', 'content.kind', 'inbox.list')).Releases },
  { path: 'cost', title: 'agents.cost', needs: 'costs.list', load: async () => (await withLateTexts(import('./Cost.tsx'), 'agents.cost', 'budgets', 'changes', 'content.kind', 'setting', 'starts.refused', 'usage')).Cost },
  { path: 'problems', title: 'problems.title', needs: 'troubles.list', load: async () => (await withLateTexts(import('./Problems.tsx'), 'access', 'content.kind', 'problems.about', 'problems.together')).Problems },
  { path: 'starts', title: 'starts.title', needs: 'starts.list', sees: 'starts', load: async () => (await withLateTexts(import('./Starts.tsx'), 'changes', 'schedules', 'sending', 'setting', 'starts.app', 'starts.form', 'starts.refused')).Starts },
  { path: 'tools', title: 'tools.title', needs: 'tools.list_changes', load: async () => (await withLateTexts(import('./Tools.tsx'), 'access', 'tools')).Tools },
  { path: 'sources', title: 'sources.title', needs: 'sources.list_changes', load: async () => (await withLateTexts(import('./Sources.tsx'), 'access', 'sources')).Sources },
  { path: 'connections', title: 'connections.title', needs: 'connections.list', feature: ['a2a', 'connections', 'mcp'], load: async () => (await withLateTexts(import('./Connections.tsx'), 'a2a', 'changes', 'connect', 'connections', 'connections.account', 'connections.actions', 'connections.ask', 'content.kind', 'documents', 'keys', 'mcp', 'setting')).Connections },
  { path: 'knowledge-bases', title: 'bases.title', needs: 'knowledge_bases.list', sees: 'bases', feature: 'knowledge', load: async () => (await withLateTexts(import('./KnowledgeBases.tsx'), 'bases', 'inside', 'sending', 'starts.form')).KnowledgeBases },
  { path: 'files', title: 'areaFiles.title', needs: 'files.space', feature: 'files', load: async () => (await withLateTexts(import('./Files.tsx'), 'areaFiles', 'content.change', 'content.kind')).Files },
  { path: 'pages', title: 'documents.title', needs: 'pages.list', load: async () => (await withLateTexts(import('./Documents.tsx'), 'documents')).Documents },
  { path: 'conversations', title: 'chat.title', needs: 'conversations.agents', feature: 'chat', isByLink: true, load: async () => (await withLateTexts(import('./Conversation.tsx'), 'chat', 'sending', 'sentences', 'starts.form')).Conversation },
  { path: 'memory', title: 'memory.title', needs: 'memory.list', forAll: 'memory', load: async () => (await withLateTexts(import('./Memory.tsx'), 'changes', 'documents', 'keeps', 'memories', 'memory', 'memoryService', 'sending', 'setting', 'starts.form')).Memory },
  { path: 'models', title: 'models.title', needs: 'models.list', feature: 'models', load: async () => (await withLateTexts(import('./Models.tsx'), 'changes', 'connect', 'models')).Models },
  { path: 'channels', title: 'channels.title', needs: 'my_channel_links.list', feature: 'channels', load: async () => (await withLateTexts(import('./Channels.tsx'), 'access', 'changes', 'channels', 'connect', 'inbox.list', 'keys', 'setting')).Channels },
  { path: 'alerts', title: 'alerts.title', needs: 'alerts.list', sees: 'alerts', feature: 'alerts', load: async () => (await withLateTexts(import('./Alerts.tsx'), 'alerts', 'budgets', 'changes', 'setting')).Alerts },
  { path: 'programs', title: 'programs.title', needs: 'webhooks.list', feature: 'programs', load: async () => (await withLateTexts(import('./Programs.tsx'), 'box', 'keys', 'programs')).Programs },
  { path: 'outside', title: 'outside.title', needs: 'outside_rules.get', feature: 'flows', load: async () => (await withLateTexts(import('./Outside.tsx'), 'box', 'outside.always', 'outside.domain', 'outside.domains', 'outside.kinds')).Outside },
  { path: 'sealed-box', title: 'box.title', needs: 'box.get', feature: 'sealed_box', load: async () => (await withLateTexts(import('./SealedBox.tsx'), 'box')).SealedBox },
  { path: 'changes', title: 'changes.title', needs: 'settings.list', feature: 'settings', load: async () => (await withLateTexts(import('./Changes.tsx'), 'changes', 'setting')).Changes },
  { path: 'access', title: 'access.title', needs: 'people.list', load: async () => (await withLateTexts(import('./Access.tsx'), 'access', 'identities', 'inbox.list', 'keys', 'traces')).Access },
]

/** What the Console shows. What somebody may do, the Runtime decides with each request. */
export function maySee(page: Pick<ConsolePage, 'needs'>, roles: readonly string[]): boolean {
  const needed = API_ROUTES[page.needs].roles
  return needed === null || needed.some((role) => (role === '*' ? roles.length > 0 : roles.includes(role)))
}

export const isHere = ({ feature }: Pick<ConsolePage, 'feature'>, { features }: Pick<AreaOfMe, 'features'>): boolean => feature === undefined || [feature].flat().some((one) => features?.includes(one))

/** Whether this address has a page for somebody with these roles. */
export const mayOpen = (page: Pick<ConsolePage, 'needs' | 'feature' | 'forAll'>, area: Pick<AreaOfMe, 'roles' | 'features'>): boolean =>
  isHere(page, area) && (maySee(page, area.roles) || (page.forAll !== undefined && area.roles.length > 0 && isHere({ feature: page.forAll }, area)))

export const isInNavigation = (page: Pick<ConsolePage, 'needs' | 'sees' | 'feature' | 'forAll' | 'isByLink'>, area: Pick<AreaOfMe, 'roles' | 'sees' | 'features'>): boolean => page.isByLink !== true && mayOpen(page, area) && (page.sees === undefined || area.sees[page.sees] === true)

/** Whoever has a role of the Runtime sees all runs of the area and everything that starts them. A role that only a package names shows the runs in the name of its person. */
export const seesAllRuns = (roles: readonly string[]): boolean => maySee({ needs: 'area.get' }, roles)

/** Whether the pages for employees are there (`src/work`): whoever has a role in the area may talk with its agents, where that is on. */
export const hasWork = (area: Pick<AreaOfMe, 'features'>): boolean => isHere({ feature: 'chat' }, area)
/** Whoever has only roles that a package names works on the pages for employees, and does not begin on those for whoever looks after the area. */
export const beginsAtWork = (area: Pick<AreaOfMe, 'features' | 'roles'>): boolean => hasWork(area) && !seesAllRuns(area.roles)
