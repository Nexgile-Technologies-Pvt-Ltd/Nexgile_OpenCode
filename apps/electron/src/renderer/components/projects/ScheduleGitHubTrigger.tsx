/**
 * THR-20: the scheduled task form's **Also run on a GitHub event** (the Coding Agent's "Runs on a
 * GitHub event"): the event, its filters (each a field, a comparison and a value; all must match)
 * and **Only events by people who can write to the repository** (on by default). The task runs
 * while the project is open, reading its folder's repository with the GitHub CLI.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  GITHUB_EVENT_FIELDS,
  GITHUB_EVENT_KINDS,
  GITHUB_FILTER_OPS,
  GITHUB_TRIGGER_FILTERS_MAX,
  githubFilterProblem,
  type GitHubEventFilter,
  type GitHubEventKind,
  type GitHubFilterOp,
  type GitHubTrigger,
} from '@nexgile/shared/threads/github-events'

/** The form's state of the trigger: off, or the trigger being edited. */
export interface GitHubTriggerDraft {
  on: boolean
  trigger: GitHubTrigger
}

export const DEFAULT_GITHUB_TRIGGER: GitHubTrigger = { event: 'pr_opened', filters: [], requireWriteAccess: true }

/** Why the draft cannot be saved (the first filter's problem), or null. */
export function githubDraftProblem(draft: GitHubTriggerDraft, t: (key: string, values?: Record<string, string>) => string): string | null {
  if (!draft.on) return null
  for (const filter of draft.trigger.filters) {
    const problem = githubFilterProblem(draft.trigger.event, filter)
    if (!problem) continue
    if (problem.problem === 'regex') return t('projectSchedules.github.problem.regex', { message: problem.message })
    return t(`projectSchedules.github.problem.${problem.problem}`)
  }
  return null
}

export function ScheduleGitHubTrigger({ draft, onChange }: { draft: GitHubTriggerDraft; onChange: (next: GitHubTriggerDraft) => void }) {
  const { t } = useTranslation()
  const { trigger } = draft
  const fields = GITHUB_EVENT_FIELDS[trigger.event]
  const setTrigger = (next: Partial<GitHubTrigger>) => onChange({ ...draft, trigger: { ...trigger, ...next } })
  const setFilter = (index: number, next: Partial<GitHubEventFilter>) =>
    setTrigger({ filters: trigger.filters.map((filter, i) => (i === index ? { ...filter, ...next } : filter)) })
  const setEvent = (event: GitHubEventKind) => {
    // A filter on a field the new event has not is dropped.
    const kept = trigger.filters.filter(filter => GITHUB_EVENT_FIELDS[event].includes(filter.field))
    setTrigger({ event, filters: kept })
  }

  return (
    <div className="space-y-3" data-testid="schedule-github-trigger">
      <label className="flex items-start gap-3">
        <Switch checked={draft.on} onCheckedChange={(on) => onChange({ ...draft, on })} aria-label={t('projectSchedules.github.toggle')} data-testid="schedule-github-toggle" />
        <span className="min-w-0">
          <span className="block text-label font-medium text-foreground">{t('projectSchedules.github.toggle')}</span>
          <span className="block text-label-sm text-tertiary">{t('projectSchedules.github.hint')}</span>
        </span>
      </label>

      {draft.on && (
        <div className="space-y-3 rounded-lg border border-separator p-3">
          <div>
            <div className="mb-1.5 text-label font-medium text-foreground">{t('projectSchedules.github.eventLabel')}</div>
            <Select value={trigger.event} onValueChange={(value) => setEvent(value as GitHubEventKind)}>
              <SelectTrigger aria-label={t('projectSchedules.github.eventLabel')} data-testid="schedule-github-event" className="w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="z-floating-menu">
                {GITHUB_EVENT_KINDS.map(kind => (
                  <SelectItem key={kind} value={kind}>{t(`projectSchedules.github.event.${kind}`)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <div className="mb-1 text-label font-medium text-foreground">{t('projectSchedules.github.filters')}</div>
            <div className="mb-1.5 text-label-sm text-tertiary">{t('projectSchedules.github.filtersHint')}</div>
            <ul className="space-y-2">
              {trigger.filters.map((filter, index) => (
                <li key={index} className="flex items-center gap-2" data-testid="schedule-github-filter">
                  <Select value={filter.field} onValueChange={(value) => setFilter(index, { field: value as GitHubEventFilter['field'] })}>
                    <SelectTrigger aria-label={t('projectSchedules.github.fieldLabel')} className="w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="z-floating-menu">
                      {fields.map(field => (
                        <SelectItem key={field} value={field}>{t(`projectSchedules.github.field.${field}`)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={filter.op} onValueChange={(value) => setFilter(index, { op: value as GitHubFilterOp })}>
                    <SelectTrigger aria-label={t('projectSchedules.github.opLabel')} className="w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="z-floating-menu">
                      {GITHUB_FILTER_OPS.map(op => (
                        <SelectItem key={op} value={op}>{t(`projectSchedules.github.op.${op}`)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    value={filter.value}
                    placeholder={t('projectSchedules.github.valuePlaceholder')}
                    aria-label={t('projectSchedules.github.valuePlaceholder')}
                    onChange={(e) => setFilter(index, { value: e.target.value })}
                    className="min-w-0 flex-1"
                    data-testid="schedule-github-filter-value"
                  />
                  <IconButton
                    size="sm"
                    aria-label={t('projectSchedules.github.removeFilter')}
                    icon={<X className="size-3.5" />}
                    onClick={() => setTrigger({ filters: trigger.filters.filter((_, i) => i !== index) })}
                  />
                </li>
              ))}
            </ul>
            <Button
              size="sm"
              variant="ghost"
              className="mt-1"
              disabled={trigger.filters.length >= GITHUB_TRIGGER_FILTERS_MAX}
              onClick={() => setTrigger({ filters: [...trigger.filters, { field: fields[0]!, op: 'equals', value: '' }] })}
              data-testid="schedule-github-add-filter"
            >
              <Plus className="size-3.5" />
              {t('projectSchedules.github.addFilter')}
            </Button>
          </div>

          <label className="flex items-center gap-3">
            <Switch
              checked={trigger.requireWriteAccess}
              onCheckedChange={(requireWriteAccess) => setTrigger({ requireWriteAccess })}
              aria-label={t('projectSchedules.github.requireWriteAccess')}
              data-testid="schedule-github-write-access"
            />
            <span className="text-label text-foreground">{t('projectSchedules.github.requireWriteAccess')}</span>
          </label>
        </div>
      )}
    </div>
  )
}
