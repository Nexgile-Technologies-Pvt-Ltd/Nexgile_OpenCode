/**
 * The app store with every project in one list (LIB-4, `studio.gaps.lib`): a search in the words of people, the industry, the area of work and who made them. Each card says what the project
 * does and how many tests it has; "Use it" and "Look inside" are on it. What waits for a decision, and what was taken out, stand below as before.
 */
import { useDeferredValue, useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Search } from 'lucide-react'
import { INDUSTRIES } from '@nexgile/agent-spec/app-store'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_STORE_AREAS, type StudioStoreArea } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { useTypedSearch } from '../../shell/use-typed-search'
import { Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { SECTION_TITLE, STUDIO_PAGE, SUMMARY } from '../layout'
import { FIELD } from '../ontology/parts'
import { studioPath } from '../paths'
import { UnitMark } from '../units/parts'
import { AreaMark, IndustryMark, StateMark } from './parts'
import { findBest, isWanted, NOTHING_WANTED, ownShelves, pathOf, STORE_FROM, type OnShelf, type StoreFrom, type Wanted } from './shelf'
import type { StoreViewProps } from './StorePage'
import { AREAS, INDUSTRY_WORDS, personWords, testsWords } from './store-words'
import { UseButton } from './UseDialog'

/** As many cards as a page draws at once. Whoever wants more presses for them. */
const MOST_CARDS = 60
const GRID = 'grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'
const CHIP = 'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-10'
const FROM: Readonly<Record<StoreFrom, string>> = { everybody: 'studio.store.from.everybody', nexgile: 'studio.store.from.nexgile', own: 'studio.store.from.own' }

/** One project. `mayUse`: whoever may make projects begins with it at once; the others look. */
export function ProjectCard({ client, one, orgSlug, mayUse }: { client: StudioClient; one: OnShelf; orgSlug: string; mayUse: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { title, description, area, industry, summary, from } = one
  const needs = summary?.needs.connections.map((connection) => written(connection.title)) ?? []
  const canUse = mayUse && (!('entry' in from) || (from.version.state === 'approved' && !from.entry.withdrawn))
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 shadow-lift-1 sm:p-5" data-store-card={one.key}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">{industry ? <IndustryMark industry={industry} /> : <AreaMark area={area} />}<StateMark of={one} />{'entry' in from && <UnitMark unit={from.entry.unit} />}</div>
        {summary && <p className="text-label-sm text-secondary" data-store-tests={summary.holds.tests}>{testsWords(t, summary.holds.tests)}</p>}
      </div>
      <h3 id={`${id}-title`} dir="auto" className="text-label-lg font-semibold wrap-anywhere">{written(title)}</h3>
      <p dir="auto" className="line-clamp-5 text-label-sm text-secondary wrap-anywhere">{written(description)}</p>
      {needs.length > 0 && <p dir="auto" className="text-label-sm wrap-anywhere"><span className="font-medium">{t('studio.store.needs.label')}</span> <span className="text-secondary">{needs.join(', ')}</span></p>}
      {'entry' in from && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.store.putInBy', { name: personWords(t, from.version.putInBy), date: formatDate(from.version.putInAt), number: formatNumber(from.version.number) })}{from.entry.uses > 0 && ` ${t('studio.store.uses', { count: from.entry.uses, number: formatNumber(from.entry.uses) })}`}</p>}
      <div className="mt-auto flex min-w-0 flex-wrap items-center gap-2 pt-1">
        {canUse && summary && <UseButton client={client} one={one} summary={summary} about={`${id}-title`} className="max-sm:min-h-10" />}
        <ShellLink id={`${id}-look`} aria-labelledby={`${id}-look ${id}-title`} href={pathOf(orgSlug, one)} className={`${SECONDARY_BUTTON_CLASS} max-sm:min-h-10`} data-store-look-inside="">{t('studio.store.look')}</ShellLink>
      </div>
    </li>
  )
}

function Shelf({ name, title, about, children }: { name: string; title: string; about?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-store-shelf={name}>
      <div className="flex min-w-0 flex-col gap-0.5"><h2 id={id} className={SECTION_TITLE}>{title}</h2>{about && <p className="text-label-sm text-secondary">{about}</p>}</div>
      {children}
    </section>
  )
}

function Find({ wanted, onWanted, found, all }: { wanted: Wanted; onWanted(next: Partial<Wanted>): void; found: number; all: number }) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useTypedSearch(wanted.search, (search) => onWanted({ search }))
  return (
    <div role="search" aria-label={t('studio.store.find.label')} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-3">
        <div className="relative min-w-0 flex-1 basis-64 sm:max-w-sm">
          <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary" />
          <input id={id} type="search" dir="auto" maxLength={200} value={words} aria-label={t('studio.store.find.what')} placeholder={t('studio.store.find.what')} onChange={(event) => setWords(event.target.value)} className={`${FIELD} h-10 w-full ps-9 text-label-sm`} data-find-store="" />
        </div>
        <div role="group" aria-label={t('studio.store.find.industry')} className="flex min-w-0 flex-wrap items-center gap-2">
          {[null, ...INDUSTRIES].map((industry) => {
            const isOn = wanted.industry === industry
            return (
              <button key={industry ?? 'all'} type="button" aria-pressed={isOn} onClick={() => onWanted({ industry })} className={`${CHIP} ${isOn ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-raised'}`} data-store-industry-filter={industry ?? 'all'}>
                {industry ? t(INDUSTRY_WORDS[industry].label) : t('studio.store.find.everyIndustry')}
              </button>
            )
          })}
        </div>
        <select aria-label={t('studio.store.find.from')} value={wanted.whose} onChange={(event) => onWanted({ whose: event.target.value as StoreFrom })} className={`${FIELD} ms-auto h-10 max-w-full text-label-sm max-sm:w-full`} data-store-from="">
          {STORE_FROM.map((whose) => <option key={whose} value={whose}>{t(FROM[whose])}</option>)}
        </select>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label-sm">
        <label className="flex min-w-0 items-center gap-2"><span className="shrink-0 font-medium">{t('studio.store.find.area')}</span>
          <select value={wanted.area ?? ''} onChange={(event) => onWanted({ area: (event.target.value || null) as StudioStoreArea | null })} className={`${FIELD} h-9 min-w-0 text-label-sm max-sm:h-10`} data-store-area-filter="">
            <option value="">{t('studio.store.find.all')}</option>
            {STUDIO_STORE_AREAS.map((area) => <option key={area} value={area}>{t(AREAS[area].label)}</option>)}
          </select>
        </label>
        <label className="flex min-h-9 items-center gap-2">
          <input type="checkbox" checked={wanted.alone} onChange={(event) => onWanted({ alone: event.target.checked })} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-store-alone="" />
          {t('studio.store.find.alone')}
        </label>
        <p role="status" className="text-secondary" data-found={found}>{isWanted(wanted) ? t('studio.store.find.found', { number: formatNumber(found), all: formatNumber(all) }) : t('studio.projects.count', { count: all, number: formatNumber(all) })}</p>
      </div>
    </div>
  )
}

export interface AllProjectsProps extends StoreViewProps {
  client: StudioClient
  /** How people call each ready project, by its id. Null while they are on their way. */
  words: Readonly<Record<string, string>> | null
}

export function AllProjects({ client, words, entries, ready, wanted, onWanted, orgSlug, mayPutIn, mayApprove, error, onRetry }: AllProjectsProps) {
  const { t } = useTranslation()
  const allId = useId()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.store.title')
  const own = useMemo(() => ownShelves(entries ?? []), [entries])
  const late = useDeferredValue(wanted)
  const all = useMemo(() => [...own.there, ...ready], [own, ready])
  const { list, isNear } = useMemo(() => findBest(all, late, ({ key, area, industry }) => [words?.[key], t(AREAS[area].label), industry && t(INDUSTRY_WORDS[industry].label)].filter(Boolean).join(' ')), [all, late, words, t])
  const [most, setMost] = useState(MOST_CARDS)
  // Another search begins at the top again
  const asked = JSON.stringify(late)
  useEffect(() => setMost(MOST_CARDS), [asked])
  const card = (one: OnShelf) => <ProjectCard key={`${one.key} ${'entry' in one.from ? one.from.version.number : ''}`} client={client} one={one} orgSlug={orgSlug} mayUse={mayPutIn} />
  return (
    <div className={STUDIO_PAGE} data-studio-store="all" data-ready={entries && words && ready[0]?.summary ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(orgSlug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.store.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.store.intro')}</p>
        </div>
      </header>
      <Find wanted={wanted} onWanted={onWanted} found={list.length} all={all.length} />
      {error !== null && <Problem error={error} onRetry={onRetry} />}
      {!entries && error === null && <LoadingRows label={t('studio.store.loading')} />}
      {own.open.length > 0 && (
        <Shelf name="open" title={mayApprove ? t('studio.store.shelf.decide') : t('studio.store.shelf.mine')} about={mayApprove ? t('studio.store.shelf.decideAbout') : t('studio.store.shelf.mineAbout')}>
          <ul role="list" className={GRID}>{own.open.map(card)}</ul>
        </Shelf>
      )}
      <section aria-labelledby={allId} className="flex min-w-0 flex-col gap-3" data-store-shelf="all" data-count={list.length}>
        <h2 id={allId} className="sr-only">{t('studio.store.shelf.all')}</h2>
        {isNear && <p className="text-label-sm" data-store-near="">{t('studio.store.find.near')}</p>}
        {list.length > 0 && <ul role="list" className={GRID}>{list.slice(0, most).map(card)}</ul>}
        {list.length > most && <SecondaryButton className="self-center" onClick={() => setMost(most + MOST_CARDS)} data-store-more="">{t('studio.store.find.more', { count: Math.min(MOST_CARDS, list.length - most), number: formatNumber(Math.min(MOST_CARDS, list.length - most)) })}</SecondaryButton>}
        {list.length === 0 && (
          <div className="flex min-w-0 flex-col items-start gap-3 rounded-xl border border-border bg-raised p-4 text-label-sm" data-found-none="">
            <p>{wanted.whose === 'own' && own.there.length === 0 ? (mayPutIn ? t('studio.store.shelf.nonePutIn') : t('studio.store.shelf.none')) : t('studio.store.find.noneOfAll')}</p>
            <SecondaryButton onClick={() => onWanted(NOTHING_WANTED)}>{t('studio.store.find.clear')}</SecondaryButton>
          </div>
        )}
      </section>
      {own.withdrawn.length > 0 && (
        <details className="min-w-0" data-store-withdrawn={own.withdrawn.length}>
          <summary className={SUMMARY}>{t('studio.store.shelf.withdrawn', { count: own.withdrawn.length, number: formatNumber(own.withdrawn.length) })}</summary>
          <ul role="list" aria-label={t('studio.store.state.withdrawn')} className={`${GRID} mt-3`}>{own.withdrawn.map(card)}</ul>
        </details>
      )}
    </div>
  )
}
