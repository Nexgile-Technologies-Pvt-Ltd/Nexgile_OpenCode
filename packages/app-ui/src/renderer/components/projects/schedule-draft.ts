/**
 * The form of a scheduled task as one value: what it begins from, what was typed, and what both are in one when somebody
 * else saved the task while it was open (`lib/meanwhile.ts`).
 */
import type { TFunction } from 'i18next'
import { sameSaved } from '@nexgile/shared/utils/same-saved'
import type { AutomationListItem } from '@/components/automations/types'
import { bothFields } from '@/lib/meanwhile'
import type { UpdateProjectScheduleInput } from '../../../shared/types'
import { DEFAULT_GITHUB_TRIGGER, type GitHubTriggerDraft } from './ScheduleGitHubTrigger'
import type { ScheduleTimes } from './ScheduleTimesChoice'
import { defaultOnceValue, toLocalInputValue } from './schedule-view'

export const DEFAULT_CRON = '0 9 * * 1-5'

export interface ScheduleDraft {
  name: string
  prompt: string
  repeat: ScheduleTimes
  cron: string
  onceAt: string
  runMode: 'new_thread' | 'inside_thread'
  github: GitHubTriggerDraft
  /** The task as it is stored: what a save says that it began from. */
  stored?: UpdateProjectScheduleInput['basedOn']
}

export function newScheduleDraft(of: Partial<Pick<ScheduleDraft, 'name' | 'prompt' | 'cron'>> = {}): ScheduleDraft {
  return {
    name: '', prompt: '', repeat: 'repeat', cron: DEFAULT_CRON, onceAt: defaultOnceValue(), runMode: 'new_thread',
    github: { on: false, trigger: DEFAULT_GITHUB_TRIGGER }, ...of,
  }
}

export function scheduleDraftOf(task: AutomationListItem): ScheduleDraft {
  const action = task.actions.find(a => a.type === 'prompt')
  const prompt = action?.type === 'prompt' ? action.prompt : ''
  return {
    name: task.name,
    prompt,
    repeat: task.runAt ? 'once' : task.cron ? 'repeat' : 'none',
    cron: task.runAt ? DEFAULT_CRON : (task.cron ?? DEFAULT_CRON),
    onceAt: task.runAt ? toLocalInputValue(task.runAt) : defaultOnceValue(),
    runMode: task.runMode === 'inside_thread' ? 'inside_thread' : 'new_thread',
    github: task.githubTrigger ? { on: true, trigger: task.githubTrigger } : { on: false, trigger: DEFAULT_GITHUB_TRIGGER },
    stored: {
      // A task without a name is shown by its first words: that is not what is stored
      ...(task.hasName ? { name: task.name } : {}),
      prompt,
      cron: task.cron ?? '',
      timezone: task.timezone,
      runAt: task.runAt,
      runMode: task.runMode,
      githubTrigger: task.githubTrigger,
    },
  }
}

/** What counts: the days of a task that runs once are only what its form would begin with. */
const counted = (draft: ScheduleDraft) => ({
  name: draft.name.trim(),
  prompt: draft.prompt.trim(),
  times: { repeat: draft.repeat, at: draft.repeat === 'repeat' ? draft.cron.trim() : draft.repeat === 'once' ? draft.onceAt : '' },
  runMode: draft.runMode,
  github: draft.github.on ? draft.github.trigger : null,
})

export const sameSchedule = (a: ScheduleDraft, b: ScheduleDraft): boolean => sameSaved(counted(a), counted(b))

/** Both changes in one: the words line by line, each other field from whoever changed it. */
export function bothSchedules(begun: ScheduleDraft, mine: ScheduleDraft, theirs: ScheduleDraft): ScheduleDraft | null {
  const both = bothFields(counted(begun), counted(mine), counted(theirs), ['prompt'])
  if (!both) return null
  const { repeat, at } = both.times
  return {
    ...theirs,
    name: both.name,
    prompt: both.prompt,
    repeat,
    ...(repeat === 'repeat' ? { cron: at } : repeat === 'once' ? { onceAt: at } : {}),
    runMode: both.runMode,
    github: { on: both.github !== null, trigger: both.github ?? theirs.github.trigger },
  }
}

/** The task as lines, for "Show the difference". `when` says its times in words. */
export function scheduleText(draft: ScheduleDraft, t: TFunction, when: (draft: ScheduleDraft) => string): string {
  return [
    `${t('projectSchedules.nameLabel')}: ${draft.name.trim()}`,
    `${t('projectSchedules.scheduleLabel')}: ${when(draft)}`,
    ...(draft.runMode === 'inside_thread' ? [`${t('projectSchedules.runMode.label')}: ${t('projectSchedules.runMode.inside')}`] : []),
    ...(draft.github.on ? [
      `${t('projectSchedules.github.toggle')}: ${t(`projectSchedules.github.event.${draft.github.trigger.event}`)}`,
      ...draft.github.trigger.filters.map(filter => `  ${Object.values(filter).join(' ')}`),
    ] : []),
    '',
    draft.prompt.trim(),
    '',
  ].join('\n')
}
