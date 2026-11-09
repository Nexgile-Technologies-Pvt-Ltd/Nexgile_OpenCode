/**
 * HistorySessionMenu — actions for a session row in the sidebar history (right-click or "···").
 *
 * Text-only rows grouped by intent, with single-letter shortcuts that work while the menu is
 * open (P pin · U read/unread · R rename · C copy link · A archive · D delete):
 *   Open in › · Pin · Mark as read · Rename │ Share · Copy link │ Status › · Labels › · Projects ›
 *   │ Archive · Delete
 *
 * Renders items only — the caller wraps it in a DropdownMenu or ContextMenu (useMenuComponents).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { DropdownMenuShortcut } from '@/components/ui/styled-dropdown'
import { useMenuComponents } from '@/components/ui/menu-context'
import { getFileManagerName } from '@/lib/platform'
import { useSessionMenuActions } from '@/hooks/useSessionMenuActions'
import { useShareCapabilities } from '@/hooks/useShareCapabilities'
import { openChatInWorkbench } from '@/atoms/workbench'
import { getSessionStatus, hasUnreadMeta, hasMessagesMeta } from '@/utils/session'
import type { SessionMeta } from '@/atoms/sessions'
import type { SessionStatus, SessionStatusId } from '@/config/session-status-config'
import type { LabelConfig } from '@nexgile/shared/labels'
import { LabelMenuItems, StatusMenuItems, ShareMenuItems } from './SessionMenuParts'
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
      const key = e.key.toLowerCase()
      if (!SHORTCUT_KEYS.has(key)) return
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
  // New shares upload the session to the viewer; off until it is one Nexgile hosts
  const { sessionSharingEnabled } = useShareCapabilities()
  useMenuLetterShortcuts()

  const isFlagged = item.isFlagged ?? false
  const isArchived = item.isArchived ?? false
  const isUnread = hasUnreadMeta(item)
  const hasMessages = hasMessagesMeta(item)
  const currentStatus = getSessionStatus(item)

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
          <MenuItem onClick={actions.showInFinder}>
            <span className="flex-1">{getFileManagerName()}</span>
          </MenuItem>
        </SubContent>
      </Sub>

      <MenuItem data-menu-shortcut="p" onClick={isFlagged ? onUnflag : onFlag}>
        <span className="flex-1">{isFlagged ? t('historyMenu.unpin') : t('historyMenu.pin')}</span>
        <DropdownMenuShortcut>P</DropdownMenuShortcut>
      </MenuItem>

      {(isUnread || hasMessages) && (
        <MenuItem data-menu-shortcut="u" onClick={isUnread ? onMarkRead : onMarkUnread}>
          <span className="flex-1">{isUnread ? t('historyMenu.markAsRead') : t('historyMenu.markAsUnread')}</span>
          <DropdownMenuShortcut>U</DropdownMenuShortcut>
        </MenuItem>
      )}

      <MenuItem data-menu-shortcut="r" onClick={onRename}>
        <span className="flex-1">{t('common.rename')}</span>
        <DropdownMenuShortcut>R</DropdownMenuShortcut>
      </MenuItem>

      {/* Share group: only while sharing is on, or for a session that is already shared */}
      {(sessionSharingEnabled || !!item.sharedUrl) && <Separator />}

      {!item.sharedUrl ? (
        sessionSharingEnabled && (
          <MenuItem onClick={actions.share}>
            <span className="flex-1">{t('sessionMenu.share')}</span>
          </MenuItem>
        )
      ) : (
        <Sub>
          <SubTrigger className="pr-2">
            <span className="flex-1">{t('sessionMenu.shared')}</span>
          </SubTrigger>
          <SubContent>
            <ShareMenuItems
              onOpenInBrowser={actions.openSharedInBrowser}
              onCopyLink={actions.copySharedLink}
              onUpdateShare={sessionSharingEnabled ? actions.updateShare : undefined}
              onRevokeShare={actions.revokeShare}
              menu={{ MenuItem, Separator }}
            />
          </SubContent>
        </Sub>
      )}

      <Separator />

      <MenuItem onClick={actions.exportMarkdown}>
        <span className="flex-1">{t('sessionMenu.exportMarkdown')}</span>
      </MenuItem>

      {/* The link exists once the session is shared */}
      {(sessionSharingEnabled || !!item.sharedUrl) && (
        <MenuItem data-menu-shortcut="c" disabled={!item.sharedUrl} onClick={actions.copySharedLink}>
          <span className="flex-1">{t('historyMenu.copyLink')}</span>
          <DropdownMenuShortcut>C</DropdownMenuShortcut>
        </MenuItem>
      )}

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

      <Separator />

      <MenuItem data-menu-shortcut="a" onClick={isArchived ? onUnarchive : onArchive}>
        <span className="flex-1">{isArchived ? t('sessionMenu.unarchive') : t('sessionMenu.archive')}</span>
        <DropdownMenuShortcut>A</DropdownMenuShortcut>
      </MenuItem>

      <MenuItem data-menu-shortcut="d" onClick={onDelete} variant="destructive">
        <span className="flex-1">{t('common.delete')}</span>
        <DropdownMenuShortcut className="text-destructive/70">D</DropdownMenuShortcut>
      </MenuItem>
    </>
  )
}
