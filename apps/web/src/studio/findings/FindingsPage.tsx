/**
 * The findings themselves, `/o/:orgSlug/studio/findings/all` (EVA-7, docs/agents/improve.md): the mistakes that agents make again and again, the worst first, of all
 * projects that the person sees or of one agent, with the look at it beside them. What is searched stands in the address (`address.ts`). The page of one of them has its
 * history and the change that was tried.
 */
import { useCallback, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Search } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, STUDIO_FINDING_KINDS, STUDIO_FINDING_STATES, STUDIO_SEVERITIES, type StudioAgentFinding, type StudioFindingList, type StudioFindingState } from '@nexgile/platform-client'
import { browserTimeZone, formatDateTime, formatDay, formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { useTypedSearch } from '../../shell/use-typed-search'
import { MoreButton, Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { severityWord, SeverityMark } from '../judges/Severity'
import { STUDIO_PAGE } from '../layout'
import { studioFindingPath, studioFindingsPath } from '../paths'
import { FIELD, LABEL } from '../release/parts'
import { useKeptFresh } from '../tests/use-kept'
import { useWhileOn } from '../while-on'
import { nameOr } from '../release/words'
import { serverNow } from '../../server-clock'
import { askedOf, askedPath, isAsked, LIST_ONLY, queryOf, type Asked } from './address'
import { OfAgent, useAgentLine } from './OfAgent'
import { FindingStateMark } from './parts'
import { agentName, isNamedKind, KINDS, localDay, shareWords, STATES } from './words'

const REFRESH_MS = 60_000
/** Findings that show at first, and with each "more". */
const SHOWN = 50
/** The service gives so many at once. */
const MOST = 100

function Row({ finding, orgSlug }: { finding: StudioAgentFinding; orgSlug: string }) {
  const { t } = useTranslation()
  const { id, project, name, severity, state, lastAt, kind, givenTo, until } = finding
  const isLate = until !== null && until < localDay(serverNow()) && state !== 'repaired' && state !== 'dismissed'
  return (
    <li className="relative flex min-w-0 flex-col gap-1.5 px-4 py-3 focus-within:bg-fill-hover hover:bg-fill-hover sm:px-5" data-finding={id}>
      <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1.5">
        <ShellLink href={studioFindingPath(orgSlug, project.id, id)} dir="auto" className="min-w-0 flex-1 basis-64 font-semibold outline-none wrap-anywhere after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset">{written(name)}</ShellLink>
        <span className="flex flex-wrap items-center gap-2"><SeverityMark severity={severity} /><FindingStateMark state={state} /></span>
      </div>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">
        {[agentName(finding) ?? t('studio.findings.noAgent'), written(project.title), ...(isNamedKind(kind) ? [t(KINDS[kind])] : []), shareWords(t, finding), t('studio.findings.lastOn', { time: formatDateTime(lastAt) })].join(' · ')}
      </p>
      {(givenTo || until) && (
        <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-finding-given={givenTo?.id ?? ''}>
          {givenTo ? t(until ? 'studio.findings.give.isUntil' : 'studio.findings.give.is', { name: nameOr(t, givenTo), day: until && formatDay(until) }) : t('studio.findings.give.untilDay', { day: formatDay(until!) })}
          {isLate && <span className="font-medium text-destructive" data-late=""> {t('studio.findings.give.late')}</span>}
        </p>
      )}
    </li>
  )
}

const ONLY: Readonly<Record<(typeof LIST_ONLY)[number], string>> = { mine: 'studio.findings.only.mine', proposals: 'studio.findings.only.proposals', late: 'studio.findings.only.late' }

interface FindingsViewProps {
  orgSlug: string
  /** How the agent is called whose findings are asked for. */
  agentName: string | null
  /** What stands beside the findings of one agent. */
  beside: ReactNode
  asked: Asked
  onAsked(next: Asked): void
  list: StudioFindingList | null
  /** `list` is about another question than the chosen one, which is being read. */
  isOther: boolean
  error: unknown
  reading: boolean
  onRetry(): void
  onMore(): void
}

export function FindingsView({ orgSlug, agentName: nameOfOne, beside, asked, onAsked, list, isOther, error, reading, onRetry, onMore }: FindingsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.findings.title')
  const [words, setWords] = useTypedSearch(asked.search, (search) => onAsked({ ...asked, search }))
  const known = list?.states
  const count = (states: readonly StudioFindingState[]) => (known ? ` (${formatNumber(states.reduce((sum, state) => sum + known[state], 0))})` : '')
  const choice = (name: string, label: string, value: string | null, options: ReadonlyArray<readonly [string, string]>, onChange: (value: string | null) => void) => (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={`${id}-${name}`} className={LABEL}>{label}</label>
      <select id={`${id}-${name}`} value={value ?? ''} onChange={({ target }) => onChange(target.value || null)} className={`${FIELD} h-9 max-w-full`} data-findings-filter={name}>
        {options.map(([one, says]) => <option key={one} value={one}>{says}</option>)}
      </select>
    </div>
  )
  const isNever = list !== null && !isAsked(asked) && Object.values(list.states).every((one) => one === 0)
  return (
    <div className={STUDIO_PAGE} data-findings={list?.total} data-ready={list && !reading && !isOther ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioFindingsPath(orgSlug)} className={PROJECT_BACK} data-to-agents=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.findings.title')}</ShellLink>
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} dir="auto" className={`${PAGE_TITLE} wrap-anywhere`}>{nameOfOne === null ? t('studio.findings.allTitle') : t('studio.findings.ofAgent.title', { agent: nameOfOne })}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.findings.intro')}</p>
        </div>
      </header>
      {error !== null && <Problem error={error} reading={reading} onRetry={onRetry} />}
      {!list && error === null && <LoadingRows label={t('studio.findings.reading')} />}
      <div className={beside ? 'grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]' : 'contents'}>
      <div className={beside ? 'flex min-w-0 flex-col gap-4' : 'contents'}>
      {isNever && <p className="max-w-3xl rounded-xl border border-border bg-raised px-4 py-6 text-secondary" data-findings-never="">{t('studio.findings.never')}</p>}
      {list && !isNever && (
        <>
          <search className="flex min-w-0 flex-wrap items-end gap-3">
            <div className="flex w-full min-w-0 flex-col gap-1 sm:w-72">
              <label htmlFor={`${id}-search`} className={LABEL}>{t('studio.findings.search')}</label>
              <span className="relative flex min-w-0"><Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" /><input id={`${id}-search`} type="search" value={words} maxLength={200} onChange={({ target }) => setWords(target.value)} className={`${FIELD} h-9 w-full ps-8`} data-findings-search="" /></span>
            </div>
            {choice('state', t('studio.findings.filter.state'), asked.state, [['', `${t('studio.findings.filter.open')}${count(['new', 'back', 'seen', 'working'])}`], ...STUDIO_FINDING_STATES.map((state) => [state, `${t(STATES[state])}${count([state])}`] as const), ['all', `${t('studio.findings.filter.all')}${count(STUDIO_FINDING_STATES)}`]], (state) => onAsked({ ...asked, state: state as Asked['state'] }))}
            {choice('severity', t('studio.findings.filter.severity'), asked.severity, [['', t('studio.findings.filter.any')], ...STUDIO_SEVERITIES.map((one) => [one, severityWord(t, one)] as const)], (severity) => onAsked({ ...asked, severity: severity as Asked['severity'] }))}
            {choice('kind', t('studio.findings.filter.kind'), asked.kind, [['', t('studio.findings.filter.any')], ...STUDIO_FINDING_KINDS.map((one) => [one, t(KINDS[one])] as const)], (kind) => onAsked({ ...asked, kind: kind as Asked['kind'] }))}
            {choice('only', t('studio.findings.only.label'), asked.only, [['', t('studio.findings.only.any')], ...LIST_ONLY.map((one) => [one, t(ONLY[one])] as const)], (only) => onAsked({ ...asked, only: only as Asked['only'] }))}
          </search>
          <div aria-busy={isOther || undefined} className={`flex min-w-0 flex-col gap-3 ${isOther ? 'opacity-60' : ''}`}>
            <p role="status" className="text-label-sm text-secondary" data-findings-found={list.total}>{t('studio.findings.found', { count: list.total, number: formatNumber(list.total) })}{(asked.project || asked.unit || asked.owner) && <> · <ShellLink href={askedPath(orgSlug, { ...asked, project: null, agent: null, unit: null, owner: null })} className="font-medium text-accent hover:text-foreground" data-all-projects="">{t('studio.findings.allProjects')}</ShellLink></>}</p>
            {list.findings.length > 0 && <ul role="list" className="flex min-w-0 flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-raised shadow-lift-1">{list.findings.map((finding) => <Row key={finding.id} finding={finding} orgSlug={orgSlug} />)}</ul>}
            {list.isMore && <MoreButton reading={reading} onMore={onMore} className="self-center" data-findings-more="">{t('studio.findings.more')}</MoreButton>}
          </div>
        </>
      )}
      </div>
      {beside}
      </div>
    </div>
  )
}

function OpenFindings({ client }: { client: StudioClient }) {
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const query = useShellSearch()
  const asked = useMemo(() => askedOf(query), [query])
  const { project, agent } = asked
  const facts = useAgentLine(client, orgId, project, agent)
  const line = facts.value
  const key = askedPath(slug, asked)
  const [most, setMost] = useState({ of: key, count: SHOWN })
  const count = most.of === key ? most.count : SHOWN
  const { value, error, reading, again } = useKeptFresh(useCallback(async (signal: AbortSignal) => {
    const params = { orgId }
    const [, search = ''] = key.split('?')
    const wanted = queryOf(askedOf(search))
    let list: StudioFindingList | null = null
    // a page of the service has fewer than what somebody has opened with "more"
    while (list === null || (list.isMore && list.findings.length < count)) {
      const had: StudioAgentFinding[] = list?.findings ?? []
      const next: StudioFindingList = await client.call('studio.findings.list', { params, query: { ...wanted, timeZone: browserTimeZone() ?? 'UTC', limit: Math.min(MOST, count - had.length), ...(had.length > 0 && { after: had.at(-1)!.id }) } }, { signal })
      const known = new Set(had.map((one) => one.id))
      const fresh = next.findings.filter((one) => !known.has(one.id))
      list = { ...next, findings: [...had, ...fresh], isMore: next.isMore && fresh.length > 0 }
    }
    return { key, list }
  }, [client, orgId, key, count]))
  usePeriodicRefresh(() => { if (!reading) again() }, REFRESH_MS)
  const off = useWhileOn(error, orgId)
  if (off) return off
  return (
    <FindingsView
      agentName={agent && written(line?.title ?? value?.list.findings.find((one) => one.agent === agent)?.agentTitle ?? agent)}
      beside={project !== null && agent !== null && <OfAgent key={`${project} ${agent}`} client={client} orgId={orgId} orgSlug={slug} project={project} agent={agent} facts={facts} mayEdit={memberAllows(org, 'studio.package.edit') && line?.isThere !== false} />}
      orgSlug={slug} asked={asked} onAsked={(next) => navigateShell(askedPath(slug, next), { replace: true })} list={value?.list ?? null} isOther={value !== null && value.key !== key}
      error={error} reading={reading} onRetry={again} onMore={() => setMost({ of: key, count: count + SHOWN })}
    />
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function FindingsPage({ client = platform }: { client?: StudioClient }) {
  return <OpenFindings key={useCurrentOrg().orgId} client={client} />
}
