/**
 * A microphone at every long field (EVR-3): the comments, the descriptions of a spec, a task, a skill. It stands at the field that has the focus, and
 * under it the bar while somebody dictates. The page knows nothing of it: the words arrive in its field as if they were typed.
 *
 * It is drawn at the end of the page, over everything, also over an open dialog, which would take a press outside it for "close" and the focus back.
 * So these events end here (`useOwnPlace`). By keyboard: `DICTATION_KEYS` begin and end it, Tab goes from the field into the bar and back.
 */
import * as React from 'react'
import { createPortal } from 'react-dom'
import { matchesHotkey } from '@/actions/hotkeys'
import { cn } from '@/lib/utils'
import { DictationBar, DictationMic } from './DictationBar'
import { barPlace, caretLine, isPlaceFree, longFieldOf, micPlace, visibleBox, type BarPlace, type Box, type LongField } from './fields'
import { insertIntoField } from './insert'
import { DICTATION_KEYS } from './keys'
import { openFolder } from './open-folder'
import type { HostDictation } from './source'
import { useDictation } from './useDictation'

const MIC = { fine: 28, coarse: 36 }
const BAR_WIDTH = 480
/** A narrow window has the bar at its lower edge, over its whole width. */
const NARROW = 640

const isCoarse = (): boolean => window.matchMedia('(pointer: coarse)').matches

/** What one sees of the window: the keyboard of a phone covers a part of it. */
function windowBox(): Box {
  const view = window.visualViewport
  const top = view?.offsetTop ?? 0
  const left = view?.offsetLeft ?? 0
  return { left, top, right: left + (view?.width ?? window.innerWidth), bottom: top + (view?.height ?? window.innerHeight) }
}

/** The element that it is drawn in: in a dialog of the browser itself, which covers every other element, else at the end of the page. */
function useOwnPlace(field: LongField | null): HTMLElement | null {
  const [place, setPlace] = React.useState<HTMLElement | null>(null)
  React.useEffect(() => {
    if (!field) return
    const own = document.createElement('div')
    own.setAttribute('data-dictation-field', '')
    own.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:var(--z-toast,250)'
    const keep = (event: Event) => event.stopPropagation()
    const events = ['pointerdown', 'mousedown', 'touchstart', 'focusin', 'wheel', 'touchmove'] as const
    for (const name of events) own.addEventListener(name, keep, { passive: true })
    const dialog = field.closest('dialog')
    ;(dialog?.matches(':modal') ? dialog : document.body).append(own)
    setPlace(own)
    return () => {
      own.remove()
      setPlace(null)
    }
  }, [field])
  return place
}

/** Runs `look` after everything that moves a field: scrolling, typing, a window that changes. */
function useWhereItIs<T>(field: LongField | null, look: () => T | null): T | null {
  const [where, setWhere] = React.useState<T | null>(null)
  const lookRef = React.useRef(look)
  lookRef.current = look
  React.useLayoutEffect(() => {
    if (!field) {
      setWhere(null)
      return
    }
    let frame = 0
    const again = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setWhere((before) => {
        const now = field.isConnected ? lookRef.current() : null
        return JSON.stringify(before) === JSON.stringify(now) ? before : now
      }))
    }
    again()
    const size = new ResizeObserver(again)
    size.observe(field)
    // A line above that comes or goes moves the field without changing it
    size.observe(document.body)
    window.addEventListener('scroll', again, { capture: true, passive: true })
    window.addEventListener('resize', again)
    window.addEventListener('input', again, true)
    document.addEventListener('selectionchange', again)
    window.visualViewport?.addEventListener('resize', again)
    window.visualViewport?.addEventListener('scroll', again)
    return () => {
      cancelAnimationFrame(frame)
      size.disconnect()
      window.removeEventListener('scroll', again, { capture: true })
      window.removeEventListener('resize', again)
      window.removeEventListener('input', again, true)
      document.removeEventListener('selectionchange', again)
      window.visualViewport?.removeEventListener('resize', again)
      window.visualViewport?.removeEventListener('scroll', again)
    }
  }, [field])
  return where
}

/** The long field that has the focus; it stays while `isHeld`, whatever else gets the focus. */
function useFocusedField(isHeld: boolean): LongField | null {
  const [field, setField] = React.useState<LongField | null>(() => longFieldOf(document.activeElement))
  const heldRef = React.useRef(isHeld)
  heldRef.current = isHeld
  React.useEffect(() => {
    let leaving: ReturnType<typeof setTimeout> | null = null
    const come = (event: FocusEvent) => {
      if (leaving) clearTimeout(leaving)
      leaving = null
      const next = longFieldOf(event.target)
      if (next) setField(next)
      else if (!heldRef.current) setField(null)
    }
    const go = () => {
      if (leaving) clearTimeout(leaving)
      // The window lost the focus, or something is about to take it
      leaving = setTimeout(() => { if (!heldRef.current && document.hasFocus() && document.activeElement === document.body) setField(null) }, 150)
    }
    document.addEventListener('focusin', come, true)
    document.addEventListener('focusout', go, true)
    return () => {
      if (leaving) clearTimeout(leaving)
      document.removeEventListener('focusin', come, true)
      document.removeEventListener('focusout', go, true)
    }
  }, [])
  React.useEffect(() => { if (!isHeld) setField((now) => (now && document.activeElement !== now && !now.contains(document.activeElement) ? null : now)) }, [isHeld])
  return field
}

export function FieldDictation({ hostOf }: { hostOf: () => HostDictation }) {
  const [isHeld, setIsHeld] = React.useState(false)
  const field = useFocusedField(isHeld)
  // The host is asked once for a field: a workspace that opens meanwhile does not take a dictation over
  const host = React.useMemo(hostOf, [field, hostOf])
  if (!field) return null
  return <AtField field={field} host={host} onHold={setIsHeld} />
}

/** One field after the other in the same place: what is said last still goes into the one it was said for. */
function AtField({ field, host, onHold }: { field: LongField; host: HostDictation; onHold: (isHeld: boolean) => void }) {
  const place = useOwnPlace(field)
  const bar = React.useRef<HTMLDivElement>(null)
  const source = React.useMemo(() => host.sourceFor(openFolder), [host])
  /** The field that the words are for, and the last of them. */
  const target = React.useRef<{ field: LongField; last: string }>({ field, last: '' })
  const { control, state } = useDictation({ source, speech: host.speech }, (words) => {
    const { field: to, last } = target.current
    if (insertIntoField(to, words, last) && words.text) target.current = { field: to, last: words.text }
  })
  const isOn = state.phase !== 'off'
  React.useEffect(() => { onHold(isOn) }, [isOn, onHold])
  React.useEffect(() => () => onHold(false), [onHold])
  // Another field got the focus: the dictation ends, and its last words go into the field before
  React.useEffect(() => { if (target.current.field !== field) void control.stop() }, [field, control])

  const start = () => { target.current = { field, last: '' } }
  const toField = () => { if (field.isConnected) field.focus({ preventScroll: true }) }
  const keys = React.useRef<(event: KeyboardEvent) => void>(() => {})
  keys.current = (event) => {
    if (event.isComposing) return
    const isInField = event.target instanceof Node && field.contains(event.target)
    const isInBar = event.target instanceof Node && !!bar.current?.contains(event.target)
    if (!isInField && !isInBar) return
    const take = () => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    if (matchesHotkey(event, DICTATION_KEYS)) {
      take()
      if (event.repeat) return
      if (isOn) void control.stop()
      else {
        start()
        void control.start()
      }
      toField()
      return
    }
    if (!isOn) return
    if (event.key === 'Escape') {
      take()
      control.cancel()
      toField()
      return
    }
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
    const stops = [...(bar.current?.querySelectorAll<HTMLElement>('button, select, input') ?? [])].filter((element) => !(element as HTMLButtonElement).disabled && element.getClientRects().length > 0)
    if (isInField && !event.shiftKey && stops[0]) {
      take()
      stops[0].focus()
    } else if (isInBar && document.activeElement === (event.shiftKey ? stops[0] : stops.at(-1))) {
      take()
      toField()
    }
  }
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => keys.current(event)
    // Before the page and the dialog around the field: Esc would close it
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const isShown = isOn || state.problem !== null
  const side = React.useRef<BarPlace['side'] | null>(null)
  const where = useWhereItIs(field, () => {
    const view = windowBox()
    const own = field.getBoundingClientRect()
    const visible = visibleBox(field, view)
    const isNarrow = view.right - view.left < NARROW
    const width = isNarrow ? view.right - view.left : Math.min(BAR_WIDTH, view.right - view.left - 16)
    const height = bar.current?.offsetHeight ?? 0
    const size = isCoarse() ? MIC.coarse : MIC.fine
    const barAt: BarPlace = isNarrow ? { left: view.left, top: view.bottom - height, side: 'edge' } : barPlace(visible, { width, height }, view, (box) => isPlaceFree(field, box), side.current)
    side.current = isShown && height > 0 ? barAt.side : null
    return {
      size,
      mic: isOn ? null : micPlace(own, visible, size, view, (box) => isPlaceFree(field, box), caretLine(field)),
      isNarrow,
      width,
      bar: barAt,
    }
  })
  // The bar changes its height with what it says
  const [, setBarHeight] = React.useState(0)
  React.useLayoutEffect(() => {
    if (!isShown || !bar.current) return
    const size = new ResizeObserver(([entry]) => {
      setBarHeight(entry!.contentRect.height)
      window.dispatchEvent(new Event('resize'))
    })
    size.observe(bar.current)
    return () => size.disconnect()
  }, [isShown, place])

  if (!place || !where) return null
  return createPortal(
    <>
      {!isOn && where.mic && (
        <DictationMic
          control={control}
          state={state}
          keys={DICTATION_KEYS}
          onStart={start}
          className="pointer-events-auto absolute size-auto border border-border bg-popover shadow-elev-1"
          style={{ left: where.mic.left, top: where.mic.top, width: where.size, height: where.size }}
        />
      )}
      {isShown && (
        <div
          ref={bar}
          className={cn('pointer-events-auto absolute max-h-[calc(100dvh-1rem)] overflow-y-auto overscroll-contain border-border bg-popover [--dictation-ground:var(--popover)] px-3.5 py-3 text-foreground shadow-elev-3', where.isNarrow ? 'rounded-t-2xl border-t pb-[max(0.75rem,env(safe-area-inset-bottom))]' : 'rounded-xl border')}
          style={{ left: where.bar.left, top: where.bar.top, width: where.width }}
        >
          <DictationBar control={control} state={state} showsPending onEnd={toField} />
        </div>
      )}
    </>,
    place,
  )
}
