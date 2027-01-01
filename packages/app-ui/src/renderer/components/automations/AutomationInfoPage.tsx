/**
 * AutomationInfoPage
 *
 * Detail view for a selected automation, using the Info_Page compound component system.
 * Follows SourceInfoPage pattern: Hero → Sections (When, Then, Settings, History, JSON).
 *
 * Where the host can start a task from outside (AUT-1), a scheduled task's page has two columns: what starts it at the left (the list of all its
 * starts, AUT-2, its address, If), what it does, what it may use at most (AUT-5) and what came in at the right. Everywhere else it is one column.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { PauseCircle, AlertCircle, FolderKanban } from 'lucide-react'
import { useAtomValue } from 'jotai'
import { projectsAtom } from '@/atoms/projects'
import { navigate, routes } from '@/lib/navigate'
import {
  Info_Page,
  Info_Section,
  Info_Table,
  Info_Alert,
  Info_Badge,
  Info_Markdown,
  Info_HeaderMenu,
} from '@/components/info'
import { EditPopover, EditButton, getEditConfig } from '@/components/ui/EditPopover'
import { useActiveWorkspace } from '@/context/AppShellContext'
import { AutomationAvatar } from './AutomationAvatar'
import { AutomationMenu } from './AutomationMenu'
import { AutomationActionRow } from './AutomationActionRow'
import { AutomationTestPanel } from './AutomationTestPanel'
import { AutomationEventTimeline } from './AutomationEventTimeline'
import { PhaseBadge } from './PhaseBadge'
import { TaskStartsWhen } from './TaskStartsWhen'
import { SwitchedItselfOff, TaskLimitsPart, type TaskLimitsPartProps } from './TaskLimitsPart'
import { useTaskStarts, type HostTaskRun, type HostTaskStarts } from '@/host'
import { useOpenThread } from '@/components/projects/threads/useOpenThreadPane'
import { useTaskLimits } from '@/hooks/useTaskLimits'
import { usePermittedPermissionMode } from '@/hooks/useAvailablePermissionModes'
import { getEventDisplayName, getPermissionDisplayName, flattenConditions, type AutomationListItem, type ExecutionEntry, type TestResult } from './types'
import { describeCron, editedAutomationNote, upcomingRuns } from './utils'

/** "At most" with what the platform skipped by itself while the workspace slept. */
function LimitsWithOutside({ starts, ...props }: TaskLimitsPartProps & { starts: HostTaskStarts }) {
  return <TaskLimitsPart {...props} outside={starts.useOutside(props.taskId)} />
}

// ============================================================================
// Component
// ============================================================================

export interface AutomationInfoPageProps {
  automation: AutomationListItem
  executions?: ExecutionEntry[]
  testResult?: TestResult
  onToggleEnabled?: () => void
  onTest?: () => void
  onDuplicate?: () => void
  onDelete?: () => void
  onReplay?: (automationId: string, event: string, timestamp: number) => Promise<void> | void
  className?: string
}

export function AutomationInfoPage({
  automation,
  executions = [],
  testResult,
  onToggleEnabled,
  onTest,
  onDuplicate,
  onDelete,
  onReplay,
  className,
}: AutomationInfoPageProps) {
  const { t } = useTranslation()
  const workspace = useActiveWorkspace()
  const permittedMode = usePermittedPermissionMode()
  const projects = useAtomValue(projectsAtom)
  const project = automation.projectId ? projects.find(p => p.config.id === automation.projectId) : undefined
  const runAt = automation.runAt && !Number.isNaN(Date.parse(automation.runAt)) ? new Date(automation.runAt) : null
  const nextRuns = upcomingRuns(automation)
  const taskStarts = useTaskStarts()
  // A task is what runs at its times; an automation that reacts to something in the workspace has no address
  const starts = automation.event === 'SchedulerTick' ? taskStarts : null
  const limits = useTaskLimits(workspace?.id, automation.id)
  const openThread = useOpenThread(workspace?.id ?? '')
  const openRun = React.useCallback((run: HostTaskRun) => {
    if (run.projectSlug && run.threadId) {
      openThread(run.projectSlug, run.threadId)
      navigate(routes.view.projects(run.projectSlug))
    } else if (run.sessionId) {
      navigate(routes.view.allSessions(run.sessionId))
    }
  }, [openThread])

  const editConfig = workspace?.rootPath ? getEditConfig('automation-config', workspace.rootPath) : undefined
  const editActions = workspace?.rootPath && editConfig ? (
    <EditPopover
      trigger={<EditButton />}
      {...editConfig}
      context={{ ...editConfig.context, context: `${editConfig.context.context ?? ''} ${editedAutomationNote(automation)}`.trim() }}
      secondaryAction={{ label: t('automations.editFile'), filePath: `${workspace.rootPath}/automations.json` }}
    />
  ) : undefined

  const when = (
    <Info_Section
      title={t('automations.sectionWhen')}
      description={t('automations.sectionWhenDescription')}
      actions={editActions}
    >
      <Info_Table>
        <Info_Table.Row label={t('automations.labelEvent')}>
          <Info_Badge color="default">{getEventDisplayName(automation.event)}</Info_Badge>
        </Info_Table.Row>
        <Info_Table.Row label={t('automations.labelTiming')}>
          <PhaseBadge event={automation.event} />
        </Info_Table.Row>
        {automation.matcher && (
          <Info_Table.Row label={t('automations.labelOnlyWhenMatching')}>
            <code className="rounded-xs bg-fill-hover px-1.5 py-0.5 font-mono text-mono-ui [overflow-wrap:anywhere]">
              {automation.matcher}
            </code>
          </Info_Table.Row>
        )}
        {automation.cron && (
          <>
            {runAt ? (
              <Info_Table.Row
                label={t('projectSchedules.once')}
                value={runAt.toLocaleString(shownLocale('en-US'), { dateStyle: 'medium', timeStyle: 'short', ...(automation.timezone ? { timeZone: automation.timezone } : {}) })}
              />
            ) : describeCron(automation.cron) !== automation.cron.trim().split(/\s+/).join(' ') && (
              // A schedule that has no words stands once, as the expression below
              <Info_Table.Row label={t('automations.labelRepeats')} value={describeCron(automation.cron)} />
            )}
            <Info_Table.Row label={t('automations.labelScheduleExpression')}>
              <code className="rounded-xs bg-fill-hover px-1.5 py-0.5 font-mono text-mono-ui">
                {automation.cron}
              </code>
            </Info_Table.Row>
            {nextRuns.length > 0 && (
              <Info_Table.Row label={t('automations.labelNextRuns')}>
                <div className="flex flex-col gap-0.5">
                  {(() => {
                    const spansYears = nextRuns.length > 1 && nextRuns[0].getFullYear() !== nextRuns[nextRuns.length - 1].getFullYear()
                    return nextRuns.map((date, i) => (
                      <span key={i} className="text-label text-secondary tabular-nums">
                        {date.toLocaleDateString(shownLocale('en-US'), { month: 'short', day: 'numeric', timeZone: automation.timezone, ...(spansYears && { year: 'numeric' }) })}{' '}
                        {date.toLocaleTimeString(shownLocale('en-US'), { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: automation.timezone })}
                      </span>
                    ))
                  })()}
                </div>
              </Info_Table.Row>
            )}
            <Info_Table.Row label={t('automations.labelTimezone')} value={automation.timezone || t('automations.systemDefault')} />
          </>
        )}
      </Info_Table>
    </Info_Section>
  )
  // Hidden when empty
  const conditions = automation.conditions && automation.conditions.length > 0 && (
    <Info_Section
      title={t('automations.sectionIf')}
      description={t('automations.sectionIfDescription')}
      actions={editActions}
    >
      <Info_Table>
        {flattenConditions(automation.conditions).map((row, i) => (
          <Info_Table.Row key={i} label={row.label}>
            <span className="text-label text-secondary">
              {row.description}
            </span>
          </Info_Table.Row>
        ))}
      </Info_Table>
    </Info_Section>
  )
  const then = (
    <Info_Section
      title={t(starts ? 'automations.sectionThenOpen' : 'automations.sectionThen')}
      description={t('automations.sectionThenDescription', { count: automation.actions.length })}
      actions={editActions}
    >
      <div className="divide-y divide-separator">
        {automation.actions.map((action, i) => (
          <AutomationActionRow key={i} action={action} index={i} />
        ))}
      </div>
    </Info_Section>
  )

  return (
    <Info_Page className={className}>
      {/* The name lives in the hero; the header carries the actions menu (same items as before) */}
      <Info_Page.Header
        actions={(onToggleEnabled || onTest || onDuplicate || onDelete) && (
          <Info_HeaderMenu>
            <AutomationMenu
              automationId={automation.id}
              automationName={automation.name}
              enabled={automation.enabled}
              onToggleEnabled={onToggleEnabled}
              onTest={onTest}
              onDuplicate={onDuplicate}
              onDelete={onDelete}
            />
          </Info_HeaderMenu>
        )}
      />

      <Info_Page.Content className={starts ? 'mx-auto max-w-[1180px]' : undefined} fullWidth={starts !== null}>
        {/* Hero */}
        <Info_Page.Hero
          avatar={<AutomationAvatar event={automation.event} fluid />}
          title={automation.name}
          tagline={automation.summary}
          actions={editActions}
        />

        {/* Not running: the server skipped this entry, or its event never runs */}
        {automation.issues && (
          <Info_Alert variant="error" icon={<AlertCircle />}>
            <Info_Alert.Title>{t('automations.notRunningTitle')}</Info_Alert.Title>
            <Info_Alert.Description>
              {automation.issues.map((message, i) => (
                <span key={i} className="block break-words">{message}</span>
              ))}
            </Info_Alert.Description>
          </Info_Alert>
        )}

        {/* Disabled warning, or that it switched itself off */}
        {!automation.enabled && limits.view?.off ? (
          <SwitchedItselfOff off={limits.view.off} onSwitchOn={onToggleEnabled} />
        ) : !automation.enabled && (
          <Info_Alert variant="warning" icon={<PauseCircle />}>
            <Info_Alert.Title>{t('automations.pausedTitle')}</Info_Alert.Title>
            <Info_Alert.Description>
              {t('automations.pausedDescription')}
            </Info_Alert.Description>
          </Info_Alert>
        )}

        {starts ? (
          <div className="@container">
            <div className="grid gap-6 @3xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]" data-testid="task-starts">
              <div className="min-w-0 space-y-6">
                {workspace && <TaskStartsWhen starts={starts} automation={automation} project={project} workspaceId={workspace.id} />}
                <starts.Address taskId={automation.id} />
                <starts.Check taskId={automation.id} />
                {conditions}
              </div>
              <div className="min-w-0 space-y-6">
                {then}
                {workspace && <LimitsWithOutside starts={starts} workspaceId={workspace.id} taskId={automation.id} limits={limits} />}
                <starts.CameIn taskId={automation.id} onOpenRun={openRun} />
              </div>
            </div>
          </div>
        ) : (
          <>
            {when}
            {conditions}
            {then}
            {workspace && <TaskLimitsPart workspaceId={workspace.id} taskId={automation.id} limits={limits} />}
          </>
        )}

        {/* Test results (if any) */}
        {testResult && testResult.state !== 'idle' && (
          <AutomationTestPanel result={testResult} />
        )}

        {/* Section: Settings */}
        <Info_Section title={t('automations.sectionSettings')} actions={editActions}>
          <Info_Table>
            {automation.projectId && (
              <Info_Table.Row label={t('automations.labelProject')}>
                {project ? (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 text-foreground hover:underline"
                    onClick={() => navigate(routes.view.projects(project.config.slug))}
                  >
                    <FolderKanban className="size-3.5 text-tertiary" aria-hidden />
                    {project.config.name}
                  </button>
                ) : (
                  <span className="text-destructive">{t('automations.projectMissing')}</span>
                )}
              </Info_Table.Row>
            )}
            <Info_Table.Row label={t('automations.labelAccessLevel')} value={getPermissionDisplayName(automation.permissionMode && permittedMode(automation.permissionMode))} />
            <Info_Table.Row label={t('automations.labelStatus')}>
              {/* Enabled is not the same as running: a skipped entry is enabled but never fires */}
              <Info_Badge color={!automation.enabled ? 'default' : automation.issues ? 'destructive' : 'success'} dot>
                {!automation.enabled
                  ? t('automations.statusDisabled')
                  : automation.issues ? t('automations.notRunning') : t('automations.statusActive')}
              </Info_Badge>
            </Info_Table.Row>
            {automation.labels && automation.labels.length > 0 && (
              <Info_Table.Row label={t('automations.labelLabels')}>
                <div className="flex gap-1.5 flex-wrap">
                  {automation.labels.map((l) => (
                    <Info_Badge key={l} color="muted">{l}</Info_Badge>
                  ))}
                </div>
              </Info_Table.Row>
            )}
          </Info_Table>
        </Info_Section>

        {/* Section: Recent Activity */}
        <Info_Section
          title={t('automations.sectionRecentActivity')}
          description={executions.length > 0 ? t('automations.lastNRuns', { count: executions.length }) : undefined}
        >
          <AutomationEventTimeline entries={executions} onReplay={onReplay} />
        </Info_Section>

        {/* Section: Raw config (JSON) */}
        <Info_Section title={t('automations.sectionRawConfig')}>
          {/* The block's own Copy stands beside the button that opens it large, not under it */}
          <div className="overflow-hidden [&_pre]:!bg-transparent [&_.relative]:!bg-transparent [&_.relative]:!border-0 [&_.relative>div:first-child]:!bg-transparent [&_.relative>div:first-child]:!border-0 [&_.relative>div:first-child]:!pr-9">
            <Info_Markdown maxHeight={300} fullscreen>
              {`\`\`\`json\n${JSON.stringify({
                event: automation.event,
                matcher: automation.matcher,
                conditions: automation.conditions,
                cron: automation.cron,
                timezone: automation.timezone,
                permissionMode: automation.permissionMode,
                labels: automation.labels,
                enabled: automation.enabled,
                actions: automation.actions,
              }, null, 2)}\n\`\`\``}
            </Info_Markdown>
          </div>
        </Info_Section>
      </Info_Page.Content>
    </Info_Page>
  )
}
