/**
 * SHW-6: a workspace's app with the panel of its editor beside it. In a narrow window one of the two fills the page: the editor, or the app with a line that
 * leads back to the editor.
 *
 * The panel stays one element of the page while it is open, whatever the layout: a frame that is moved in a page starts from the beginning.
 */
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { i18n } from '@nexgile/shared/i18n'
import { Button } from '@/components/ui/button'
import { withCoworkStrings } from '../../app-strings'
import { useEditor } from './editor-store'
import { BOTH_FROM, paneWidth } from './pane-width'
import type { WebEditor } from './web-editor'

const EditorPane = lazy(withCoworkStrings(i18n, () => import('./EditorPane')))

const WIDTH_KEY = 'nexgile.webEditor.width'
function keptWidth(): number | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); it has no preferences file
    return Number(localStorage.getItem(WIDTH_KEY)) || null
  } catch {
    return null
  }
}

const CAN_FOCUS = 'button:not(:disabled), a[href], input, textarea, [contenteditable="true"], [tabindex="0"]'
const SOON_MS = 50

/**
 * The keyboard goes back to what had it in the app. Beside the panel the app may have shown fewer of its columns: what was in the others is drawn anew when
 * there is room again, and is found by its mark. Else it goes to the box of the chat.
 */
function giveBack(app: HTMLElement | null, last: { element: HTMLElement; mark: string | null } | null): (() => void) | undefined {
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = (left: number): void => {
    const { activeElement } = document
    if (!app || (activeElement && activeElement !== document.body)) return
    const drawnAnew = last?.mark ? app.querySelector(`[data-testid="${CSS.escape(last.mark)}"]`) : null
    const at = last?.element.isConnected ? last.element : drawnAnew?.matches(CAN_FOCUS) ? drawnAnew as HTMLElement : drawnAnew?.querySelector<HTMLElement>(CAN_FOCUS)
    if (!at && left > 0) {
      timer = setTimeout(() => { look(left - 1) }, SOON_MS)
      return
    }
    (at ?? app.querySelector<HTMLElement>('[contenteditable="true"], textarea'))?.focus({ preventScroll: true })
  }
  look(10)
  return () => { clearTimeout(timer) }
}

export function BesideEditor({ editor, networkPath, children }: {
  editor: WebEditor
  /** The page with the hosts that the workspaces reach; null: this person cannot change them. */
  networkPath: string | null
  children: ReactNode
}) {
  const { t } = useTranslation()
  const isOffered = editor.useIsOffered()
  const { store } = editor
  const { isOpen, isAside, frame } = useEditor(isOffered ? store : null)
  const all = useRef<HTMLDivElement>(null)
  const app = useRef<HTMLDivElement>(null)
  /** What had the keyboard in the app last: it gets it back when the panel closes. */
  const lastInApp = useRef<{ element: HTMLElement; mark: string | null } | null>(null)
  const [room, setRoom] = useState(0)
  const [wish, setWish] = useState(keptWidth)
  const [isWide, setWide] = useState(false)

  useLayoutEffect(() => {
    const element = all.current
    if (!element) return
    const measure = () => { if (element.clientWidth > 0) setRoom(element.clientWidth) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [])

  // A page that was loaded again shows it as before
  useEffect(() => {
    if (isOffered && store.wasOpen()) void store.open()
  }, [isOffered, store])
  // Switched off, or the page goes
  useEffect(() => {
    if (!isOffered) return
    return () => { store.dispose() }
  }, [isOffered, store])

  const isNarrow = room > 0 && room < BOTH_FROM
  const isShown = isOpen && !(isNarrow && isAside)
  const covers = isShown && (isNarrow || isWide)
  const width = paneWidth(room, wish)

  const isBeside = isShown && !covers
  useLayoutEffect(() => {
    editor.setBeside(isBeside)
    return () => { editor.setBeside(false) }
  }, [editor, isBeside])

  // What the app fixes at the right edge of the window stays beside the panel; under it, it is off the page
  const inset = isShown ? (covers ? room : width) : 0
  useLayoutEffect(() => {
    if (inset === 0) return
    document.documentElement.style.setProperty('--host-right-inset', `${inset}px`)
    return () => { document.documentElement.style.removeProperty('--host-right-inset') }
  }, [inset])
  useLayoutEffect(() => {
    const element = app.current
    if (!element || !covers) return
    element.inert = true
    element.toggleAttribute('data-app-covered', true)
    return () => {
      element.inert = false
      element.toggleAttribute('data-app-covered', false)
    }
  }, [covers])

  const wasShown = useRef(false)
  useEffect(() => {
    const isClosed = wasShown.current && !isShown
    wasShown.current = isShown
    if (isClosed) return giveBack(app.current, lastInApp.current)
  }, [isShown])

  const resize = (to: number) => {
    const next = paneWidth(room, to)
    setWish(next)
    try {
      // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); it has no preferences file
      localStorage.setItem(WIDTH_KEY, String(next))
    } catch { /* the browser keeps nothing for this page */ }
  }

  return (
    <div ref={all} className="relative flex h-full w-full min-w-0 flex-col">
      {isOpen && !isShown && (
        <div className="flex min-h-11 shrink-0 items-center justify-between gap-2 border-b border-subtle bg-paper px-3 text-label-sm" data-editor-aside="">
          <span>{t('cloud.webEditor.aside')}</span>
          <Button size="sm" variant="secondary" className="min-h-11 sm:min-h-0" onClick={() => { store.setAside(false) }}>{t('cloud.webEditor.show')}</Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div ref={app} className="relative h-full min-w-0 flex-1" onFocusCapture={({ target }) => { lastInApp.current = { element: target as HTMLElement, mark: (target as HTMLElement).closest('[data-testid]')?.getAttribute('data-testid') ?? null } }}>{children}</div>
        {/* Closed, its page writes for a moment what was typed last and which files are open. It keeps its size, which it writes too. */}
        {(isOpen || frame) && (
          <div
            data-editor-panel=""
            hidden={isOpen && !isShown}
            className={!isOpen ? 'invisible absolute inset-y-0 right-0' : covers ? 'absolute inset-0 z-10 bg-paper' : 'relative z-10 h-full shrink-0 border-l border-subtle bg-paper'}
            style={covers ? undefined : { width: isNarrow || isWide ? room : width }}
          >
            <Suspense fallback={<p role="status" className="p-4 text-label-sm text-secondary">{t('web.shell.loading')}</p>}>
              <EditorPane
                store={store}
                networkPath={networkPath}
                layout={isNarrow ? 'narrow' : isWide ? 'wide' : 'beside'}
                room={room}
                width={width}
                onResize={resize}
                onWide={setWide}
              />
            </Suspense>
          </div>
        )}
      </div>
    </div>
  )
}
