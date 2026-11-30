/**
 * The app menu's rows that the host can carry out (WEB-02 through FND-03's `isMethodAvailable`):
 * a row whose client method the host does not offer (Quit, zoom and the window buttons, developer
 * tools, the logs folder in a browser) is left out, and the separators around it are tidied so no
 * section starts, ends or doubles with one. On desktop every method is available, so the menus
 * are as before.
 */
import type { ElectronAPI } from '../../../shared/types'
import type { MenuItem } from '../../../shared/menu-schema'

type IsMethodAvailable = (name: keyof ElectronAPI) => boolean

/** The client method behind each menu role (`DesktopAppMenu`'s role handlers). */
export const ROLE_METHODS: Readonly<Record<string, keyof ElectronAPI>> = {
  undo: 'menuUndo',
  redo: 'menuRedo',
  cut: 'menuCut',
  copy: 'menuCopy',
  paste: 'menuPaste',
  selectAll: 'menuSelectAll',
  zoomIn: 'menuZoomIn',
  zoomOut: 'menuZoomOut',
  resetZoom: 'menuZoomReset',
  minimize: 'menuMinimize',
  zoom: 'menuMaximize',
}

/** The client method behind each Debug menu action. */
export const DEBUG_METHODS: Readonly<Record<string, keyof ElectronAPI>> = {
  checkForUpdates: 'checkForUpdates',
  installUpdate: 'installUpdate',
  toggleDevTools: 'menuToggleDevTools',
}

/** The method a row calls, when it calls one directly. */
export function menuItemMethod(item: MenuItem): keyof ElectronAPI | undefined {
  if (item.type === 'role') return ROLE_METHODS[item.role]
  if (item.type === 'action') return DEBUG_METHODS[item.id]
  return undefined
}

/** Separators only between rows: none first, last or twice in a row. */
export function tidySeparators(items: readonly MenuItem[]): MenuItem[] {
  const tidy: MenuItem[] = []
  for (const item of items) {
    if (item.type === 'separator' && (tidy.length === 0 || tidy[tidy.length - 1]!.type === 'separator')) continue
    tidy.push(item)
  }
  while (tidy.length > 0 && tidy[tidy.length - 1]!.type === 'separator') tidy.pop()
  return tidy
}

/** The rows the host can carry out, separators tidied. */
export function availableMenuItems(items: readonly MenuItem[], isMethodAvailable: IsMethodAvailable): MenuItem[] {
  return tidySeparators(items.filter(item => {
    const method = menuItemMethod(item)
    return !method || isMethodAvailable(method)
  }))
}
