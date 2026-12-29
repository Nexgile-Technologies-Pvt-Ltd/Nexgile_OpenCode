/**
 * A project's security findings, `/o/:orgSlug/specs/:projectKey/security` (IMP-10): the weaknesses the Specs agent came
 * across, for the people on each finding's list. The navigation shows the entry to a security contact and to a person
 * on a list (`project.securityFindings`).
 *
 * - Newest first, 50 a page, with a filter by status that lives in the address.
 * - Anyone else who opens the address reads the same sentence whether the project has findings or not.
 *
 * The page never reads the list by itself again: every read is a row in the organisation's audit log.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert, Users } from 'lucide-react'
import { SECURITY_FINDING_STATES, type SecurityFindingState, type SecurityFindingSummary, type SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import type { PagedListSnapshot } from '../../settings/components/paged-list'
import { usePagedList } from '../../settings/components/use-paged-list'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { projectSettingsPath, securityFindingPath, workItemPath } from '../paths'
import { findingProblem, KIND_KEYS, STATE_KEYS, stateFilterOf, stateFilterSearch } from './model'
import { SeverityBadge, StateBadge } from './parts'

export interface FindingsViewProps {
  orgSlug: string
  projectKey: string
  list: PagedListSnapshot<SecurityFindingSummary>
  /** Whether new findings go to the person (they are a security contact). */
  contact: boolean
  state: SecurityFindingState | null
  now: number
  onState(state: SecurityFindingState | null): void
  onMore(): void
  onRetry(): void
}

export function FindingsView({ orgSlug, projectKey, list, contact, state, now, onState, onMore, onRetry }: FindingsViewProps) {
  const { t, i18n } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const problem = list.error ? findingProblem(list.error) : null
  const nothing = list.status === 'ready' && list.items.length === 0
  const cell = 'px-3 py-2.5 align-top max-md:block max-md:px-0 max-md:py-0.5'
  const head = 'px-3 py-2 text-left font-medium text-foreground/70'
  const contacts = projectSettingsPath(orgSlug, projectKey, 'security-contacts')
  return (
    <section aria-labelledby={`${id}-h`} className={`flex min-w-0 flex-col ${newScreens ? 'gap-2.5' : 'gap-4'}`} data-security-findings="">
      {newScreens && <h2 id={`${id}-h`} className="sr-only">{t('specs.security.title')}</h2>}
      <header className={newScreens ? 'flex min-w-0 empty:hidden' : 'specs-intro flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between'}>
        {!newScreens && (
          <div className="flex min-w-0 flex-col gap-1">
            <h2 id={`${id}-h`} className="text-xl font-semibold tracking-tight">{t('specs.security.title')}</h2>
            <p className="max-w-3xl text-label-sm text-muted-foreground">
              {t('specs.security.intro')} <ShellLink href={contacts} className="underline underline-offset-2" data-security-contacts-link="">{t('specs.security.seeContacts')}</ShellLink>
            </p>
          </div>
        )}
        {(contact || list.items.length > 0 || state !== null) && (
          <div className={`flex shrink-0 ${newScreens ? 'items-center gap-2' : 'flex-col gap-1'}`}>
            <label htmlFor={`${id}-state`} className="text-label-sm font-medium">{t('specs.security.field.state')}</label>
            <select id={`${id}-state`} value={state ?? ''} onChange={event => onState((event.target.value || null) as SecurityFindingState | null)} className="h-9 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-findings-filter="">
              <option value="">{t('specs.security.filter.all')}</option>
              {SECURITY_FINDING_STATES.map(s => <option key={s} value={s}>{t(STATE_KEYS[s])}</option>)}
            </select>
          </div>
        )}
      </header>
      {list.status === 'loading' && <SkeletonRows rows={3} label={t('specs.security.loading')} />}
      {list.status === 'error' && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {nothing && (
        <ProjectEmpty icon={ShieldAlert} data-findings-empty={state ? 'filter' : contact ? 'contact' : 'none'}>
          <p className="text-label-sm text-muted-foreground">{t(state ? 'specs.security.emptyFilter' : contact ? 'specs.security.emptyContact' : 'specs.security.emptyNone')}</p>
        </ProjectEmpty>
      )}
      {list.items.length > 0 && (
        <table className="spec-list-table w-full border-collapse text-left text-label-sm max-md:block" data-findings-list="">
          <caption className="sr-only">{t('specs.security.title')}</caption>
          <thead className="max-md:sr-only">
            <tr className="border-b border-border">
              <th scope="col" className={head}>{t('specs.security.field.finding')}</th>
              <th scope="col" className={head}>{t('specs.security.field.severity')}</th>
              <th scope="col" className={head}>{t('specs.security.field.state')}</th>
              <th scope="col" className={head}>{t('specs.security.field.workItem')}</th>
              <th scope="col" className={head}>{t('specs.security.field.reported')}</th>
            </tr>
          </thead>
          <tbody className="max-md:flex max-md:flex-col max-md:gap-3">
            {list.items.map(finding => (
              <tr key={finding.id} className="border-b border-border max-md:block max-md:rounded-lg max-md:border max-md:p-3" data-finding-row={finding.id}>
                <td className={cell}>
                  <ShellLink href={securityFindingPath(orgSlug, projectKey, finding.id)} className="font-medium wrap-anywhere underline-offset-2 hover:underline" data-finding-link="">
                    <span {...nameProps(finding.title, 200)} />
                  </ShellLink>
                  <p className="text-foreground/70">{t(KIND_KEYS[finding.kind])}{finding.reports > 1 && <> · {t('specs.security.reports', { count: finding.reports })}</>}</p>
                </td>
                <td className={cell}><SeverityBadge severity={finding.severity} /></td>
                <td className={cell}><StateBadge state={finding.state} /></td>
                <td className={cell}>{finding.workItem && <ShellLink href={workItemPath(orgSlug, projectKey, finding.workItem.key)} className="font-mono underline-offset-2 hover:underline">{finding.workItem.key}</ShellLink>}</td>
                <td className={`${cell} whitespace-nowrap`}><time dateTime={finding.createdAt} title={finding.createdAt}>{relativeTime(finding.createdAt, now, i18n.language) ?? ''}</time></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.status === 'ready' && problem && <SpecsProblemNotice problem={problem} />}
      {list.hasMore && <div><SecondaryButton onClick={onMore} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-findings-more="">{list.loadingMore ? t('specs.security.loading') : t('specs.security.more')}</SecondaryButton></div>}
    </section>
  )
}

function Findings({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [state, setState] = useState<SecurityFindingState | null>(() => stateFilterOf(typeof window === 'undefined' ? '' : window.location.search))
  const [contact, setContact] = useState(false)
  const [list, pages] = usePagedList<SecurityFindingSummary>(`security-findings:${org.orgId}:${project.id}:${state ?? ''}`, async cursor => {
    const page = await client.call('specs.findings.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 50, ...(state ? { state } : {}), ...(cursor ? { cursor } : {}) } })
    setContact(page.contact)
    return page
  })

  useEffect(() => {
    const url = `${window.location.pathname}${stateFilterSearch(state)}${window.location.hash}`
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', url)
  }, [state])

  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="security"
      own={{ fact: t('specs.security.fact'), entries: [{ id: 'contacts', label: t('specs.security.seeContacts'), icon: Users, href: projectSettingsPath(org.slug, project.key, 'security-contacts'), data: { 'data-security-contacts-link': '' } }] }}
    >
      <FindingsView orgSlug={org.slug} projectKey={project.key} list={list} contact={contact} state={state} now={serverNow()} onState={setState} onMore={() => void pages.loadMore()} onRetry={() => void pages.load()} />
    </ProjectFrame>
  )
}

export default function SecurityFindingsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Findings key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
