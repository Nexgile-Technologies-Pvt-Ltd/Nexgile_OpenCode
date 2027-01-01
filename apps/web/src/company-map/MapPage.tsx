/**
 * The company map, `/o/:orgSlug/map/:tab` (#2424, docs/cloud/company-map-graph.md): one page with a tab for each way to look at it. The tabs stand in
 * `tabs.ts`, what the whole page says of the map beside its name in `MapFacts`. Behind the switch `cloud.company_map`.
 */
import { Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows } from '@nexgile/platform-client'
import { LoadingRows } from '../shell/LoadingState'
import NotFoundPage from '../shell/NotFoundPage'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { usePageHeadingFocus } from '../shell/page-heading'
import { navigateShell } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { ShellLink } from '../shell/ShellLink'
import { type MapFacts, MapFactsOf } from './facts'
import { mapPath } from './paths'
import { MapSources } from './sources'
import { MAP_TABS, type MapTab } from './tabs'

const TAB = 'inline-flex min-h-9 items-center rounded-t-lg px-3.5 text-label outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent pointer-coarse:min-h-11 aria-[current=page]:bg-background aria-[current=page]:font-semibold'
const PILL = 'rounded-full bg-background px-2.5 py-0.5 text-label-sm font-medium tabular-nums'

export function MapFrame({ tab, rest, tabs = MAP_TABS }: { tab: MapTab; rest: string; tabs?: readonly MapTab[] }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const [facts, setFacts] = useState<MapFacts | null>(null)
  const Page = tab.page
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col font-sans text-foreground" data-company-map={tab.id}>
      <header className="shrink-0 bg-accent-tint px-4 pt-3 sm:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('companyMap.title')}</h1>
          {facts !== null && facts.entries > 0 && <span className={PILL} data-map-entries={facts.entries}>{t('companyMap.facts.entries', { count: facts.entries })}</span>}
          {facts !== null && (facts.waiting ?? 0) > 0 && <span className={`${PILL} bg-info-tint! text-info`} data-map-waiting={facts.waiting}>{t('companyMap.facts.waiting', { count: facts.waiting! })}</span>}
        </div>
        <nav aria-label={t('companyMap.tabs.label')} className="mt-2 flex max-w-full gap-0.5 overflow-x-auto">
          {tabs.map(({ id, label }) => <ShellLink key={id} href={mapPath(slug, id)} aria-current={id === tab.id ? 'page' : undefined} className={TAB} data-map-tab={id}>{t(label)}</ShellLink>)}
        </nav>
      </header>
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <Suspense fallback={<div className="p-4 sm:p-6"><LoadingRows label={t('companyMap.loading')} /></div>}><MapFactsOf.Provider value={setFacts}><Page rest={rest} /></MapFactsOf.Provider></Suspense>
      </div>
    </div>
  )
}

export default function MapPage({ params }: ShellPageProps) {
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const [name = '', ...rest] = (params['*'] ?? '').split('/')
  const tab = MAP_TABS.find(({ id }) => id === name)
  const first = MAP_TABS[0]!
  // `/map` is the first tab, and its address says so: a link to it is the same later, when another tab is the first one
  useEffect(() => {
    if (name === '') navigateShell(mapPath(slug, first.id), { replace: true })
  }, [name, slug, first.id])
  if (!tab && name !== '') return <NotFoundPage />
  return <MapSources key={orgId} client={platform} orgId={orgId} mayAsk={memberAllows(org, 'data.ask')}><MapFrame tab={tab ?? first} rest={rest.join('/')} /></MapSources>
}
