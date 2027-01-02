/**
 * ChatHeader — the chat panel's header (design spec §7.3).
 *
 * Desktop: status glyph · title (click to rename) · "workspace · folder" · PR chip (Coding mode) ·
 * label chips · Info · Share · ⋯ · close. Session metadata lives here rather than in a badge row
 * above the composer.
 *
 * Compact shell: back · status glyph · title · ⋯. The drawer behind ⋯ also holds Session info and
 * Share, and the status glyph opens it on its Status pane. The panel's close button is dropped:
 * back closes the same panel.
 */

import * as React from 'react'
import { PopupPortalContainer } from '@nexgile/ui'
import { useSessionHeaderPopup } from './useSessionHeaderPopup'
import { useAtom, useAtomValue } from 'jotai'
import { browserDockSessionsAtom } from '@/atoms/browser-dock'
import { btwPaneSessionsAtom } from '@/atoms/editor-commands'
import { sourceControlDockSessionsAtom } from '@/atoms/source-control-dock'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Info, List, MoreHorizontal, Pencil } from 'lucide-react'
import { PanelHeaderCenterButton } from '@/components/ui/PanelHeaderCenterButton'
import { RenameDialog } from '@/components/ui/rename-dialog'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent } from '@/components/ui/styled-dropdown'
import { useAppShellContext } from '@/context/AppShellContext'
import type { SessionMeta } from '@/atoms/sessions'
import { navigate, routes } from '@/lib/navigate'
import { projectsAtom } from '@/atoms/projects'
import { useMayChangeChat } from '@/host'
import { useOpenTaskEditor } from '@/hooks/useOpenTaskEditor'
import { useSessionActions } from '@/hooks/useSessionActions'
import { cn } from '@/lib/utils'
import { getSessionStatus } from '@/utils/session'
import { normalizeSessionModeSlug } from '@nexgile/shared/modes'
import { modeNameForSlug } from '../input/mode-text'
import { PanelHeader } from '../PanelHeader'
import { SessionMenu } from '../SessionMenu'
import { CompactSessionMenu } from '../CompactSessionMenu'
import { SessionInfoPopover } from '../SessionInfoPopover'
import { deriveSelectionFlags } from '../input/use-working-directory-state'
import { ChatHeaderStatusButton } from './ChatHeaderStatusButton'
import { ChatHeaderLabels } from './ChatHeaderLabels'
import { ChatExportMenu } from './ChatExportMenu'
import { ShareChatButton } from '@/components/chat-share/ShareChatButton'
import { TalkButton } from './TalkButton'
import { ChatToCloudButton } from '@/components/chat-to-cloud/ChatToCloudButton'
import { ChatToComputerButton } from '@/components/chat-to-computer/ChatToComputerButton'
import { useOpenChatToCloud } from '@/hooks/useChatsToCloud'
import { chatSharePaneAtom } from '@/atoms/chat-share'
import { lookBackPaneAtom } from '@/atoms/look-back'
import { chatToCloudPaneAtom } from '@/atoms/chats-to-cloud'
import { CHAT_HEADER_CODING_MAX_LABELS } from './label-strip-layout'
import { ChatHeaderPrChip } from './pr-watch/ChatHeaderPrChip'
import { isPrWatchVisible, type PrEntry, type PrMergeMethod, type PrWatchState } from './pr-watch/pr-watch-state'
import type { PrAutoFixView, PrAutoMergeChange, PrWatchNav } from '@/hooks/usePrWatch'

export interface ChatHeaderProps {
  sessionId: string
  /** Session metadata. Without it the header shows only the title. */
  item?: SessionMeta
  title: string
  /** Shimmer while the title is being regenerated */
  isRegeneratingTitle?: boolean
  /** Published viewer link; the loaded session can know it before the metadata does */
  sharedUrl?: string | null
  workingDirectory?: string
  sessionFolderPath?: string
  /** The active pull request; shown only for Coding-mode sessions, on the desktop layout */
  prWatch?: PrWatchState
  /** The session's PRs (branch PR + pinned PRs); with more than one the chip shows "+N" and the card its tabs */
  prWatchNav?: PrWatchNav
  /** Where the active PR came from — only `bound` PRs get an Unpin action */
  prWatchActiveOrigin?: PrEntry['origin']
  onRefreshPrWatch?: () => void
  /** Remove the active (bound) PR from the session */
  onUnbindPr?: (ref: string) => void
  /** Toggle GitHub auto-merge on the active PR; resolves with GitHub's answer */
  onSetPrAutoMerge?: (ref: string, enabled: boolean, method?: PrMergeMethod) => Promise<PrAutoMergeChange>
  /** Auto-fix (the card's Fix toggle) for the active PR */
  prWatchAutoFix?: PrAutoFixView
  onSetPrAutoFix?: (enabled: boolean) => void
  /** The PR card opened or closed (details load while it is open) */
  onPrCardOpenChange?: (open: boolean) => void
  /**
   * What the chat page shows beside the transcript besides the side panes the header knows of: a
   * preview or the session details panel (`pane`)
   */
  besideTranscript?: 'pane'
  /** The session details panel is shown, as a column or popped up (the button reads pressed) */
  sessionDetailsShown?: boolean
  /** The Session details button: the chat page shows or hides the panel, as its room allows */
  onToggleSessionDetails?: () => void
  /** On a phone: rows of the chat's menu for what a wide window has in its title bar; undefined where the server offers none */
  onShowBrowser?: () => void
  onShowTerminal?: () => void
}

type DrawerState = { open: boolean; view: 'root' | 'status' }

function sameFields<T extends object>(a: T | undefined, b: T | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  const keys = Object.keys(a) as Array<keyof T>
  return keys.length === Object.keys(b).length && keys.every(key => Object.is(a[key], b[key]))
}

/**
 * ChatPage re-renders on every streamed delta, and each delta also writes a fresh (field-for-field equal)
 * session-meta object. Comparing the meta by fields lets the header skip those renders.
 */
function sameHeaderProps(prev: ChatHeaderProps, next: ChatHeaderProps): boolean {
  return prev.sessionId === next.sessionId
    && prev.title === next.title
    && prev.isRegeneratingTitle === next.isRegeneratingTitle
    && prev.sharedUrl === next.sharedUrl
    && prev.workingDirectory === next.workingDirectory
    && prev.sessionFolderPath === next.sessionFolderPath
    && prev.prWatch === next.prWatch
    && prev.prWatchNav === next.prWatchNav
    && prev.prWatchActiveOrigin === next.prWatchActiveOrigin
    && prev.onRefreshPrWatch === next.onRefreshPrWatch
    && prev.onUnbindPr === next.onUnbindPr
    && prev.onSetPrAutoMerge === next.onSetPrAutoMerge
    && prev.prWatchAutoFix === next.prWatchAutoFix
    && prev.onSetPrAutoFix === next.onSetPrAutoFix
    && prev.onPrCardOpenChange === next.onPrCardOpenChange
    && prev.besideTranscript === next.besideTranscript
    && prev.sessionDetailsShown === next.sessionDetailsShown
    && prev.onToggleSessionDetails === next.onToggleSessionDetails
    && prev.onShowBrowser === next.onShowBrowser
    && prev.onShowTerminal === next.onShowTerminal
    && sameFields(prev.item, next.item)
}

export const ChatHeader = React.memo(function ChatHeader({
  sessionId,
  item: metaItem,
  title,
  isRegeneratingTitle,
  sharedUrl,
  workingDirectory,
  sessionFolderPath,
  prWatch,
  prWatchNav,
  prWatchActiveOrigin,
  onRefreshPrWatch,
  onUnbindPr,
  onSetPrAutoMerge,
  prWatchAutoFix,
  onSetPrAutoFix,
  onPrCardOpenChange,
  besideTranscript,
  sessionDetailsShown = false,
  onToggleSessionDetails,
  onShowBrowser,
  onShowTerminal,
}: ChatHeaderProps) {
  const { t } = useTranslation()
  const {
    isCompactMode,
    leadingAction,
    rightSidebarButton,
    sessionStatuses = [],
    labels = [],
    onRenameSession,
    onFlagSession,
    onUnflagSession,
    onArchiveSession,
    onUnarchiveSession,
    onMarkSessionUnread,
    onSessionStatusChange,
    onSessionLabelsChange,
    onDeleteSession,
  } = useAppShellContext()
  const compact = !!isCompactMode
  const browserDockOpen = useAtomValue(browserDockSessionsAtom).has(sessionId)
  const popup = useSessionHeaderPopup(browserDockOpen && !compact, sessionId)
  const btwPaneOpen = useAtomValue(btwPaneSessionsAtom).has(sessionId)
  const sourceControlOpen = useAtomValue(sourceControlDockSessionsAtom).has(sessionId)
  // Going on in the cloud (CLI-5): the desktop app only
  const [toCloudPane, setToCloudPane] = useAtom(chatToCloudPaneAtom)
  const openToCloud = useOpenChatToCloud()
  const toggleToCloud = React.useCallback(() => (toCloudPane === sessionId ? setToCloudPane(null) : openToCloud(sessionId)), [toCloudPane, sessionId, setToCloudPane, openToCloud])
  // Sharing the chat (SHW-4): a cloud workspace only
  const [sharePane, setSharePane] = useAtom(chatSharePaneAtom)
  const isLookedBackAt = useAtomValue(lookBackPaneAtom) === sessionId
  const toggleShare = React.useCallback(() => setSharePane(open => (open === sessionId ? null : sessionId)), [sessionId, setSharePane])
  // A pane docked beside the transcript (browser, side question, source control) starts under the title row
  const sidePaneOpen = browserDockOpen || btwPaneOpen || sourceControlOpen || toCloudPane === sessionId || sharePane === sessionId || isLookedBackAt

  const item = React.useMemo(() => {
    if (!metaItem || !sharedUrl || metaItem.sharedUrl === sharedUrl) return metaItem
    return { ...metaItem, sharedUrl }
  }, [metaItem, sharedUrl])

  // ── Session actions (shared by the desktop ⋯ menu and the compact drawer) ──
  const mayRename = useMayChangeChat()
  const [renameOpen, setRenameOpen] = React.useState(false)
  const [renameValue, setRenameValue] = React.useState('')
  const openRename = React.useCallback(() => {
    setRenameValue(title)
    setRenameOpen(true)
  }, [title])
  const submitRename = React.useCallback(() => {
    const next = renameValue.trim()
    if (next && next !== title) onRenameSession(sessionId, next)
    setRenameOpen(false)
  }, [renameValue, title, onRenameSession, sessionId])

  const handleLabelsChange = React.useCallback((next: string[]) => {
    onSessionLabelsChange?.(sessionId, next)
  }, [onSessionLabelsChange, sessionId])
  const handleStatusChange = React.useCallback((statusId: string) => {
    onSessionStatusChange(sessionId, statusId)
  }, [onSessionStatusChange, sessionId])
  const handleFlag = React.useCallback(() => onFlagSession(sessionId), [onFlagSession, sessionId])
  const handleUnflag = React.useCallback(() => onUnflagSession(sessionId), [onUnflagSession, sessionId])
  const { handleArchiveWithToast, handleUnarchiveWithToast } = useSessionActions({
    onArchive: onArchiveSession,
    onUnarchive: onUnarchiveSession,
    onDelete: onDeleteSession,
  })
  const handleArchive = React.useCallback(() => handleArchiveWithToast(sessionId), [handleArchiveWithToast, sessionId])
  const handleUnarchive = React.useCallback(() => handleUnarchiveWithToast(sessionId), [handleUnarchiveWithToast, sessionId])
  const handleMarkUnread = React.useCallback(() => onMarkSessionUnread(sessionId), [onMarkSessionUnread, sessionId])
  const handleDelete = React.useCallback(async () => {
    await onDeleteSession(sessionId)
  }, [onDeleteSession, sessionId])
  const handleOpenInNewWindow = React.useCallback(async () => {
    const route = routes.view.allSessions(sessionId)
    const separator = route.includes('?') ? '&' : '?'
    try {
      await window.electronAPI?.openUrl(`nexgilecode://${route}${separator}window=focused`)
    } catch (error) {
      console.error('[ChatHeader] openUrl failed:', error)
    }
  }, [sessionId])

  // Task orchestrator sessions (spec-backed, top-level) get an "Edit task" action that opens the
  // board's full-pane Task editor prefilled from task.yaml.
  const taskSlug = item?.taskSlug
  const isTaskOrchestrator = !!taskSlug && !item?.parentSessionId
  const openTaskEditor = useOpenTaskEditor()
  const handleEditTask = React.useCallback(() => {
    if (taskSlug) openTaskEditor(sessionId, taskSlug, title)
  }, [taskSlug, sessionId, title, openTaskEditor])

  // ── Compact: one drawer for ⋯ and the status glyph, plus the Session info sheet ──
  const [drawer, setDrawer] = React.useState<DrawerState>({ open: false, view: 'root' })
  // Stable: CompactSessionMenu closes itself whenever this identity changes.
  const handleDrawerOpenChange = React.useCallback((open: boolean) => {
    setDrawer(current => ({ ...current, open }))
  }, [])
  const [infoOpen, setInfoOpen] = React.useState(false)
  const infoOpenRef = React.useRef(false)
  infoOpenRef.current = infoOpen
  const showInfo = React.useCallback(() => setInfoOpen(true), [])
  // The drawer has no trigger of its own (⋯ and the status glyph both open it), so focus goes back to
  // whichever opened it, unless "Session info" handed off to the info sheet.
  const drawerOpenerRef = React.useRef<HTMLElement | null>(null)
  const openDrawer = React.useCallback((view: DrawerState['view'], opener: HTMLElement) => {
    drawerOpenerRef.current = opener
    setDrawer({ open: true, view })
  }, [])
  const handleDrawerCloseAutoFocus = React.useCallback((event: Event) => {
    event.preventDefault()
    if (!infoOpenRef.current) drawerOpenerRef.current?.focus()
  }, [])
  // Overlays of one layout must not come back open when the window crosses the compact breakpoint and back.
  React.useEffect(() => {
    setDrawer(current => (current.open ? { ...current, open: false } : current))
    setInfoOpen(false)
  }, [compact])

  // State, not a ref: the label strip measures this row in a layout effect, which runs before React attaches
  // the row's ref (children's layout effects run first), so the strip needs a re-render once the row exists.
  const [titleRowEl, setTitleRowEl] = React.useState<HTMLDivElement | null>(null)
  // The session folder arrives with the loaded session; until then a reset folder would read as its id.
  // Only the folder: the workspace is always named in the top bar, so repeating it here
  // ("Design Audit · design-audit") was noise that competed with the title.
  const folderName = sessionFolderPath ? deriveSelectionFlags(workingDirectory, sessionFolderPath).folderName : undefined
  const meta = folderName ?? ''
  const codingMode = !!item?.codingMode
  const showPrChip = codingMode && !compact && isPrWatchVisible(prWatch)
  // The PR chip, measured by the label strip (state: it mounts after the strip's first layout)
  const [prReserveEl, setPrReserveEl] = React.useState<HTMLElement | null>(null)

  // A project's chat (a thread's too) names its project first, a link back to it, as Claude's
  // "Project › chat": the way back to the project even with the sidebar hidden.
  const projects = useAtomValue(projectsAtom)
  const project = item?.projectId ? projects.find(p => p.config.id === item.projectId) : undefined

  // The chat's name goes first: in a narrow row (a list and a pane beside the chat) the mode leaves, then the project.
  // The mode stays in Session info, the project in the sidebar.
  const titleRow = (
    <div ref={setTitleRowEl} className="@container/titlerow flex min-w-0 flex-1 items-center gap-1.5">
      {project && !compact && (
        <>
          <button
            type="button"
            onClick={() => navigate(routes.view.projects(project.config.slug))}
            title={t('chat.backToProject', { name: project.config.name })}
            data-title-row-fixed
            className="titlebar-no-drag hidden h-control max-w-40 shrink-0 truncate rounded-md px-1.5 text-label-lg text-tertiary hover:bg-fill-hover hover:text-foreground @min-[18rem]/titlerow:block"
            data-testid="chat-header-project"
          >
            {project.config.name}
          </button>
          <ChevronRight className="-mx-1 hidden size-3.5 shrink-0 text-tertiary @min-[18rem]/titlerow:block" aria-hidden="true" />
        </>
      )}
      {item && sessionStatuses.length > 0 && (
        <ChatHeaderStatusButton
          sessionId={sessionId}
          statusId={getSessionStatus(item)}
          statuses={sessionStatuses}
          onSelect={handleStatusChange}
          onOpenCompact={compact ? (opener) => openDrawer('status', opener) : undefined}
          compactExpanded={drawer.open && drawer.view === 'status'}
        />
      )}
      {/* After the status glyph the title starts 10px from it, as row text does after a row glyph
          (-ml-2 absorbs the flex gap and the glyph button's inner padding) */}
      <h1 className={cn('min-w-0 shrink font-sans text-label-lg font-normal text-secondary hover:text-foreground', item && sessionStatuses.length > 0 && '-ml-2')}>
        {mayRename ? (
          <button
            type="button"
            onClick={openRename}
            title={`${title}\n${t('chat.renameSession')}`}
            className={cn(
              // Renaming is a tap target in the compact header too: 44px tall there, like its buttons.
              'titlebar-no-drag block h-control in-data-compact:h-11 max-w-full truncate rounded-md px-1.5 text-left',
              'hover:bg-fill-hover active:bg-fill-pressed transition-[background-color] duration-micro ease-out-subtle hover:duration-instant',
            )}
          >
            <span className={cn(isRegeneratingTitle && 'animate-shimmer-text')}>{title}</span>
          </button>
        ) : (
          <span className={cn('block truncate px-1.5', isRegeneratingTitle && 'animate-shimmer-text')} title={title}>{title}</span>
        )}
      </h1>
      {/* Mode (MSH-01): the role the session works in */}
      {item && (
        <span
          className="hidden shrink-0 rounded-sm bg-fill-hover px-1.5 py-0.5 text-label-sm text-tertiary whitespace-nowrap @min-[30rem]/titlerow:inline"
          data-title-row-fixed
          data-chat-header-mode={normalizeSessionModeSlug(item.modeSlug)}
          title={t('modes.picker.label')}
        >
          <span translate="no">{modeNameForSlug(item.modeSlug)}</span>
        </span>
      )}
      {/* Truncates first: the title keeps its room until the meta has none left */}
      {meta && !compact && (
        <span className="min-w-0 shrink-[100] truncate text-label-sm text-tertiary" title={workingDirectory}>
          {meta}
        </span>
      )}
      {showPrChip && prWatch && (
        <ChatHeaderPrChip
          sessionId={sessionId}
          state={prWatch}
          nav={prWatchNav}
          activeOrigin={prWatchActiveOrigin}
          onRefresh={onRefreshPrWatch}
          onUnbind={onUnbindPr}
          onSetAutoMerge={onSetPrAutoMerge}
          autoFix={prWatchAutoFix}
          onSetAutoFix={onSetPrAutoFix}
          onCardOpenChange={onPrCardOpenChange}
          onReserveElChange={setPrReserveEl}
        />
      )}
      {item && !compact && (
        <ChatHeaderLabels
          item={item}
          labels={labels}
          onLabelsChange={handleLabelsChange}
          rowEl={titleRowEl}
          fixedItems={`${project?.config.name ?? ''} · ${modeNameForSlug(item.modeSlug)}`}
          maxLabels={codingMode ? CHAT_HEADER_CODING_MAX_LABELS : undefined}
          reserveEl={showPrChip ? prReserveEl : null}
        />
      )}
    </div>
  )

  const moreLabel = t('session.actionsFor', { title })
  const actions = (
    <div className="flex items-center gap-1">
      {item && !compact && <ChatToCloudButton item={item} onToggle={toggleToCloud} />}
      {item && !compact && <ChatToComputerButton item={item} />}
      {item && <TalkButton chatId={item.id} />}
      {item && <ShareChatButton item={item} onToggle={toggleShare} />}
      {isTaskOrchestrator && (
        <PanelHeaderCenterButton
          icon={<Pencil className="h-4 w-4" />}
          tooltip={t('kanban.editTask')}
          onClick={handleEditTask}
        />
      )}
      {item && !compact && (
        <SessionInfoPopover
          sessionId={sessionId}
          sessionFolderPath={sessionFolderPath}
          open={popup.card === 'info'}
          onOpenChange={open => popup.change('info', open)}
          side="bottom"
          align="end"
          trigger={<PanelHeaderCenterButton icon={<Info className="h-4 w-4" />} aria-label={t('chat.sessionInfo')} />}
        />
      )}
      {item && !compact && <ChatExportMenu item={item} open={popup.card === 'export'} onOpenChange={open => popup.change('export', open)} />}
      {/* The session details panel (as in Claude Code): its toggle sits with the chat's buttons */}
      {item && !compact && onToggleSessionDetails && (
        <PanelHeaderCenterButton
          icon={<List className="h-4 w-4" />}
          tooltip={t('sessionDetails.toggle')}
          aria-pressed={sessionDetailsShown}
          data-state={sessionDetailsShown ? 'open' : 'closed'}
          onClick={onToggleSessionDetails}
        />
      )}
      {item && !compact && (
        <DropdownMenu open={popup.card === 'actions'} onOpenChange={open => popup.change('actions', open)}>
          <DropdownMenuTrigger asChild>
            <PanelHeaderCenterButton icon={<MoreHorizontal className="h-4 w-4" />} aria-label={moreLabel} />
          </DropdownMenuTrigger>
          <StyledDropdownMenuContent data-session-header-popup="" align="end" sideOffset={8}>
            <SessionMenu
              item={item}
              sessionStatuses={sessionStatuses}
              labels={labels}
              onLabelsChange={handleLabelsChange}
              onRename={openRename}
              onFlag={handleFlag}
              onUnflag={handleUnflag}
              onArchive={handleArchive}
              onUnarchive={handleUnarchive}
              onMarkUnread={handleMarkUnread}
              onSessionStatusChange={handleStatusChange}
              onOpenInNewWindow={handleOpenInNewWindow}
              onDelete={handleDelete}
            />
          </StyledDropdownMenuContent>
        </DropdownMenu>
      )}
      {item && compact && (
        <PanelHeaderCenterButton
          icon={<MoreHorizontal className="h-4 w-4" />}
          aria-label={moreLabel}
          aria-haspopup="dialog"
          aria-expanded={drawer.open && drawer.view === 'root'}
          onClick={(event) => openDrawer('root', event.currentTarget)}
        />
      )}
    </div>
  )

  return (
    <>
      <PanelHeader
        titleRow={titleRow}
        actions={<PopupPortalContainer.Provider value={popup.container}>{actions}</PopupPortalContainer.Provider>}
        leadingAction={leadingAction}
        rightSidebarButton={compact && leadingAction ? undefined : rightSidebarButton}
        // Desktop, a side pane, preview or the session details panel open: a hairline closes the title
        // row (the pane starts under it)
        className={compact
          ? undefined
          : sidePaneOpen || besideTranscript === 'pane'
            ? 'border-b border-subtle'
            : undefined}
      />
      {item && compact && (
        <>
          <CompactSessionMenu
            title={title}
            item={item}
            sessionStatuses={sessionStatuses}
            labels={labels}
            onLabelsChange={handleLabelsChange}
            onRename={openRename}
            onFlag={handleFlag}
            onUnflag={handleUnflag}
            onArchive={handleArchive}
            onUnarchive={handleUnarchive}
            onMarkUnread={handleMarkUnread}
            onSessionStatusChange={handleStatusChange}
            onOpenInNewWindow={handleOpenInNewWindow}
            onDelete={handleDelete}
            onShowInfo={showInfo}
            onShowBrowser={onShowBrowser}
            onShowTerminal={onShowTerminal}
            open={drawer.open}
            onOpenChange={handleDrawerOpenChange}
            initialView={drawer.view}
            onCloseAutoFocus={handleDrawerCloseAutoFocus}
          />
          <SessionInfoPopover
            sessionId={sessionId}
            sessionFolderPath={sessionFolderPath}
            presentation="drawer"
            open={infoOpen}
            onOpenChange={setInfoOpen}
          />
        </>
      )}
      <RenameDialog
        open={renameOpen}
        onOpenChange={setRenameOpen}
        title={t('chat.renameSession')}
        value={renameValue}
        onValueChange={setRenameValue}
        onSubmit={submitRename}
        placeholder={t('chat.enterSessionName')}
      />
    </>
  )
}, sameHeaderProps)
