/**
 * SessionMenu - Shared menu content for session actions
 *
 * Used by:
 * - SessionList (dropdown via "..." button, context menu via right-click)
 * - ChatPage (title dropdown menu, desktop only — compact mode uses
 *   `CompactSessionMenu` which renders these same actions in a Drawer)
 *
 * Renders menu items via `useMenuComponents()` so the same content works
 * inside DropdownMenu or ContextMenu primitives. Side-effect handlers and
 * optimistic label state come from `useSessionMenuActions`, shared with
 * the compact-mode drawer to keep behaviour in one place.
 */

import * as React from 'react'
import { useTranslation } from "react-i18next"
import {
  Archive,
  ArchiveRestore,
  Trash2,
  Pencil,
  Flag,
  FlagOff,
  MailOpen,
  FolderOpen,
  Copy,
  AppWindow,
  Columns2,
  Code2,
  RefreshCw,
  Tag,
  ArrowDownToLine,
  ArrowUpToLine,
  Send,
  FolderKanban,
  Check,
  Brain,
  GitBranchPlus,
  FolderPlus,
  UserPlus,
  Footprints,
} from 'lucide-react'
import { useSetAtom } from 'jotai'
import { useThreadsEnabled } from '@/hooks/useThreadsSettings'
import { useCanGoToCloud, useOpenChatToCloud } from '@/hooks/useChatsToCloud'
import { useCanShareChat, useOpenChatShare } from '@/hooks/useChatShare'
import { useCanLookBack, useOpenLookBack } from '@/hooks/useLookBackPane'
import { useAskedToComputer, useAskToComputer } from '@/hooks/useChatsToComputer'
import { continueChatAsProjectRequestAtom, moveChatToThreadRequestAtom } from '@/atoms/project-page'
import { useMenuComponents } from '@/components/ui/menu-context'
import { getStateColor, getStateIcon, type SessionStatusId } from '@/config/session-status-config'
import type { SessionStatus } from '@/config/session-status-config'
import type { LabelConfig } from '@nexgile/shared/labels'
import { LabelMenuItems, StatusMenuItems, ExportMenuItems } from './SessionMenuParts'
import { showFileLabel } from '@/lib/file-place'
import type { SessionMeta } from '@/atoms/sessions'
import { getSessionStatus, hasUnreadMeta, hasMessagesMeta } from '@/utils/session'
import { SendCraftyHereMenuItem } from '@/components/crafty/SendCraftyHereMenuItem'
import { useSessionMenuActions } from '@/hooks/useSessionMenuActions'
import { useMayChangeChat, useRoleAllows } from '@/host'
import { openChatInWorkbench } from '@/atoms/workbench'
import { OpenInVsCodeItem } from '@/components/files/OpenInVsCode'

import { ProjectMenuItems, type SessionMenuProjectOption } from './ProjectMenuItems'
export type { SessionMenuProjectOption } from './ProjectMenuItems'

export interface SessionMenuProps {
  /** Session data — display state is derived from this */
  item: SessionMeta
  /** Available todo states */
  sessionStatuses: SessionStatus[]
  /** All available label configs (tree structure) for the labels submenu */
  labels?: LabelConfig[]
  /** Callback when labels are toggled (receives full updated labels array) */
  onLabelsChange?: (labels: string[]) => void
  /** Whether multiple workspaces exist (enables "Send to Workspace" item) */
  hasTransferTargets?: boolean
  /** Workspace projects (omit to hide the submenu) */
  projects?: SessionMenuProjectOption[]
  /** Callback for binding/unbinding the session to a project. `null` = unbind. */
  onSetProjectId?: (projectId: string | null) => void
  /** Callbacks */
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
}

/**
 * SessionMenu - Renders the menu items for session actions
 * This is the content only, not wrapped in a DropdownMenu
 */
export function SessionMenu({
  item,
  sessionStatuses,
  labels = [],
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
  hasTransferTargets,
  projects = [],
  onSetProjectId,
}: SessionMenuProps) {
  const { t } = useTranslation()

  const sessionId = item.id
  const isFlagged = item.isFlagged ?? false
  const isArchived = item.isArchived ?? false
  const currentSessionStatus = getSessionStatus(item)
  const _hasMessages = hasMessagesMeta(item)
  const _hasUnread = hasUnreadMeta(item)
  // Whoever only looks at the workspace keeps what reads the chat: the rest would be refused
  const mayChange = useMayChangeChat()
  const mayMark = useRoleAllows('sessions:command', [undefined, { type: 'markUnread' }])
  const mayDelete = useRoleAllows('sessions:delete')
  const mayMove = useRoleAllows('threads:moveChatToThread')

  const actions = useSessionMenuActions({ item, onLabelsChange })
  // THR-11: Move This Chat to a Thread (a sub-task cannot move: move the chat that started it).
  const threadsEnabled = useThreadsEnabled()
  const requestMove = useSetAtom(moveChatToThreadRequestAtom)
  const requestContinue = useSetAtom(continueChatAsProjectRequestAtom)
  const canGoToCloud = useCanGoToCloud(item)
  const openToCloud = useOpenChatToCloud()
  const toComputer = useAskedToComputer(item)
  const askToComputer = useAskToComputer()
  const canShare = useCanShareChat(item)
  const openShare = useOpenChatShare()
  const canLookBack = useCanLookBack(item)
  const openLookBack = useOpenLookBack()

  // Get menu components from context (works with both DropdownMenu and ContextMenu)
  const { MenuItem, Separator, Sub, SubTrigger, SubContent } = useMenuComponents()

  return (
    <>
      {/* Send to Workspace — visible when at least one other workspace exists */}
      {hasTransferTargets && onSendToWorkspace && (
        <MenuItem onClick={onSendToWorkspace}>
          <Send className="h-3.5 w-3.5" />
          <span className="flex-1">{t("sessionMenu.sendToWorkspace")}</span>
        </MenuItem>
      )}

      {/* Going on in the cloud, with the chat's folder and its changes (CLI-5): the desktop app only */}
      {canGoToCloud && (
        <MenuItem onClick={() => openToCloud(sessionId)} data-testid="session-menu-to-cloud">
          <ArrowUpToLine className="h-3.5 w-3.5" />
          <span className="flex-1">{t('chat.toCloud.title')}</span>
        </MenuItem>
      )}
      {/* The other way, for a chat of a cloud workspace (CLI-6) */}
      {toComputer && (
        <MenuItem onClick={() => askToComputer(toComputer)} data-testid="session-menu-to-computer">
          <ArrowDownToLine className="h-3.5 w-3.5" />
          <span className="flex-1">{t('chat.toComputer.title')}</span>
        </MenuItem>
      )}

      {/* With people of the organisation, to read or to write (SHW-4): a cloud workspace only */}
      {canShare && (
        <MenuItem onClick={() => openShare(sessionId)} data-testid="session-menu-share">
          <UserPlus className="h-3.5 w-3.5" />
          <span className="flex-1">{t('chat.share.title')}</span>
        </MenuItem>
      )}

      {/* Where its time and money went, and what to take over for the next time (WIS-6) */}
      {canLookBack && (
        <MenuItem onClick={() => openLookBack(sessionId)} data-testid="session-menu-look-back">
          <Footprints className="h-3.5 w-3.5" />
          <span className="flex-1">{t('lookBack.title')}</span>
        </MenuItem>
      )}

      {/* Crafty (macOS, when switched on): its questions land in this session */}
      <SendCraftyHereMenuItem sessionId={sessionId} workspaceId={item.workspaceId} isArchived={isArchived} />

      <Separator />

      {mayChange && (
        <>
          {/* Status submenu - includes all statuses plus Flag/Unflag at the bottom */}
          <Sub>
            <SubTrigger className="pr-2">
              <span style={{ color: getStateColor(currentSessionStatus, sessionStatuses) ?? 'var(--foreground)' }}>
                {(() => {
                  const icon = getStateIcon(currentSessionStatus, sessionStatuses)
                  return React.isValidElement(icon)
                    ? React.cloneElement(icon as React.ReactElement<{ bare?: boolean }>, { bare: true })
                    : icon
                })()}
              </span>
              <span className="flex-1">{t("sessionMenu.status")}</span>
            </SubTrigger>
            <SubContent>
              <StatusMenuItems
                sessionStatuses={sessionStatuses}
                activeStateId={currentSessionStatus}
                onSelect={onSessionStatusChange}
                menu={{ MenuItem }}
              />
            </SubContent>
          </Sub>

          {/* Labels submenu - hierarchical label tree with nested sub-menus and toggle checkmarks */}
          {labels.length > 0 && (
            <Sub>
              <SubTrigger className="pr-2">
                <Tag className="h-3.5 w-3.5" />
                <span className="flex-1">{t("sessionMenu.labels")}</span>
                {actions.appliedLabelIds.size > 0 && (
                  <span className="text-[0.625rem] text-muted-foreground tabular-nums -mr-2.5">
                    {actions.appliedLabelIds.size}
                  </span>
                )}
              </SubTrigger>
              <SubContent>
                <LabelMenuItems
                  labels={labels}
                  appliedLabelIds={actions.appliedLabelIds}
                  onToggle={actions.toggleLabel}
                  menu={{ MenuItem, Separator, Sub, SubTrigger, SubContent }}
                />
              </SubContent>
            </Sub>
          )}

          {/* Projects submenu - workspace projects + "No project" to clear binding */}
          {projects.length > 0 && onSetProjectId && (
            <Sub>
              <SubTrigger className="pr-2">
                <FolderKanban className="h-3.5 w-3.5" />
                <span className="flex-1">{t("sessionMenu.projects")}</span>
              </SubTrigger>
              <SubContent>
                <ProjectMenuItems
                  projects={projects}
                  activeProjectId={item.projectId ?? null}
                  onSelect={onSetProjectId}
                  menu={{ MenuItem, Separator }}
                />
              </SubContent>
            </Sub>
          )}
        </>
      )}

      {threadsEnabled && mayMove && !item.parentSessionId && (
        <MenuItem onClick={() => requestMove({ sessionId })} data-testid="session-menu-move-to-thread">
          <GitBranchPlus className="h-3.5 w-3.5" />
          <span className="flex-1">{t("threads.move.menu")}</span>
        </MenuItem>
      )}
      {/* THR-24: Continue as project… (a new project, or one that picks up this chat) */}
      {threadsEnabled && mayMove && !item.parentSessionId && (
        <MenuItem onClick={() => requestContinue({ sessionId, title: item.name })} data-testid="session-menu-continue-as-project">
          <FolderPlus className="h-3.5 w-3.5" />
          <span className="flex-1">{t("threads.continueChat.menu")}</span>
        </MenuItem>
      )}

      {mayChange && (
        <>
          {/* Memory on/off for this session (CW-44) */}
          <MenuItem
            onClick={() => { void actions.toggleMemory() }}
            role="menuitemcheckbox"
            aria-checked={actions.memoryEnabled}
          >
            <Brain className="h-3.5 w-3.5" />
            <span className="flex-1">{t("sessionMenu.memory")}</span>
            {actions.memoryEnabled && <Check className="h-3.5 w-3.5" />}
          </MenuItem>

          {/* Flag/Unflag */}
          {!isFlagged ? (
            <MenuItem onClick={onFlag}>
              <Flag className="h-3.5 w-3.5 text-info" />
              <span className="flex-1">{t("sessionMenu.flag")}</span>
            </MenuItem>
          ) : (
            <MenuItem onClick={onUnflag}>
              <FlagOff className="h-3.5 w-3.5" />
              <span className="flex-1">{t("sessionMenu.unflag")}</span>
            </MenuItem>
          )}

          {/* Archive/Unarchive */}
          {!isArchived ? (
            <MenuItem onClick={onArchive}>
              <Archive className="h-3.5 w-3.5" />
              <span className="flex-1">{t("sessionMenu.archive")}</span>
            </MenuItem>
          ) : (
            <MenuItem onClick={onUnarchive}>
              <ArchiveRestore className="h-3.5 w-3.5" />
              <span className="flex-1">{t("sessionMenu.unarchive")}</span>
            </MenuItem>
          )}
        </>
      )}

      {/* Mark as Unread - only show if session has been read */}
      {mayMark && !_hasUnread && _hasMessages && (
        <MenuItem onClick={onMarkUnread}>
          <MailOpen className="h-3.5 w-3.5" />
          <span className="flex-1">{t("sessionMenu.markAsUnread")}</span>
        </MenuItem>
      )}

      {mayChange && (
        <>
          <Separator />

          {/* Rename */}
          <MenuItem onClick={onRename}>
            <Pencil className="h-3.5 w-3.5" />
            <span className="flex-1">{t("common.rename")}</span>
          </MenuItem>

          {/* Regenerate Title - AI-generate based on recent messages */}
          <MenuItem onClick={actions.refreshTitle}>
            <RefreshCw className="h-3.5 w-3.5" />
            <span className="flex-1">{t("sessionMenu.regenerateTitle")}</span>
          </MenuItem>

          <Separator />
        </>
      )}

      {/* Open in New Panel */}
      <MenuItem onClick={actions.openInNewPanel}>
        <Columns2 className="h-3.5 w-3.5" />
        <span className="flex-1">{t("sessionMenu.openInNewPanel")}</span>
      </MenuItem>

      {/* Open as a tab in the code editor beside the chat (KR-40) */}
      <MenuItem onClick={() => openChatInWorkbench(sessionId)}>
        <Code2 className="h-3.5 w-3.5" />
        <span className="flex-1">{t("workbench.openChatInEditor")}</span>
      </MenuItem>
      <OpenInVsCodeItem item={MenuItem} place={item.workingDirectory ? { folder: item.workingDirectory } : null} />

      {/* Open in New Window */}
      <MenuItem onClick={onOpenInNewWindow}>
        <AppWindow className="h-3.5 w-3.5" />
        <span className="flex-1">{t("sessionMenu.openInNewWindow")}</span>
      </MenuItem>

      {/* Show in file manager */}
      <MenuItem onClick={actions.showInFinder}>
        <FolderOpen className="h-3.5 w-3.5" />
        <span className="flex-1">{showFileLabel(t)}</span>
      </MenuItem>

      {/* Copy Path */}
      <MenuItem onClick={actions.copyPath}>
        <Copy className="h-3.5 w-3.5" />
        <span className="flex-1">{t("sessionMenu.copyPath")}</span>
      </MenuItem>

      {/* Export the chat to a file: Markdown, HTML or PDF (nothing is uploaded) */}
      <ExportMenuItems
        onExportMarkdown={actions.exportMarkdown}
        onExportHtml={actions.exportHtml}
        onExportPdf={actions.exportPdf}
        menu={{ MenuItem }}
        withIcons
      />

      {mayDelete && (
        <>
          <Separator />

          {/* Delete */}
          <MenuItem onClick={onDelete} variant="destructive">
            <Trash2 className="h-3.5 w-3.5" />
            <span className="flex-1">{t("common.delete")}</span>
          </MenuItem>
        </>
      )}
    </>
  )
}
