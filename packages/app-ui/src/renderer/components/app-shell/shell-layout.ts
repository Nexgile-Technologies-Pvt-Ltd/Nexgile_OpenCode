/**
 * Desktop shell arrangement: which window edge the sidebar (and the list beside it) sit on, and
 * which side of the chat panels the code editor sits on.
 *
 * Pure: PanelStackContainer lays the shell out with these CSS flex `order`s (the DOM order never
 * changes, so nothing remounts when a side flips), and AppShell / the title-bar chrome use the
 * edges to decide which header insets past the window controls:
 * - the leftmost visible header clears the macOS traffic lights (or, with the sidebar hidden on
 *   the left, the floating sidebar toggle);
 * - the rightmost visible header clears the title-bar actions and the Windows caption buttons.
 */

export type ShellSide = 'left' | 'right'

/** A shell column. `panels` stands for all content panels (or the empty placeholder). */
export type ShellItem = 'sidebar' | 'navigator' | 'editor' | 'panels'

export const SHELL_SIDES: readonly ShellSide[] = ['left', 'right']

export function isShellSide(value: unknown): value is ShellSide {
  return value === 'left' || value === 'right'
}

export function oppositeSide(side: ShellSide): ShellSide {
  return side === 'left' ? 'right' : 'left'
}

export interface ShellLayoutInput {
  sidebarPosition: ShellSide
  editorPosition: ShellSide
  /** The sidebar is shown (not collapsed, not in focus mode) */
  hasSidebar: boolean
  /** The list (navigator) is shown */
  hasNavigator: boolean
  /** The code editor pane is open */
  editorOpen: boolean
}

export interface ShellLayout {
  sidebarPosition: ShellSide
  editorPosition: ShellSide
  /** CSS flex `order` of each column; content panels and their sashes keep order 0 */
  order: Record<ShellItem, number>
  /** Visible columns, left to right */
  sequence: ShellItem[]
  leftmost: ShellItem
  rightmost: ShellItem
  /**
   * The list and the content panel beside it share one paper card: `first` joins the first
   * panel (list on the left), `last` the last one (list on the right), null when they don't meet.
   */
  navigatorJoin: 'first' | 'last' | null
}

export function computeShellLayout({
  sidebarPosition,
  editorPosition,
  hasSidebar,
  hasNavigator,
  editorOpen,
}: ShellLayoutInput): ShellLayout {
  const outward = sidebarPosition === 'left' ? -1 : 1
  const order: Record<ShellItem, number> = {
    sidebar: 3 * outward,
    navigator: 2 * outward,
    editor: editorPosition === 'left' ? -1 : 1,
    panels: 0,
  }

  const sequence: ShellItem[] = []
  if (hasSidebar) sequence.push('sidebar')
  if (hasNavigator) sequence.push('navigator')
  if (editorOpen) sequence.push('editor')
  sequence.push('panels')
  sequence.sort((a, b) => order[a] - order[b])

  const navIndex = sequence.indexOf('navigator')
  let navigatorJoin: ShellLayout['navigatorJoin'] = null
  if (navIndex !== -1) {
    // The column on the list's inner side (towards the content)
    const inner = sequence[navIndex - outward]
    if (inner === 'panels') navigatorJoin = sidebarPosition === 'left' ? 'first' : 'last'
  }

  return {
    sidebarPosition,
    editorPosition,
    order,
    sequence,
    leftmost: sequence[0],
    rightmost: sequence[sequence.length - 1],
    navigatorJoin,
  }
}
