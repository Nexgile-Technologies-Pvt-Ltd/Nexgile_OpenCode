/**
 * The company map, `/o/:orgSlug/map/:tab` (#2424, docs/cloud/company-map-graph.md): one page with a tab for each way to look at it. The tabs stand in
 * `tabs.ts`, what the whole page says of the map beside its name in `MapFacts`. Behind the switch `cloud.company_map`.
 */
import { Bot, Plus } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows } from '@nexgile/platform-client'
import { dataSettingsPath } from '../cloud/data/paths'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../pages/page-parts'
import { useKeptPlaces } from '../shell/kept-place'
import { LoadingScreen } from '../shell/LoadingScreen'
import { LoadingRows } from '../shell/LoadingState'
import NotFoundPage from '../shell/NotFoundPage'
import { useCurrentOrg } from '../shell/OrgRoute'
import { addRouteParts, platform } from '../shell/platform'
import { usePageHeadingFocus } from '../shell/page-heading'
import { navigateShell } from '../shell/router'
import { useFillsFromAbove } from '../shell/use-fills-from-above'
import type { ShellPageProps } from '../shell/routes'
import { ShellLink } from '../shell/ShellLink'
import { TitleOfView, titleOfView, useViewTitle } from '../studio/project/title'
import { type MapFacts, MapFactsOf } from './facts'
import { HeadPlace } from './in-head'
import { EXAMPLE, mapPath } from './paths'
import { MAP_ROUTE_PARTS } from './route-parts'
import { MapSources } from './sources'
import { loadAhead, MAP_TABS, type MapTab } from './tabs'

// before the first call of one
addRouteParts(MAP_ROUTE_PARTS)
if (typeof window !== 'undefined') void loadAhead(window.location.pathname)

/** A made-up company, to try everything before anything is connected. */
const ExamplePage = lazy(() => import('./example/ExamplePage'))
/** One for the graph and one for Ask, and the guide of the tab under Help. They come after the page. */
const MapTours = lazy(() => import('./tours/MapTours'))

const TAB = 'inline-flex min-h-9 items-center rounded-t-lg px-3.5 text-label outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent pointer-coarse:min-h-11 aria-[current]:bg-background aria-[current]:font-semibold'
const BUTTON = 'min-h-9 gap-1.5 pointer-coarse:min-h-11 pointer-coarse:min-w-11'
const PILL = 'rounded-full bg-background px-2.5 py-0.5 text-label-sm font-medium tabular-nums'

export interface MapFrameProps {
  tab: MapTab
  rest: string
  tabs?: readonly MapTab[]
  /** The address of a tab, with what stands behind its `?`. */
  hrefOf(tab: string, search?: string): string
  /** Whose map it is, where it is not the one of the organisation. */
  name?: string
  /** They may ask sources, so the agent can draft for them when they may write too. */
  mayAsk?: boolean
  /** What is said above every tab. */
  children?: ReactNode
}

export function MapFrame({ tab, rest, tabs = MAP_TABS, hrefOf, name, mayAsk = false, children }: MapFrameProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [facts, setFacts] = useState<MapFacts | null>(null)
  const [head, setHead] = useState<HTMLElement | null>(null)
  const Page = tab.page
  // the seven of them and every entry had one title, and neither the tabs of the browser nor its history could be told apart
  const title = [titleOfView(t(tab.label), t('companyMap.title')), ...(name === undefined ? [] : [name])].join(' · ')
  useViewTitle(title)
  const hasEntries = tabs.some(({ id }) => id === 'entries')
  const nav = useRef<HTMLElement>(null)
  /** Each part of a tab has an answer of its own, and the page fills from the top down. */
  const area = useFillsFromAbove()
  // on a phone not all of them fit, and the one that is open can be seen
  useLayoutEffect(() => {
    const open = nav.current?.querySelector('[aria-current]')?.getBoundingClientRect()
    const row = nav.current?.getBoundingClientRect()
    // Safari moves by whole pixels and drops what is left over
    if (open && row) nav.current!.scrollLeft += open.left < row.left ? Math.floor(open.left - row.left) : Math.ceil(Math.max(0, open.right - row.right))
  }, [tab.id])
  return (
    // on a screen that is not high (a phone on its side, the page at 400 %) the head would leave no room for the rest, so all of it scrolls in the page and the head goes away
    <div className="flex h-full min-h-0 min-w-0 flex-col font-sans text-foreground" data-company-map={tab.id}>
      <header className="shrink-0 bg-accent-tint px-4 pt-3 sm:px-6">
        <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 max-sm:gap-y-2">
          {/* on a phone as high as the button that comes beside it, which a finger must hit, and so far above the row below that a finger hits what waits there */}
          <h1 ref={heading} tabIndex={-1} className={`text-title font-semibold outline-none ${tab.saysFacts ? 'max-sm:flex max-sm:min-h-11 max-sm:items-center' : ''}`}>{t('companyMap.title')}</h1>
          {name !== undefined && <span className={PILL} data-map-of="">{name}</span>}
          {(tab.saysFacts || (facts !== null && (facts.entries > 0 || facts.waiting))) && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 max-sm:order-last max-sm:min-h-6 max-sm:basis-full" data-map-facts="">
              {facts !== null && facts.entries > 0 && <span className={PILL} data-map-entries={facts.entries}>{t('companyMap.facts.entries', { count: facts.entries })}</span>}
              {facts !== null && (facts.waiting ?? 0) > 0 && (hasEntries
                ? <ShellLink href={hrefOf('entries', 'state=open')} className={`${PILL} rounded-full! bg-info-tint! text-info hover:underline relative after:absolute after:inset-x-0 after:-inset-y-2.5 after:content-['']`} data-map-waiting={facts.waiting}>{t('companyMap.facts.waiting', { count: facts.waiting! })}</ShellLink>
                : <span className={`${PILL} bg-info-tint! text-info`} data-map-waiting={facts.waiting}>{t('companyMap.facts.waiting', { count: facts.waiting! })}</span>)}
            </div>
          )}
          {facts?.mayWrite && hasEntries && !tab.hasButton && (
            <div className="ms-auto flex min-w-0 flex-wrap gap-2" data-print-hide="">
              {mayAsk && tabs.some(({ id }) => id === 'drafts') && <ShellLink href={hrefOf('drafts/new')} className={`${SECONDARY_BUTTON_CLASS} ${BUTTON}`} data-map-draft=""><Bot aria-hidden="true" className="size-4" /><span className="max-sm:sr-only">{t('companyMap.agent.start.do')}</span></ShellLink>}
              <ShellLink href={hrefOf('entries', 'page=new')} className={`${PRIMARY_BUTTON_CLASS} ${BUTTON}`} data-map-new=""><Plus aria-hidden="true" className="size-4" /><span className="max-sm:sr-only">{t('companyMap.facts.new')}</span></ShellLink>
            </div>
          )}
          <div ref={setHead} className="ms-auto flex min-w-0 flex-wrap gap-2 empty:hidden" data-map-head="" data-print-hide="" />
        </div>
        {children}
        <nav ref={nav} aria-label={t('companyMap.tabs.label')} className="mt-2 flex max-w-full gap-0.5 overflow-x-auto">
          {tabs.filter(({ under }) => under === undefined).map(({ id, label }) => <ShellLink key={id} href={hrefOf(id)} aria-current={id === tab.id ? 'page' : id === tab.under ? true : undefined} className={TAB} data-map-tab={id}>{t(label)}</ShellLink>)}
        </nav>
      </header>
      <div ref={area} className="min-h-0 min-w-0 flex-1 overflow-auto [@media(max-height:32rem)]:flex-none [@media(max-height:32rem)]:overflow-visible" data-keeps-place="map" data-tour-room="">
        <Suspense fallback={<div className="p-4 sm:p-6"><LoadingRows label={t('companyMap.loading')} /></div>}><MapFactsOf.Provider value={setFacts}><HeadPlace.Provider value={head}><TitleOfView value={title}><Page rest={rest} /></TitleOfView></HeadPlace.Provider></MapFactsOf.Provider></Suspense>
      </div>
    </div>
  )
}

export default function MapPage({ params }: ShellPageProps) {
  useKeptPlaces()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const [name = '', ...rest] = (params['*'] ?? '').split('/')
  const tab = MAP_TABS.find(({ id }) => id === name)
  const first = MAP_TABS[0]!
  const isExample = name === EXAMPLE
  // `/map` is the first tab, and its address says so: a link to it is the same later, when another tab is the first one
  useEffect(() => {
    if (name === '') navigateShell(mapPath(slug, first.id), { replace: true })
  }, [name, slug, first.id])
  const manages = memberAllows(org, 'data.manage')
  const databasePath = useMemo(() => (manages ? (connectionId: string) => dataSettingsPath(slug, connectionId) : undefined), [manages, slug])
  if (isExample) return <Suspense fallback={<LoadingScreen />}><ExamplePage key={orgId} rest={rest.join('/')} /></Suspense>
  if (!tab && name !== '') return <NotFoundPage />
  return (
    <>
      <MapSources key={orgId} client={platform} orgId={orgId} mayAsk={memberAllows(org, 'data.ask')} databasePath={databasePath}><MapFrame tab={tab ?? first} rest={rest.join('/')} hrefOf={(to, search) => mapPath(slug, to, search)} mayAsk={memberAllows(org, 'data.ask')} /></MapSources>
      <Suspense fallback={null}><MapTours guide={(tab ?? first).guide} /></Suspense>
    </>
  )
}
