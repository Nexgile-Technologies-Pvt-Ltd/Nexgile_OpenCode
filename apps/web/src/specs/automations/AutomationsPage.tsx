/**
 * A project's automations, `/o/:orgSlug/specs/:projectKey/automations` (SAG-04 step 8): each automation's name, its
 * trigger in words (a schedule as the desktop says it), its action, who it runs as, its last run and its state, and
 * New automation for the project's Editors, Admins and Owners. While the organisation's automations are paused, the
 * banner says since when and by whom. Every member of the project reads the list; the server decides every change.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Automation, AutomationsPause, SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { automationPath, automationRunPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { actionWords, triggerWords } from './model'
import { LINK_BUTTON, PauseBanner, RunReason, RunStatusBadge, StateBadge } from './parts'

export interface AutomationsListViewProps {
  orgSlug: string
  projectKey: string
  items: readonly Automation[]
  orgPause: AutomationsPause
  canManage: boolean
  /** Repository names by id, for push triggers. */
  repositories?: ReadonlyMap<string, string>
  now: number
}

function Row({ a, orgSlug, projectKey, repositories, now, locale }: { a: Automation; orgSlug: string; projectKey: string; repositories?: ReadonlyMap<string, string>; now: number; locale: string }) {
  const { t } = useTranslation()
  const trigger = triggerWords(a.trigger, locale, (k) => t(k), (id) => repositories?.get(id) ?? null)
  const action = actionWords(a.action, (k) => t(k))
  const runAs = a.runAs ? (a.runAs.name ?? t('specs.automations.person.deleted')) : t('specs.automations.runAs.nobody')
  return (
    <li className="flex flex-col gap-1 px-3 py-3" data-automation={a.id}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ShellLink href={automationPath(orgSlug, projectKey, a.id)} className="min-w-0 break-words font-medium underline-offset-2 hover:underline" data-automation-name="">
          {a.name}
        </ShellLink>
        <StateBadge automation={a} />
      </div>
      <p className="text-label-sm" data-automation-trigger="">
        {t(trigger.key, trigger.values)} · {t(action.key, action.values)}
      </p>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-foreground/70">
        <span data-automation-run-as="">{t('specs.automations.list.runAs', { person: runAs })}</span>
        {a.pendingRunAs && <span data-automation-pending="">{t('specs.automations.list.pending', { person: a.pendingRunAs.name ?? t('specs.automations.person.deleted') })}</span>}
        {a.lastRun ? (
          <span className="flex flex-wrap items-center gap-2" data-automation-last-run={a.lastRun.status}>
            <ShellLink href={automationRunPath(orgSlug, projectKey, a.lastRun.id)} className="underline underline-offset-2">
              {t('specs.automations.list.lastRun', { when: relativeTime(a.lastRun.createdAt, now, locale) ?? '' })}
            </ShellLink>
            <RunStatusBadge status={a.lastRun.status} />
            {a.lastRun.status === 'skipped' && <RunReason run={{ status: a.lastRun.status, skippedReason: a.lastRun.skippedReason, errorCode: null, webhookStatus: null }} />}
          </span>
        ) : (
          <span data-automation-last-run="">{t('specs.automations.list.never')}</span>
        )}
        {a.nextRunAt && a.state === 'active' && <span data-automation-next="">{t('specs.automations.list.nextRun', { when: relativeTime(a.nextRunAt, now, locale) ?? a.nextRunAt })}</span>}
      </p>
    </li>
  )
}

export function AutomationsListView({ orgSlug, projectKey, items, orgPause, canManage, repositories, now }: AutomationsListViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return (
    <section className="flex flex-col gap-4" data-automations="">
      <PauseBanner pause={orgPause} orgSlug={orgSlug} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-label-sm text-foreground/70">{t('specs.automations.intro')}</p>
        {canManage && (
          <ShellLink
            href={automationPath(orgSlug, projectKey, null)}
            className={`${LINK_BUTTON} bg-accent-solid text-on-accent no-underline`}
            data-automation-new=""
          >
            {t('specs.automations.new')}
          </ShellLink>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-automations-empty="">
          {t(canManage ? 'specs.automations.emptyManage' : 'specs.automations.empty')}
        </p>
      ) : (
        <ul aria-label={t('specs.automations.list.label')} className="divide-y divide-border rounded-md border border-border" data-automations-list="">
          {items.map((a) => (
            <Row key={a.id} a={a} orgSlug={orgSlug} projectKey={projectKey} repositories={repositories} now={now} locale={locale} />
          ))}
        </ul>
      )}
    </section>
  )
}

type State = { status: 'loading' } | { status: 'ready'; items: Automation[]; orgPause: AutomationsPause; canManage: boolean } | { status: 'error'; error: unknown }

function ProjectAutomations({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ status: 'loading' })
  const [repositories, setRepositories] = useState<ReadonlyMap<string, string>>(new Map())
  const load = useCallback(async () => {
    try {
      const answer = await client.call('specs.automations.list', { params: { orgId: org.orgId, projectId: project.id } })
      setState({ status: 'ready', items: answer.items, orgPause: answer.orgPause, canManage: answer.canManage })
    } catch (error) {
      setState({ status: 'error', error })
    }
  }, [client, org.orgId, project.id])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    let live = true
    client.call('specs.repositories.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100 } }).then(
      (page) => live && setRepositories(new Map(page.items.map((r) => [r.gitRepositoryId, r.fullName]))),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, org.orgId, project.id])
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="automations">
      {state.status === 'loading' && <SkeletonRows rows={3} label={t('specs.automations.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load()} />}
      {state.status === 'ready' && (
        <AutomationsListView orgSlug={org.slug} projectKey={project.key} items={state.items} orgPause={state.orgPause} canManage={state.canManage} repositories={repositories} now={Date.now()} />
      )}
    </ProjectFrame>
  )
}

export default function AutomationsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectAutomations key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
