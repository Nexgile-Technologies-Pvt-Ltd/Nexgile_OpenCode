/**
 * One upgrade of SAP or Salesforce, `/o/:orgSlug/specs/:projectKey/upgrades/:upgradeId` (IMP-9): the project's components with what the
 * vendor's notes say of each, what is new since the upgrade before, and what to test.
 *
 * A component that the notes do not name is listed as **not named**, never as safe. Somebody who edits the project's documents says of a
 * component what they know, with a reason; the agent finds what the notes say in other words. Once a later upgrade of the platform is
 * there, this one stays as it was.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformObjectJson, PlatformTestPlan, PlatformUpgrade, SpecProjectDetail, SpecProjectMember } from '@nexgile/platform-client'
import { DeleteForGood } from '../components/DeleteForGood'
import { insideUpgrade } from '../inside'
import { formatDate, formatDay, formatList, formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform as platformClient } from '../../shell/platform'
import { useWayFromHere } from '../../shell/router'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import { allMembers } from '../every-page'
import { useChoicesInAddress } from '../hooks/useInAddress'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { knowledgeFilePath, platformUpgradesPath, testRunPath } from '../paths'
import { NewTestRunDialog } from '../tests/NewTestRunDialog'
import { roleThatCounts } from '../permissions'
import { askAboutUpgrade, askAboutUpgradeShown } from './ask-agent'
import { Components, FILTER_VALUES, NO_FILTERS, type Filters, type Place } from './Components'
import { SayDialog, UpgradeDialog } from './dialogs'
import { AT_WORK_MS, isAtWork, NOTE_KEYS, PLATFORM_KEYS, upgradesProblem } from './model'
import { AtWork, LINK, Panel, UnreadRepositories } from './parts'
import { TestPlan } from './TestPlan'

/** The vendor's notes, with those that were not read or have a newer version. */
export function Notes({ notes, at }: { notes: PlatformUpgrade['notes']; at: Place }) {
  const { t } = useTranslation()
  return (
    <ul className={`${SPECS_PANEL} flex min-w-0 flex-col divide-y divide-border`} data-upgrade-notes={notes.length}>
      {notes.map((n) => (
        <li key={n.fileId} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-2 text-label-sm sm:px-5" data-upgrade-note={n.state}>
          <span className="min-w-0 wrap-anywhere">
            {n.name === null ? t('specs.demands.files.hidden') : <ShellLink href={knowledgeFilePath(at.orgSlug, at.projectKey, n.fileId)} className={LINK}><span dir="auto">{n.name}</span></ShellLink>}
          </span>
          <span className="text-foreground/70">{t(NOTE_KEYS[n.state])}</span>
        </li>
      ))}
    </ul>
  )
}

/** What is new against the upgrade before, and of which repositories nothing can be said. */
export function SinceBefore({ before }: { before: NonNullable<PlatformUpgrade['before']> }) {
  const { t } = useTranslation()
  const values = { name: before.name, date: formatDate(before.takenAt), new: formatNumber(before.new), changed: formatNumber(before.changed), gone: formatNumber(before.gone) }
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-since-before={before.name}>
      <p className="wrap-anywhere">{t('specs.upgrades.since.text', values)}</p>
      {before.unknown.length > 0 && <p className="text-foreground/70 wrap-anywhere" data-since-unknown="">{t('specs.upgrades.since.unknown', { repositories: formatList(before.unknown) })}</p>}
    </div>
  )
}

/** The comparison is older than its notes, which comparing again mends; and what somebody said rests on what has changed, which only a person mends. */
export function ToDoAgain({ upgrade }: { upgrade: Pick<PlatformUpgrade, 'notes' | 'outdated'> }) {
  const { t } = useTranslation()
  return (
    <>
      {upgrade.notes.some((n) => n.state === 'changed') && <Notice tone="info">{t('specs.upgrades.stale')}</Notice>}
      {upgrade.outdated > 0 && <Notice tone="info">{t('specs.upgrades.lookAgain', { count: upgrade.outdated, formatted: formatNumber(upgrade.outdated) })}</Notice>}
    </>
  )
}

type Dialog = { kind: 'edit' } | { kind: 'delete' } | { kind: 'say'; component: PlatformObjectJson } | { kind: 'run'; cases: Map<string, string>; people: Array<{ userId: string; displayName: string | null }> } | null
/** Who can be the tester of a run (tests/TestCasesPage.tsx). */
const TESTERS: ReadonlyArray<SpecProjectMember['role']> = ['owner', 'admin', 'editor']

function UpgradeOf({ org, project, client, upgradeId }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; upgradeId: string }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = org
  const params = { orgId, projectId: project.id }
  const at = { orgSlug: org.slug, projectKey: project.key }
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; value: PlatformUpgrade } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [dialog, setDialog] = useState<Dialog>(null)
  const [filters, setFilters] = useChoicesInAddress<Filters>(NO_FILTERS, FILTER_VALUES)
  /** Another number has the list and the plan read again. */
  const [round, setRound] = useState(0)
  const [said, setSaid] = useState<string | null>(null)
  const saidLine = useRef<HTMLParagraphElement>(null)
  const reads = useRef(0)

  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const value = await client.call('specs.platform.upgrades.get', { params: { orgId, projectId: project.id, upgradeId } })
      if (mine === reads.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === reads.current) setState((now) => (now.status === 'ready' && upgradesProblem(error).gone !== true ? now : { status: 'error', error }))
    }
  }, [client, orgId, project.id, upgradeId])
  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])
  const reload = () => {
    void load()
    setRound((n) => n + 1)
  }
  useProjectEventsOf(orgId, project.id, (event) => event.type === 'platform_upgrades.changed', reload)
  const value = state.status === 'ready' ? state.value : null
  const atWork = value !== null && isAtWork(value.state)
  useEffect(() => {
    if (!atWork) return
    const timer = setInterval(() => void load(), AT_WORK_MS)
    return () => clearInterval(timer)
  }, [atWork, load])
  useEffect(() => {
    if (said) saidLine.current?.focus()
  }, [said])

  const { busy, problem, run } = useOneAction((error) => {
    const found = upgradesProblem(error)
    if (found.stale) reload()
    return found
  })
  const compare = () =>
    run(async () => {
      const now = await client.call('specs.platform.upgrades.compare', { params: { ...params, upgradeId } })
      reads.current += 1
      setState({ status: 'ready', value: now })
    })
  const openRun = (plan: PlatformTestPlan) =>
    run(async () => {
      const members = await allMembers(client, params)
      setDialog({ kind: 'run', cases: new Map(plan.cases.filter((c) => c.active).map((c) => [c.id, c.key])), people: members.filter((m) => TESTERS.includes(roleThatCounts(m))).map((m) => ({ userId: m.userId, displayName: m.displayName })) })
    })

  const mayEdit = value?.enabled === true && value.mayEdit
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={value?.name ?? t('specs.upgrades.title')}>
      <nav aria-label={t('specs.upgrades.title')}>
        <ShellLink href={platformUpgradesPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.upgrades.back')}</ShellLink>
      </nav>
      <div className="flex min-w-0 flex-col gap-6" data-platform-upgrade={state.status}>
        {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.upgrades.loadingOne')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={upgradesProblem(state.error)} {...(upgradesProblem(state.error).gone ? {} : { onRetry: () => void load() })} />}
        {value && (
          <>
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
              <p className="flex-1 basis-56 text-label-sm text-foreground/80">
                {t(PLATFORM_KEYS[value.platform])}
                {value.plannedOn && ` · ${t('specs.upgrades.upgrades.planned', { date: formatDay(value.plannedOn) })}`}
                {value.comparedAt && ` · ${t('specs.upgrades.compared', { date: formatDate(value.comparedAt) })}`}
              </p>
              <div className="flex min-w-0 flex-wrap gap-2">
                {value.enabled && askAboutUpgradeShown(orgId, value) && <SecondaryButton onClick={(event) => askAboutUpgrade(params, value, event.currentTarget)} data-upgrade-ask="">{t('specs.upgrades.ask')}</SecondaryButton>}
                {mayEdit && <SecondaryButton disabled={busy || atWork} onClick={() => void compare()} data-upgrade-compare="">{t('specs.upgrades.compareAgain')}</SecondaryButton>}
                {mayEdit && <SecondaryButton onClick={() => setDialog({ kind: 'edit' })} data-upgrade-edit="">{t('specs.upgrades.edit')}</SecondaryButton>}
                {value.enabled && project.allowed.includes('document.edit') && <SecondaryButton onClick={() => setDialog({ kind: 'delete' })} data-upgrade-delete="">{t('specs.upgrades.delete')}</SecondaryButton>}
              </div>
            </div>
            <div role="status" data-press-result="" className="empty:hidden">
              {said && <p ref={saidLine} tabIndex={-1} className="rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm wrap-anywhere focus:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-upgrade-done="">{said}</p>}
            </div>
            <SpecsProblemNotice problem={problem} />
            {!value.enabled && <Notice tone="info">{t('specs.upgrades.off')}</Notice>}
            {!value.open && <Notice tone="info">{t('specs.upgrades.closed')}</Notice>}
            <AtWork state={value.state} atWork={t('specs.upgrades.atWork.comparing')} failed={t('specs.upgrades.atWork.failedUpgrade')} />
            {mayEdit && !atWork && <ToDoAgain upgrade={value} />}
            <UnreadRepositories repositories={value.repositories} />
            <Panel id={`${id}-notes`} title={t('specs.upgrades.notes.title')}><Notes notes={value.notes} at={at} /></Panel>
            {value.counts && (
              <>
                <Panel id={`${id}-components`} title={t('specs.upgrades.components.title')}>
                  {value.before && <SinceBefore before={value.before} />}
                  <Components
                    client={client}
                    params={params}
                    at={at}
                    upgrade={value}
                    platforms={[value.platform]}
                    filters={filters}
                    round={round + (value.comparedAt ? Date.parse(value.comparedAt) : 0)}
                    onFilters={setFilters}
                    {...(mayEdit && !atWork ? { onSay: (component: PlatformObjectJson) => setDialog({ kind: 'say', component }) } : {})}
                  />
                </Panel>
                <TestPlan client={client} params={{ ...params, upgradeId }} at={at} round={round} onRun={value.enabled && project.allowed.includes('document.edit') ? (plan) => void openRun(plan) : undefined} />
              </>
            )}
          </>
        )}
      </div>
      {dialog?.kind === 'edit' && value && (
        <UpgradeDialog
          client={client}
          params={params}
          platforms={[]}
          upgrade={value}
          onClose={() => setDialog(null)}
          onStale={reload}
          onDone={(now) => {
            reads.current += 1
            setDialog(null)
            setState({ status: 'ready', value: now })
          }}
        />
      )}
      {dialog?.kind === 'say' && (
        <SayDialog
          client={client}
          params={params}
          upgradeId={upgradeId}
          component={dialog.component}
          onClose={() => setDialog(null)}
          onStale={reload}
          onSaid={(o) => {
            setDialog(null)
            setSaid(t('specs.upgrades.say.done', { name: o.name }))
            reload()
          }}
        />
      )}
      {dialog?.kind === 'run' && value && (
        <NewTestRunDialog
          orgId={orgId}
          projectId={project.id}
          client={client}
          people={dialog.people}
          start={{ name: t('specs.upgrades.plan.runName', { name: value.name }), cases: dialog.cases }}
          onClose={() => setDialog(null)}
          onCreated={(answer) => leadOn(testRunPath(org.slug, project.key, answer.run.id))}
        />
      )}
      {dialog?.kind === 'delete' && value && (
        <DeleteForGood
          name="upgrade-delete"
          row={value}
          read={() => client.call('specs.platform.upgrades.get', { params: { ...params, upgradeId } })}
          inside={insideUpgrade}
          title={t('specs.upgrades.deleteTitle', { name: value.name })}
          description={() => <p>{t('specs.upgrades.deleteText')}</p>}
          confirmLabel={t('specs.upgrades.delete')}
          busyLabel={t('specs.upgrades.deleting')}
          describe={upgradesProblem}
          onClose={() => setDialog(null)}
          remove={() => client.call('specs.platform.upgrades.delete', { params: { ...params, upgradeId } })}
          onDeleted={() => leadOn(platformUpgradesPath(org.slug, project.key), { isGone: true })}
        />
      )}
    </ProjectFrame>
  )
}

export default function UpgradePage({ projectKey, upgradeId, client = platformClient }: { projectKey: string; upgradeId: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <UpgradeOf key={`${org.orgId}:${project.id}:${upgradeId}`} org={org} project={project} client={client} upgradeId={upgradeId} />} />
}
