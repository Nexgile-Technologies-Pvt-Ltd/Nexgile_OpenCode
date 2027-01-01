/**
 * HistorySessionMenu — actions for a session row in the sidebar history (right-click or "···").
 *
 * Text-only rows grouped by intent, with single-letter shortcuts that work while the menu is
 * open (P pin · U read/unread · R rename · A archive · D delete):
 *   Open in › · Pin · Mark as read · Rename │ Export as Markdown · HTML · PDF │ Status › · Labels › · Projects ›
 *   · Move to a Thread… · Continue as project… (Threads on) · Go on in the cloud (CLI-5) or on my computer (CLI-6) · Memory
 *   │ Archive · Delete
 *
 * Renders items only — the caller wraps it in a DropdownMenu or ContextMenu (useMenuComponents).
 */

import { latinOf } from '@nexgile/ui/letter-key'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { DropdownMenuShortcut } from '@/components/ui/styled-dropdown'
import { useMenuComponents } from '@/components/ui/menu-context'
import { filesAreHere } from '@/lib/file-place'
import { getFileManagerName } from '@/lib/platform'
import { useSessionMenuActions } from '@/hooks/useSessionMenuActions'
import { useMayChangeChat, useRoleAllows } from '@/host'
import { useSetAtom } from 'jotai'
import { useThreadsEnabled } from '@/hooks/useThreadsSettings'
import { useCanGoToCloud, useOpenChatToCloud } from '@/hooks/useChatsToCloud'
import { useAskedToComputer, useAskToComputer } from '@/hooks/useChatsToComputer'
import { continueChatAsProjectRequestAtom, moveChatToThreadRequestAtom } from '@/atoms/project-page'
import { openChatInWorkbench } from '@/atoms/workbench'
import { OpenInVsCodeItem } from '@/components/files/OpenInVsCode'
import { getSessionStatus, hasUnreadMeta, hasMessagesMeta } from '@/utils/session'
import type { SessionMeta } from '@/atoms/sessions'
import type { SessionStatus, SessionStatusId } from '@/config/session-status-config'
import type { LabelConfig } from '@nexgile/shared/labels'
import { LabelMenuItems, StatusMenuItems, ExportMenuItems } from './SessionMenuParts'
import type { SessionMenuProjectOption } from './SessionMenu'

export interface HistorySessionMenuProps {
  item: SessionMeta
  sessionStatuses: SessionStatus[]
  labels?: LabelConfig[]
  onLabelsChange?: (labels: string[]) => void
  projects?: SessionMenuProjectOption[]
  onSetProjectId?: (projectId: string | null) => void
  onRename: () => void
  onFlag: () => void
  onUnflag: () => void
  onArchive: () => void
  onUnarchive: () => void
  onMarkRead: () => void
  onMarkUnread: () => void
  onSessionStatusChange: (state: SessionStatusId) => void
  onOpenInNewWindow: () => void
  onDelete: () => void
}

/** Letter shortcuts, matched against `data-menu-shortcut` on the open menu's items */
const SHORTCUT_KEYS = new Set(['p', 'u', 'r', 'c', 'a', 'd'])

/**
 * While a menu with shortcut items is open, a bare letter activates the matching item (a click,
 * so the menu closes as on a pointer select). Capture phase: runs before the menu's typeahead.
 */
function useMenuLetterShortcuts() {
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const key = latinOf(e)
      if (key === null || !SHORTCUT_KEYS.has(key)) return
      const menu = (document.activeElement as HTMLElement | null)?.closest('[role="menu"]')
      if (!menu) return
      const target = menu.querySelector<HTMLElement>(`[data-menu-shortcut="${key}"]:not([data-disabled])`)
      if (!target) return
      e.preventDefault()
      e.stopPropagation()
      target.click()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
}

export function HistorySessionMenu({
  item,
  sessionStatuses,
  labels = [],
  onLabelsChange,
  projects = [],
  onSetProjectId,
  onRename,
  onFlag,
  onUnflag,
  onArchive,
  onUnarchive,
  onMarkRead,
  onMarkUnread,
  onSessionStatusChange,
  onOpenInNewWindow,
  onDelete,
}: HistorySessionMenuProps) {
  const { t } = useTranslation()
  const { MenuItem, Separator, Sub, SubTrigger, SubContent } = useMenuComponents()
  const actions = useSessionMenuActions({ item, onLabelsChange })
  const threadsEnabled = useThreadsEnabled()
  const requestMove = useSetAtom(moveChatToThreadRequestAtom)
  const requestContinue = useSetAtom(continueChatAsProjectRequestAtom)
  const canGoToCloud = useCanGoToCloud(item)
  const openToCloud = useOpenChatToCloud()
  const toComputer = useAskedToComputer(item)
  const askToComputer = useAskToComputer()
  useMenuLetterShortcuts()

  const isFlagged = item.isFlagged ?? false
  const isArchived = item.isArchived ?? false
  const isUnread = hasUnreadMeta(item)
  const hasMessages = hasMessagesMeta(item)
  const currentStatus = getSessionStatus(item)
  // Whoever only looks at the workspace keeps what reads the chat: the rest would be refused
  const mayChange = useMayChangeChat()
  const mayMark = useRoleAllows('sessions:command', [undefined, { type: 'markUnread' }])
  const mayDelete = useRoleAllows('sessions:delete')
  const mayMove = useRoleAllows('threads:moveChatToThread')

  return (
    <>
      <Sub>
        <SubTrigger className="pr-2">
          <span className="flex-1">{t('historyMenu.openIn')}</span>
        </SubTrigger>
        <SubContent>
          <MenuItem onClick={actions.openInNewPanel}>
            <span className="flex-1">{t('historyMenu.newPanel')}</span>
          </MenuItem>
          <MenuItem onClick={onOpenInNewWindow}>
            <span className="flex-1">{t('historyMenu.newWindow')}</span>
          </MenuItem>
          {/* A tab in the code editor beside the chat (KR-40) */}
          <MenuItem onClick={() => openChatInWorkbench(item.id)}>
            <span className="flex-1">{t('historyMenu.editorTab')}</span>
          </MenuItem>
          <OpenInVsCodeItem item={MenuItem} isShort place={item.workingDirectory ? { folder: item.workingDirectory } : null} />
          {filesAreHere() && (
            <MenuItem onClick={actions.showInFinder}>
              <span className="flex-1">{getFileManagerName()}</span>
            </MenuItem>
          )}
        </SubContent>
      </Sub>

      {mayChange && (
        <>
          <MenuItem data-menu-shortcut="p" onClick={isFlagged ? onUnflag : onFlag}>
            <span className="flex-1">{isFlagged ? t('historyMenu.unpin') : t('historyMenu.pin')}</span>
            <DropdownMenuShortcut>P</DropdownMenuShortcut>
          </MenuItem>
        </>
      )}

      {mayMark && (isUnread || hasMessages) && (
        <MenuItem data-menu-shortcut="u" onClick={isUnread ? onMarkRead : onMarkUnread}>
          <span className="flex-1">{isUnread ? t('historyMenu.markAsRead') : t('historyMenu.markAsUnread')}</span>
          <DropdownMenuShortcut>U</DropdownMenuShortcut>
        </MenuItem>
      )}

      {mayChange && (
        <>
          <MenuItem data-menu-shortcut="r" onClick={onRename}>
            <span className="flex-1">{t('common.rename')}</span>
            <DropdownMenuShortcut>R</DropdownMenuShortcut>
          </MenuItem>
        </>
      )}

      <Separator />

      {/* Export to a file: Markdown, HTML or PDF (nothing is uploaded) */}
      <ExportMenuItems
        onExportMarkdown={actions.exportMarkdown}
        onExportHtml={actions.exportHtml}
        onExportPdf={actions.exportPdf}
        menu={{ MenuItem }}
      />

      {mayChange && (
        <>
          <Separator />

          <Sub>
            <SubTrigger className="pr-2">
              <span className="flex-1">{t('sessionMenu.status')}</span>
            </SubTrigger>
            <SubContent>
              <StatusMenuItems
                sessionStatuses={sessionStatuses}
                activeStateId={currentStatus}
                onSelect={onSessionStatusChange}
                menu={{ MenuItem }}
              />
            </SubContent>
          </Sub>

          {labels.length > 0 && (
            <Sub>
              <SubTrigger className="pr-2">
                <span className="flex-1">{t('sessionMenu.labels')}</span>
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

          {projects.length > 0 && onSetProjectId && (
            <Sub>
              <SubTrigger className="pr-2">
                <span className="flex-1">{t('sessionMenu.projects')}</span>
              </SubTrigger>
              <SubContent>
                <MenuItem onClick={() => onSetProjectId(null)}>
                  <span className="flex-1">{t('sessionMenu.noProject')}</span>
                  {!item.projectId && <Check className="h-3.5 w-3.5" />}
                </MenuItem>
                <Separator />
                {projects.map((p) => (
                  <MenuItem key={p.id} onClick={() => onSetProjectId(p.id)}>
                    <span className="flex-1">{p.name}</span>
                    {item.projectId === p.id && <Check className="h-3.5 w-3.5" />}
                  </MenuItem>
                ))}
              </SubContent>
            </Sub>
          )}
        </>
      )}

      {/* THR-11 / THR-24: Move to a Thread… and Continue as project… (not for a sub-task) */}
      {threadsEnabled && mayMove && !item.parentSessionId && (
        <>
          <MenuItem onClick={() => requestMove({ sessionId: item.id })} data-testid="history-menu-move-to-thread">
            <span className="flex-1">{t('threads.move.menu')}</span>
          </MenuItem>
          <MenuItem onClick={() => requestContinue({ sessionId: item.id, title: item.name })} data-testid="history-menu-continue-as-project">
            <span className="flex-1">{t('threads.continueChat.menu')}</span>
          </MenuItem>
        </>
      )}

      {/* Going on in the cloud, with the chat's folder and its changes (CLI-5): the desktop app only */}
      {canGoToCloud && (
        <MenuItem onClick={() => openToCloud(item.id)} data-testid="history-menu-to-cloud">
          <span className="flex-1">{t('chat.toCloud.title')}</span>
        </MenuItem>
      )}
      {/* The other way, for a chat of a cloud workspace (CLI-6) */}
      {toComputer && (
        <MenuItem onClick={() => askToComputer(toComputer)} data-testid="history-menu-to-computer">
          <span className="flex-1">{t('chat.toComputer.title')}</span>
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
            <span className="flex-1">{t('sessionMenu.memory')}</span>
            {actions.memoryEnabled && <Check className="h-3.5 w-3.5" />}
          </MenuItem>
        </>
      )}

      {(mayChange || mayDelete) && <Separator />}

      {mayChange && (
        <MenuItem data-menu-shortcut="a" onClick={isArchived ? onUnarchive : onArchive}>
          <span className="flex-1">{isArchived ? t('sessionMenu.unarchive') : t('sessionMenu.archive')}</span>
          <DropdownMenuShortcut>A</DropdownMenuShortcut>
        </MenuItem>
      )}

      {mayDelete && (
        <MenuItem data-menu-shortcut="d" onClick={onDelete} variant="destructive">
          <span className="flex-1">{t('common.delete')}</span>
          <DropdownMenuShortcut className="text-destructive/70">D</DropdownMenuShortcut>
        </MenuItem>
      )}
    </>
  )
}
