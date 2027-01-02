/**
 * The threads panel (THR-18, issue #159), at the right of the project chat: the project's threads
 * as the Coding Agent's "The Overview" and "Pin, snooze, color, rename and export", laid out as
 * Claude's project Threads panel.
 *
 * - **Files**: what the project's sessions and threads delivered, newest first (its Library), with
 *   the project's artifacts first (ART-25).
 * - **Waiting on you**: threads that wait on the person (Needs you, Blocked, Failed, Stopped by them),
 *   with what they ask and the buttons to answer; an empty box says what shows there.
 * - Then **Pinned**, **Working**, **Queued**, **Idle** (finished, or stopped by the coordinator),
 *   **Pull requests**, the project's **Chats** (its sessions that are no thread's, with New chat) and
 *   **Resolved**, folded.
 *
 * Search filters by title; the menu sorts (Last activity, Name, Date created), shows a filter (All,
 * Unread, Needs you, Errors, Snoozed) and marks all as read. A row opens its thread; its menu has
 * Open, Rename…, Pin, Snooze, Color, Export…, Resolve / Reopen, Update from base, Apply to my folder
 * and Move back to my folder. The person's marks are kept on the thread in `threads.json`.
 */

import * as React from 'react'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { hostNow } from '@nexgile/ui/host-clock'
import { useProjectArtifacts } from '@/components/projects/ProjectArtifacts'
import { ArtifactPanelContext, openArtifact } from '@/components/artifacts/artifact-open'
import { LiveArtifactGalleryCard } from '@/components/artifacts/LiveArtifactGalleryCard'
import { LiveFileGalleryCard } from '@/components/artifacts/LiveFileGalleryCard'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import {
  ArrowDownToLine,
  BellOff,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleCheckBig,
  CircleDashed,
  CirclePause,
  CircleX,
  Columns3,
  Download,
  ExternalLink,
  FolderInput,
  GitBranch,
  GitMerge,
  ListFilter,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreHorizontal,
  Palette,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { StarSpinner } from '@nexgile/ui'
import { OpenInVsCodeItem } from '@/components/files/OpenInVsCode'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FileName } from '@/components/ui/file-path'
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
import { useAppShellContext } from '@/context/AppShellContext'
import { useShowSideBySide } from './useShowSideBySide'
import { compareAttemptsIds } from '@nexgile/shared/threads/attempts'
import { ProjectPullRequests } from './ProjectPullRequests'
import { ThreadPrBadgeView } from './ThreadPrControls'
import { StackPlaceLine, StackView } from './StackCard'
import { ThreadBudgetLine, ThreadWaitsLine } from './ThreadWaits'
import { ThreadAsks, ThreadQuestion } from './ThreadAsks'
import { OVERVIEW_ASKS_SHOWN } from '@nexgile/shared/threads/approvals'
import { ThreadFolderRequestRow } from './ThreadFolders'
import { ThreadMachineLine, ThreadMemoryLine } from './ThreadOwnMachine'
import { threadStateLabelKey, threadStateLabelValues } from '@nexgile/shared/threads/waits'
import { worktreeKeptText } from '@nexgile/shared/threads/worktrees'
import { useThreadFolderActions } from './thread-folder-actions'
import { tellUpdateFromBase } from './update-from-base'
import { TextWithCode } from './TextWithCode'
import { applyOffered, moveBackDisabledKey, moveBackState } from '@nexgile/shared/threads/review'
import { navigate, routes } from '@/lib/navigate'
import { showFileLabel } from '@/lib/file-place'
import { hostShowsSavedFiles, useRoleAllows } from '@/host'
import { cn } from '@/lib/utils'
import { fromLocalInputValue, toLocalInputValue } from '@/components/projects/schedule-view'
import type { ProjectLibraryEntry } from '@nexgile/shared/projects'
import { THREAD_COLORS, type ProjectThreadsState, type ThreadColor, type ThreadMarksPatch, type ThreadRecord } from '@nexgile/shared/threads/types'
import { requestListKey } from '@nexgile/shared/threads/pull-requests'
import { stackPlaces, stacksIn, type StackPlaceRow } from '@nexgile/shared/threads/stacks'
import { threadState, type ThreadState } from '@nexgile/shared/threads/state'
import { useThreadEditorPlace } from './thread-editor-place'
import {
  THREAD_FILTERS,
  isSnoozed,
  isWaiting,
  lastChangedAt,
  matchesFilter,
  threadExportFileName,
  threadExportMarkdown,
  tomorrowAtNine,
  unreadIds,
  validThreadTitle,
  type ThreadFilter,
} from '@nexgile/shared/threads/overview'
import { unlessTypedOn, useUnchangedSince } from '@/hooks/useTypedOn'
import { chatCopy } from '@/hooks/export-chat'

/** The stripe of each color. */
export const THREAD_COLOR_CLASSES: Record<ThreadColor, string> = {
  red: 'bg-red-500',
  orange: 'bg-orange-500',
  yellow: 'bg-yellow-500',
  green: 'bg-green-500',
  blue: 'bg-blue-500',
  purple: 'bg-purple-500',
}

/** The i18n key of each filter's label. */
const FILTER_LABEL_KEYS: Record<ThreadFilter, string> = {
  all: 'threads.overview.filters.all',
  unread: 'threads.overview.filters.unread',
  needs_you: 'threads.overview.filters.needsYou',
  errors: 'threads.overview.filters.errors',
  snoozed: 'threads.overview.filters.snoozed',
}
/** What the panel says when a filter leaves no thread. */
const FILTER_EMPTY_KEYS: Record<Exclude<ThreadFilter, 'all'>, string> = {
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
function waitReason(thread: ThreadRecord, t: TFunction): string | undefined {
  const state = threadState(thread)
  if (thread.heldBack && state !== 'working' && state !== 'resolved') return thread.heldBack.sets.length > 0 ? t('threads.state.setsOfRules', { count: thread.heldBack.sets.length, names: thread.heldBack.sets.join(', ') }) : undefined
  if (state === 'resolved' || state === 'working' || state === 'queued') return undefined
  if (thread.stopped?.why) return thread.stopped.why
  const report = thread.lastReport?.report
  if (!report) return undefined
  if (report.waitsOn) return report.waitsOn
  return state === 'finished' ? undefined : builtIn(report.summary)
}

/** Each state's mark at the start of a row: the twinkling star while it works (as a chat's), a check once it finished. */
const STATE_ICONS: Record<ThreadState, { icon: React.ComponentType<{ className?: string }>; className: string }> = {
  working: { icon: StarSpinner, className: 'text-accent' },
  queued: { icon: CircleDashed, className: 'text-tertiary' },
  needs_you: { icon: CircleAlert, className: 'text-info' },
  blocked: { icon: CircleAlert, className: 'text-info' },
  failed: { icon: CircleX, className: 'text-destructive' },
  stopped: { icon: CirclePause, className: 'text-secondary' },
  finished: { icon: CircleCheck, className: 'text-success' },
  resolved: { icon: CircleCheckBig, className: 'text-tertiary' },
}

/** A thread's state mark, as its row shows it (its card in the project chat too). */
export function ThreadStateIcon({ thread, className }: { thread: ThreadRecord; className?: string }) {
  const { icon: StateIcon, className: stateClass } = STATE_ICONS[threadState(thread)]
  return <StateIcon className={cn('size-4 shrink-0', stateClass, className)} aria-hidden="true" />
}

/** A plain chat of the project: one of its sessions that is no thread's. */
export interface ProjectChatRow {
  id: string
  name: string
  /** When it last changed (ms) */
  at: number
  working?: boolean
  unread?: boolean
}

type ThreadSort = 'activity' | 'name' | 'created'
type SectionKey = 'files' | 'waiting' | 'pinned' | 'working' | 'queued' | 'idle' | 'stacks' | 'pull_requests' | 'chats' | 'resolved'

interface ThreadsPanelProps {
  workspaceId: string
  projectSlug: string
  projectName: string
  state: ProjectThreadsState
  chats: readonly ProjectChatRow[]
  onOpenThread: (threadId: string) => void
  onOpenChat: (sessionId: string) => void
  /** A new chat in the project (New session in {project}); absent while the project is archived. */
  onNewChat?: () => void
  expanded: boolean
  /** Absent where the panel always fills the page (a phone) */
  onToggleExpand?: () => void
  onClose: () => void
}

/** The threads panel: header (search, sort and show, expand, close), then its groups. */
export function ProjectThreadsPanel({ workspaceId, projectSlug, projectName, state, chats, onOpenThread, onOpenChat, onNewChat, expanded, onToggleExpand, onClose }: ThreadsPanelProps) {
  const { t } = useTranslation()
  const mayStart = useRoleAllows('sessions:create')
  // What is unread is kept once for the workspace: whoever only looks does not clear it for the others
  const mayRead = useRoleAllows('threads:markRead')
  const [filter, setFilter] = useState<ThreadFilter>('all')
  const [sort, setSort] = useState<ThreadSort>('activity')
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [folded, setFolded] = useState<Partial<Record<SectionKey, boolean>>>({ resolved: true })
  const [now, setNow] = useState(hostNow)
  // A snooze's time passing brings its row back without waiting for the next change.
  useEffect(() => {
    const timer = setInterval(() => setNow(hostNow()), 30_000)
    return () => clearInterval(timer)
  }, [])
  // With each change the times are counted anew; the state that the panel opened with already is.
  const counted = useRef(state)
  useEffect(() => {
    if (counted.current === state) return
    counted.current = state
    setNow(hostNow())
  }, [state])

  const threads = state.threads
  const q = query.trim().toLowerCase()
  const order = (list: ThreadRecord[]) => list.sort(
    sort === 'name' ? (a, b) => a.title.localeCompare(b.title, shownLocale())
      : sort === 'created' ? (a, b) => b.createdAt.localeCompare(a.createdAt, shownLocale())
        : (a, b) => lastChangedAt(b).localeCompare(lastChangedAt(a), shownLocale()),
  )
  const shown = threads.filter(thread => matchesFilter(thread, filter, threads, now) && (!q || thread.title.toLowerCase().includes(q)))
  const open = shown.filter(thread => !thread.resolvedAt)
  const waiting = order(open.filter(thread => isWaiting(thread, threads)))
  const pinned = order(open.filter(thread => thread.pinned && !isWaiting(thread, threads)))
  const rest = open.filter(thread => !thread.pinned && !isWaiting(thread, threads))
  const working = order(rest.filter(thread => threadState(thread) === 'working'))
  const queued = order(rest.filter(thread => threadState(thread) === 'queued'))
  const idle = order(rest.filter(thread => threadState(thread) !== 'working' && threadState(thread) !== 'queued'))
  const resolved = order(shown.filter(thread => !!thread.resolvedAt))
  const shownChats = chats
    .filter(chat => !q || chat.name.toLowerCase().includes(q))
    .slice()
    .sort(sort === 'name' ? (a, b) => a.name.localeCompare(b.name, shownLocale()) : (a, b) => b.at - a.at)
  const unread = unreadIds(threads, filter, now)
  const places = React.useMemo(() => stackPlaces(threads), [threads])
  const stacks = React.useMemo(() => stacksIn(threads).filter(parts => parts.some(part => !part.resolvedAt)), [threads])
  const requestUrls = threads.flatMap(thread => thread.pr ? [thread.pr.url] : [])
  const hasPullRequests = requestUrls.length > 0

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
  // THR-17: Compare attempts side by side / Show side by side, beside the chat.
  const showSideBySide = useShowSideBySide(projectSlug)
  const rows = (list: ThreadRecord[]) => (
    <ul className="space-y-0.5">
      {list.map(thread => (
        <OverviewRow
          key={thread.id}
          thread={thread}
          now={now}
          showSnooze={filter === 'snoozed'}
          onOpen={() => onOpenThread(thread.id)}
          onSideBySide={() => showSideBySide(compareAttemptsIds(thread, threads))}
          onMarks={(patch) => setMarks(thread, patch)}
          onExport={() => void exportThread({ thread, projectName, t })}
          workspaceId={workspaceId}
          projectSlug={projectSlug}
          threads={threads}
          place={places.get(thread.id)}
        />
      ))}
    </ul>
  )
  const section = (key: SectionKey, label: string, count: number, body: React.ReactNode, extra?: React.ReactNode) => (
    <section key={key} data-overview-group={key} aria-label={label}>
      <div className="flex items-center gap-1 px-1">
        <button
          type="button"
          className="flex min-w-0 items-center gap-1 rounded-sm px-1 py-0.5 text-label-sm font-medium text-secondary hover:text-foreground"
          aria-expanded={!folded[key]}
          onClick={() => setFolded(prev => ({ ...prev, [key]: !prev[key] }))}
        >
          <span>{label}</span>
          <span className="tabular-nums text-tertiary">· {count}</span>
          <ChevronDown className={cn('size-3.5 text-tertiary transition-transform duration-micro', folded[key] && '-rotate-90')} aria-hidden="true" />
        </button>
        <span className="flex-1" />
        {extra}
      </div>
      {!folded[key] && <div className="mt-1">{body}</div>}
    </section>
  )
  const nothing = threads.length === 0 && chats.length === 0

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="threads-panel">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-separator pr-2 pl-4">
        <h2 className="min-w-0 flex-1 truncate text-label font-medium text-foreground">{t('threads.tab.threads')}</h2>
        <IconButton
          tooltipSide="bottom"
          size="md"
          aria-label={t('projectWorkspace.searchThreads')}
          tooltip
          aria-pressed={searching}
          icon={<Search className="size-4" />}
          onClick={() => { setSearching(on => !on); setQuery('') }}
          data-testid="threads-panel-search"
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton tooltipSide="bottom" size="md" aria-label={t('projectWorkspace.sortAndShow')} tooltip icon={<ListFilter className="size-4" />} data-testid="threads-panel-menu" />
          </DropdownMenuTrigger>
          <StyledDropdownMenuContent align="end" minWidth="min-w-52">
            <div className="px-2 pt-1 pb-0.5 text-label-sm text-tertiary">{t('projectWorkspace.sortBy')}</div>
            {(['activity', 'name', 'created'] as const).map(key => (
              <StyledDropdownMenuItem key={key} onClick={() => setSort(key)} data-sort={key}>
                <span className="flex-1">{key === 'activity' ? t('projectWorkspace.sortActivity') : key === 'name' ? t('projectsPage.sortName') : t('projectsPage.sortCreated')}</span>
                {sort === key && <CheckCheck className="size-3.5" />}
              </StyledDropdownMenuItem>
            ))}
            <StyledDropdownMenuSeparator />
            <div className="px-2 pt-1 pb-0.5 text-label-sm text-tertiary">{t('threads.overview.filters.label')}</div>
            {THREAD_FILTERS.map(f => (
              <StyledDropdownMenuItem key={f} onClick={() => setFilter(f)} data-filter={f}>
                <span className="flex-1">{t(FILTER_LABEL_KEYS[f])}</span>
                {filter === f && <CheckCheck className="size-3.5" />}
              </StyledDropdownMenuItem>
            ))}
            {unread.length > 0 && mayRead && (
              <>
                <StyledDropdownMenuSeparator />
                <StyledDropdownMenuItem onClick={() => void markRead(unread)} data-testid="overview-mark-all-read">
                  <CheckCheck className="h-3.5 w-3.5" />
                  <span className="flex-1">{t('threads.overview.markAllRead')}</span>
                </StyledDropdownMenuItem>
              </>
            )}
          </StyledDropdownMenuContent>
        </DropdownMenu>
        {onToggleExpand && (
          <IconButton
            tooltipSide="bottom"
            size="md"
            aria-label={t(expanded ? 'projectWorkspace.collapse' : 'projectWorkspace.expand')}
            tooltip
            icon={expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            onClick={onToggleExpand}
            data-testid="threads-panel-expand"
          />
        )}
        <IconButton tooltipSide="bottom" size="md" aria-label={t('common.close')} tooltip icon={<X className="size-4" />} onClick={onClose} data-testid="threads-panel-close" />
      </header>
      {searching && (
        <div className="shrink-0 border-b border-separator px-4 py-2">
          <div className="flex h-8 items-center gap-1.5 rounded-lg border border-[color:var(--border-control)] bg-background px-2 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-1 has-[input:focus-visible]:outline-focus">
            <Search className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setQuery(''); setSearching(false) } }}
              placeholder={t('projectWorkspace.searchThreads')}
              aria-label={t('projectWorkspace.searchThreads')}
              className="min-w-0 flex-1 bg-transparent text-label outline-none placeholder:text-tertiary"
              data-testid="threads-panel-search-input"
            />
          </div>
        </div>
      )}
      {/* A filter stays on once its menu is closed: without this line a queued thread just seems to be gone */}
      {filter !== 'all' && !nothing && (
        <div className="flex min-h-9 shrink-0 items-center gap-2 border-b border-separator py-1 pr-2 pl-4 text-label-sm text-secondary" data-testid="threads-panel-filter">
          <span className="min-w-0 flex-1 truncate" role="status">
            {threads.some(thread => matchesFilter(thread, filter, threads, now))
              ? t('threads.overview.filters.showing', { filter: t(FILTER_LABEL_KEYS[filter]) })
              : t(FILTER_EMPTY_KEYS[filter])}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setFilter('all')} data-testid="threads-panel-filter-clear">
            {t('threads.overview.filters.showAll')}
          </Button>
        </div>
      )}
      <div className="relative min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4" data-testid="project-overview">
        {nothing ? (
          <div className="pane-empty min-h-full gap-3 px-2 py-4 text-label text-tertiary" data-testid="project-overview-empty">
            {t('threads.overview.empty')}
            {/* A new project's way to its first chat (the Chats group, with New chat, shows once there is one) */}
            {onNewChat && mayStart && (
              <Button size="sm" variant="secondary" onClick={onNewChat} data-testid="threads-panel-new-chat">
                <Plus className="size-3.5" aria-hidden="true" />
                {t('projectWorkspace.newChat')}
              </Button>
            )}
          </div>
        ) : (
          <>
            <DeliveredFiles workspaceId={workspaceId} projectSlug={projectSlug} reloadKey={threads.map(thread => thread.lastReport?.at ?? '').join('|')} folded={!!folded.files} onToggle={() => setFolded(prev => ({ ...prev, files: !prev.files }))} />
            {(filter === 'all' || waiting.length > 0) && section('waiting', t('projectWorkspace.waitingOnYou'), waiting.length, waiting.length > 0 ? rows(waiting) : (
              <div className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-label text-tertiary" data-testid="threads-panel-waiting-empty">
                {t('projectWorkspace.waitingEmpty')}
              </div>
            ))}
            {pinned.length > 0 && section('pinned', t('threads.overview.pinned'), pinned.length, rows(pinned))}
            {working.length > 0 && section('working', t('threads.state.working'), working.length, rows(working))}
            {queued.length > 0 && section('queued', t('threads.state.queued'), queued.length, rows(queued))}
            {idle.length > 0 && section('idle', t('projectWorkspace.idle'), idle.length, rows(idle))}
            {stacks.length > 0 && section('stacks', t('threads.stack.stacks'), stacks.length, (
              <ul className="space-y-2" data-testid="threads-panel-stacks">
                {stacks.map(parts => (
                  <li key={parts.at(-1)!.id} className="rounded-md px-3 py-2.5 text-label inset-ring inset-ring-border">
                    <StackView parts={parts} state={state} workspaceId={workspaceId} projectSlug={projectSlug} onOpen={onOpenThread} />
                  </li>
                ))}
              </ul>
            ))}
            {hasPullRequests && section('pull_requests', t(requestListKey(requestUrls)), requestUrls.length, (
              <ProjectPullRequests workspaceId={workspaceId} projectSlug={projectSlug} state={state} places={places} />
            ))}
            {section('chats', t('projectWorkspace.chats'), shownChats.length, shownChats.length > 0 ? (
              <ul className="space-y-0.5" data-testid="threads-panel-chats">
                {shownChats.map(chat => (
                  <ChatRow key={chat.id} chat={chat} now={now} onOpen={() => onOpenChat(chat.id)} />
                ))}
              </ul>
            ) : (
              <div className="px-2 py-1 text-label-sm text-tertiary">{mayStart ? t('projectWorkspace.noChats') : t('projectWorkspace.noChatsViewer')}</div>
            ), onNewChat && mayStart && (
              <Button size="sm" variant="ghost" onClick={onNewChat} data-testid="threads-panel-new-chat">
                <Plus className="size-3.5" aria-hidden="true" />
                {t('projectWorkspace.newChat')}
              </Button>
            ))}
            {resolved.length > 0 && section('resolved', t('threads.state.resolved'), resolved.length, rows(resolved))}
            {q && waiting.length + pinned.length + working.length + queued.length + idle.length + resolved.length + shownChats.length === 0 && (
              <div className="px-2 text-center text-label text-tertiary" data-testid="overview-filter-empty">{t('projectWorkspace.noMatches')}</div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/**
 * **Files**: what the project's sessions and threads delivered (its Library's produced files),
 * newest first, as cards in a row; a card opens its file. Each card previews what it is, as the
 * Creations gallery does: an artifact its paper or captured picture (`LiveArtifactGalleryCard`), an
 * image the picture, a Markdown or other text file its first lines (`LiveFileGalleryCard`).
 */
function DeliveredFiles({ workspaceId, projectSlug, reloadKey, folded, onToggle }: { workspaceId: string; projectSlug: string; reloadKey: string; folded: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  const { onOpenFile } = useAppShellContext()
  // ART-25: the project's artifacts come first, newest change first; a card opens the viewer
  const artifactEntries = useProjectArtifacts(workspaceId, projectSlug, reloadKey)
  const artifacts = useMemo(() => (artifactEntries ?? []).slice(0, 20).map(entry => entry.artifact), [artifactEntries])
  const artifactPanel = React.useContext(ArtifactPanelContext)
  const ago = useAgo()
  const [entries, setEntries] = useState<ProjectLibraryEntry[]>([])
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let cancelled = false
    window.electronAPI.listProjectLibrary(workspaceId, projectSlug)
      .then(list => { if (!cancelled) setEntries(Array.isArray(list) ? list : []) })
      .catch(() => { if (!cancelled) setEntries([]) })
    return () => { cancelled = true }
  }, [workspaceId, projectSlug, reloadKey])
  const delivered = useMemo(
    () => entries.filter(entry => entry.origin === 'produced' && entry.kind === 'file').sort((a, b) => b.copiedAt - a.copiedAt).slice(0, 20),
    [entries],
  )
  if (delivered.length === 0 && artifacts.length === 0) return null
  const now = hostNow()
  return (
    <section aria-label={t('projectLibrary.title')} data-testid="threads-panel-files">
      <button
        type="button"
        className="flex items-center gap-1 rounded-sm px-2 py-0.5 text-label-sm font-medium text-secondary hover:text-foreground"
        aria-expanded={!folded}
        onClick={onToggle}
      >
        <span>{t('projectLibrary.title')}</span>
        <ChevronDown className={cn('size-3.5 text-tertiary transition-transform duration-micro', folded && '-rotate-90')} aria-hidden="true" />
      </button>
      {!folded && (
        // Each card shows what it is, as the Creations gallery does: an artifact its paper preview or
        // captured picture, an image the picture, a text file its first lines
        <div ref={scroller} className="mt-1.5 flex items-start gap-3 overflow-x-auto px-1 pb-1 pt-0.5">
          {artifacts.map(artifact => (
            <div key={`artifact:${artifact.id}`} className="w-36 shrink-0" data-overview-artifact={artifact.id}>
              <LiveArtifactGalleryCard
                workspaceId={workspaceId}
                artifact={artifact}
                onOpen={() => openArtifact({ id: artifact.id }, artifactPanel)}
              />
            </div>
          ))}
          {delivered.map(entry => {
            const when = ago(new Date(entry.copiedAt).toISOString(), now)
            return (
              <div key={entry.id} className="w-36 shrink-0" data-library-file={entry.name}>
                <LiveFileGalleryCard
                  path={entry.absolutePath}
                  name={entry.name}
                  sizeBytes={entry.sizeBytes}
                  changedAt={entry.copiedAt}
                  when={when}
                  title={entry.threadTitle ? t('projectLibrary.fromThread', { title: entry.threadTitle }) : entry.name}
                  label={`${entry.name}, ${when}`}
                  onOpen={() => onOpenFile(entry.absolutePath)}
                />
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

/** A plain chat of the project: its title, when it last changed, and a spinner while it works. */
function ChatRow({ chat, now, onOpen }: { chat: ProjectChatRow; now: number; onOpen: () => void }) {
  const ago = useAgo()
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-label transition-colors duration-micro hover:bg-fill-hover"
        data-chat-session={chat.id}
      >
        {chat.working
          ? <StarSpinner className="size-4 text-accent" />
          : <MessageSquare className="size-4 shrink-0 text-tertiary" aria-hidden="true" />}
        <span className="min-w-0 flex-1 truncate" title={chat.name}>{chat.name}</span>
        {chat.unread && <span className="size-2 shrink-0 rounded-full bg-accent" aria-hidden="true" />}
        <span className="shrink-0 text-label-sm tabular-nums text-tertiary">{ago(new Date(chat.at).toISOString(), now)}</span>
      </button>
    </li>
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
  onOpen: () => void
  /** THR-17: its attempts side by side, or the thread alone (more can be added there). */
  onSideBySide: () => void
  onMarks: (patch: ThreadMarksPatch) => Promise<boolean>
  onExport: () => void
  /** THR-10: for its waits line and its budget's Approve / Deny. */
  workspaceId: string
  projectSlug: string
  threads: readonly ThreadRecord[]
  place: StackPlaceRow | undefined
}

function OverviewRow({ thread, now, showSnooze, onOpen, onSideBySide, onMarks, onExport, workspaceId, projectSlug, threads, place }: RowProps) {
  const { t } = useTranslation()
  const ago = useAgo()
  const [renaming, setRenaming] = useState(false)
  const [snoozeUntil, setSnoozeUntil] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const state = threadState(thread)
  const reason = waitReason(thread, t)
  const snoozed = isSnoozed(thread, now)
  // THR-11: Apply to my folder and Move back to my folder; a refusal is a red line until the next try.
  const folderActions = useThreadFolderActions(workspaceId, projectSlug, thread, (sessionId, goFromHere) => { goFromHere(routes.view.allSessions(sessionId)) })
  const moveBack = moveBackState(thread)
  const hasWorktree = !!thread.worktree && !thread.worktreeRemovedAt
  const editorPlace = useThreadEditorPlace(thread)
  const mayMark = useRoleAllows('threads:setThreadMarks')
  const mayChange = useRoleAllows('threads:resolveThread')
  const summary = state === 'finished' && !reason ? builtIn(thread.lastReport?.report.summary) : undefined
  const { icon: StateIcon, className: stateClass } = STATE_ICONS[state]
  const run = (action: 'resolveThread' | 'reopenThread' | 'updateFromBase') => {
    setBusy(true)
    const { threads } = window.electronAPI
    const done: Promise<unknown> = action === 'updateFromBase'
      ? threads.updateFromBase(workspaceId, projectSlug, thread.id).then(result => tellUpdateFromBase(t, result, thread))
      : threads[action](workspaceId, projectSlug, thread.id)
    void done
      .catch((err: unknown) => toast.error(t('threads.card.actionFailed'), { description: cleanError(err) }))
      .finally(() => setBusy(false))
  }
  return (
    // On a phone what follows the title has the row's whole width: beside the time and the menu an ask had half of it
    <li
      className="group relative flex min-h-10 items-start gap-2.5 rounded-lg in-data-compact:flex-wrap in-data-compact:items-center in-data-compact:gap-y-1 py-2 pr-1.5 pl-2.5 text-label transition-colors duration-micro hover:bg-fill-hover has-[[data-state=open]]:bg-fill-hover"
      data-thread-id={thread.id}
      data-thread-state={state}
      data-unread={thread.unread ? 'true' : undefined}
      data-pinned={thread.pinned ? 'true' : undefined}
    >
      <ThreadColorStripe color={thread.color} />
      <span className="mt-0.5 shrink-0 in-data-compact:mt-0" role="img" aria-label={t(threadStateLabelKey(thread), threadStateLabelValues(thread))} title={t(threadStateLabelKey(thread), threadStateLabelValues(thread))}>
        <StateIcon className={cn('size-4', stateClass)} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1 space-y-1 in-data-compact:contents in-data-compact:[&>:first-child]:min-w-0 in-data-compact:[&>:first-child]:flex-1">
        {renaming ? (
          <RenameField
            title={thread.title}
            onSave={title => onMarks({ title })}
            onSaved={() => setRenaming(false)}
            onCancel={() => setRenaming(false)}
          />
        ) : (
          <div className="flex min-w-0 items-center gap-1.5">
            {thread.pinned && <Pin className="size-3 shrink-0 text-tertiary" role="img" aria-label={t('threads.overview.pinMark')} data-testid="overview-pin-mark" />}
            <button type="button" dir="auto" className="min-w-0 truncate text-left font-medium text-foreground after:absolute after:inset-0 after:content-[''] @max-mobile/shell:line-clamp-2 @max-mobile/shell:whitespace-normal @max-mobile/shell:wrap-anywhere" onClick={onOpen} title={thread.title} data-testid="overview-row-title">
              {thread.title}
            </button>
            {thread.unread && (
              <span className="size-2 shrink-0 rounded-full bg-accent" role="img" aria-label={t('threads.overview.unread')} data-testid="overview-unread-dot" />
            )}
          </div>
        )}
        {/* What follows takes clicks of its own above the row's title button (its after: covers the row) */}
        <div className="relative space-y-1 empty:hidden in-data-compact:order-1 in-data-compact:min-w-0 in-data-compact:basis-full in-data-compact:pl-6.5">
          {/* THR-16: its pull request's state as a badge. */}
          {thread.pr && (
            <div className="flex flex-wrap gap-1" data-testid="overview-row-pr">
              <ThreadPrBadgeView pr={thread.pr} />
            </div>
          )}
          {/* PRQ-10: which part of a stack it is, and what it waits for. */}
          <StackPlaceLine row={place} />
          {reason && <div dir="auto" className="line-clamp-2 text-label-sm text-secondary" data-testid="overview-row-reason"><TextWithCode text={reason} /></div>}
          {summary && <div dir="auto" className="line-clamp-2 text-label-sm text-tertiary" data-testid="overview-row-summary"><TextWithCode text={summary} /></div>}
          {/* THR-05: its branch, or why its worktree was kept or that it was removed */}
          <ThreadWorktreeLine thread={thread} />
          {/* MCH-2: the machine that it has for itself, and what it wants to remember */}
          <ThreadMachineLine thread={thread} />
          <ThreadMemoryLine thread={thread} onOpen={onOpen} />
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
                ? t('threads.overview.snooze.untilTime', { time: new Date(thread.snoozed.until).toLocaleString(shownLocale()) })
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
              onSave={async (iso) => { if (await onMarks({ snooze: { until: iso } })) setSnoozeUntil(unlessTypedOn<string | null>(snoozeUntil, null)) }}
              onCancel={() => setSnoozeUntil(null)}
            />
          )}
        </div>
      </div>
      <span className="relative mt-0.5 shrink-0 text-label-sm tabular-nums text-tertiary in-data-compact:mt-0" title={new Date(lastChangedAt(thread)).toLocaleString(shownLocale())}>
        {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : ago(lastChangedAt(thread), now)}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            size="sm"
            className="relative opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
            aria-label={t('threads.overview.actions', { title: thread.title })}
            icon={<MoreHorizontal className="size-4" />}
            data-testid="overview-row-menu"
          />
        </DropdownMenuTrigger>
        {/* Rename and Snooze until open a field in the row: the closing menu leaves the keyboard to it, not to its own button */}
        <StyledDropdownMenuContent align="end" onCloseAutoFocus={(e) => { if (renaming || snoozeUntil !== null) e.preventDefault() }}>
          <StyledDropdownMenuItem onClick={onOpen} data-testid="overview-menu-open">
            <ExternalLink className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.overview.menu.open')}</span>
          </StyledDropdownMenuItem>
          <StyledDropdownMenuItem onClick={onSideBySide} data-testid={thread.attempt ? 'overview-menu-compare-attempts' : 'overview-menu-side-by-side'}>
            <Columns3 className="h-3.5 w-3.5" />
            <span className="flex-1">{t(thread.attempt ? 'threads.overview.menu.compareAttempts' : 'threads.overview.menu.sideBySide')}</span>
          </StyledDropdownMenuItem>
          <OpenInVsCodeItem place={editorPlace} />
          {mayMark && (
            <>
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
                    <StyledDropdownMenuItem onClick={() => void onMarks({ snooze: { until: tomorrowAtNine(new Date(hostNow())).toISOString() } })} data-testid="overview-snooze-tomorrow">
                      {t('threads.overview.snooze.tomorrow')}
                    </StyledDropdownMenuItem>
                    <StyledDropdownMenuItem onClick={() => setSnoozeUntil(toLocalInputValue(tomorrowAtNine(new Date(hostNow())).getTime()))} data-testid="overview-snooze-until">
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
            </>
          )}
          <StyledDropdownMenuItem onClick={onExport} data-testid="overview-menu-export">
            <Download className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.overview.menu.export')}</span>
          </StyledDropdownMenuItem>
          {mayChange && (
            <>
              <StyledDropdownMenuSeparator />
              {thread.resolvedAt ? (
                // THR-11: a thread moved back to the person's folder is an ordinary chat now: no Reopen.
                !thread.movedToFolderAt && (
                  <StyledDropdownMenuItem disabled={busy} onClick={() => run('reopenThread')} data-testid="thread-reopen">
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span className="flex-1">{t('threads.row.reopen')}</span>
                  </StyledDropdownMenuItem>
                )
              ) : thread.sessionId && (
                <StyledDropdownMenuItem disabled={busy} onClick={() => run('resolveThread')} data-testid="thread-resolve">
                  <CircleCheckBig className="h-3.5 w-3.5" />
                  <span className="flex-1">{t('threads.row.resolve')}</span>
                </StyledDropdownMenuItem>
              )}
              {!thread.resolvedAt && hasWorktree && !thread.running && (
                <StyledDropdownMenuItem disabled={busy} onClick={() => run('updateFromBase')} data-testid="thread-update-from-base">
                  <GitMerge className="h-3.5 w-3.5" />
                  <span className="flex-1">{t('threads.row.updateFromBase')}</span>
                </StyledDropdownMenuItem>
              )}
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
            </>
          )}
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </li>
  )
}

/** A field that a menu's item opened has the keyboard, with its text selected. */
function useFieldFromMenu() {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // Once the click's own events are over: the menu, which holds the keyboard while it is open, has let go of it then
    const timer = setTimeout(() => { ref.current?.focus(); ref.current?.select() }, 0)
    return () => clearTimeout(timer)
  }, [])
  return ref
}

/** **Rename…**: the title as a text field. Enter saves, Escape leaves it as it was. */
function RenameField({ title, onSave, onSaved, onCancel }: { title: string; onSave: (title: string) => Promise<boolean>; onSaved: () => void; onCancel: () => void }) {
  const { t } = useTranslation()
  const id = useId()
  const [value, setValue] = useState(title)
  const [invalid, setInvalid] = useState(false)
  const ref = useFieldFromMenu()
  const valueSince = useUnchangedSince(value)
  const save = async () => {
    const valid = validThreadTitle(value)
    if (!valid) {
      setInvalid(true)
      return
    }
    const isTitleOfThen = valueSince()
    if (await onSave(valid) && isTitleOfThen()) onSaved()
  }
  return (
    <div className="space-y-1">
      <Input
        ref={ref}
        value={value}
        onChange={(e) => { setValue(e.target.value); setInvalid(false) }}
        enterKeyHint="done"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void save() }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() }
        }}
        aria-label={t('threads.overview.rename.label', { title })}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        className="h-7"
        data-testid="overview-rename-input"
      />
      {invalid && (
        <div id={`${id}-error`} className="text-label-sm text-destructive" role="alert" data-testid="overview-rename-error">{t('threads.overview.rename.invalid')}</div>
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
  const ref = useFieldFromMenu()
  const [error, setError] = useState(false)
  const save = () => {
    const iso = fromLocalInputValue(value)
    if (!iso || Date.parse(iso) <= hostNow()) {
      setError(true)
      return
    }
    void onSave(iso)
  }
  return (
    <form className="flex flex-wrap items-center gap-2 pt-1" onSubmit={(e) => { e.preventDefault(); save() }} data-testid="overview-snooze-form">
      <Input
        ref={ref}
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
      const result = await chatCopy(thread.sessionId, 'markdown')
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
      action: hostShowsSavedFiles() ? {
        label: showFileLabel(t),
        onClick: () => { void window.electronAPI.showInFolder(saved.filePath) },
      } : undefined,
    })
  } catch (err) {
    toast.error(t('threads.export.failed'), { description: cleanError(err) })
  }
}

/** THR-05: where a thread works: its branch (the worktree on hover), or why its worktree was kept or that it was removed. */
function ThreadWorktreeLine({ thread }: { thread: ThreadRecord }) {
  const { t } = useTranslation()
  if (!thread.branch) return null
  const kept = worktreeKeptText(thread)
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-label-sm text-tertiary" data-testid="thread-worktree">
      <span className="flex min-w-0 items-center gap-1" title={thread.worktree ? t('threads.worktree.where', { worktree: thread.worktree, branch: thread.branch }) : undefined}>
        <GitBranch className="size-3 shrink-0" aria-hidden="true" />
        <span className="flex min-w-0 font-mono" title={thread.worktree ? undefined : thread.branch} data-thread-branch={thread.branch}><FileName name={thread.branch} /></span>
      </span>
      {kept && <span className="text-secondary" data-testid="thread-worktree-kept" data-kept-reason={thread.worktreeKept?.reason}>{t(kept.key, kept.values)}</span>}
      {!kept && thread.worktreeRemovedAt && <span data-testid="thread-worktree-removed">{t('threads.worktree.removed')}</span>}
    </div>
  )
}
