/**
 * The findings of all projects for whoever checks the record, `/o/:orgSlug/studio/findings/audit` (EVA-8): what kind it was, how bad, how far somebody is with it, and
 * who said so. No sentence of a finding stands here, and nothing that somebody wrote: an auditor reads that work was done without reading the work.
 */
import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Download } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import {
  memberAllows, STUDIO_ALL_FINDINGS_LIMITS as L, STUDIO_FINDING_STATES, STUDIO_SEVERITIES, type StudioAuditedFinding, type StudioFindingsAudit, type StudioFindingState, type StudioSeverity,
} from '@nexgile/platform-client'
import { browserTimeZone, formatDateTime, formatDay, formatNumber } from '../../../format'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { saveBlobAs } from '../../../settings/audit-export'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { fileNameOf } from '../../../specs/file-name'
import { spreadsheetQuery } from '../../../specs/spreadsheet'
import { FilterMenu } from '../../agents/register/FilterMenu'
import { MoreButton, Problem } from '../../changes/parts'
import { severityWord, SeverityMark } from '../../judges/Severity'
import { STUDIO_PAGE } from '../../layout'
import { isId, studioFindingsAuditPath, studioFindingsPath } from '../../paths'
import { Refused, useStep } from '../../release/parts'
import { nameOr } from '../../release/words'
import { useKeptFresh } from '../../tests/use-kept'
import { useWhileOn } from '../../while-on'
import { FindingStateMark } from '../parts'
import { KINDS, shareWords, STATES } from '../words'
import type { FindingsClient } from './use-report'
import { useKeptMost } from '../../kept-place'

const SHOWN = 50
const MOST = 100

export interface AuditAsked {
  project: string | null
  state: StudioFindingState | null
  severity: StudioSeverity | null
}
const oneOf = <T extends string>(words: readonly T[], word: string | null): T | null => words.find((one) => one === word) ?? null
export function auditAskedOf(query: string): AuditAsked {
  const params = new URLSearchParams(query)
  const project = params.get('project')
  return { project: project !== null && isId(project) ? project.toLowerCase() : null, state: oneOf(STUDIO_FINDING_STATES, params.get('state')), severity: oneOf(STUDIO_SEVERITIES, params.get('severity')) }
}
const queryOf = ({ project, state, severity }: AuditAsked) => ({ ...(project && { projectId: project }), ...(state && { state }), ...(severity && { severity }) })

function Row({ finding }: { finding: StudioAuditedFinding }) {
  const { t } = useTranslation()
  const { id, project, agent, runtime, area, kind, severity, state, openedAt, repairedAt, repairedIn, by, givenTo, until } = finding
  const cell = 'px-3 py-2.5 align-top wrap-anywhere'
  return (
    <tr className="border-b border-border last:border-0" data-audited={id}>
      <th scope="row" dir="auto" className={`${cell} min-w-48 text-start font-normal`}><span className="block font-medium">{agent === null ? t('studio.findings.noAgent') : written(agent)}</span><span className="block text-secondary">{written(project.title)}</span><span className="block text-secondary">{t('studio.findings.watch.where', { area, runtime: written(runtime.name) })}</span></th>
      <td className={`${cell} whitespace-nowrap`}><SeverityMark severity={severity} /></td>
      <td className={`${cell} min-w-28`}>{t(KINDS[kind])}</td>
      <td className={`${cell} min-w-32`}><FindingStateMark state={state} /></td>
      <td className={`${cell} min-w-32 tabular-nums`}>{shareWords(t, finding)}</td>
      <td className={`${cell} min-w-28 tabular-nums`}>{formatDateTime(openedAt)}</td>
      <td dir="auto" className={`${cell} min-w-32`}>{givenTo === null && until === null ? '–' : <>{givenTo && <span className="block">{nameOr(t, givenTo)}</span>}{until && <span className="block text-secondary">{t('studio.findings.give.untilDay', { day: formatDay(until) })}</span>}</>}</td>
      <td dir="auto" className={`${cell} min-w-32`}>{state !== 'repaired' && state !== 'dismissed' ? '–' : <><span className="block">{nameOr(t, by)}</span>{repairedAt && <span className="block text-secondary tabular-nums">{formatDateTime(repairedAt)}</span>}{repairedIn !== null && <span className="block text-secondary">{t('studio.improve.compared.before', { version: formatNumber(repairedIn) })}</span>}</>}</td>
    </tr>
  )
}

const COLUMNS = [
  'studio.findings.all.column.agent', 'studio.findings.filter.severity', 'studio.findings.filter.kind', 'studio.findings.filter.state', 'studio.findings.audit.column.often', 'studio.findings.audit.column.found', 'studio.findings.give.who',
  'studio.findings.audit.column.done',
] as const

function OpenAudit({ client }: { client: FindingsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const id = useId()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.findings.audit.title')
  const may = memberAllows(org, 'audit.read')
  const query = useShellSearch()
  const asked = useMemo(() => auditAskedOf(query), [query])
  const key = JSON.stringify(queryOf(asked))
  const [count, setCount] = useKeptMost('findings-audit', SHOWN, key, true)
  const { value, error, reading, again } = useKeptFresh(useMemo(() => (may ? async (signal: AbortSignal) => {
    let list: StudioFindingsAudit | null = null
    while (list === null || (list.isMore && list.findings.length < count)) {
      const had: StudioAuditedFinding[] = list?.findings ?? []
      const next: StudioFindingsAudit = await client.call('studio.findings.audit', { params: { orgId }, query: { ...(JSON.parse(key) as ReturnType<typeof queryOf>), limit: Math.min(MOST, count - had.length), ...(had.length > 0 && { after: had.at(-1)!.id }) } }, { signal })
      const known = new Set(had.map((one) => one.id))
      const fresh = next.findings.filter((one) => !known.has(one.id))
      list = { ...next, findings: [...had, ...fresh], isMore: next.isMore && fresh.length > 0 }
    }
    return { key, list }
  } : null), [may, client, orgId, key, count]))
  const csv = useStep()
  const save = () => void csv.run('csv', async () => {
    const res = await client.download('studio.findings.auditFile', { params: { orgId }, query: { ...queryOf(asked), timeZone: browserTimeZone() ?? 'UTC', ...spreadsheetQuery() } })
    saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), 'findings-audit.csv'))
  })
  const off = useWhileOn(error, orgId)
  if (off) return off
  const isOther = value !== null && value.key !== key
  const list = value?.list
  const onAsked = (next: Partial<AuditAsked>) => navigateShell(studioFindingsAuditPath(slug, { ...asked, ...next }), { replace: true })
  return (
    <div className={STUDIO_PAGE} data-findings-audit={list?.total} data-ready={!may || (list && !reading && !isOther) ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioFindingsPath(slug)} className={PROJECT_BACK} data-to-findings=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.findings.title')}</ShellLink>
        <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.findings.audit.title')}</h1>
            <p className={PAGE_DESCRIPTION}>{t('studio.findings.audit.intro')}</p>
          </div>
          {list && <SecondaryButton onClick={save} disabled={csv.busy !== null} aria-busy={csv.busy !== null} className={HEADER_ACTION} data-audit-file=""><Download aria-hidden="true" className="size-4 shrink-0" />{t(csv.busy ? 'studio.registry.csv.busy' : 'studio.findings.report.save')}</SecondaryButton>}
        </div>
      </header>
      {!may && <Notice tone="info"><p data-audit-not="">{t('studio.findings.audit.notYou')}</p></Notice>}
      <Refused error={csv.error} />
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {may && !list && error === null && <LoadingRows label={t('studio.findings.reading')} />}
      {list && (
        <>
          <search className="flex min-w-0 flex-wrap items-center gap-2">
            {(list.projects.length > 1 || asked.project) && <FilterMenu name="project" most={L.choices} label={t('studio.findings.all.filter.project')} now={asked.project ?? undefined} onChoose={(project) => onAsked({ project: project ?? null })} options={list.projects.map((project) => ({ key: project.id, label: written(project.title) }))} />}
            <FilterMenu name="state" label={t('studio.findings.filter.state')} now={asked.state ?? undefined} onChoose={(state) => onAsked({ state: (state ?? null) as AuditAsked['state'] })} options={STUDIO_FINDING_STATES.map((state) => ({ key: state, label: t(STATES[state]) }))} />
            <FilterMenu name="severity" label={t('studio.findings.filter.severity')} now={asked.severity ?? undefined} onChoose={(severity) => onAsked({ severity: (severity ?? null) as AuditAsked['severity'] })} options={STUDIO_SEVERITIES.map((severity) => ({ key: severity, label: severityWord(t, severity) }))} />
          </search>
          <div aria-busy={isOther || undefined} className={`flex min-w-0 flex-col gap-3 ${isOther ? 'opacity-60' : ''}`}>
            <p id={`${id}-found`} role="status" className="text-label-sm text-secondary" data-audit-found={list.total}>{t('studio.findings.found', { count: list.total, number: formatNumber(list.total) })}</p>
            {list.total === 0 && <p className={PAGE_DESCRIPTION} data-audit-none="">{t(asked.project || asked.state || asked.severity ? 'studio.findings.audit.noneFits' : 'studio.findings.audit.none')}</p>}
            {list.findings.length > 0 && (
              <div role="region" aria-label={t('studio.findings.audit.title')} tabIndex={0} className="min-w-0 overflow-x-auto rounded-xl border border-border bg-raised shadow-lift-1 outline-none focus-visible:ring-2 focus-visible:ring-accent">
                <table aria-describedby={`${id}-found`} className="w-full border-collapse text-label-sm">
                  <thead><tr className="border-b border-border bg-sunken text-secondary">{COLUMNS.map((words) => <th key={words} scope="col" className="px-3 py-2 text-start font-medium">{t(words)}</th>)}</tr></thead>
                  <tbody>{list.findings.map((finding) => <Row key={finding.id} finding={finding} />)}</tbody>
                </table>
              </div>
            )}
            {list.isMore && <MoreButton reading={reading} onMore={() => setCount(count + SHOWN)} className="self-center" data-audit-more="">{t('studio.findings.more')}</MoreButton>}
          </div>
        </>
      )}
    </div>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function AuditPage({ client = platform }: { client?: FindingsClient }) {
  return <OpenAudit key={useCurrentOrg().orgId} client={client} />
}
