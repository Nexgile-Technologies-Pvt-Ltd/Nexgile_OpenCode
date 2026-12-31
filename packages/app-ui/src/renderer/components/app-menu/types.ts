import type { ReactNode } from 'react'
import type { SettingsMenuItem } from '../../../shared/menu-schema'

/** A place that the phone's menu leads to: what the sidebar offers on a wide window (EVR-2). */
export interface MenuPlace {
  id: string
  title: string
  icon: ReactNode
  /** Goes there. A place without it opens a page of its own with its `places`. */
  open?: () => void
  places?: MenuPlace[]
}

/**
 * Props shared by `AppMenu` (router) and the desktop/mobile shapes underneath.
 *
 * The menu owns only the Craft logo trigger and its dropdown/sheet — back/forward
 * nav lives directly in `TopBar.tsx` and does not pass through here.
 */
export interface AppMenuProps {
  onNewChat: () => void
  onNewWindow?: () => void
  onOpenSettings: () => void
  /** Navigate to a specific settings subpage */
  onOpenSettingsSubpage: (subpage: SettingsMenuItem['id']) => void
  onOpenKeyboardShortcuts: () => void
  onOpenStoredUserPreferences: () => void
  onToggleSidebar?: () => void
  onToggleFocusMode?: () => void
  /** The rows of the sidebar, which a phone does not show; the desktop menu leaves them out */
  places?: MenuPlace[]
  /** Desktop trigger glyph (defaults to the app symbol) */
  triggerIcon?: ReactNode
}
