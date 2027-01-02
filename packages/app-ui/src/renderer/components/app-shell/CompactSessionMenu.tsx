/**
 * CompactSessionMenu
 *
 * Bottom-sheet replacement for the desktop `SessionMenu` dropdowns (the chat
 * header's ⋯ and the session row's ⋯) when
 * `AppShellContext.isCompactMode === true`. Mirrors the same actions but
 * routes Status / Labels submenus through
 * an internal view stack instead of nested Radix popovers — Radix submenus
 * get clipped by the panel container query on narrow viewports, and the
 * Status submenu in particular falls off the right edge.
 *
 * Pattern matches the other compact pickers (`CompactSessionListFilter`,
 * `CompactWorkspaceSwitcher`, `CompactPermissionModeSelector`) and also
 * follows the iOS-style drill-in behaviour established by `MobileAppMenu`.
 *
 * Side-effect handlers (export / refresh title / copy path /
 * label toggle with optimistic state) come from `useSessionMenuActions`,
 * shared with the desktop `SessionMenu` so a new session action only has to
 * be wired through one place.
 *
 * Leaf actions close the drawer on tap. Label toggles do NOT close the
 * drawer so the user can apply multiple labels in one pass — same UX as
 * the desktop submenu.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import {
  Archive,
  ArchiveRestore,
  Brain,
  AppWindow,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileCode,
  FileDown,
  FileText,
  Flag,
  FlagOff,
  FolderOpen,
  Globe,
  Info,
  MailOpen,
  MessageSquare,
  Pencil,
  RefreshCw,
  ArrowDownToLine,
  ArrowUpToLine,
  Send,
  Laptop,
  SquareCode,
  SquareTerminal,
  Tag,
  Trash2,
  UserPlus,
  Footprints,
} from 'lucide-react'

import { useCanGoToCloud, useOpenChatToCloud } from '@/hooks/useChatsToCloud'
import { useCanShareChat, useOpenChatShare } from '@/hooks/useChatShare'
import { useCanLookBack, useOpenLookBack } from '@/hooks/useLookBackPane'
import { useAskedToComputer, useAskToComputer } from '@/hooks/useChatsToComputer'
import { cn } from '@/lib/utils'
import {
  Drawer,
  DrawerTrigger,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { LabelIcon } from '@/components/ui/label-icon'
import {
  createLabelMenuItems,
  type LabelMenuItem,
} from '@/components/ui/label-menu-utils'
import type { LabelConfig } from '@nexgile/shared/labels'
import {
  getStateColor,
  getStateIcon,
  getStatusIconStyle,
  type SessionStatus,
  type SessionStatusId,
} from '@/config/session-status-config'
import type { SessionMeta } from '@/atoms/sessions'
import { getSessionStatus, hasUnreadMeta, hasMessagesMeta } from '@/utils/session'
import { showFileLabel } from '@/lib/file-place'
import { statusDisplayLabel } from '@/components/ui/session-status-menu'
import { useSessionMenuActions } from '@/hooks/useSessionMenuActions'
import { useComputerEditor, useHostCapabilities, useWebEditor, useMayChangeChat, useRoleAllows } from '@/host'

type View = 'root' | 'status' | 'labels'

export interface CompactSessionMenuProps {
  /** Title shown in the drawer header's root pane. */
  title?: string

  // Session data — same as SessionMenu
  item: SessionMeta
  sessionStatuses: SessionStatus[]
  labels?: LabelConfig[]
  hasTransferTargets?: boolean

  // Callbacks — same as SessionMenu
  onLabelsChange?: (labels: string[]) => void
  onRename: () => void
  onFlag: () => void
  onUnflag: () => void
  onArchive: () => void
  onUnarchive: () => void
  onMarkUnread: () => void
  onSessionStatusChange: (state: SessionStatusId) => void
  onOpenInNewWindow: () => void
  onSendToWorkspace?: () => void
  onDelete: () => void
  /** Adds a "Session info" row (the chat header moves its Info button in here on phones). */
  onShowInfo?: () => void
  /** Adds "Browser" and "Terminal", which a wide window has in its title bar (EVR-2). */
  onShowBrowser?: () => void
  onShowTerminal?: () => void

  // ---------------------------------------------------------------------------
  // Controlled-component shim — used by SessionItem and the chat header so a
  // single drawer instance can be driven from several triggers (`…` button,
  // long-press, the header's status glyph). When `open` is omitted the
  // component owns its own state. Matches the Radix Dialog convention.
  // ---------------------------------------------------------------------------
  /** Controlled open state. When omitted, the component owns its own state. */
  open?: boolean
  /** Notifies the consumer when the controlled open state should change. */
  onOpenChange?: (open: boolean) => void
  /** Pane each opening starts on (the chat header's status glyph opens straight onto Status). */
  initialView?: 'root' | 'status'
  /** Where focus goes when the drawer closes; without a trigger Radix has nothing to return it to. */
  onCloseAutoFocus?: (event: Event) => void
  /** Trigger node, wrapped in the drawer trigger. Omit or pass `null` when the
   *  consumer opens the drawer itself through `open`. */
  trigger?: React.ReactNode | null
}

export function CompactSessionMenu({
  title,
  item,
  sessionStatuses,
  labels = [],
  hasTransferTargets,
  onLabelsChange,
  onRename,
  onFlag,
  onUnflag,
  onArchive,
  onUnarchive,
  onMarkUnread,
  onSessionStatusChange,
  onOpenInNewWindow,
  onSendToWorkspace,
  onDelete,
  onShowInfo,
  onShowBrowser,
  onShowTerminal,
  open: controlledOpen,
  onOpenChange,
  initialView = 'root',
  onCloseAutoFocus,
  trigger,
}: CompactSessionMenuProps) {
  const { t } = useTranslation()
  const canGoToCloud = useCanGoToCloud(item)
  const openToCloud = useOpenChatToCloud()
  const toComputer = useAskedToComputer(item)
  const askToComputer = useAskToComputer()
  const canShare = useCanShareChat(item)
  const openShare = useOpenChatShare()
  const canLookBack = useCanLookBack(item)
  const openLookBack = useOpenLookBack()
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false)
  const isControlled = controlledOpen !== undefined
  const open = isControlled ? controlledOpen : uncontrolledOpen
  const setOpen = React.useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next)
      onOpenChange?.(next)
    },
    [isControlled, onOpenChange],
  )
  const [view, setView] = React.useState<View>(initialView)

  // Every opening starts on `initialView`, so the next open never shows a sub-pane left over from
  // the last one. Set before paint (no flash of the old pane), and on open rather than on close so
  // the closing drawer keeps its pane while it animates out.
  React.useLayoutEffect(() => {
    if (open) setView(initialView)
  }, [open, initialView])

  // Close+reset the drawer if the underlying session changes while it's open.
  // Otherwise action handlers retarget to the new session (e.g. user opens
  // menu for A, navigation switches to B, "Delete" deletes B).
  React.useEffect(() => {
    setOpen(false)
    setView('root')
  }, [item.id, setOpen])

  const isFlagged = item.isFlagged ?? false
  const isArchived = item.isArchived ?? false
  const currentSessionStatus = getSessionStatus(item)
  const _hasMessages = hasMessagesMeta(item)
  const _hasUnread = hasUnreadMeta(item)

  const actions = useSessionMenuActions({ item, onLabelsChange })
  // Whoever only looks at the workspace keeps what reads the chat: the rest would be refused
  const mayChange = useMayChangeChat()
  const mayMark = useRoleAllows('sessions:command', [undefined, { type: 'markUnread' }])
  const mayDelete = useRoleAllows('sessions:delete')
  const webEditor = useWebEditor()
  const computerEditor = useComputerEditor()

  const flatLabelItems = React.useMemo(
    (): LabelMenuItem[] => createLabelMenuItems(labels),
    [labels],
  )

  // Wrap a callback so it also closes the drawer. Async callbacks fire
  // their work in the background — the drawer doesn't need to stay open
  // for the request to complete.
  const closeAfter = React.useCallback(
    <T extends (...args: never[]) => void | Promise<void>>(fn?: T) => {
      if (!fn) return undefined
      return ((...args: Parameters<T>) => {
        void fn(...args)
        setOpen(false)
      }) as T
    },
    [setOpen],
  )

  // ---------------------------------------------------------------------------
  // Drawer header — shared between root + sub-panes. Sub-panes show a back
  // chevron; the root pane shows the session title.
  // ---------------------------------------------------------------------------
  const headerTitle = (() => {
    switch (view) {
      case 'status':    return t('sessionMenu.status')
      case 'labels':    return t('sessionMenu.labels')
      default:          return title ?? ''
    }
  })()

  const showBack = view !== 'root'

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      {trigger != null && <DrawerTrigger asChild>{trigger}</DrawerTrigger>}

      <DrawerContent onCloseAutoFocus={onCloseAutoFocus}>
        <DrawerHeader className="!flex flex-row items-center gap-2 pr-3">
          {showBack && (
            <button
              type="button"
              onClick={() => setView('root')}
              className="-ml-2.5 size-9 rounded-md inline-grid place-items-center text-secondary hover:bg-fill-hover active:bg-fill-pressed"
              aria-label={t('common.back')}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
          <DrawerTitle className="flex-1 min-w-0 truncate">{headerTitle}</DrawerTitle>
        </DrawerHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-6">
          {view === 'root' && (
            <RootPane
              sessionStatuses={sessionStatuses}
              currentSessionStatus={currentSessionStatus}
              labelsCount={actions.appliedLabelIds.size}
              hasLabels={labels.length > 0}
              isFlagged={isFlagged}
              isArchived={isArchived}
              hasMessages={_hasMessages}
              hasUnread={_hasUnread}
              hasTransferTargets={hasTransferTargets}
              mayChange={mayChange}
              mayDelete={mayDelete}
              onShowInfo={closeAfter(onShowInfo)}
              onShowBrowser={closeAfter(onShowBrowser)}
              onShowTerminal={closeAfter(onShowTerminal)}
              onSendToWorkspace={closeAfter(onSendToWorkspace)}
              onGoToCloud={canGoToCloud ? closeAfter(() => openToCloud(item.id)) : undefined}
              onGoToComputer={toComputer ? closeAfter(() => askToComputer(toComputer)) : undefined}
              onShare={canShare ? closeAfter(() => openShare(item.id)) : undefined}
              onLookBack={canLookBack ? closeAfter(() => openLookBack(item.id)) : undefined}
              onOpenStatusSub={() => setView('status')}
              onOpenLabelsSub={() => setView('labels')}
              memoryEnabled={actions.memoryEnabled}
              onToggleMemory={closeAfter(actions.toggleMemory)}
              onFlag={closeAfter(onFlag)}
              onUnflag={closeAfter(onUnflag)}
              onArchive={closeAfter(onArchive)}
              onUnarchive={closeAfter(onUnarchive)}
              onMarkUnread={mayMark ? closeAfter(onMarkUnread) : undefined}
              onRename={closeAfter(onRename)}
              onRefreshTitle={closeAfter(actions.refreshTitle)}
              onOpenInNewWindow={closeAfter(onOpenInNewWindow)}
              onOpenInVsCode={webEditor && item.workingDirectory ? closeAfter(() => webEditor.open({ folder: item.workingDirectory })) : undefined}
              onOpenOnComputer={computerEditor && item.workingDirectory ? closeAfter(() => computerEditor.open({ folder: item.workingDirectory })) : undefined}
              onShowInFinder={closeAfter(actions.showInFinder)}
              onCopyPath={closeAfter(actions.copyPath)}
              onExportMarkdown={closeAfter(actions.exportMarkdown)}
              onExportHtml={closeAfter(actions.exportHtml)}
              onExportPdf={closeAfter(actions.exportPdf)}
              onDelete={closeAfter(onDelete)}
            />
          )}

          {view === 'status' && (
            <StatusPane
              sessionStatuses={sessionStatuses}
              activeStateId={currentSessionStatus}
              onSelect={(id) => {
                onSessionStatusChange(id)
                setOpen(false)
              }}
            />
          )}

          {view === 'labels' && (
            <LabelsPane
              items={flatLabelItems}
              appliedLabelIds={actions.appliedLabelIds}
              onToggle={actions.toggleLabel}
            />
          )}
        </div>
      </DrawerContent>
    </Drawer>
  )
}

// ---------------------------------------------------------------------------
// Panes
// ---------------------------------------------------------------------------

interface RootPaneProps {
  sessionStatuses: SessionStatus[]
  currentSessionStatus: SessionStatusId
  labelsCount: number
  hasLabels: boolean
  isFlagged: boolean
  isArchived: boolean
  hasMessages: boolean
  hasUnread: boolean
  hasTransferTargets?: boolean
  /** Whether the person may change the chat (its name, status, labels), and delete it */
  mayChange: boolean
  mayDelete: boolean
  onShowInfo?: () => void
  onShowBrowser?: () => void
  onShowTerminal?: () => void
  onSendToWorkspace?: () => void
  onGoToCloud?: () => void
  onGoToComputer?: () => void
  onShare?: () => void
  onLookBack?: () => void
  onOpenStatusSub: () => void
  onOpenLabelsSub: () => void
  memoryEnabled: boolean
  onToggleMemory?: () => void
  onFlag?: () => void
  onUnflag?: () => void
  onArchive?: () => void
  onUnarchive?: () => void
  onMarkUnread?: () => void
  onRename?: () => void
  onRefreshTitle?: () => void
  onOpenInNewWindow?: () => void
  onOpenInVsCode?: () => void
  onOpenOnComputer?: () => void
  onShowInFinder?: () => void
  onCopyPath?: () => void
  onExportMarkdown?: () => void
  onExportHtml?: () => void
  onExportPdf?: () => void
  onDelete?: () => void
}

function RootPane({
  sessionStatuses,
  currentSessionStatus,
  labelsCount,
  hasLabels,
  isFlagged,
  isArchived,
  hasMessages,
  hasUnread,
  hasTransferTargets,
  mayChange,
  mayDelete,
  onShowInfo,
  onShowBrowser,
  onShowTerminal,
  onSendToWorkspace,
  onGoToCloud,
  onGoToComputer,
  onShare,
  onLookBack,
  onOpenStatusSub,
  onOpenLabelsSub,
  memoryEnabled,
  onToggleMemory,
  onFlag,
  onUnflag,
  onArchive,
  onUnarchive,
  onMarkUnread,
  onRename,
  onRefreshTitle,
  onOpenInNewWindow,
  onOpenInVsCode,
  onOpenOnComputer,
  onShowInFinder,
  onCopyPath,
  onExportMarkdown,
  onExportHtml,
  onExportPdf,
  onDelete,
}: RootPaneProps) {
  const { t } = useTranslation()
  // PDF export prints in the desktop app; the web app adds it with WEB-09
  const canSavePdf = useHostCapabilities().isMethodAvailable('savePdfFile')

  const statusIconNode = (() => {
    const icon = getStateIcon(currentSessionStatus, sessionStatuses)
    return React.isValidElement(icon)
      ? React.cloneElement(icon as React.ReactElement<{ bare?: boolean }>, { bare: true })
      : icon
  })()
  const statusColor = getStateColor(currentSessionStatus, sessionStatuses) ?? undefined

  return (
    <div className="flex flex-col">
      <Row icon={<Info className="h-4 w-4" />} label={t('chat.sessionInfo')} onTap={onShowInfo} />
      <Row icon={<Globe className="h-4 w-4" />} label={t('browser.togglePane')} onTap={onShowBrowser} />
      <Row icon={<SquareTerminal className="h-4 w-4" />} label={t('terminal.title')} onTap={onShowTerminal} />

      {hasTransferTargets && onSendToWorkspace && (
        <Row icon={<Send className="h-4 w-4" />} label={t('sessionMenu.sendToWorkspace')} onTap={onSendToWorkspace} />
      )}
      {onGoToCloud && <Row icon={<ArrowUpToLine className="h-4 w-4" />} label={t('chat.toCloud.title')} onTap={onGoToCloud} />}
      {onGoToComputer && <Row icon={<ArrowDownToLine className="h-4 w-4" />} label={t('chat.toComputer.title')} onTap={onGoToComputer} />}
      {onShare && <Row icon={<UserPlus className="h-4 w-4" />} label={t('chat.share.title')} onTap={onShare} />}
      {onLookBack && <Row icon={<Footprints className="h-4 w-4" />} label={t('lookBack.title')} onTap={onLookBack} />}

      {mayChange && (
        <>
          <Separator />

          <Row
            icon={<span style={statusColor ? { color: statusColor } : undefined}>{statusIconNode}</span>}
            label={t('sessionMenu.status')}
            chevron
            onTap={onOpenStatusSub}
          />

          {hasLabels && (
            <Row
              icon={<Tag className="h-4 w-4" />}
              label={t('sessionMenu.labels')}
              trailing={labelsCount > 0 ? <CountBadge count={labelsCount} /> : undefined}
              chevron
              onTap={onOpenLabelsSub}
            />
          )}

          <Row
            icon={<Brain className="h-4 w-4" />}
            label={t('sessionMenu.memory')}
            trailing={memoryEnabled ? <Check className="h-4 w-4" /> : undefined}
            onTap={onToggleMemory}
          />

          {!isFlagged ? (
            <Row icon={<Flag className="h-4 w-4 text-info" />} label={t('sessionMenu.flag')} onTap={onFlag} />
          ) : (
            <Row icon={<FlagOff className="h-4 w-4" />} label={t('sessionMenu.unflag')} onTap={onUnflag} />
          )}

          {!isArchived ? (
            <Row icon={<Archive className="h-4 w-4" />} label={t('sessionMenu.archive')} onTap={onArchive} />
          ) : (
            <Row icon={<ArchiveRestore className="h-4 w-4" />} label={t('sessionMenu.unarchive')} onTap={onUnarchive} />
          )}
        </>
      )}

      {onMarkUnread && !hasUnread && hasMessages && (
        <Row icon={<MailOpen className="h-4 w-4" />} label={t('sessionMenu.markAsUnread')} onTap={onMarkUnread} />
      )}

      {mayChange && (
        <>
          <Separator />

          <Row icon={<Pencil className="h-4 w-4" />} label={t('common.rename')} onTap={onRename} />
          <Row icon={<RefreshCw className="h-4 w-4" />} label={t('sessionMenu.regenerateTitle')} onTap={onRefreshTitle} />
        </>
      )}

      <Separator />

      {/* No "Open in New Panel": a phone shows one panel at a time */}
      {onOpenInNewWindow && (
        <Row icon={<AppWindow className="h-4 w-4" />} label={t('sessionMenu.openInNewWindow')} onTap={onOpenInNewWindow} />
      )}
      {onOpenInVsCode && <Row icon={<SquareCode className="h-4 w-4" />} label={t('workbench.vsCode.openIn')} onTap={onOpenInVsCode} />}
      {onOpenOnComputer && <Row icon={<Laptop className="h-4 w-4" />} label={t('workbench.vsCode.openOnComputer')} onTap={onOpenOnComputer} />}
      <Row
        icon={<FolderOpen className="h-4 w-4" />}
        label={showFileLabel(t)}
        onTap={onShowInFinder}
      />
      <Row icon={<Copy className="h-4 w-4" />} label={t('sessionMenu.copyPath')} onTap={onCopyPath} />
      <Row icon={<FileDown className="h-4 w-4" />} label={t('sessionMenu.exportMarkdown')} onTap={onExportMarkdown} />
      <Row icon={<FileCode className="h-4 w-4" />} label={t('sessionMenu.exportHtml')} onTap={onExportHtml} />
      {canSavePdf && <Row icon={<FileText className="h-4 w-4" />} label={t('sessionMenu.exportPdf')} onTap={onExportPdf} />}

      {mayDelete && (
        <>
          <Separator />

          <Row
            icon={<Trash2 className="h-4 w-4" />}
            label={t('common.delete')}
            destructive
            onTap={onDelete}
          />
        </>
      )}
    </div>
  )
}

function StatusPane({
  sessionStatuses,
  activeStateId,
  onSelect,
}: {
  sessionStatuses: SessionStatus[]
  activeStateId?: SessionStatusId | null
  onSelect: (id: SessionStatusId) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col">
      {sessionStatuses.map((state) => {
        const bareStateIcon = React.isValidElement(state.icon)
          ? React.cloneElement(state.icon as React.ReactElement<{ bare?: boolean }>, { bare: true })
          : state.icon
        return (
          <Row
            key={state.id}
            icon={<span style={getStatusIconStyle(state)}>{bareStateIcon}</span>}
            label={statusDisplayLabel(state, t)}
            radioSelected={activeStateId === state.id}
            onTap={() => onSelect(state.id)}
          />
        )
      })}
    </div>
  )
}

function LabelsPane({
  items,
  appliedLabelIds,
  onToggle,
}: {
  items: LabelMenuItem[]
  appliedLabelIds: Set<string>
  onToggle: (id: string) => void
}) {
  // The Labels row in RootPane is gated on `hasLabels`, so this pane is only
  // ever entered when items.length > 0 — no empty-state branch needed.
  return (
    <div className="flex flex-col">
      {items.map((item) => {
        const isApplied = appliedLabelIds.has(item.id)
        return (
          <Row
            key={item.id}
            icon={<LabelIcon label={item.config} size="lg" />}
            label={item.parentPath ? (
              <>
                <span className="text-tertiary">{item.parentPath}</span>
                {item.label}
              </>
            ) : item.label}
            radioSelected={isApplied}
            onTap={() => onToggle(item.id)}
          />
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

interface RowProps {
  icon: React.ReactNode
  label: React.ReactNode
  trailing?: React.ReactNode
  chevron?: boolean
  radioSelected?: boolean
  destructive?: boolean
  onTap?: () => void
}

function Row({
  icon,
  label,
  trailing,
  chevron,
  radioSelected,
  destructive,
  onTap,
}: RowProps) {
  if (!onTap) return null
  return (
    <button
      type="button"
      onClick={onTap}
      className={cn(
        'flex items-center gap-3 w-full min-h-row-touch px-2 rounded-md text-left -outline-offset-2',
        destructive
          ? 'text-destructive hover:bg-destructive-tint active:bg-destructive-tint'
          : 'hover:bg-fill-hover active:bg-fill-pressed',
      )}
    >
      <span className="shrink-0 inline-flex items-center justify-center h-5 w-5">
        {icon}
      </span>
      <span className="flex-1 min-w-0 text-copy truncate">{label}</span>
      {trailing}
      {radioSelected && <Check className="size-4 shrink-0 text-accent" />}
      {chevron && <ChevronRight className="size-4 shrink-0 text-tertiary" />}
    </button>
  )
}

function Separator() {
  return <div className="my-1 mx-2 h-px bg-separator" />
}

function CountBadge({ count }: { count: number }) {
  return (
    <span className="text-label-sm tabular-nums text-tertiary">
      {count}
    </span>
  )
}
