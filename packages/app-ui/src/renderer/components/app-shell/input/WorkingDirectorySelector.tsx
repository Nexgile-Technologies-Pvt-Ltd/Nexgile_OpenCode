import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Command as CommandPrimitive } from 'cmdk'
import { useAtomValue, useSetAtom } from 'jotai'
import { Check, X } from 'lucide-react'
import { Icon_Folder } from '@nexgile/ui'

import { ServerDirectoryBrowser } from '@/components/ServerDirectoryBrowser'
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { HOST_PATH_SEP, getPathBasename } from '@/lib/platform'
import { useWorkingDirectoryState } from './use-working-directory-state'
import { sessionAtomFamily } from '@/atoms/sessions'
import { sessionFoldersDialogAtom } from '@/atoms/session-folders'

/**
 * Format a path for display with the home directory shortened, e.g.
 * "in Workspace/kanban-view". Returns "" for an empty path.
 */
export function formatPathForDisplay(path: string | undefined, homeDir: string): string {
  if (!path) return ''
  let displayPath = path
  if (homeDir && path.startsWith(homeDir)) {
    const relativePath = path.slice(homeDir.length)
    // Remove leading separator if present, show root separator if empty
    // The host's separator: in the web app the runner's paths, whatever OS the browser is on (WEB-12)
    displayPath = relativePath.startsWith(HOST_PATH_SEP)
      ? relativePath.slice(1)
      : (relativePath || HOST_PATH_SEP)
  }
  return `in ${displayPath}`
}

/** State handed to {@link WorkingDirectorySelectorProps.renderTrigger}. */
export interface WorkingDirectoryTriggerState {
  /** Whether the popover is currently open. */
  open: boolean
  /** A non-session-root folder is selected. */
  hasFolder: boolean
  /** Basename of the selected folder, or undefined when nothing is selected. */
  folderName: string | undefined
  /** The raw selected path (for tooltips / path display). */
  workingDirectory: string | undefined
  /** Home directory, for shortening displayed paths. */
  homeDir: string
  /** Current git branch of the selected folder, or null. */
  gitBranch: string | null
  /** Multi-root (E2-10): how many more folders the session works in. */
  extraFolderCount: number
}

export interface WorkingDirectorySelectorProps {
  workingDirectory?: string
  onWorkingDirectoryChange: (path: string) => void
  /** Session root, offered as the "Reset" target. Undefined disables reset. */
  sessionFolderPath?: string
  workspaceId?: string
  /**
   * Multi-root (E2-10): the session whose extra folders the menu offers to add and manage
   * ("Add Folder to Session…"). Omitted: the menu picks the working directory only.
   */
  sessionId?: string
  /**
   * Renders the popover trigger. The returned element is wrapped in
   * `<PopoverTrigger asChild>`, so it must forward a ref (a DOM element or a
   * ref-forwarding component).
   */
  renderTrigger: (state: WorkingDirectoryTriggerState) => React.ReactElement
  /** Popover side/align — defaults match the chat input badge. */
  side?: 'top' | 'bottom' | 'left' | 'right'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
}

/**
 * WorkingDirectorySelector — trigger-agnostic working-directory picker.
 *
 * Owns the folder state machine ({@link useWorkingDirectoryState}), the Radix
 * popover with its cmdk recent-folders list, and the ServerDirectoryBrowser.
 * The trigger itself is supplied by the consumer via `renderTrigger` so the same
 * picker backs both the chat input badge and the Tasks editor field.
 */
export function WorkingDirectorySelector({
  workingDirectory,
  onWorkingDirectoryChange,
  sessionFolderPath,
  workspaceId,
  sessionId,
  renderTrigger,
  side = 'top',
  align = 'start',
  sideOffset = 8,
}: WorkingDirectorySelectorProps) {
  const { t } = useTranslation()
  const [popoverOpen, setPopoverOpen] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const closePopover = React.useCallback(() => setPopoverOpen(false), [])
  const openSessionFolders = useSetAtom(sessionFoldersDialogAtom)
  const extraFolderCount = useAtomValue(sessionAtomFamily(sessionId ?? ''))?.additionalDirectories?.length ?? 0

  const {
    homeDir,
    gitBranch,
    filter,
    setFilter,
    sortedRecent: filteredRecent,
    hasFolder,
    folderName,
    showReset,
    showFilter,
    handleSelectRecent,
    handleReset,
    handleRemoveRecent,
    isRecent,
    handleChooseFolder,
    serverBrowser: {
      showServerBrowser,
      serverBrowserMode,
      cancelServerBrowser,
      confirmServerBrowser,
    },
  } = useWorkingDirectoryState({
    workingDirectory,
    onWorkingDirectoryChange,
    sessionFolderPath,
    workspaceId,
    isOpen: popoverOpen,
    onClose: closePopover,
  })

  // The popover opens on its filter, or on the list when there is none: by itself the focus would go to
  // the first button, a folder's hidden "Remove", where Space takes the folder off the list
  const focusList = (event: Event) => {
    event.preventDefault()
    ;(showFilter ? inputRef : listRef).current?.focus()
  }
  // Enter on a button of the list is for that button: the list would take it for the highlighted folder
  const keepEnter = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter') event.stopPropagation()
  }

  // Floating menu material (PopoverContent: popover-styled + motion-popover), 30px rows
  const MENU_CONTAINER_STYLE = 'min-w-[200px] max-w-[400px] overflow-hidden p-0'
  const MENU_LIST_STYLE = 'max-h-[200px] overflow-y-auto p-1 [&_[cmdk-list-sizer]]:space-y-px'
  const MENU_ITEM_STYLE = 'flex min-h-row-menu cursor-pointer select-none items-center gap-2 rounded-md px-2 text-label outline-none'
  const MENU_ACTION_STYLE = cn(MENU_ITEM_STYLE, 'w-full hover:bg-fill-hover focus-visible:bg-fill-hover')

  return (
    <>
      <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
        <PopoverTrigger asChild>
          {renderTrigger({ open: popoverOpen, hasFolder, folderName, workingDirectory, homeDir, gitBranch, extraFolderCount })}
        </PopoverTrigger>
        <PopoverContent side={side} align={align} sideOffset={sideOffset} className={MENU_CONTAINER_STYLE} onOpenAutoFocus={focusList}>
          <CommandPrimitive ref={listRef} label={t('chat.workingDirectory')} shouldFilter={showFilter} className="outline-none">
            {/* Filter input - only shown when more than 5 recent folders */}
            {showFilter && (
              <div className="flex h-control-xl items-center border-b border-subtle px-3">
                <CommandPrimitive.Input
                  ref={inputRef}
                  value={filter}
                  onValueChange={setFilter}
                  placeholder={t('chat.filterFolders')}
                  className="w-full bg-transparent text-label outline-none placeholder:text-tertiary placeholder:select-none"
                />
              </div>
            )}

            {/* Without a folder yet there is nothing to list: no empty strip over the actions */}
            <CommandPrimitive.List className={cn(MENU_LIST_STYLE, !hasFolder && filteredRecent.length === 0 && 'hidden')}>
              {/* Current Folder Display - shown at top with checkmark */}
              {hasFolder && (
                <CommandPrimitive.Item
                  value={`current-${workingDirectory}`}
                  className={cn(MENU_ITEM_STYLE, 'pointer-events-none bg-fill-selected')}
                  disabled
                >
                  <Icon_Folder className="h-4 w-4 shrink-0 text-secondary" />
                  <span className="flex-1 min-w-0 truncate">
                    <span>{folderName}</span>
                    <span className="text-tertiary ml-1.5">{formatPathForDisplay(workingDirectory, homeDir)}</span>
                  </span>
                  <Check className="h-4 w-4 shrink-0 text-secondary" />
                </CommandPrimitive.Item>
              )}

              {/* Separator after current folder */}
              {hasFolder && filteredRecent.length > 0 && (
                <div className="bg-separator my-1 mx-1 h-px" />
              )}

              {/* Recent Directories - filterable (current directory already filtered out via filteredRecent) */}
              {filteredRecent.map((path) => {
                const recentFolderName = getPathBasename(path) || 'Folder'
                return (
                  <CommandPrimitive.Item
                    key={path}
                    value={`${recentFolderName} ${path}`}
                    onSelect={() => handleSelectRecent(path)}
                    className={cn(MENU_ITEM_STYLE, 'group/item data-[selected=true]:bg-fill-hover')}
                  >
                    <Icon_Folder className="h-4 w-4 shrink-0 text-secondary" />
                    <span className="flex-1 min-w-0 truncate">
                      <span>{recentFolderName}</span>
                      <span className="text-tertiary ml-1.5">{formatPathForDisplay(path, homeDir)}</span>
                    </span>
                    {isRecent(path) && (
                      <button
                        type="button"
                        onClick={(e) => handleRemoveRecent(e, path)}
                        onKeyDown={keepEnter}
                        data-touch-reveal="true"
                        aria-label={t('settings.directory.removeNamed', { name: recentFolderName })}
                        className="-mr-1 flex size-6 shrink-0 items-center justify-center rounded-sm text-tertiary opacity-0 transition-opacity focus-visible:opacity-100 group-hover/item:opacity-100 group-hover/item:duration-instant hover:bg-fill-pressed hover:text-foreground"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </CommandPrimitive.Item>
                )
              })}

              {/* Empty state when filtering */}
              {showFilter && (
                <CommandPrimitive.Empty className="py-3 text-center text-label text-tertiary">
                  {t('chat.noFoldersFound')}
                </CommandPrimitive.Empty>
              )}
            </CommandPrimitive.List>

            {/* Bottom actions - always visible, outside scrollable area */}
            <div className={cn('p-1', (hasFolder || filteredRecent.length > 0) && 'border-t border-subtle')} onKeyDown={keepEnter}>
              <button
                type="button"
                onClick={handleChooseFolder}
                className={MENU_ACTION_STYLE}
              >
                {t('chat.chooseFolder')}
              </button>
              {showReset && (
                <button
                  type="button"
                  onClick={handleReset}
                  className={MENU_ACTION_STYLE}
                >
                  {t('common.reset')}
                </button>
              )}
              {/* Multi-root sessions (E2-10) */}
              {sessionId && (
                <button
                  type="button"
                  data-testid="add-folder-to-session"
                  onClick={() => { closePopover(); openSessionFolders({ sessionId, pickFolder: true }) }}
                  className={MENU_ACTION_STYLE}
                >
                  {t('shortcuts.action.addFolderToSession')}
                </button>
              )}
              {sessionId && extraFolderCount > 0 && (
                <button
                  type="button"
                  data-testid="manage-session-folders"
                  onClick={() => { closePopover(); openSessionFolders({ sessionId }) }}
                  className={MENU_ACTION_STYLE}
                >
                  <span className="flex-1 text-left">{t('shortcuts.action.sessionFolders')}</span>
                  <span className="text-tertiary tabular-nums">{extraFolderCount + (hasFolder ? 1 : 0)}</span>
                </button>
              )}
            </div>
          </CommandPrimitive>
        </PopoverContent>
      </Popover>
      <ServerDirectoryBrowser
        open={showServerBrowser}
        mode={serverBrowserMode}
        onSelect={confirmServerBrowser}
        onCancel={cancelServerBrowser}
        initialPath={workingDirectory}
      />
    </>
  )
}
