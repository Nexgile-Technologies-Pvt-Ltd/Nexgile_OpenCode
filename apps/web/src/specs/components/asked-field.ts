/**
 * A link that leads to one field of a page (`?field=assignee`, `ITEM_FIELD_PARAM`): "Assign" on the home opens the page of the item or the bug, and
 * its person is chosen with the next press (QAL-2). The field has the focus as soon as it is there, and shows it also after a press of the mouse
 * (`[data-asked-field]` in index.css). It is asked for once: the address says it no longer.
 */
import { useEffect } from 'react'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { ITEM_FIELD_PARAM } from '../paths'

export const askedField = (): string | null => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(ITEM_FIELD_PARAM))

/** `may`: whether the person can change `field`; for who only reads, the page opens as always. */
export function useAskedField(field: string, may: boolean, find: () => HTMLElement | null | undefined): void {
  useEffect(() => {
    if (askedField() !== field) return
    const url = new URL(window.location.href)
    url.searchParams.delete(ITEM_FIELD_PARAM)
    window.history.replaceState(window.history.state, '', url.toString())
    if (!may) return
    focusSoon(() => {
      const element = find()
      if (element && element.dataset.askedField === undefined) {
        element.dataset.askedField = ''
        element.addEventListener('blur', () => delete element.dataset.askedField, { once: true })
      }
      return element
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page is there
  }, [])
}
