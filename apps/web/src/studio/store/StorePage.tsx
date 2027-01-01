/**
 * The app store of Studio, `/o/:orgSlug/studio/store` (#1775, docs/agents/app-store.md): the ready projects that come with Nexgile and those
 * that the organisation put in for its own people, with a search and filters that stand in the address. Everybody looks; whoever may make
 * projects uses them. Owners and Admins also find here what waits for their yes, and what was taken out.
 */
import { useCallback, useDeferredValue, useId, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Store } from 'lucide-react'
import { searchWords, summariesOfReady } from '@nexgile/agent-spec/app-store'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, STUDIO_STORE_AREAS, type StudioStoreEntry } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { useFlagOffByDefault } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { useTypedSearch } from '../../shell/use-typed-search'
import { Problem } from '../changes/parts'
import { useRead } from '../changes/use-read'
import { useGroupsOn } from '../gaps'
import type { StudioClient } from '../home-store'
import { SECTION_TITLE, STUDIO_PAGE, SUMMARY } from '../layout'
import { FIELD } from '../ontology/parts'
import { studioPath } from '../paths'
import { UnitMark } from '../units/parts'
import { useWhileOn } from '../while-on'
import { AllProjects } from './AllProjects'
import { AreaMark, SmallFlow, StateMark, TalksWith } from './parts'
import { findIn, ownShelves, pathOf, readyOnShelf, wantedOf, wantedPath, type OnShelf, type Wanted } from './shelf'
import { AREAS, holdsWords, personWords } from './store-words'

const FLOW_STEPS = 5
const GRID = 'grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3'

function Card({ one, orgSlug }: { one: OnShelf; orgSlug: string }) {
  const { t } = useTranslation()
  const { title, description, area, summary, from } = one
  const needs = summary && [...summary.needs.connections.map((connection) => written(connection.title)), ...(summary.needs.roles.length > 0 ? [t('studio.store.needs.people', { count: summary.needs.roles.length })] : [])]
  return (
    <li className="group relative flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1 focus-within:border-accent hover:border-accent sm:p-5" data-store-card={one.key}>
      <div className="flex min-w-0 flex-wrap items-center gap-2"><AreaMark area={area} /><StateMark of={one} />{'entry' in from && <UnitMark unit={from.entry.unit} />}</div>
      <div className="flex min-w-0 flex-col gap-1">
        {/* The whole card is the link, and its name is the title alone */}
        <h3 className="text-label-lg font-semibold wrap-anywhere"><ShellLink href={pathOf(orgSlug, one)} dir="auto" className="after:absolute after:inset-0 group-hover:text-accent">{written(title)}</ShellLink></h3>
        <p dir="auto" className="line-clamp-4 text-label-sm text-secondary wrap-anywhere">{written(description)}</p>
      </div>
      {summary?.flow && <SmallFlow flow={summary.flow} most={FLOW_STEPS} />}
      {summary?.talks && <TalksWith agents={summary.talks} />}
      {summary && (
        <div className="mt-auto flex min-w-0 flex-col gap-1 border-t border-border pt-3 text-label-sm">
          <dl className="flex min-w-0 flex-col gap-1">
            <div className="flex min-w-0 gap-1.5"><dt className="shrink-0 font-medium">{t('studio.store.needs.label')}</dt><dd dir="auto" className="min-w-0 text-secondary wrap-anywhere">{needs!.length > 0 ? needs!.join(', ') : t('studio.store.needs.model_short')}</dd></div>
            <div className="flex min-w-0 gap-1.5"><dt className="shrink-0 font-medium">{t('studio.store.holds.label')}</dt><dd className="min-w-0 text-secondary wrap-anywhere">{holdsWords(t, summary.holds).join(', ')}</dd></div>
          </dl>
          {'entry' in from && <p dir="auto" className="text-secondary wrap-anywhere">{t('studio.store.putInBy', { name: personWords(t, from.version.putInBy), date: formatDate(from.version.putInAt), number: formatNumber(from.version.number) })}{from.entry.uses > 0 && ` ${t('studio.store.uses', { count: from.entry.uses, number: formatNumber(from.entry.uses) })}`}</p>}
        </div>
      )}
    </li>
  )
}

function Shelf({ name, title, about, shelf, orgSlug, children }: { name: string; title: string; about?: string; shelf: readonly OnShelf[]; orgSlug: string; children?: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-store-shelf={name} data-count={shelf.length}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 id={id} className={SECTION_TITLE}>{title}</h2>
        {about && <p className="text-label-sm text-secondary">{about}</p>}
      </div>
      {shelf.length > 0 && <ul role="list" aria-labelledby={id} className={GRID}>{shelf.map((one) => <Card key={one.key} one={one} orgSlug={orgSlug} />)}</ul>}
      {children}
    </section>
  )
}

const CHOICE = 'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent'

function Filters({ wanted, onWanted, found, all }: { wanted: Wanted; onWanted(next: Partial<Wanted>): void; found: number; all: number }) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useTypedSearch(wanted.search, (search) => onWanted({ search }))
  const isFiltered = wanted.search.trim() !== '' || wanted.area !== null || wanted.alone
  return (
    <div role="search" aria-label={t('studio.store.find.label')} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-sunken p-3 sm:p-4">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <label htmlFor={id} className="text-label-sm font-medium">{t('studio.store.find.words')}</label>
        <input id={id} type="search" dir="auto" maxLength={200} value={words} onChange={(event) => setWords(event.target.value)} className={`${FIELD} h-9 min-w-0 flex-1 basis-48 text-label-sm`} data-find-store="" />
        <label className="flex items-center gap-2 text-label-sm">
          <input type="checkbox" checked={wanted.alone} onChange={(event) => onWanted({ alone: event.target.checked })} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-store-alone="" />
          {t('studio.store.find.alone')}
        </label>
        <p role="status" className="text-label-sm text-secondary" data-found={found}>{isFiltered ? t('studio.projects.found', { count: found, number: formatNumber(found), all: formatNumber(all) }) : t('studio.projects.count', { count: all, number: formatNumber(all) })}</p>
      </div>
      <div role="group" aria-label={t('studio.store.find.area')} className="flex min-w-0 flex-wrap gap-2">
        {[null, ...STUDIO_STORE_AREAS].map((area) => {
          const isOn = wanted.area === area
          const Icon = area && AREAS[area].icon
          return (
            <button key={area ?? 'all'} type="button" aria-pressed={isOn} onClick={() => onWanted({ area })} className={`${CHOICE} ${isOn ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-raised'}`} data-store-filter={area ?? 'all'}>
              {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}{area ? t(AREAS[area].label) : t('studio.store.find.all')}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export interface StoreViewProps {
  entries: readonly StudioStoreEntry[] | null
  ready: readonly OnShelf[]
  wanted: Wanted
  onWanted(next: Partial<Wanted>): void
  orgSlug: string
  isPersonal: boolean
  mayPutIn: boolean
  mayApprove: boolean
  error: unknown
  onRetry(): void
}

export function StoreView({ entries, ready, wanted, onWanted, orgSlug, isPersonal, mayPutIn, mayApprove, error, onRetry }: StoreViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.store.title')
  const own = useMemo(() => ownShelves(entries ?? []), [entries])
  const late = useDeferredValue(wanted)
  const find = useCallback((shelf: readonly OnShelf[]) => findIn(shelf, late, (area) => t(AREAS[area].label)), [late, t])
  const found = { there: find(own.there), ready: find(ready), open: find(own.open), withdrawn: find(own.withdrawn) }
  const count = found.there.length + found.ready.length
  const isFiltered = late.search.trim() !== '' || late.area !== null || late.alone
  return (
    <div className={STUDIO_PAGE} data-studio-store="" data-ready={entries && ready[0]?.summary ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(orgSlug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.store.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.store.intro')}</p>
        </div>
      </header>
      <Filters wanted={wanted} onWanted={onWanted} found={count} all={own.there.length + ready.length} />
      {error !== null && <Problem error={error} onRetry={onRetry} />}
      {!entries && error === null && <LoadingRows label={t('studio.store.loading')} />}
      {found.open.length > 0 && (
        <Shelf name="open" title={mayApprove ? t('studio.store.shelf.decide') : t('studio.store.shelf.mine')} about={mayApprove ? t('studio.store.shelf.decideAbout') : t('studio.store.shelf.mineAbout')} shelf={found.open} orgSlug={orgSlug} />
      )}
      {entries && (
        <Shelf name="own" title={t('studio.store.shelf.own')} about={t('studio.store.shelf.ownAbout')} shelf={found.there} orgSlug={orgSlug}>
          {own.there.length === 0 ? (
            <div className="flex min-w-0 items-start gap-3 rounded-xl border border-border bg-raised p-4 text-label-sm" data-store-none="">
              <Store aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-accent" />
              <p>{isPersonal ? t('studio.store.shelf.noneAlone') : mayPutIn ? t('studio.store.shelf.nonePutIn') : t('studio.store.shelf.none')}</p>
            </div>
          ) : found.there.length === 0 && <p className="text-label-sm text-secondary">{t('studio.store.find.none')}</p>}
        </Shelf>
      )}
      <Shelf name="ready" title={t('studio.store.shelf.ready')} about={t('studio.store.shelf.readyAbout')} shelf={found.ready} orgSlug={orgSlug}>
        {found.ready.length === 0 && isFiltered && <p className="text-label-sm text-secondary" data-found-none="">{t('studio.store.find.none')}</p>}
      </Shelf>
      {own.withdrawn.length > 0 && (
        <details className="min-w-0" data-store-withdrawn={own.withdrawn.length}>
          <summary className={SUMMARY}>{t('studio.store.shelf.withdrawn', { count: own.withdrawn.length, number: formatNumber(own.withdrawn.length) })}</summary>
          <ul role="list" aria-label={t('studio.store.state.withdrawn')} className={`${GRID} mt-3`}>{found.withdrawn.map((one) => <Card key={one.key} one={one} orgSlug={orgSlug} />)}</ul>
        </details>
      )}
    </div>
  )
}

function OpenStore({ client }: { client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const wanted = wantedOf(useShellSearch())
  const read = useCallback((signal: AbortSignal) => client.call('studio.store.list', { params: { orgId: org.orgId } }, { signal }), [client, org.orgId])
  const own = useRead(read)
  const { value: summaries } = useRead(summariesOfReady)
  const { value: words } = useRead(searchWords)
  // One list with the projects for each industry too (LIB-4)
  const groupsOn = useGroupsOn(org.orgId)
  const isAll = groupsOn.has('lib')
  const isSaid = useFlagOffByDefault('studio.gaps.lib', org.orgId) !== 'wait'
  const ready = useMemo(() => readyOnShelf(summaries, groupsOn), [summaries, groupsOn])
  const off = useWhileOn(own.error, org.orgId)
  if (off) return off
  // Two pages with a search each: whoever types into the first one at once would lose the words to the second
  if (!isSaid) return <LoadingRows className="p-4 sm:p-8" label={t('studio.store.loading')} />
  const view: StoreViewProps = {
    entries: own.value?.entries ?? null, error: own.error, onRetry: own.again, ready, wanted, orgSlug: org.slug, isPersonal: org.personal === true,
    onWanted: (next) => navigateShell(wantedPath(org.slug, { ...wanted, ...next }), { replace: true }), mayPutIn: memberAllows(org, 'studio.project.create'), mayApprove: memberAllows(org, 'studio.store.approve'),
  }
  return isAll ? <AllProjects {...view} client={client} words={words} /> : <StoreView {...view} />
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function StorePage({ client = platform }: { client?: StudioClient }) {
  return <OpenStore key={useCurrentOrg().orgId} client={client} />
}
