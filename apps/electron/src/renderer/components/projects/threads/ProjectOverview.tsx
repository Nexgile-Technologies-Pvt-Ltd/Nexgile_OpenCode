/**
 * The Overview of a project's threads (THR-18, issue #159), as the Coding Agent's "The Overview"
 * and "Pin, snooze, color, rename and export".
 *
 * Rows are grouped by state with the threads that need you first, pinned ones on top under
 * Pinned. Each row shows its title, its state, the reason it waits, and how long ago it last
 * changed, with a dot while it is unread. The filters (All, Unread, Needs you, Errors, Snoozed)
 * show their counts; Mark all as read clears the dots. A row's menu has Open, then Rename…, Pin,
 * Snooze, Color and Export…. Those marks are the person's: only this page sets them, and they
 * are kept on the thread in `threads.json`, so they survive a restart.
 */

import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDownToLine, BellOff, CheckCheck, Circle, Columns3, Download, ExternalLink, FolderInput, MoreHorizontal, Palette, Pencil, Pin, PinOff } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Badge, Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuSub,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
  StyledDropdownMenuSubContent,
  StyledDropdownMenuSubTrigger,
} from '@/components/ui/styled-dropdown'
import { useOpenThreadPane } from './useOpenThreadPane'
import { useShowSideBySide } from './useShowSideBySide'
import { compareAttemptsIds } from '@nexgile/shared/threads/attempts'
import { ProjectPullRequests } from './ProjectPullRequests'
import { ThreadPrBadgeView } from './ThreadPrControls'
import { ThreadBudgetLine, ThreadWaitsLine } from './ThreadWaits'
import { ThreadAsks, ThreadQuestion } from './ThreadAsks'
import { OVERVIEW_ASKS_SHOWN } from '@nexgile/shared/threads/approvals'
import { ThreadFolderRequestRow } from './ThreadFolders'
import { threadStateLabelKey } from '@nexgile/shared/threads/waits'
import { useThreadFolderActions } from './thread-folder-actions'
import { applyOffered, moveBackDisabledKey, moveBackState } from '@nexgile/shared/threads/review'
import { navigate, routes } from '@/lib/navigate'
import { getFileManagerName } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { fromLocalInputValue, toLocalInputValue } from '@/components/projects/schedule-view'
import { ProjectLibrarySection } from '@/components/projects/ProjectLibrary'
import { THREAD_COLORS, type ProjectThreadsState, type ThreadColor, type ThreadMarksPatch, type ThreadRecord } from '@nexgile/shared/threads/types'
import { THREAD_STATE_LABEL_KEYS, threadState } from '@nexgile/shared/threads/state'
import {
  THREAD_FILTERS,
  filterCounts,
  isSnoozed,
  lastChangedAt,
  overviewGroups,
  threadExportFileName,
  threadExportMarkdown,
  tomorrowAtNine,
  unreadIds,
  validThreadTitle,
  type ThreadFilter,
} from '@nexgile/shared/threads/overview'

/** The stripe of each color. */
export const THREAD_COLOR_CLASSES: Record<ThreadColor, string> = {
  red: 'bg-red-500',
  orange: 'bg-orange-500',
  yellow: 'bg-yellow-500',
  green: 'bg-green-500',
  blue: 'bg-blue-500',
  purple: 'bg-purple-500',
}

/** The i18n key of each filter's label, and of its empty list. */
const FILTER_LABEL_KEYS: Record<ThreadFilter, string> = {
  all: 'threads.overview.filters.all',
  unread: 'threads.overview.filters.unread',
  needs_you: 'threads.overview.filters.needsYou',
  errors: 'threads.overview.filters.errors',
  snoozed: 'threads.overview.filters.snoozed',
}
const FILTER_EMPTY_KEYS: Record<ThreadFilter, string> = {
  all: 'threads.overview.empty',
  unread: 'threads.overview.filters.emptyUnread',
  needs_you: 'threads.overview.filters.emptyNeedsYou',
  errors: 'threads.overview.filters.emptyErrors',
  snoozed: 'threads.overview.filters.emptySnoozed',
}
const COLOR_NAME_KEYS: Record<ThreadColor, string> = {
  red: 'threads.overview.color.red',
  orange: 'threads.overview.color.orange',
  yellow: 'threads.overview.color.yellow',
  green: 'threads.overview.color.green',
  blue: 'threads.overview.color.blue',
  purple: 'threads.overview.color.purple',
}

type BadgeColor = 'success' | 'warning' | 'destructive' | 'default' | 'muted'

/** The color stripe on a row or a card's left edge, read with its name by a screen reader. */
export function ThreadColorStripe({ color }: { color?: ThreadColor }) {
  const { t } = useTranslation()
  if (!color) return null
  return (
    <span
      className={cn('absolute inset-y-0 left-0 w-1 rounded-l-md', THREAD_COLOR_CLASSES[color])}
      data-thread-color={color}
      role="img"
      aria-label={t('threads.overview.color.label', { color: t(COLOR_NAME_KEYS[color]) })}
    />
  )
}

/** How long ago, as the row says it. */
function useAgo() {
  const { t } = useTranslation()
  return (iso: string, now: number) => {
    const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000))
    if (minutes < 1) return t('threads.overview.ago.now')
    if (minutes < 60) return t('threads.overview.ago.minutes', { count: minutes })
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return t('threads.overview.ago.hours', { count: hours })
    return t('threads.overview.ago.days', { count: Math.floor(hours / 24) })
  }
}

/** The reason a thread waits, when it waits on something: what its report waits on, or why it stopped. */
function waitReason(thread: ThreadRecord): string | undefined {
  const state = threadState(thread)
  if (state === 'resolved' || state === 'working' || state === 'queued') return undefined
  if (thread.stopped?.why) return thread.stopped.why
  const report = thread.lastReport?.report
  if (!report) return undefined
  if (report.waitsOn) return report.waitsOn
  return state === 'finished' ? undefined : report.summary
}

interface OverviewProps {
  workspaceId: string
  projectSlug: string
  projectName: string
  state: ProjectThreadsState
  stateColors: Record<ReturnType<typeof threadState>, BadgeColor>
}

/** The Overview's list: filters, groups and rows. */
export function ProjectOverview({ workspaceId, projectSlug, projectName, state, stateColors }: OverviewProps) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState<ThreadFilter>('all')
  // THR-16: the Pull requests tab appears once a thread has a pull request. THR-19: the Library tab, always.
  const [view, setView] = useState<'threads' | 'pull_requests' | 'library'>('threads')
  const [now, setNow] = useState(() => Date.now())
  // A snooze's time passing brings its row back without waiting for the next change.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => { setNow(Date.now()) }, [state])

  const threads = state.threads
  const counts = filterCounts(threads, now)
  const groups = overviewGroups(threads, filter, now)
  const unread = unreadIds(threads, filter, now)

  const setMarks = async (thread: ThreadRecord, patch: ThreadMarksPatch): Promise<boolean> => {
    try {
      await window.electronAPI.threads.setThreadMarks(workspaceId, projectSlug, thread.id, patch)
      return true
    } catch (err) {
      toast.error(t('threads.overview.changeFailed'), { description: cleanError(err) })
      return false
    }
  }
  const markRead = async (ids: string[]) => {
    if (ids.length === 0) return
    try {
      await window.electronAPI.threads.markRead(workspaceId, projectSlug, ids)
    } catch (err) {
      toast.error(t('threads.overview.changeFailed'), { description: cleanError(err) })
    }
  }
  // THR-07: a row opens the thread's pane (its card's), on the Chat tab.
  const openPane = useOpenThreadPane(workspaceId, projectSlug)
  const open = (thread: ThreadRecord) => openPane(thread.id)
  // THR-17: Compare attempts side by side / Show side by side, on the Chat tab.
  const showSideBySide = useShowSideBySide(projectSlug)

  const hasPullRequests = threads.some(thread => !!thread.pr)
  const views = hasPullRequests ? (['threads', 'pull_requests', 'library'] as const) : (['threads', 'library'] as const)
  const VIEW_LABELS = { threads: 'threads.overview.view.threads', pull_requests: 'threads.overview.view.pullRequests', library: 'threads.overview.view.library' } as const
  const viewTabs = (
    <div className="flex gap-1 px-3.5 pt-3" role="tablist" aria-label={t('threads.tab.overview')} data-testid="overview-views">
      {views.map(v => (
        <Button
          key={v}
          size="sm"
          variant={view === v ? 'secondary' : 'ghost'}
          role="tab"
          aria-selected={view === v}
          onClick={() => setView(v)}
          data-overview-view={v}
        >
          {t(VIEW_LABELS[v])}
        </Button>
      ))}
    </div>
  )

  if (view === 'library') {
    // THR-19: the project's Library: the files you add and the files threads deliver.
    const reloadKey = threads.map(thread => thread.lastReport?.at ?? '').join('|')
    return (
      <Info_Section title={t('threads.tab.overview')}>
        {viewTabs}
        <ProjectLibrarySection workspaceId={workspaceId} projectSlug={projectSlug} inline threadsEnabled reloadKey={reloadKey} />
      </Info_Section>
    )
  }

  if (threads.length === 0) {
    return (
      <Info_Section title={t('threads.tab.overview')}>
        {viewTabs}
        <div className="px-3.5 py-6 text-label text-tertiary" data-testid="project-overview-empty">{t('threads.overview.empty')}</div>
      </Info_Section>
    )
  }

  if (hasPullRequests && view === 'pull_requests') {
    return (
      <Info_Section title={t('threads.tab.overview')}>
        {viewTabs}
        <ProjectPullRequests workspaceId={workspaceId} projectSlug={projectSlug} state={state} />
      </Info_Section>
    )
  }

  return (
    <Info_Section
      title={t('threads.tab.overview')}
      actions={unread.length > 0 ? (
        <Button size="sm" variant="ghost" onClick={() => void markRead(unread)} data-testid="overview-mark-all-read">
          <CheckCheck className="size-3.5" aria-hidden="true" />
          {t('threads.overview.markAllRead')}
        </Button>
      ) : undefined}
    >
      {viewTabs}
      <div className="flex flex-wrap gap-1 px-3.5 pt-3" role="group" aria-label={t('threads.overview.filters.label')} data-testid="overview-filters">
        {THREAD_FILTERS.map(f => (
          <Button
            key={f}
            size="sm"
            variant={filter === f ? 'secondary' : 'ghost'}
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            data-filter={f}
            data-count={counts[f]}
          >
            {t(FILTER_LABEL_KEYS[f])}
            <span className="tabular-nums text-tertiary">{counts[f]}</span>
          </Button>
        ))}
      </div>
      {groups.length === 0 ? (
        <div className="px-3.5 py-6 text-label text-tertiary" data-testid="overview-filter-empty">{t(FILTER_EMPTY_KEYS[filter])}</div>
      ) : (
        <div className="space-y-3 px-3.5 py-3" data-testid="project-overview">
          {groups.map(group => (
            <section key={group.key} data-overview-group={group.key} aria-label={group.key === 'pinned' ? t('threads.overview.pinned') : t(THREAD_STATE_LABEL_KEYS[group.key])}>
              <h3 className="mb-1 text-label-sm font-medium text-tertiary">
                {group.key === 'pinned' ? t('threads.overview.pinned') : t(THREAD_STATE_LABEL_KEYS[group.key])}
                <span className="ml-1 tabular-nums">{group.threads.length}</span>
              </h3>
              <ul className="space-y-1">
                {group.threads.map(thread => (
                  <OverviewRow
                    key={thread.id}
                    thread={thread}
                    now={now}
                    showSnooze={filter === 'snoozed'}
                    stateColor={stateColors[threadState(thread)]}
                    onOpen={() => open(thread)}
                    onSideBySide={() => showSideBySide(compareAttemptsIds(thread, state.threads))}
                    onMarks={(patch) => setMarks(thread, patch)}
                    onExport={() => void exportThread({ thread, projectName, t })}
                    workspaceId={workspaceId}
                    projectSlug={projectSlug}
                    threads={state.threads}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Info_Section>
  )
}

function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  // An RPC error keeps the handler's message after its channel prefix.
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

interface RowProps {
  thread: ThreadRecord
  now: number
  showSnooze: boolean
  stateColor: BadgeColor
  onOpen: () => void
  /** THR-17: its attempts side by side, or the thread alone (more can be added there). */
  onSideBySide: () => void
  onMarks: (patch: ThreadMarksPatch) => Promise<boolean>
  onExport: () => void
  /** THR-10: for its waits line and its budget's Approve / Deny. */
  workspaceId: string
  projectSlug: string
  threads: readonly ThreadRecord[]
}

function OverviewRow({ thread, now, showSnooze, stateColor, onOpen, onSideBySide, onMarks, onExport, workspaceId, projectSlug, threads }: RowProps) {
  const { t } = useTranslation()
  const ago = useAgo()
  const [renaming, setRenaming] = useState(false)
  const [snoozeUntil, setSnoozeUntil] = useState<string | null>(null)
  const state = threadState(thread)
  const reason = waitReason(thread)
  const snoozed = isSnoozed(thread, now)
  // THR-11: Apply to my folder and Move back to my folder; a refusal is a red line until the next try.
  const folderActions = useThreadFolderActions(workspaceId, projectSlug, thread, (sessionId) => navigate(routes.view.allSessions(sessionId)))
  const moveBack = moveBackState(thread)
  return (
    <li
      className="relative flex min-h-11 items-start gap-2 rounded-md py-2 pl-3 pr-2 text-label inset-ring inset-ring-border"
      data-thread-id={thread.id}
      data-thread-state={state}
      data-unread={thread.unread ? 'true' : undefined}
      data-pinned={thread.pinned ? 'true' : undefined}
    >
      <ThreadColorStripe color={thread.color} />
      <span className="mt-1.5 flex size-2 shrink-0 items-center justify-center">
        {thread.unread && (
          <Circle className="size-2 fill-accent text-accent" role="img" aria-label={t('threads.overview.unread')} data-testid="overview-unread-dot" />
        )}
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        {renaming ? (
          <RenameField
            title={thread.title}
            onSave={async (title) => { if (await onMarks({ title })) setRenaming(false) }}
            onCancel={() => setRenaming(false)}
          />
        ) : (
          <div className="flex min-w-0 items-center gap-1.5">
            {thread.pinned && <Pin className="size-3 shrink-0 text-tertiary" role="img" aria-label={t('threads.overview.pinMark')} data-testid="overview-pin-mark" />}
            <button type="button" className="min-w-0 truncate text-left font-medium hover:underline" onClick={onOpen} data-testid="overview-row-title">
              {thread.title}
            </button>
          </div>
        )}
        {/* THR-16: its pull request's state as a badge. */}
        {thread.pr && (
          <div className="flex flex-wrap gap-1" data-testid="overview-row-pr">
            <ThreadPrBadgeView pr={thread.pr} />
          </div>
        )}
        {reason && <div className="line-clamp-2 text-label-sm text-secondary" data-testid="overview-row-reason">{reason}</div>}
        <ThreadWaitsLine thread={thread} threads={threads} />
        <ThreadBudgetLine thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
        {/* THR-22: "Approve: run `npm test`", up to five, with the buttons under each. */}
        <ThreadAsks thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} limit={OVERVIEW_ASKS_SHOWN} onMore={onOpen} />
        {/* THR-22: the question it put to you, answered right here. */}
        <ThreadQuestion thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
        {/* THR-13: "Folder: …" with Open the folder request (the card is in the thread's pane). */}
        <ThreadFolderRequestRow thread={thread} onOpen={onOpen} />
        {(showSnooze || snoozed) && thread.snoozed && (
          <div className="text-label-sm text-tertiary" data-testid="overview-row-snoozed">
            {thread.snoozed.until
              ? t('threads.overview.snooze.untilTime', { time: new Date(thread.snoozed.until).toLocaleString() })
              : t('threads.overview.snooze.untilNeeded')}
          </div>
        )}
        {folderActions.refusal && (
          <div className="text-label-sm text-destructive" role="alert" data-testid="overview-row-refusal">{folderActions.refusal}</div>
        )}
        {thread.movedToFolderAt && (
          <div className="text-label-sm text-tertiary" data-testid="overview-row-moved">{t('threads.moveBack.moved')}</div>
        )}
        {snoozeUntil !== null && (
          <SnoozeUntilField
            title={thread.title}
            value={snoozeUntil}
            onChange={setSnoozeUntil}
            onSave={async (iso) => { if (await onMarks({ snooze: { until: iso } })) setSnoozeUntil(null) }}
            onCancel={() => setSnoozeUntil(null)}
          />
        )}
      </div>
      <Info_Badge color={stateColor} dot data-thread-state={state}>{t(threadStateLabelKey(thread))}</Info_Badge>
      <span className="mt-0.5 shrink-0 text-label-sm tabular-nums text-tertiary" title={new Date(lastChangedAt(thread)).toLocaleString()}>
        {ago(lastChangedAt(thread), now)}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton size="sm" aria-label={t('threads.overview.actions', { title: thread.title })} icon={<MoreHorizontal className="size-4" />} data-testid="overview-row-menu" />
        </DropdownMenuTrigger>
        <StyledDropdownMenuContent align="end">
          <StyledDropdownMenuItem onClick={onOpen} data-testid="overview-menu-open">
            <ExternalLink className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.overview.menu.open')}</span>
          </StyledDropdownMenuItem>
          <StyledDropdownMenuItem onClick={onSideBySide} data-testid={thread.attempt ? 'overview-menu-compare-attempts' : 'overview-menu-side-by-side'}>
            <Columns3 className="h-3.5 w-3.5" />
            <span className="flex-1">{t(thread.attempt ? 'threads.overview.menu.compareAttempts' : 'threads.overview.menu.sideBySide')}</span>
          </StyledDropdownMenuItem>
          <StyledDropdownMenuSeparator />
          <StyledDropdownMenuItem onClick={() => setRenaming(true)} data-testid="overview-menu-rename">
            <Pencil className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.overview.menu.rename')}</span>
          </StyledDropdownMenuItem>
          <StyledDropdownMenuItem onClick={() => void onMarks({ pinned: !thread.pinned })} data-testid="overview-menu-pin">
            {thread.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
            <span className="flex-1">{thread.pinned ? t('threads.overview.menu.unpin') : t('threads.overview.menu.pin')}</span>
          </StyledDropdownMenuItem>
          {snoozed ? (
            <StyledDropdownMenuItem onClick={() => void onMarks({ snooze: null })} data-testid="overview-menu-unsnooze">
              <BellOff className="h-3.5 w-3.5" />
              <span className="flex-1">{t('threads.overview.menu.unsnooze')}</span>
            </StyledDropdownMenuItem>
          ) : (
            <DropdownMenuSub>
              <StyledDropdownMenuSubTrigger data-testid="overview-menu-snooze" disabled={!!thread.resolvedAt}>
                <BellOff className="h-3.5 w-3.5" />
                <span className="flex-1">{t('threads.overview.menu.snooze')}</span>
              </StyledDropdownMenuSubTrigger>
              <StyledDropdownMenuSubContent>
                <StyledDropdownMenuItem onClick={() => void onMarks({ snooze: {} })} data-testid="overview-snooze-needed">
                  {t('threads.overview.snooze.needed')}
                </StyledDropdownMenuItem>
                <StyledDropdownMenuItem onClick={() => void onMarks({ snooze: { until: tomorrowAtNine().toISOString() } })} data-testid="overview-snooze-tomorrow">
                  {t('threads.overview.snooze.tomorrow')}
                </StyledDropdownMenuItem>
                <StyledDropdownMenuItem onClick={() => setSnoozeUntil(toLocalInputValue(tomorrowAtNine().getTime()))} data-testid="overview-snooze-until">
                  {t('threads.overview.snooze.until')}
                </StyledDropdownMenuItem>
              </StyledDropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuSub>
            <StyledDropdownMenuSubTrigger data-testid="overview-menu-color">
              <Palette className="h-3.5 w-3.5" />
              <span className="flex-1">{t('threads.overview.menu.color')}</span>
            </StyledDropdownMenuSubTrigger>
            <StyledDropdownMenuSubContent>
              <StyledDropdownMenuItem onClick={() => void onMarks({ color: null })} data-testid="overview-color-none">
                <span className="size-3 rounded-full inset-ring inset-ring-border" aria-hidden="true" />
                <span className="flex-1">{t('threads.overview.color.none')}</span>
              </StyledDropdownMenuItem>
              {THREAD_COLORS.map(color => (
                <StyledDropdownMenuItem key={color} onClick={() => void onMarks({ color })} data-testid={`overview-color-${color}`}>
                  <span className={cn('size-3 rounded-full', THREAD_COLOR_CLASSES[color])} aria-hidden="true" />
                  <span className="flex-1">{t(COLOR_NAME_KEYS[color])}</span>
                </StyledDropdownMenuItem>
              ))}
            </StyledDropdownMenuSubContent>
          </DropdownMenuSub>
          <StyledDropdownMenuItem onClick={onExport} data-testid="overview-menu-export">
            <Download className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.overview.menu.export')}</span>
          </StyledDropdownMenuItem>
          {(applyOffered(thread) || moveBack !== 'hidden') && <StyledDropdownMenuSeparator />}
          {applyOffered(thread) && (
            <StyledDropdownMenuItem disabled={!!folderActions.busy} onClick={() => void folderActions.run('apply')} data-testid="overview-menu-apply">
              <ArrowDownToLine className="h-3.5 w-3.5" />
              <span className="flex-1">{t('threads.apply.action')}</span>
            </StyledDropdownMenuItem>
          )}
          {moveBack !== 'hidden' && (
            <StyledDropdownMenuItem
              disabled={moveBack !== 'offered' || !!folderActions.busy}
              title={moveBackDisabledKey(moveBack) ? t(moveBackDisabledKey(moveBack)!) : undefined}
              onClick={() => void folderActions.run('move_back')}
              data-testid="overview-menu-move-back"
            >
              <FolderInput className="h-3.5 w-3.5" />
              <span className="flex-1">{t('threads.moveBack.action')}</span>
            </StyledDropdownMenuItem>
          )}
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </li>
  )
}

/** **Rename…**: the title as a text field. Enter saves, Escape leaves it as it was. */
function RenameField({ title, onSave, onCancel }: { title: string; onSave: (title: string) => Promise<void>; onCancel: () => void }) {
  const { t } = useTranslation()
  const [value, setValue] = useState(title)
  const [invalid, setInvalid] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // After the menu closes and gives focus back, so the field keeps it.
    const timer = setTimeout(() => { ref.current?.focus(); ref.current?.select() }, 0)
    return () => clearTimeout(timer)
  }, [])
  const save = () => {
    const valid = validThreadTitle(value)
    if (!valid) {
      setInvalid(true)
      return
    }
    void onSave(valid)
  }
  return (
    <div className="space-y-1">
      <Input
        ref={ref}
        value={value}
        onChange={(e) => { setValue(e.target.value); setInvalid(false) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save() }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() }
        }}
        aria-label={t('threads.overview.rename.label', { title })}
        aria-invalid={invalid || undefined}
        className="h-7"
        data-testid="overview-rename-input"
      />
      {invalid && (
        <div className="text-label-sm text-destructive" role="alert" data-testid="overview-rename-error">{t('threads.overview.rename.invalid')}</div>
      )}
    </div>
  )
}

/** **Snooze → Until…**: a date and time, later than now. */
function SnoozeUntilField({ title, value, onChange, onSave, onCancel }: {
  title: string
  value: string
  onChange: (value: string) => void
  onSave: (iso: string) => Promise<void>
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const [error, setError] = useState(false)
  const save = () => {
    const iso = fromLocalInputValue(value)
    if (!iso || Date.parse(iso) <= Date.now()) {
      setError(true)
      return
    }
    void onSave(iso)
  }
  return (
    <form className="flex flex-wrap items-center gap-2 pt-1" onSubmit={(e) => { e.preventDefault(); save() }} data-testid="overview-snooze-form">
      <Input
        type="datetime-local"
        value={value}
        onChange={(e) => { onChange(e.target.value); setError(false) }}
        aria-label={t('threads.overview.snooze.label', { title })}
        className="h-7 w-56"
        data-testid="overview-snooze-input"
      />
      <Button type="submit" size="sm" variant="secondary">{t('threads.overview.snooze.save')}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
      {error && <div className="w-full text-label-sm text-destructive" role="alert">{t('threads.overview.snooze.past')}</div>}
    </form>
  )
}

/**
 * **Export…**: a Markdown file named after the title, holding the thread's facts, its latest
 * report and its chat (the chat's own Markdown export). Written on this computer only.
 */
async function exportThread({ thread, projectName, t }: { thread: ThreadRecord; projectName: string; t: (key: string, options?: Record<string, unknown>) => string }) {
  try {
    let chatMarkdown: string | undefined
    if (thread.sessionId) {
      const result = await window.electronAPI.sessionCommand(thread.sessionId, { type: 'exportMarkdown' }) as
        { success: true; markdown: string } | { success: false; error?: string } | undefined
      if (result?.success) chatMarkdown = result.markdown
    }
    const content = threadExportMarkdown({ thread, projectName, chatMarkdown, t })
    const saved = await window.electronAPI.saveTextFile({
      defaultFileName: threadExportFileName(thread.title, t('threads.export.untitled')),
      content,
      title: t('threads.export.dialogTitle'),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    })
    if (!saved) return // cancelled
    toast.success(t('threads.export.saved'), {
      description: saved.filePath,
      action: {
        label: t('sessionMenu.showInFileManager', { fileManager: getFileManagerName() }),
        onClick: () => { void window.electronAPI.showInFolder(saved.filePath) },
      },
    })
  } catch (err) {
    toast.error(t('threads.export.failed'), { description: cleanError(err) })
  }
}
