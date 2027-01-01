/**
 * The pages of Cowork that go over all workspaces of an organisation: one list for the page of all workspaces, for the side bar of the shared app, for its menu on a
 * phone and for the tour (LST-6). Only what is on in the organisation, and only for whoever may open it. The list of all work (CLI-8) is none of them: it has a place of its own.
 */
import { BookOpen, ChartColumn, GitPullRequest, Globe, Laptop, MessagesSquare, ScanSearch, ShieldCheck, Siren, type LucideIcon } from 'lucide-react'
import { i18n } from '@nexgile/shared/i18n'
import { memberAllows } from '@nexgile/platform-client'
import type { HostOverviews } from '@/host/types'
import { useFlagOffByDefault } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { spaceWording } from '../../shell/space-wording'
import { ownComputersPath } from '../computers/computers-model'
import { keptPagesPath } from '../data/kept-path'
import { publishedPagesPath } from '../published/paths'
import { sharedChatsPath } from '../shared/paths'
import { agentsPath } from './agents-model'

const PLACES = {
  'pull-requests': { Icon: GitPullRequest, label: 'cloud.agents.pullRequests', path: (slug: string) => `${agentsPath(slug)}/pull-requests` },
  security: { Icon: ShieldCheck, label: 'cloud.agents.security', path: (slug: string) => `${agentsPath(slug)}/security` },
  searches: { Icon: ScanSearch, label: 'cloud.agents.searches', path: (slug: string) => `${agentsPath(slug)}/searches` },
  incidents: { Icon: Siren, label: 'cloud.agents.incidents', path: (slug: string) => `${agentsPath(slug)}/incidents` },
  wikis: { Icon: BookOpen, label: 'cloud.agents.wiki', path: (slug: string) => `${agentsPath(slug)}/wiki` },
  answers: { Icon: ChartColumn, label: 'cloud.agents.dataPages', path: keptPagesPath },
  published: { Icon: Globe, label: 'web.titles.published', path: publishedPagesPath },
  'shared-chats': { Icon: MessagesSquare, label: 'web.titles.sharedChats', path: sharedChatsPath },
  computers: { Icon: Laptop, label: 'web.titles.ownComputers', path: ownComputersPath },
} as const satisfies Record<string, { Icon: LucideIcon; label: string; path(orgSlug: string): string }>
export type CoworkPlaceId = keyof typeof PLACES

export interface CoworkPlace { id: CoworkPlaceId; label: (typeof PLACES)[CoworkPlaceId]['label']; Icon: LucideIcon; href: string }

export function useCoworkPlaces(org: CurrentOrg): CoworkPlace[] {
  const { orgId, slug } = org
  const findings = useFlagOffByDefault('cloud.findings', orgId) === 'on'
  const publicCode = useFlagOffByDefault('cloud.public_code_check', orgId) === 'on'
  const weaknessSearch = useFlagOffByDefault('cloud.weakness_search', orgId) === 'on'
  const isThere: Record<CoworkPlaceId, boolean> = {
    'pull-requests': useFlagOffByDefault('cloud.pull_request_page', orgId) === 'on',
    security: findings,
    searches: (weaknessSearch && findings) || publicCode,
    incidents: useFlagOffByDefault('cloud.incident_agent', orgId) === 'on',
    wikis: useFlagOffByDefault('cloud.repository_wiki', orgId) === 'on',
    answers: useFlagOffByDefault('cloud.data_agent', orgId) === 'on' && memberAllows(org, 'data.ask'),
    published: useFlagOffByDefault('cloud.published_creations', orgId) === 'on',
    'shared-chats': useFlagOffByDefault('cloud.shared_chats', orgId) === 'on' && !org.personal,
    computers: useFlagOffByDefault('cloud.local_folder', orgId) === 'on',
  }
  return (Object.keys(PLACES) as CoworkPlaceId[]).flatMap((id) => {
    const { Icon, label, path } = PLACES[id]
    return isThere[id] ? [{ id, label, Icon, href: path(slug) }] : []
  })
}

/** What the shared app shows of them. It reads its words outside the page, as the menu of the workspaces does. */
export const hostOverviews = (org: CurrentOrg): HostOverviews => ({
  useItems: () => useCoworkPlaces(org).map(({ id, label, Icon, href }) => ({ id, title: i18n.t(label, spaceWording(org)), Icon, open: () => navigateShell(href) })),
})
