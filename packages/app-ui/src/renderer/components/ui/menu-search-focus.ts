import type { RefObject } from 'react'

/**
 * Props for a menu whose list has a search field: the field takes the keyboard when the menu opens
 * (#190, #1263). `autoFocus` loses it in a dialog such as Settings, which takes the focus back before
 * the menu opens, and the menu then focuses itself: typed letters jump from item to item and the
 * list is not filtered. A list too short for a search field focuses itself as every menu does.
 *
 * Spread them on the menu's content: Radix reads `onOpenAutoFocus` on DropdownMenu.Content, though
 * its types leave it out.
 */
export function menuSearchFocus(search: RefObject<HTMLInputElement | null>): { onOpenAutoFocus: (event: Event) => void } {
  return {
    onOpenAutoFocus: (event) => {
      if (!search.current) return
      event.preventDefault()
      search.current.focus({ preventScroll: true })
    },
  }
}
