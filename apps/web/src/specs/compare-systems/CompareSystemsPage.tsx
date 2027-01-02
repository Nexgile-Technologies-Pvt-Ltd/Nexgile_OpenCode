/**
 * RPO-16, `/o/:orgSlug/specs/compare`: which features of two or three systems are the same capability. A system is a
 * project that the person may open; the address keeps the choice (`?projects=SHOP,TILL`), so a copied link and going back
 * show the same systems.
 *
 * A look offers pairs with what speaks for each. A person says whether the two are the same: then they are in one
 * comparison, with a page of its own. Not the same: nobody is offered the pair again, unless somebody takes that back.
 * Everyone who may open the projects reads this; who edits documents in one of them presses the buttons.
 */
import { useCallback, useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Columns2, GitCompare, Info } from 'lucide-react'
import { type ComparisonCandidates, type ComparisonList, type SpecProjectListItem } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useShellTitle } from '../../shell/titles'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD, SpecsScreen, SpecsSectionHeading } from '../components/SpecsScreen'
import { SPECS_SECTION } from '../components/specs-styles'
import { useSpecsProjects, type SpecsClient } from '../hooks/useSpecsProject'
import { compareSystemsPath, comparisonPath, specsHomePath } from '../paths'
import { specsProblem } from '../specs-errors'
import { Candidates } from './Candidates'
import { keysOfSearch, titleOf } from './model'
import { BADGE, LINK, useRead, useWhileAtWork } from './parts'
import { compareNames } from '../by-name'

const PLACES = ['specs.compareSystems.choose.first', 'specs.compareSystems.choose.second', 'specs.compareSystems.choose.third'] as const

/** Two or three projects, each in a list of its own that leaves out the others. */
export function SystemChoice({ projects, chosen, onChoose }: { projects: readonly SpecProjectListItem[]; chosen: ReadonlyArray<SpecProjectListItem | null>; onChoose(place: number, project: SpecProjectListItem | null): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <fieldset className="min-w-0" data-compare-choice="">
      <legend className="sr-only">{t('specs.compareSystems.choose.heading')}</legend>
      <div className="grid min-w-0 gap-3 md:grid-cols-3">
        {PLACES.map((label, place) => {
          const own = chosen[place] ?? null
          const others = new Set(chosen.filter((_, i) => i !== place).map((p) => p?.id))
          return (
            <div key={label} className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-${place}`} className="text-label-sm font-medium">{t(label)}</label>
              <select id={`${id}-${place}`} className={`${SPECS_FIELD} select-long-label`} title={own ? `${own.name} (${own.key})` : undefined} value={own?.id ?? ''} onChange={(event) => onChoose(place, projects.find((p) => p.id === event.target.value) ?? null)} data-compare-system={place + 1}>
                <option value="">{t('specs.compareSystems.choose.none')}</option>
                {projects.filter((p) => !others.has(p.id)).map((p) => <option key={p.id} value={p.id}>{`${p.name} (${p.key})`}</option>)}
              </select>
            </div>
          )
        })}
      </div>
    </fieldset>
  )
}

/** Every comparison that the person may open. */
export function ComparisonRows({ orgSlug, list }: { orgSlug: string; list: ComparisonList }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  if (list.items.length === 0) return <p className="rounded-lg border border-dashed border-border bg-sunken px-4 py-6 text-center text-label-sm text-muted-foreground" data-comparisons-none="">{t('specs.compareSystems.list.none')}</p>
  return (
    <ul role="list" className="divide-y divide-border rounded-lg border border-border" data-comparisons={list.items.length}>
      {list.items.map((c) => (
        <li key={c.id} className="flex min-w-0 flex-col gap-1.5 p-4 text-label-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4" data-comparison={c.id}>
          <div className="flex min-w-0 flex-col gap-0.5">
            <ShellLink href={comparisonPath(orgSlug, c.id)} className={`w-fit max-w-full text-label font-semibold wrap-anywhere ${LINK}`}><span {...nameProps(titleOf(c.systems), 200)} dir="auto" /></ShellLink>
            <span className="text-foreground/70 wrap-anywhere" dir="auto">{c.systems.map((s) => s.project.name).join(' · ')}</span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">
            {c.isRunning && <span className={BADGE}>{t('specs.compareSystems.list.running')}</span>}
            {c.comparedAt === null ? !c.isRunning && <span className="text-foreground/70">{t('specs.compareSystems.list.notCompared')}</span> : (
              <>
                {(c.different > 0 || c.onlyInOne === 0) && <span className={BADGE} data-comparison-different={c.different}>{c.different > 0 ? t('specs.compareSystems.list.different', { count: c.different, number: formatNumber(c.different, { locale }) }) : t('specs.compareSystems.list.noDifference')}</span>}
                {c.onlyInOne > 0 && <span className={BADGE} data-comparison-only-one={c.onlyInOne}>{t('specs.compareSystems.list.onlyInOne', { count: c.onlyInOne, number: formatNumber(c.onlyInOne, { locale }) })}</span>}
                <span className="text-foreground/70">{t('specs.compareSystems.list.compared', { date: formatDate(c.comparedAt, { locale }) })}</span>
              </>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}

export default function CompareSystemsPage({ client = platform }: { client?: SpecsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  useShellTitle('specs.compareSystems.title')
  const { snapshot, store } = useSpecsProjects(orgId, client)
  const projects = useMemo(() => snapshot.items.filter((p) => p.kind !== 'programme').toSorted((a, b) => compareNames(a.name, b.name) || a.key.localeCompare(b.key)), [snapshot.items])
  const keys = keysOfSearch(useShellSearch())
  const places = PLACES.map((_, i) => projects.find((p) => p.key === keys[i]) ?? null)
  const ids = places.flatMap((p) => (p ? [p.id] : []))
  const isReady = ids.length > 1
  const isKnown = snapshot.status === 'ready'

  const list = useRead<ComparisonList>(`list:${orgId}`, () => client.call('specs.comparisons.list', { params: { orgId } }))
  const found = useRead<ComparisonCandidates | null>(`pairs:${orgId}:${ids.join()}`, async () => (isReady ? client.call('specs.comparisons.candidates', { params: { orgId }, query: { projects: ids.join() as never } }) : null))
  const { load: readPairs } = found
  const { load: readList } = list
  const lookAgain = useCallback(() => void readPairs(), [readPairs])
  const listAgain = useCallback(() => void readList(), [readList])
  useWhileAtWork(found.value?.look?.state === 'looking', lookAgain)
  useWhileAtWork(list.value?.items.some((c) => c.isRunning) ?? false, listAgain)

  const choose = (place: number, project: SpecProjectListItem | null) => {
    // an empty place before another one stays, so that no choice jumps to another list
    navigateShell(compareSystemsPath(slug, places.map((p, i) => (i === place ? project : p)?.key ?? '')), { replace: true })
  }
  const isOff = (found.value ?? list.value)?.enabled === false

  return (
    <SpecsScreen orgSlug={slug} title={t('specs.compareSystems.title')} description={t('specs.compareSystems.intro')} data-compare-systems="">
      {isOff && <div data-compare-off=""><Notice tone="info">{t('specs.compareSystems.off')}</Notice></div>}
      <section className={SPECS_SECTION} aria-labelledby="compare-choose">
        <SpecsSectionHeading id="compare-choose" icon={Columns2}>{t('specs.compareSystems.choose.heading')}</SpecsSectionHeading>
        {snapshot.status === 'loading' && <SkeletonRows rows={1} label={t('specs.project.home.loading')} />}
        {snapshot.status === 'error' && <SpecsProblemNotice problem={specsProblem(snapshot.error)} onRetry={() => void store.refresh()} />}
        {isKnown && projects.length < 2 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-sunken p-3 text-label-sm">
            <p className="flex items-center gap-2" data-compare-too-few="">
              <Info aria-hidden="true" className="size-4 shrink-0 text-accent" />
              {t('specs.compareSystems.choose.tooFew')}
            </p>
            <ShellLink href={specsHomePath(slug)} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-background px-3 font-medium hover:bg-accent-tint">
              <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
              {t('specs.project.backToProjects')}
            </ShellLink>
          </div>
        )}
        {isKnown && projects.length > 1 && (
          <>
            {places.some((p, i) => !p && keys[i]) && <p role="alert" className="text-label-sm text-destructive" data-compare-gone="">{t('specs.compareSystems.choose.gone')}</p>}
            <SystemChoice projects={projects} chosen={places} onChoose={choose} />
            {!isReady && <p className="text-label-sm text-foreground/70">{t('specs.compareSystems.choose.next')}</p>}
          </>
        )}
      </section>
      {isReady && !found.value && !found.problem && <SkeletonRows rows={3} label={t('specs.compareSystems.loading')} />}
      {isReady && found.problem && <SpecsProblemNotice problem={found.problem} onRetry={lookAgain} />}
      {isReady && found.value && <Candidates key={ids.join()} orgId={orgId} orgSlug={slug} client={client} value={found.value} onChange={found.keep} onAgain={lookAgain} onAnswered={listAgain} />}
      <section className={SPECS_SECTION} aria-labelledby="compare-list">
        <SpecsSectionHeading id="compare-list" icon={GitCompare}>{t('specs.compareSystems.list.heading')}</SpecsSectionHeading>
        {list.value ? <ComparisonRows orgSlug={slug} list={list.value} /> : list.problem ? <SpecsProblemNotice problem={list.problem} onRetry={listAgain} /> : <SkeletonRows rows={2} label={t('specs.compareSystems.loading')} />}
      </section>
    </SpecsScreen>
  )
}
