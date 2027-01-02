/**
 * One security finding, `/o/:orgSlug/specs/:projectKey/security/:findingId` (IMP-10), for the people on its list; for
 * anyone else the address is WEB-01's not-found page, as one that never existed.
 *
 * - What somebody could do with the weakness (Markdown), its places in the code, how often the agent reported it and for
 *   whom, how bad it is and where it stands. Commenters and above on the list change the last two; each change sends the
 *   version the page read, and one that came too late shows the finding as it is now. A Viewer reads who changes them,
 *   or that nobody on the list may.
 * - Its people: anyone on the list with the Commenter role or above adds a person of the project or takes one off. The
 *   last one stays; taking oneself off asks first, because it closes the page.
 * - **Make work item** (Editors and above) with words the whole project may read (`MakeWorkItemDialog`).
 *
 * The page tells the agent drawer nothing about the finding, does not join the home's "Continue where you left off", and
 * reads the finding only when it opens or after a change: every read is a row in the organisation's audit log.
 */
import { unlessGone } from '../specs-errors'
import { serverNow } from '../../server-clock'
import { SPECS_LIST, SPECS_SECTION, SPECS_SIDE as SIDE } from '../components/specs-styles'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  SECURITY_FINDING_LIMITS,
  SECURITY_FINDING_SEVERITIES,
  SECURITY_FINDING_STATES,
  type SecurityFinding,
  type SecurityFindingPerson,
  type SecurityFindingSeverity,
  type SecurityFindingState,
  type SpecProjectDetail,
} from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { wayFromHere } from '../../shell/router'
import { useSession } from '../../shell/session'
import { CommentMarkdown } from '../comments/markdown'
import { useOnlyReadWords } from '../components/only-read'
import { PersonPicker, type PeopleLoad } from '../components/PersonPicker'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { sendUnlessSo } from '../hooks/already-so'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { loadOrgPeople, personLabel } from '../org-people'
import { WithProject } from '../pages/WithProject'
import { securityFindingsPath, workItemPath } from '../paths'
import { MakeWorkItemDialog } from './MakeWorkItemDialog'
import { findingProblem, KIND_KEYS, placeLine, SEVERITY_KEYS, STATE_KEYS, type FindingProblem } from './model'
import { SeverityBadge, StateBadge } from './parts'

const SELECT = 'h-9 w-full rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'

export interface FindingViewProps {
  /** A personal space: nobody else is there who could see it. */
  alone?: boolean
  orgSlug: string
  projectKey: string
  finding: SecurityFinding
  me: string
  people: PeopleLoad
  now: number
  busy: boolean
  problem: FindingProblem | null
  /** The last change in words, read out. */
  said: string
  onChange(change: { state?: SecurityFindingState; severity?: SecurityFindingSeverity }): void
  onAdd(person: { userId: string; name: string }): Promise<boolean>
  onRemove(person: SecurityFindingPerson): void
  onMakeWorkItem(): void
}

export function FindingView({ alone = false, orgSlug, projectKey, finding, me, people, now, busy, problem, said, onChange, onAdd, onRemove, onMakeWorkItem }: FindingViewProps) {
  const { t, i18n } = useTranslation()
  const onlyRead = useOnlyReadWords()
  const id = useId()
  const unnamed = t('specs.members.unnamed')
  const exclude = useMemo(() => new Set(finding.people.map(p => p.userId)), [finding.people])
  const ago = (at: string) => relativeTime(at, now, i18n.language) ?? ''
  const item = finding.workItem
  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]" data-security-finding={finding.id} data-finding-version={finding.version}>
      <div className="flex min-w-0 flex-col gap-4">
        {problem && <SpecsProblemNotice problem={problem} />}
        <section aria-labelledby={`${id}-what`} className={SPECS_SECTION}>
          <h2 id={`${id}-what`} className="text-label-lg font-semibold">{t('specs.security.page.what')}</h2>
          <div className="min-w-0 wrap-anywhere text-label" data-finding-description=""><CommentMarkdown body={finding.description} mentionLabel={name => name} /></div>
        </section>
        <section aria-labelledby={`${id}-where`} className={SPECS_SECTION}>
          <h2 id={`${id}-where`} className="text-label-lg font-semibold">{t('specs.security.page.where')}</h2>
          <ul className="flex min-w-0 flex-col gap-1.5" data-finding-places="">
            {finding.evidence.map((place, index) => (
              <li key={index} className="min-w-0 rounded-md border border-border bg-sunken px-3 py-2 text-label-sm wrap-anywhere">
                <code className="font-mono">{placeLine(place)}</code>
                {place.place && <> · <span className="font-mono">{place.place}</span></>}
                {place.repository && <p className="text-foreground/70">{place.repository}</p>}
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <section aria-label={t('specs.security.page.details')} className={SIDE}>
          <div className="flex flex-col gap-1.5">
            {finding.mayChange ? (
              <>
                <label htmlFor={`${id}-state`} className="text-label-sm font-medium">{t('specs.security.field.state')}</label>
                <select id={`${id}-state`} className={SELECT} value={finding.state} disabled={busy} onChange={event => onChange({ state: event.target.value as SecurityFindingState })} data-finding-field="state">
                  {SECURITY_FINDING_STATES.map(s => <option key={s} value={s}>{t(STATE_KEYS[s])}</option>)}
                </select>
              </>
            ) : (
              <>
                <span className="text-label-sm font-medium">{t('specs.security.field.state')}</span>
                <StateBadge state={finding.state} />
              </>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            {finding.mayChange ? (
              <>
                <label htmlFor={`${id}-severity`} className="text-label-sm font-medium">{t('specs.security.field.severity')}</label>
                <select id={`${id}-severity`} className={SELECT} value={finding.severity} disabled={busy} onChange={event => onChange({ severity: event.target.value as SecurityFindingSeverity })} data-finding-field="severity">
                  {SECURITY_FINDING_SEVERITIES.map(s => <option key={s} value={s}>{t(SEVERITY_KEYS[s])}</option>)}
                </select>
              </>
            ) : (
              <>
                <span className="text-label-sm font-medium">{t('specs.security.field.severity')}</span>
                <SeverityBadge severity={finding.severity} />
              </>
            )}
          </div>
          {!finding.mayChange && <p className="text-label-sm text-foreground/70" data-finding-reads={finding.someoneMayChange ? 'others' : 'nobody'}>{onlyRead ?? t(finding.someoneMayChange ? 'specs.security.page.readsOnly' : 'specs.security.page.nobodyMayChange')}</p>}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-label-sm">
            <dt className="text-foreground/70">{t('specs.security.field.kind')}</dt>
            <dd>{t(KIND_KEYS[finding.kind])}</dd>
            <dt className="text-foreground/70">{t('specs.security.field.reported')}</dt>
            <dd><time dateTime={finding.createdAt} title={formatDateTime(finding.createdAt)}>{ago(finding.createdAt)}</time></dd>
            {finding.reports > 1 && (
              <>
                <dt className="text-foreground/70">{t('specs.security.field.reports')}</dt>
                <dd data-finding-reports={finding.reports}>{t('specs.security.page.reportsLast', { count: finding.reports, when: ago(finding.lastReportedAt) })}</dd>
              </>
            )}
            {finding.reportedFor && (
              <>
                <dt className="text-foreground/70">{t('specs.security.field.reportedFor')}</dt>
                <dd className="min-w-0 wrap-anywhere" {...nameProps(finding.reportedFor.displayName ?? unnamed)} />
              </>
            )}
          </dl>
        </section>
        <section aria-labelledby={`${id}-item`} className={SIDE} data-finding-work-item={item?.key ?? ''}>
          <h2 id={`${id}-item`} className="text-label font-semibold">{t('specs.security.field.workItem')}</h2>
          {item ? (
            <ShellLink href={workItemPath(orgSlug, projectKey, item.key)} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-label-sm underline-offset-2 hover:underline">
              <span className="font-mono">{item.key}</span>
              <span className="min-w-0 wrap-anywhere" {...nameProps(item.title, 200)} />
            </ShellLink>
          ) : (
            <>
              <p className="text-label-sm text-foreground/70">{t('specs.security.workItem.none')}</p>
              {finding.mayMakeWorkItem && <div><PrimaryButton onClick={onMakeWorkItem} disabled={busy} data-finding-make-item-open="">{t('specs.security.workItem.make')}</PrimaryButton></div>}
            </>
          )}
        </section>
        {!alone && <section aria-labelledby={`${id}-people`} className={SIDE}>
          <h2 id={`${id}-people`} className="text-label font-semibold">{t('specs.security.people.title')}</h2>
          <p className="text-label-sm text-foreground/70">{t('specs.security.people.description')}</p>
          <ul className={SPECS_LIST} data-finding-people="">
            {finding.people.map(person => {
              const name = person.displayName ?? unnamed
              return (
                <li key={person.userId} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2 text-label-sm" data-finding-person={person.userId}>
                  <span className="flex min-w-0 flex-col">
                    <span className="min-w-0 font-medium wrap-anywhere" {...nameProps(name, 80)} />
                    {person.via === 'contact' && <span className="text-foreground/70">{t('specs.security.people.contact')}</span>}
                  </span>
                  {finding.mayChange && finding.people.length > 1 && (
                    <SecondaryButton onClick={() => onRemove(person)} disabled={busy} aria-label={t('specs.security.people.removeOf', { name })} data-finding-remove={person.userId}>{t('common.remove')}</SecondaryButton>
                  )}
                </li>
              )
            })}
          </ul>
          {finding.mayChange && finding.people.length < SECURITY_FINDING_LIMITS.people && (
            <PersonPicker people={people} exclude={exclude} busy={busy} label={t('specs.security.people.add')} addLabel={t('specs.security.people.addButton')} onAdd={person => onAdd({ userId: person.userId, name: personLabel(person, unnamed) })} />
          )}
          {finding.people.some(p => p.userId === me) && finding.people.length === 1 && finding.mayChange && <p className="text-label-sm text-foreground/70" data-finding-only-you="">{t('specs.security.people.onlyYou')}</p>}
        </section>}
      </div>
      <p className="sr-only" role="status" data-finding-said="">{said}</p>
    </div>
  )
}

type Loaded = { status: 'loading' } | { status: 'ready'; finding: SecurityFinding } | { status: 'gone' } | { status: 'error'; error: unknown }

function Finding({ org, project, findingId, client, onAccessChanged }: { org: CurrentOrg; project: SpecProjectDetail; findingId: string; client: SpecsClient; onAccessChanged(): void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const me = session?.user.id ?? ''
  const [state, setState] = useState<Loaded>({ status: 'loading' })
  const [people, setPeople] = useState<PeopleLoad>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FindingProblem | null>(null)
  const [said, setSaid] = useState('')
  const [making, setMaking] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const reads = useRef(0)
  const params = { orgId: org.orgId, findingId }

  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const finding = await client.call('specs.findings.get', { params: { orgId: org.orgId, findingId } })
      if (mine === reads.current) setState(finding.projectId === project.id ? { status: 'ready', finding } : { status: 'gone' })
    } catch (error) {
      if (mine !== reads.current) return
      const found = findingProblem(error)
      setState(found.gone || found.notAllowed ? { status: 'gone' } : { status: 'error', error })
    }
  }, [client, findingId, org.orgId, project.id])

  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])

  const mayChange = state.status === 'ready' && state.finding.mayChange
  useEffect(() => {
    if (!mayChange) return
    let live = true
    loadOrgPeople(client, org.orgId).then(
      value => live && setPeople({ status: 'ready', value }),
      error => live && setPeople({ status: 'error', error }),
    )
    return () => {
      live = false
    }
  }, [client, mayChange, org.orgId])

  /** One change at a time; true when it went through. A finding that changed or closed meanwhile is read again. */
  async function run(change: () => Promise<SecurityFinding | null>, words: string): Promise<boolean> {
    setBusy(true)
    setProblem(null)
    setSaid('')
    try {
      const finding = await change()
      if (finding) setState({ status: 'ready', finding })
      else await load()
      setSaid(words)
      return true
    } catch (error) {
      const found = findingProblem(error)
      setProblem(found)
      if (found.conflict || found.gone || found.notAllowed) await load()
      return false
    } finally {
      setBusy(false)
    }
  }

  useShownAs(state.status === 'ready' && state.finding.id === findingId ? state.finding.title : null)
  if (state.status === 'gone') return <NotFoundPage />
  const finding = state.status === 'ready' ? state.finding : null
  const remove = (userId: string) => unlessGone(client.call('specs.findings.removePerson', { params: { ...params, userId } }))
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="security" title={finding ? <span {...nameProps(finding.title, 200)} /> : t('specs.security.title')}>
      <nav aria-label={t('specs.security.page.backLabel')}>
        <ShellLink href={securityFindingsPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent" data-findings-back="">{t('specs.security.page.back')}</ShellLink>
      </nav>
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.security.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={findingProblem(state.error)} onRetry={() => void load()} />}
      {finding && (
        <FindingView
          alone={org.personal}
          orgSlug={org.slug}
          projectKey={project.key}
          finding={finding}
          me={me}
          people={people}
          now={serverNow()}
          busy={busy}
          problem={problem}
          said={said}
          onChange={change => void run(() => sendUnlessSo(change, () => client.call('specs.findings.update', { params, body: { ...change, version: finding.version } }), () => client.call('specs.findings.get', { params })), t('specs.security.page.saved'))}
          onAdd={person => run(() => client.call('specs.findings.addPerson', { params: { ...params, userId: person.userId } }), t('specs.security.people.added', { name: person.name }))}
          onRemove={person => {
            if (person.userId === me) setLeaving(true)
            else void run(async () => { await remove(person.userId); return null }, t('specs.security.people.removed', { name: person.displayName ?? t('specs.members.unnamed') }))
          }}
          onMakeWorkItem={() => setMaking(true)}
        />
      )}
      {finding && making && (
        <MakeWorkItemDialog
          finding={finding}
          onClose={() => setMaking(false)}
          onMake={async body => {
            const made = await client.call('specs.findings.makeWorkItem', { params, body })
            setState({ status: 'ready', finding: made })
            setSaid(t('specs.security.workItem.made', { key: made.workItem?.key ?? '' }))
            setMaking(false)
          }}
        />
      )}
      {finding && leaving && (
        <ConfirmDialog
          name="security-leave"
          danger
          title={t('specs.security.people.leaveTitle')}
          description={<p>{t('specs.security.people.leaveDescription')}</p>}
          confirmLabel={t('common.remove')}
          busyLabel={t('specs.members.removing')}
          describe={findingProblem}
          onClose={() => setLeaving(false)}
          onConfirm={async () => {
            const leadOn = wayFromHere()
            await remove(me)
            leadOn(securityFindingsPath(org.slug, project.key), { isGone: true })
            onAccessChanged()
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function SecurityFindingPage({ projectKey, findingId, client = platform }: { projectKey: string; findingId: string; client?: SpecsClient }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project, controls) => <Finding key={`${org.orgId}:${project.id}`} org={org} project={project} findingId={findingId} client={client} onAccessChanged={() => void controls.reload()} />}
    />
  )
}
