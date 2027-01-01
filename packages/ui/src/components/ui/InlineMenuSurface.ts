export interface InlineMenuSurfaceOptions<T> {
  className: string
  zIndex?: number | string
  onSelect: (item: T, index: number) => void
  render: (container: HTMLElement, items: T[], selectedIndex: number) => void
}

/** Space between the caret's line and the menu. */
const CARET_GAP = 8
/** Space the menu keeps to the edges of the window. */
const EDGE_GAP = 8

/**
 * Where a menu goes that belongs to the caret: under its line, over it when the window ends before the menu does (the
 * last line of a page), and inside the window in any case.
 */
export function placeAtCaret(
  caret: { top: number; bottom: number; left: number },
  menu: { width: number; height: number },
  view: { width: number; height: number },
): { top: number; left: number } {
  const below = caret.bottom + CARET_GAP
  const above = caret.top - CARET_GAP - menu.height
  const lowest = view.height - EDGE_GAP - menu.height
  const top = below <= lowest || above < EDGE_GAP ? Math.min(below, Math.max(EDGE_GAP, lowest)) : above
  return { top, left: Math.max(EDGE_GAP, Math.min(caret.left, view.width - EDGE_GAP - menu.width)) }
}

/**
 * Headless inline menu surface for caret-anchored menus (slash, mention, label, etc.).
 *
 * Provides:
 * - delegated click selection via data-index
 * - keyboard selection helpers
 * - scroll-follow for selected row
 * - a place at the caret that stays inside the window
 */
export class InlineMenuSurface<T> {
  readonly element: HTMLElement

  private readonly options: InlineMenuSurfaceOptions<T>

  private items: T[] = []

  private selectedIndex = 0

  constructor(options: InlineMenuSurfaceOptions<T>) {
    this.options = options

    this.element = document.createElement('div')
    this.element.className = options.className
    this.element.style.position = 'fixed'
    this.element.style.zIndex = String(options.zIndex ?? 'var(--z-panel, 50)')
    this.element.addEventListener('mousedown', this.keepFocus)
    this.element.addEventListener('click', this.handleClick)
  }

  mount(parent: HTMLElement = document.body) {
    parent.appendChild(this.element)
  }

  update(items: T[], selectedIndex?: number) {
    this.items = items

    if (typeof selectedIndex === 'number') {
      this.selectedIndex = this.clampSelectedIndex(selectedIndex)
    } else {
      this.selectedIndex = this.clampSelectedIndex(this.selectedIndex)
    }

    this.options.render(this.element, this.items, this.selectedIndex)
    this.ensureSelectedVisible()
  }

  setSelectedIndex(next: number) {
    this.selectedIndex = this.clampSelectedIndex(next)
    this.options.render(this.element, this.items, this.selectedIndex)
    this.ensureSelectedVisible()
  }

  moveSelection(step: number) {
    if (this.items.length === 0) return

    const total = this.items.length
    const next = (this.selectedIndex + step + total) % total
    this.setSelectedIndex(next)
  }

  getSelectedItem(): T | undefined {
    return this.items[this.selectedIndex]
  }

  /** Puts the menu at the caret's line; call it again after `update`, as its height follows its items. */
  setPosition(caret: DOMRect) {
    const { top, left } = placeAtCaret(caret, this.element.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight })
    this.element.style.top = `${top}px`
    this.element.style.left = `${left}px`
  }

  destroy() {
    this.element.removeEventListener('mousedown', this.keepFocus)
    this.element.removeEventListener('click', this.handleClick)
    this.element.remove()
  }

  private clampSelectedIndex(index: number): number {
    if (this.items.length === 0) return 0
    if (index < 0) return 0
    if (index >= this.items.length) return this.items.length - 1
    return index
  }

  private ensureSelectedVisible() {
    const selected = this.element.querySelector<HTMLElement>('[data-index].is-selected')
    if (!selected) return

    const selectedTop = selected.offsetTop
    const selectedBottom = selectedTop + selected.offsetHeight
    const viewTop = this.element.scrollTop
    const viewBottom = viewTop + this.element.clientHeight

    if (selectedTop < viewTop) {
      this.element.scrollTop = selectedTop
      return
    }

    if (selectedBottom > viewBottom) {
      this.element.scrollTop = selectedBottom - this.element.clientHeight
    }
  }

  /** The text keeps the focus, and the place where the chosen thing goes. */
  private keepFocus = (event: MouseEvent) => event.preventDefault()

  /** Chosen when the button is let go on it: whoever has hit the wrong one goes off it first (WCAG 2.5.2). */
  private handleClick = (event: MouseEvent) => {
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-index]')
    if (!target) return

    const index = Number(target.dataset.index ?? '-1')
    if (Number.isNaN(index) || index < 0 || index >= this.items.length) return

    this.setSelectedIndex(index)
    const item = this.items[index]
    if (!item) return
    this.options.onSelect(item, index)
  }
}
