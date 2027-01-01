/**
 * The work item chip on a task line of `tasks.md` (SPC-10 step 7, in SPC-03's task node view slot): the item's key,
 * its status (by the project's own name for it, WI-4) and the assignee's avatar. A click opens the item page. It sits in the line's gutter
 * (`contenteditable="false"`), so typing never edits it. What it says to a screen reader begins with the key that is written on
 * it and has the status in words; it is 24 px high, so that a finger meets it.
 */
import { useTranslation } from 'react-i18next'
import type { WorkItem } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import { chipParts } from './model'
import { STATUS_ICONS } from './status-icons'

export type ChipItem = Pick<WorkItem, 'key' | 'title' | 'status' | 'statusName' | 'assigneeId' | 'assigneeName' | 'assigneeFormer'>

const COLOUR: Readonly<Record<WorkItem['status'], string>> = {
  backlog: 'text-secondary',
  ready: 'text-secondary',
  blocked: 'text-destructive',
  in_progress: 'text-accent',
  in_review: 'text-accent',
  done: 'text-success',
  canceled: 'text-secondary',
}

export function TaskItemChip({ item, href }: { item: ChipItem; href: string }) {
  const { t } = useTranslation()
  const parts = chipParts(item, t)
  const status = parts.statusWords
  const Icon = STATUS_ICONS[item.status]
  const label = parts.assignee
    ? t('specs.workItems.chip.labelAssigned', { key: parts.key, title: item.title, status, name: parts.assignee.name })
    : t('specs.workItems.chip.label', { key: parts.key, title: item.title, status })
  return (
    <ShellLink
      href={href}
      className="ml-1 inline-flex min-h-6 items-center gap-1 rounded-full border border-border bg-background px-1.5 py-px align-middle font-mono text-[0.75rem] leading-4 text-foreground no-underline hover:bg-foreground/5"
      title={label}
      data-task-item-chip={parts.key}
      data-item-status={parts.status}
    >
      <Icon aria-hidden="true" className={`size-3 shrink-0 ${COLOUR[item.status]}`} strokeWidth={2.5} />
      <span aria-hidden="true">{parts.key}</span>
      <span className="sr-only">{label}</span>
      {parts.assignee && (
        <span aria-hidden="true" className="inline-flex size-4 items-center justify-center rounded-full bg-foreground/10 font-sans text-[0.6rem] font-semibold" data-task-item-avatar="">
          {parts.assignee.initials}
        </span>
      )}
    </ShellLink>
  )
}
