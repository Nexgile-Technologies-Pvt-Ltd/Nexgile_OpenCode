import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { useAtomValue, useSetAtom } from "jotai"
import { AppWindow, Bug, Download, ExternalLink, FolderOpen, HelpCircle, Keyboard, LogOut, ScrollText, Settings } from "lucide-react"
import { getMenuIcon } from "./menu-icons"
import { isMac } from "@/lib/platform"
import { actions, useActionLabel, useActionRegistry, type ActionId } from "@/actions"
import {
  editorPositionAtom,
  sidebarPositionAtom,
  toggleEditorPositionAtom,
  toggleSidebarPositionAtom,
} from "@/atoms/layout"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuShortcut,
  DropdownMenuSub,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
  StyledDropdownMenuSubTrigger,
  StyledDropdownMenuSubContent,
} from "@/components/ui/styled-dropdown"
import { CraftAgentsSymbol } from "../icons/CraftAgentsSymbol"
import { SquarePenRounded } from "../icons/SquarePenRounded"
import { SETTINGS_ICONS } from "../icons/SettingsIcons"
import { TopBarButton } from "../ui/TopBarButton"
import {
  EDIT_MENU,
  VIEW_MENU,
  WINDOW_MENU,
  ROOT_MENU,
  HELP_LINKS,
  DEBUG_MENU,
  getShortcutDisplay,
} from "../../../shared/menu-schema"
import type { MenuItem, MenuSection } from "../../../shared/menu-schema"
import type { ElectronAPI } from "../../../shared/types"
import type { AppMenuProps } from "./types"
import { useSettingsMenuItems } from "@/host/settings-pages"
import { useHostCapabilities, useRoleAllows } from "@/host"
import { availableMenuItems } from "./available-items"
import { ctrlKeyName } from '@nexgile/ui/shortcut-label'

type MenuActionHandlers = {
  toggleFocusMode?: () => void
  toggleSidebar?: () => void
  /** Current shortcut of a registry action (user overrides included), so the menu never shows a stale default */
  actionShortcut?: (actionId: string) => string | null | undefined
  toggleSidebarPosition?: () => void
  toggleEditorPosition?: () => void
  /** Per-item label override (i18n key), e.g. a toggle named after what it does now */
  labelKeys?: Partial<Record<string, string>>
}

const roleHandlers: Record<string, () => void> = {
  undo: () => window.electronAPI.menuUndo(),
  redo: () => window.electronAPI.menuRedo(),
  cut: () => window.electronAPI.menuCut(),
  copy: () => window.electronAPI.menuCopy(),
  paste: () => window.electronAPI.menuPaste(),
  selectAll: () => window.electronAPI.menuSelectAll(),
  zoomIn: () => window.electronAPI.menuZoomIn(),
  zoomOut: () => window.electronAPI.menuZoomOut(),
  resetZoom: () => window.electronAPI.menuZoomReset(),
  minimize: () => window.electronAPI.menuMinimize(),
  zoom: () => window.electronAPI.menuMaximize(),
}

function getIcon(name: string): React.ComponentType<{ className?: string }> | null {
  return getMenuIcon(name)
}

function renderSubmenuItem(
  item: MenuItem,
  index: number,
  actionHandlers: MenuActionHandlers,
  t: (key: string) => string,
): React.ReactNode {
  if (item.type === 'separator') {
    return <StyledDropdownMenuSeparator key={`sep-${index}`} />
  }

  if (item.type === 'url') {
    const Icon = getIcon(item.icon)
    return (
      <StyledDropdownMenuItem key={item.id} onClick={() => window.electronAPI.openUrl(item.url)}>
        {Icon && <Icon className="h-3.5 w-3.5" />}
        {t(item.labelKey)}
        <ExternalLink className="h-3 w-3 ml-auto text-tertiary" />
      </StyledDropdownMenuItem>
    )
  }

  const Icon = getIcon(item.icon)
  const registryShortcut = item.type === 'action' && item.actionId
    ? actionHandlers.actionShortcut?.(item.actionId)
    : undefined
  const shortcut = registryShortcut !== undefined ? registryShortcut : getShortcutDisplay(item, isMac).replace('Ctrl', ctrlKeyName())

  if (item.type === 'role') {
    const handler = roleHandlers[item.role]
    const safeHandler = handler ?? (() => {
      console.warn(`[DesktopAppMenu] No handler registered for role: ${item.role}`)
    })
    return (
      <StyledDropdownMenuItem key={item.role} onClick={safeHandler}>
        {Icon && <Icon className="h-3.5 w-3.5" />}
        {t(item.labelKey)}
        {shortcut && <DropdownMenuShortcut className="pl-6">{shortcut}</DropdownMenuShortcut>}
      </StyledDropdownMenuItem>
    )
  }

  if (item.type === 'action') {
    const handler = item.id === 'toggleFocusMode'
      ? actionHandlers.toggleFocusMode
      : item.id === 'toggleSidebar'
        ? actionHandlers.toggleSidebar
        : item.id === 'toggleSidebarPosition'
          ? actionHandlers.toggleSidebarPosition
          : item.id === 'toggleEditorPosition'
            ? actionHandlers.toggleEditorPosition
            : undefined
    return (
      <StyledDropdownMenuItem key={item.id} onClick={handler} data-menu-item={item.id}>
        {Icon && <Icon className="h-3.5 w-3.5" />}
        {t(actionHandlers.labelKeys?.[item.id] ?? item.labelKey)}
        {shortcut && <DropdownMenuShortcut className="pl-6">{shortcut}</DropdownMenuShortcut>}
      </StyledDropdownMenuItem>
    )
  }

  return null
}

function renderMenuSection(
  section: MenuSection,
  actionHandlers: MenuActionHandlers,
  t: (key: string) => string,
  isMethodAvailable: (name: keyof ElectronAPI) => boolean,
): React.ReactNode {
  // Rows the host cannot carry out are left out (zoom and window buttons in a browser, WEB-02)
  const items = availableMenuItems(section.items, isMethodAvailable)
  if (items.length === 0) return null
  const Icon = getIcon(section.icon)
  return (
    <DropdownMenuSub key={section.id}>
      <StyledDropdownMenuSubTrigger>
        {Icon && <Icon className="h-3.5 w-3.5" />}
        {t(section.labelKey)}
      </StyledDropdownMenuSubTrigger>
      <StyledDropdownMenuSubContent>
        {items.map((item, index) => renderSubmenuItem(item, index, actionHandlers, t))}
      </StyledDropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

/**
 * Desktop AppMenu — Craft logo dropdown with Edit/View/Window/Settings/Help/Debug submenus.
 *
 * Behavior matches the pre-refactor version that lived inline in `TopBar.tsx`.
 * Labels, hotkey strings, and update-actions are pulled from `menu-schema.ts`
 * so the mobile sheet and this dropdown share a single source of truth.
 */
export function DesktopAppMenu({
  onNewChat,
  onNewWindow,
  onOpenSettings,
  onOpenSettingsSubpage,
  onOpenKeyboardShortcuts,
  onToggleSidebar,
  onToggleFocusMode,
  triggerIcon,
}: AppMenuProps) {
  const { t } = useTranslation()
  const [isDebugMode, setIsDebugMode] = useState(false)
  const settingsItems = useSettingsMenuItems()
  const { isMethodAvailable, isSettingsPageAvailable } = useHostCapabilities()
  // The Help menu's tools for this computer's app: its logs, developer tools (WEB-02 hides them in a browser)
  const canOpenOutput = isSettingsPageAvailable('output')
  const canOpenLogsFolder = isMethodAvailable('openLogsFolder')
  const canExportLogs = isMethodAvailable('exportLogs')
  const canToggleDevTools = isMethodAvailable('menuToggleDevTools')
  const canQuit = isMethodAvailable('menuQuit')

  const newChatHotkey = useActionLabel('app.newChat').hotkey
  const mayStart = useRoleAllows('sessions:create')
  const newWindowHotkey = useActionLabel('app.newWindow').hotkey
  const settingsHotkey = useActionLabel('app.settings').hotkey
  const keyboardShortcutsHotkey = useActionLabel('app.keyboardShortcuts').hotkey
  const outputHotkey = useActionLabel('app.output').hotkey

  const handleExportLogs = useCallback(async () => {
    try {
      const result = await window.electronAPI.exportLogs()
      toast.success(t('settings.output.exported'), {
        description: result.path,
        action: { label: t('settings.output.showInFolder'), onClick: () => window.electronAPI.showInFolder(result.path) },
      })
    } catch (error) {
      toast.error(t('settings.output.exportFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [t])
  const quitHotkey = useActionLabel('app.quit').hotkey

  const canAskDebugMode = isMethodAvailable('isDebugMode')
  useEffect(() => {
    if (!canAskDebugMode) return
    // On a web workspace page the answer comes from the runner, and a call made between two connections (a role
    // change closes one) fails: no answer is not debug mode
    window.electronAPI.isDebugMode().then(setIsDebugMode, () => setIsDebugMode(false))
  }, [canAskDebugMode])

  const sidebarPosition = useAtomValue(sidebarPositionAtom)
  const editorPosition = useAtomValue(editorPositionAtom)
  const toggleSidebarPosition = useSetAtom(toggleSidebarPositionAtom)
  const toggleEditorPosition = useSetAtom(toggleEditorPositionAtom)

  const { getHotkeyDisplay } = useActionRegistry()
  const actionHandlers: MenuActionHandlers = {
    toggleFocusMode: onToggleFocusMode,
    toggleSidebar: onToggleSidebar,
    actionShortcut: (actionId) => (actionId in actions ? getHotkeyDisplay(actionId as ActionId) : undefined),
    toggleSidebarPosition,
    toggleEditorPosition,
    labelKeys: {
      toggleSidebarPosition: sidebarPosition === "left" ? "menu.moveSidebarRight" : "menu.moveSidebarLeft",
      toggleEditorPosition: editorPosition === "left" ? "menu.moveEditorRight" : "menu.moveEditorLeft",
    },
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <TopBarButton aria-label={t("menu.craftMenu")}>
          {triggerIcon ?? <CraftAgentsSymbol className="h-4 text-accent" />}
        </TopBarButton>
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent align="start" minWidth="min-w-48">
        {mayStart && (
          <StyledDropdownMenuItem onClick={onNewChat}>
            <SquarePenRounded className="h-3.5 w-3.5" />
            {t(ROOT_MENU.newChat.labelKey)}
            {newChatHotkey && <DropdownMenuShortcut className="pl-6">{newChatHotkey}</DropdownMenuShortcut>}
          </StyledDropdownMenuItem>
        )}
        {onNewWindow && (
          <StyledDropdownMenuItem onClick={onNewWindow}>
            <AppWindow className="h-3.5 w-3.5" />
            {t(ROOT_MENU.newWindow.labelKey)}
            {newWindowHotkey && <DropdownMenuShortcut className="pl-6">{newWindowHotkey}</DropdownMenuShortcut>}
          </StyledDropdownMenuItem>
        )}

        <StyledDropdownMenuSeparator />

        {renderMenuSection(EDIT_MENU, actionHandlers, t, isMethodAvailable)}
        {renderMenuSection(VIEW_MENU, actionHandlers, t, isMethodAvailable)}
        {renderMenuSection(WINDOW_MENU, actionHandlers, t, isMethodAvailable)}

        <StyledDropdownMenuSeparator />

        <DropdownMenuSub>
          <StyledDropdownMenuSubTrigger>
            <Settings className="h-3.5 w-3.5" />
            {t("sidebar.settings")}
          </StyledDropdownMenuSubTrigger>
          <StyledDropdownMenuSubContent>
            <StyledDropdownMenuItem onClick={onOpenSettings}>
              <Settings className="h-3.5 w-3.5" />
              {t("menu.settings")}
              {settingsHotkey && <DropdownMenuShortcut className="pl-6">{settingsHotkey}</DropdownMenuShortcut>}
            </StyledDropdownMenuItem>
            <StyledDropdownMenuSeparator />
            {settingsItems.map((item) => {
              const Icon = SETTINGS_ICONS[item.id]
              return (
                <StyledDropdownMenuItem
                  key={item.id}
                  onClick={() => onOpenSettingsSubpage(item.id)}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t(item.labelKey)}
                </StyledDropdownMenuItem>
              )
            })}
          </StyledDropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSub>
          <StyledDropdownMenuSubTrigger>
            <HelpCircle className="h-3.5 w-3.5" />
            {t("menu.help")}
          </StyledDropdownMenuSubTrigger>
          <StyledDropdownMenuSubContent>
            {HELP_LINKS.map((link) => {
              const Icon = getIcon(link.icon)
              return (
                <StyledDropdownMenuItem
                  key={link.id}
                  onClick={() => window.electronAPI.openUrl(link.url)}
                >
                  {Icon && <Icon className="h-3.5 w-3.5" />}
                  {t(link.labelKey)}
                </StyledDropdownMenuItem>
              )
            })}
            <StyledDropdownMenuItem onClick={onOpenKeyboardShortcuts}>
              <Keyboard className="h-3.5 w-3.5" />
              {t(ROOT_MENU.keyboardShortcuts.labelKey)}
              {keyboardShortcutsHotkey && <DropdownMenuShortcut className="pl-6">{keyboardShortcutsHotkey}</DropdownMenuShortcut>}
            </StyledDropdownMenuItem>
            {(canOpenOutput || canOpenLogsFolder || canExportLogs || canToggleDevTools) && <StyledDropdownMenuSeparator />}
            {canOpenOutput && (
              <StyledDropdownMenuItem onClick={() => onOpenSettingsSubpage('output')}>
                <ScrollText className="h-3.5 w-3.5" />
                {t("menu.output")}
                {outputHotkey && <DropdownMenuShortcut className="pl-6">{outputHotkey}</DropdownMenuShortcut>}
              </StyledDropdownMenuItem>
            )}
            {canOpenLogsFolder && (
              <StyledDropdownMenuItem onClick={() => { window.electronAPI.openLogsFolder().catch(err => console.error('[AppMenu] Open logs folder failed:', err)) }}>
                <FolderOpen className="h-3.5 w-3.5" />
                {t("menu.openLogsFolder")}
              </StyledDropdownMenuItem>
            )}
            {canExportLogs && (
              <StyledDropdownMenuItem onClick={handleExportLogs}>
                <Download className="h-3.5 w-3.5" />
                {t("menu.exportLogs")}
              </StyledDropdownMenuItem>
            )}
            {canToggleDevTools && (
              <StyledDropdownMenuItem onClick={() => window.electronAPI.menuToggleDevTools()}>
                <Bug className="h-3.5 w-3.5" />
                {t("menu.toggleDevTools")}
                <DropdownMenuShortcut className="pl-6">{isMac ? '⌥⌘I' : `${ctrlKeyName()}+Shift+I`}</DropdownMenuShortcut>
              </StyledDropdownMenuItem>
            )}
          </StyledDropdownMenuSubContent>
        </DropdownMenuSub>

        {isDebugMode && renderDebugSubmenu(t, isMethodAvailable)}

        {canQuit && (
          <>
            <StyledDropdownMenuSeparator />
            <StyledDropdownMenuItem onClick={() => window.electronAPI.menuQuit()}>
              <LogOut className="h-3.5 w-3.5" />
              {t(ROOT_MENU.quit.labelKey)}
              {quitHotkey && <DropdownMenuShortcut className="pl-6">{quitHotkey}</DropdownMenuShortcut>}
            </StyledDropdownMenuItem>
          </>
        )}
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Renders the Debug submenu by mapping over `DEBUG_MENU.items`. The three actions
 * that drive it (`checkForUpdates`, `installUpdate`, `toggleDevTools`) all live on
 * `window.electronAPI` directly and never traverse the menu IPC channels.
 */
function renderDebugSubmenu(t: (key: string) => string, isMethodAvailable: (name: keyof ElectronAPI) => boolean): React.ReactNode {
  const items = availableMenuItems(DEBUG_MENU.items, isMethodAvailable)
  if (items.length === 0) return null
  const SectionIcon = getIcon(DEBUG_MENU.icon)
  return (
    <DropdownMenuSub>
      <StyledDropdownMenuSubTrigger>
        {SectionIcon && <SectionIcon className="h-3.5 w-3.5" />}
        {t(DEBUG_MENU.labelKey)}
      </StyledDropdownMenuSubTrigger>
      <StyledDropdownMenuSubContent>
        {items.map((item, index) => {
          if (item.type === 'separator') {
            return <StyledDropdownMenuSeparator key={`sep-${index}`} />
          }
          if (item.type !== 'action') return null
          const Icon = getIcon(item.icon)
          const shortcut = isMac ? item.shortcutDisplayMac : item.shortcutDisplayOther.replace('Ctrl', ctrlKeyName())
          const handler = debugHandlers[item.id]
          if (!handler) {
            console.warn(`[DesktopAppMenu] No debug handler for id: ${item.id}`)
            return null
          }
          return (
            <StyledDropdownMenuItem key={item.id} onClick={handler}>
              {Icon && <Icon className="h-3.5 w-3.5" />}
              {t(item.labelKey)}
              {shortcut && <DropdownMenuShortcut className="pl-6">{shortcut}</DropdownMenuShortcut>}
            </StyledDropdownMenuItem>
          )
        })}
      </StyledDropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

const debugHandlers: Record<string, () => void> = {
  checkForUpdates: () => window.electronAPI.checkForUpdates(),
  installUpdate: () => window.electronAPI.installUpdate(),
  toggleDevTools: () => window.electronAPI.menuToggleDevTools(),
}
