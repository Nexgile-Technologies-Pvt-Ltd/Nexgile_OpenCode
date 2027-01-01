import * as React from "react"

interface SidebarEntriesOptions {
  /** The side bar itself */
  paneRef: React.RefObject<HTMLElement | null>
  /** Another workspace begins at the first entry again */
  workspaceId: string | null
  /** The entries in their order; an entry beside them (a chat under its chat) is found on the page */
  ids: readonly string[]
  /** The side bar is the part of the app that a person went to by a shortcut */
  isFocused: boolean
  /** They went there just now, so the focus goes along */
  takesFocus: boolean
  /** The arrow to the right: to the next part of the app */
  onGoOn: () => void
}

const isShown = (element?: HTMLElement) => !!element && element.getClientRects().length > 0

/**
 * The entries of the side bar under the keyboard: Tab stops at one of them, and the arrow keys, Home and End go on from there as they stand on the page. Enter and Space
 * are the button's own. Every other control of the side bar, and a menu that is open over it, has its own keys.
 */
export function useSidebarEntries({ paneRef, workspaceId, ids, isFocused, takesFocus, onGoOn }: SidebarEntriesOptions) {
  const [focusedId, setFocusedId] = React.useState<string | null>(null)
  const elements = React.useRef<Map<string, HTMLElement>>(new Map())
  React.useEffect(() => setFocusedId(null), [workspaceId])
  const stop = focusedId !== null && ids.includes(focusedId) ? focusedId : ids[0]

  const getItemProps = React.useCallback((id: string) => ({
    // Always one that Tab finds, also before anybody was here; what is not in the list would be found by nobody
    tabIndex: id === stop || !ids.includes(id) ? 0 : -1,
    'data-focused': id === focusedId,
    ref: (element: HTMLElement | null) => {
      if (element) elements.current.set(id, element)
      else elements.current.delete(id)
    },
  }), [ids, stop, focusedId])

  /** While a key goes down to the entry: the arrow that goes on to the next one must not open the menu of this one. */
  const onKeyDownCapture = React.useCallback((event: React.KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const shown = [...elements.current.entries()]
      .filter(([, element]) => isShown(element))
      .sort(([, a], [, b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    const at = shown.findIndex(([, element]) => element === event.target)
    if (at < 0) return
    const last = shown.length - 1
    const next = { ArrowDown: at < last ? at + 1 : 0, ArrowUp: at > 0 ? at - 1 : last, Home: 0, End: last }[event.key]
    if (next === undefined && event.key !== 'ArrowRight') return
    event.preventDefault()
    event.stopPropagation()
    if (next === undefined) return onGoOn()
    setFocusedId(shown[next]![0])
    shown[next]![1].focus()
  }, [onGoOn])

  // A person goes to the side bar: the focus is at its entry. The entries change with every change of the data (a setting, a thread that reports): that gives the focus
  // back only to somebody whose entry went away under it, and takes it from no other control, dialog, menu or composer.
  React.useEffect(() => {
    if (!isFocused || ids.length === 0) return
    const isThere = focusedId !== null && isShown(elements.current.get(focusedId))
    const id = isThere ? focusedId : ids[0]!
    if (!isThere) setFocusedId(id)
    const { activeElement } = document
    const wentWithItsEntry = !isThere && focusedId !== null && activeElement === document.body
    if (!takesFocus && !wentWithItsEntry && activeElement !== paneRef.current) return
    requestAnimationFrame(() => elements.current.get(id)?.focus())
  }, [isFocused, takesFocus, paneRef, focusedId, ids])

  return { getItemProps, onKeyDownCapture }
}
