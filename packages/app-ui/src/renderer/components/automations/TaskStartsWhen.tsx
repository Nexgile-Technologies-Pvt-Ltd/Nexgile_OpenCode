/**
 * AUT-2: **When …** on the page of a scheduled task, where the host has one list of all that starts it. The list and its search are the host's; the task's
 * own times and its event of GitHub are told to it in words, and are changed here, in the same form as on the page of its project.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { useRoleAllows, type HostOwnStart, type HostTaskStarts } from '@/host'
import { useThreadsEnabled } from '@/hooks/useThreadsSettings'
import { ProjectScheduleDialog } from '@/components/projects/ProjectSchedules'
import { describeSchedule, nextRunAt } from '@/components/projects/schedule-view'
import { scheduleInWords, useDateTimeFormat } from '@/components/projects/schedule-words'
import type { AutomationListItem } from './types'
import { computeNextRuns } from './utils'

function useOwnStarts(task: AutomationListItem): HostOwnStart[] {
  const { t } = useTranslation()
  const formatDateTime = useDateTimeFormat()
  const own: HostOwnStart[] = []
  if (task.cron || task.runAt) {
    const next = nextRunAt(task, computeNextRuns)
    own.push({
      type: task.runAt ? 'once' : 'schedule',
      details: [
        scheduleInWords(describeSchedule(task.cron, task.runAt), t, formatDateTime),
        ...(task.timezone ? [task.timezone] : []),
        // its one time is said already
        ...(next !== null && !task.runAt ? [t('projectSchedules.nextRun', { when: formatDateTime(next) })] : []),
      ],
    })
  }
  if (task.githubTrigger) own.push({ type: 'github_event', details: [t(`projectSchedules.github.event.${task.githubTrigger.event}`)] })
  return own
}

export function TaskStartsWhen({ starts, automation, project, workspaceId }: { starts: HostTaskStarts; automation: AutomationListItem; project: LoadedProject | undefined; workspaceId: string }) {
  const mayChange = useRoleAllows(RPC_CHANNELS.automations.UPDATE_SCHEDULE)
  const hasThreads = useThreadsEnabled() && !!project?.config.workingDirectory?.trim()
  const own = useOwnStarts(automation)
  const [form, setForm] = React.useState<{ mode: 'edit'; task: AutomationListItem; add?: HostOwnStart['type'] } | null>(null)
  // the form has one text that says what to do; an entry without one is changed in its file
  const canChange = mayChange && automation.actions.some((action) => action.type === 'prompt') && (!automation.projectId || project !== undefined)
  return (
    <>
      <starts.When
        taskId={automation.id}
        own={own}
        onOwn={canChange ? (type) => setForm({ mode: 'edit', task: automation, add: type }) : null}
        hasGitHub={hasThreads}
      />
      <ProjectScheduleDialog
        form={form}
        saved={automation}
        onClose={() => setForm(null)}
        workspaceId={workspaceId}
        projectId={project?.config.id ?? null}
        projectName={project?.config.name ?? ''}
        threadsEnabled={hasThreads}
      />
    </>
  )
}
