/**
 * What goes wrong in the real work of all agents, `/o/:orgSlug/studio/findings` (EVA-8, docs/agents/improve.md): each agent with its findings, the one with the worst
 * first, how judges marked its runs, and when its work is looked at. Under it stand the finding that is the worst, who is told of findings, and what became of
 * those of the last months. The filters stand in the address. Opening an agent shows its findings.
 */
import { Suspense, useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Eye, FileChartColumn, ListFilter, Search, ShieldCheck } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import {
  memberAllows, ownerKey, STUDIO_ALL_FINDINGS_LIMITS as L, STUDIO_FINDING_KINDS, STUDIO_FINDINGS_ONLY, STUDIO_SEVERITIES, type StudioAgentOfFindings, type StudioFindingKind, type StudioFindingsAgents, type StudioFindingsOnly, type StudioSeverity,
} from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { LookFor } from '@nexgile/ui/look-for'
import { useDrawnEachMinute } from '../../../shell/use-now'
import { browserTimeZone, formatNumber } from '../../../format'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { useTypedSearch } from '../../../shell/use-typed-search'
import { FilterMenu, type Option } from '../../agents/register/FilterMenu'
import { ownerWords } from '../../agents/register/registry-words'
import { usePaged, type Paged } from '../../agents/use-paged'
import { LINK, MoreButton, Problem, SaidHere } from '../../changes/parts'
import { severityWord } from '../../judges/Severity'
import { STUDIO_PAGE } from '../../layout'
import { studioFindingsAuditPath, studioFindingsReportPath, studioPath } from '../../paths'
import { FIELD } from '../../release/parts'
import { useKeptFresh } from '../../tests/use-kept'
import { useHasUnits } from '../../units/parts'
import { useWhileOn } from '../../while-on'
import { askedPath as listPath } from '../address'
import FindingsPage from '../FindingsPage'
import { KINDS } from '../words'
import { askedOf, askedPath, EVERYTHING, findingsAsked, isAsked, isOfList, queryOf, type Asked } from './address'
import { MonthsCard } from './MonthsCard'
import { Rows } from './Rows'
import { ToldCard } from './ToldCard'
import { useReport, useReportFile, type FindingsClient } from './use-report'
import { keyOfAgent, ONLY_WORDS } from './words'
import { WorstCard } from './WorstCard'

const ManyDialog = lazyPart(() => import('./ManyDialog'))

const REFRESH_MS = 60_000
const MONTHS = 6
type Page = StudioFindingsAgents & { waiting: number }

const CHIP = 'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-label-sm font-medium outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-10'
/** What a chip leaves. A press on the one that is chosen shows everything again. */
function OnlyChips({ counts, only, onOnly }: { counts: StudioFindingsAgents['counts']; only: StudioFindingsOnly | null; onOnly(only: StudioFindingsOnly | null): void }) {
  const { t } = useTranslation()
  return (
    <div role="group" aria-label={t('studio.findings.all.only.label')} className="flex min-w-0 flex-wrap gap-2" data-findings-only={only ?? ''}>
      {STUDIO_FINDINGS_ONLY.filter((one) => one !== 'late' || counts.late > 0 || only === 'late').map((one) => (
        <button
          key={one} type="button" aria-pressed={one === only} onClick={() => onOnly(one === only ? null : one)} data-only={one} data-count={counts[one]}
          className={`${CHIP} ${one === only ? 'border-accent bg-accent-tint text-accent' : (one === 'critical' || one === 'late') && counts[one] > 0 ? 'border-transparent bg-destructive-tint text-destructive' : 'border-border bg-background'}`}
        >
          {t(ONLY_WORDS[one])} <span className="tabular-nums">{formatNumber(counts[one])}</span>
        </button>
      ))}
    </div>
  )
}

function useMenus(said: StudioFindingsAgents | null, asked: Asked) {
  const { t } = useTranslation()
  const hasUnits = useHasUnits()
  return useMemo(() => {
    if (!said) return []
    const { units, projects, owners, hasNobody } = said
    const all: { name: keyof Asked; label: string; options: Option[]; isShown: boolean }[] = [
      { name: 'unit', label: t('studio.findings.all.filter.unit'), options: units.map(({ id, name }) => ({ key: id, label: written(name) })), isShown: hasUnits && units.length > 0 },
      { name: 'project', label: t('studio.findings.all.filter.project'), options: projects.map(({ id, title }) => ({ key: id, label: written(title) })), isShown: projects.length > 1 },
      { name: 'owner', label: t('studio.findings.all.filter.owner'), options: [...(hasNobody ? [{ key: 'nobody', label: t('studio.registry.nobody') }] : []), ...owners.map((owner) => ({ key: ownerKey(owner), label: ownerWords(t, owner) }))], isShown: owners.length > 0 },
      { name: 'severity', label: t('studio.findings.filter.severity'), options: STUDIO_SEVERITIES.map((one) => ({ key: one, label: severityWord(t, one) })), isShown: true },
      { name: 'kind', label: t('studio.findings.filter.kind'), options: STUDIO_FINDING_KINDS.map((one) => ({ key: one, label: t(KINDS[one]) })), isShown: true },
    ]
    return all.filter(({ name, isShown }) => isShown || asked[name] !== null)
  }, [t, said, asked, hasUnits])
}

interface AgentsViewProps {
  client: FindingsClient
  asked: Asked
  onAsked(next: Asked): void
  list: Paged<Page, StudioAgentOfFindings>
}

function AgentsView({ client, asked, onAsked, list }: AgentsViewProps) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const id = useId()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.findings.title')
  const [words, setWords] = useTypedSearch(asked.find, (find) => onAsked({ ...asked, find }))
  const { said, items, error, reading, readingMore, again, more } = list
  const mayEdit = memberAllows(org, 'studio.package.edit')
  const menus = useMenus(said, asked)
  const told = useKeptFresh(useCallback((signal: AbortSignal) => client.call('studio.findings.told', { params: { orgId } }, { signal }), [client, orgId]))
  const reportAsked = { months: MONTHS, unit: asked.unit, project: asked.project }
  const report = useReport(client, orgId, reportAsked)
  const file = useReportFile(client, orgId, reportAsked)
  const [isMany, setMany] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const isNever = said !== null && said.all === 0 && said.reading === 0
  // the words find agents, and the list of findings knows no such words: the worst one is then that of the first agent
  const first = items[0]
  const ofWorst = asked.find.trim() === '' ? findingsAsked(asked) : first ? { ...findingsAsked({ ...asked, unit: null, owner: null }), project: first.project.id, agent: first.agent } : null
  const place = { unit: asked.unit ?? undefined, project: asked.project ?? undefined }
  const now = serverNow()
  return (
    <div className={STUDIO_PAGE} data-findings-of-all={said?.total} data-ready={said && !reading ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(slug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.findings.title')}</h1>
            <p className={PAGE_DESCRIPTION}>{t('studio.findings.all.intro')}</p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {mayEdit && said && !isNever && <SecondaryButton onClick={() => { setDone(null); setMany(true) }} className={HEADER_ACTION} data-look-at-many=""><Eye aria-hidden="true" className="size-4 shrink-0" />{t('studio.findings.many.open')}</SecondaryButton>}
            {said && !isNever && <ShellLink href={studioFindingsReportPath(slug, place)} className={`${SECONDARY_BUTTON_CLASS} ${HEADER_ACTION}`} data-report=""><FileChartColumn aria-hidden="true" className="size-4 shrink-0" />{t('studio.findings.report.open')}</ShellLink>}
            {memberAllows(org, 'audit.read') && <ShellLink href={studioFindingsAuditPath(slug)} className={`${SECONDARY_BUTTON_CLASS} ${HEADER_ACTION}`} data-audit=""><ShieldCheck aria-hidden="true" className="size-4 shrink-0" />{t('studio.findings.audit.open')}</ShellLink>}
          </div>
        </div>
      </header>
      <SaidHere isResult>{done && <p className="rounded-md bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere" data-many-done="">{done}</p>}</SaidHere>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!said && error === null && <LoadingRows label={t('studio.findings.reading')} />}
      {isNever && <p className="max-w-3xl rounded-xl border border-border bg-raised px-4 py-6 text-secondary" data-findings-never="">{t('studio.findings.all.neverAny')}</p>}
      {said && !isNever && (
        <section aria-labelledby={`${id}-agents`} className="flex min-w-0 flex-col rounded-xl border border-border bg-raised shadow-lift-1">
          <h2 id={`${id}-agents`} className="sr-only">{t('studio.findings.all.table')}</h2>
          <search className="flex min-w-0 flex-col gap-3 px-4 pt-4 pb-2 sm:px-5">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <OnlyChips counts={said.counts} only={asked.only} onOnly={(only) => onAsked({ ...asked, only })} />
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <div className="relative flex min-w-0 items-center max-sm:w-full">
                  <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 size-4 text-secondary" />
                  <LookFor dir="auto" aria-label={t('studio.findings.all.find')} placeholder={t('studio.findings.all.find')} maxLength={200} value={words} onLook={setWords} className={`${FIELD} h-9 w-56 max-w-full ps-8 text-label-sm max-sm:h-11 max-sm:w-full`} data-agents-find="" />
                </div>
                {menus.map(({ name, label, options }) => (
                  <FilterMenu key={name} name={name} label={label} options={options} most={L.choices} now={asked[name] ?? undefined} onChoose={(key) => onAsked({ ...asked, [name]: (key ?? null) as StudioSeverity & StudioFindingKind })} />
                ))}
              </div>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm">
              <p role="status" className="text-secondary" data-agents-found={reading ? undefined : said.total}>{isAsked(asked) ? t('studio.agents.found', { count: said.total, number: formatNumber(said.total), all: formatNumber(said.all) }) : t('studio.agents.count', { count: said.all, number: formatNumber(said.all) })}</p>
              {isAsked(asked) && <ShellLink href={askedPath(slug, EVERYTHING)} className={`${LINK} inline-flex min-h-6 items-center`} data-findings-clear="">{t('studio.registry.filter.clear')}</ShellLink>}
              <ShellLink href={listPath(slug, findingsAsked(asked))} className={`${LINK} inline-flex min-h-6 items-center gap-1`} data-to-list=""><ListFilter aria-hidden="true" className="size-3.5" />{t('studio.findings.all.toList')}</ShellLink>
            </div>
          </search>
          <div aria-busy={reading || undefined} className="min-w-0">
            {items.length === 0 && !reading && <p className="px-4 pb-5 text-label sm:px-5" data-found-none="">{t('studio.agents.foundNone')}</p>}
            {items.length > 0 && <Rows agents={items} orgSlug={slug} asked={asked} now={now} />}
            {said.next !== null && !reading && <div className="flex justify-center border-t border-border p-3"><MoreButton reading={readingMore} onMore={more} data-agents-more="">{t('studio.agents.showMore')}</MoreButton></div>}
          </div>
          {said.reading > 0 && <p className="border-t border-border px-4 py-2 text-label-sm text-secondary sm:px-5" data-agents-reading="">{t('studio.agents.waiting', { count: said.reading, number: formatNumber(said.reading) })}</p>}
        </section>
      )}
      {said && !isNever && (
        <div className="grid min-w-0 items-start gap-4 text-label lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1fr)]">
          {ofWorst && <WorstCard client={client} orgId={orgId} orgSlug={slug} asked={ofWorst} mayEdit={mayEdit} onChanged={list.refresh} />}
          <ToldCard told={told.value} orgSlug={slug} error={told.error} reading={told.reading} onRetry={told.again} />
          <MonthsCard report={report.value?.report ?? null} months={MONTHS} orgSlug={slug} place={place} file={file} error={report.error} reading={report.reading} onRetry={report.again} />
        </div>
      )}
      {isMany && said && (
        <Suspense fallback={null}>
          <ManyDialog client={client} orgId={orgId} asked={asked} limits={said.limits} onClose={() => setMany(false)} onDone={(words) => { setMany(false); setDone(words); again() }} />
        </Suspense>
      )}
    </div>
  )
}

const itemsOf = ({ agents }: Page) => agents

function OpenAgents({ client }: { client: FindingsClient }) {
  const { orgId, slug } = useCurrentOrg()
  const query = useShellSearch()
  const asked = useMemo(() => askedOf(query), [query])
  // the same filters are another object in each drawing, and the same words here
  const key = askedPath('', asked)
  const list = usePaged<Page, StudioAgentOfFindings>('findings', useCallback(async (after: number, signal: AbortSignal) => {
    const wanted = queryOf(askedOf(key.split('?')[1] ?? ''))
    const page = await client.call('studio.findings.agents', { params: { orgId }, query: { ...wanted, after, timeZone: browserTimeZone() ?? 'UTC' } }, { signal })
    return { ...page, waiting: page.reading }
  }, [client, orgId, key]), itemsOf, keyOfAgent)
  usePeriodicRefresh(list.refresh, REFRESH_MS)
  const off = useWhileOn(list.error, orgId)
  if (off) return off
  return <AgentsView client={client} asked={asked} onAsked={(next) => navigateShell(askedPath(slug, next), { replace: true })} list={list} />
}

/** Another organisation starts anew: nothing of the one before shows. An address of before, which searched the findings themselves, still shows them. */
export default function AgentsPage({ client = platform }: { client?: FindingsClient }) {
  const { orgId } = useCurrentOrg()
  const query = useShellSearch()
  return isOfList(query) ? <FindingsPage key={orgId} client={client} /> : <OpenAgents key={orgId} client={client} />
}
