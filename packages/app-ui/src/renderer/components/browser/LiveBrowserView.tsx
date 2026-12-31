/**
 * LiveBrowserView — a cloud browser's page in the web app's Browser panel (WEB-08), where the desktop places a
 * native view: pictures from the runner drawn on a canvas, and the person's mouse, wheel, keys and paste sent back
 * (RUN-14's live view). `live-stream.ts` watches and acknowledges, `live-input.ts` maps and paces the input.
 *
 * - The picture fits the area, its shape kept. The frame size asked for is the area in device pixels (the ratio at
 *   most 2), asked again 150 ms after a resize settles; while the person has the browser the page is also laid out
 *   for the area (`browser-pane:set-view-size`), and stays so after Give back.
 * - Keys go through a hidden text box that has the focus (a canvas gets no `beforeinput` or composition events), so
 *   the browser's own input methods work: a key that types a character or acts (Enter, arrows) is sent as a key; what
 *   an input method or a dead key composes is sent as text when it is done (`createLiveKeys`). Ctrl or Cmd+V reads
 *   the clipboard (only then) and sends it as text: over 10,000 characters it is refused here, and a refused
 *   permission is said. Escape twice within 1 s leaves the view for the panel (one Escape goes to the page).
 * - `interactive` false (the agent's session before Take over, another member holds it, a viewer): nothing is sent,
 *   except, while the person's own Select element runs (`picking`), the mouse and the wheel: RUN-14 lets those reach
 *   the picker without the browser, so the next click picks an element.
 *   A refusal from the runner is said once and noted as `browser_input_refused` with its reason (no keys or text).
 * - The tab hidden stops the stream; shown again, a new picture comes at once. The connection away: the last picture stays, and says so.
 * - The workspace's screen (MCH-7) is shown and driven the same way, from its own channels and with its own words (`source`).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { BrowserPanelFrame, BrowserPanelInput, BrowserPanelInputResult } from '@nexgile/shared/protocol'
import { useTransportConnectionState } from '@/hooks/useTransportConnectionState'
import { cn } from '@/lib/utils'
import { workspaceBreadcrumb } from '../../../shared/workspace-breadcrumbs'
import { buttonOf, createClickCounter, createLiveInput, createLiveKeys, fitFrameInArea, modifiersOf, refusalText, toFramePoint, watchBox, type LiveInput, type LiveInputRefusal, type LiveKeys } from './live-input'
import { createLiveStream, type LiveStream, type LiveStreamApi, type LiveStreamState } from './live-stream'

/** A resize settles this long before the frame size is asked again. */
const RESIZE_SETTLE_MS = 150
const INPUT_TOAST_ID = 'browser-live-input'

/** Where the picture comes from and the input goes, and what the view says about it. */
export interface LiveViewSource {
  api: LiveStreamApi & {
    input(instanceId: string, events: BrowserPanelInput[]): Promise<BrowserPanelInputResult>
    /** Lays the page out for the view; without it the picture has a size of its own. */
    setViewSize?(instanceId: string, size: { width: number; height: number }): Promise<unknown>
  }
  /** While the person drives, every key is the picture's: the app's own shortcuts rest (Ctrl+K, Ctrl+P). */
  takesKeys?: boolean
  words: Record<'label' | 'hint' | 'watching' | 'reconnecting' | 'stalled' | 'tooMany' | 'closed' | 'tooLarge', string>
}

/** The Browser panel's own: a browser of the workspace. */
function browserSource(): LiveViewSource {
  const { watch, unwatch, frameAck, onFrame, input, setViewSize } = window.electronAPI.browserPane
  return {
    api: { watch, unwatch, frameAck, onFrame, input, setViewSize },
    words: {
      label: 'cloud.browser.liveViewLabel',
      hint: 'cloud.browser.liveViewHint',
      watching: 'cloud.browser.liveViewWatching',
      reconnecting: 'cloud.browser.reconnecting',
      stalled: 'cloud.browser.stalled',
      tooMany: 'cloud.browser.tooManyWatchers',
      closed: 'cloud.browser.closed',
      tooLarge: 'cloud.browser.inputTooLarge',
    },
  }
}

/** What a button beside the view does with it. */
export interface LiveViewControls {
  /** Pastes the person's clipboard into what is shown. */
  paste(): void
  /** Resolves once the input so far has arrived. */
  settled(): Promise<void>
}

export interface LiveBrowserViewProps {
  instanceId: string
  /** Default: the workspace's browser. It must stay the same object while the view shows. */
  source?: LiveViewSource
  /** The page's title or address, for the view's label. */
  pageName: string
  /** Input goes to the page; otherwise the view only shows it. */
  interactive: boolean
  /** The person's Select element runs on this page: the mouse and the wheel go to the picker. */
  picking?: boolean
  /** The person has the browser (after Take over), or it is a tab of their own: the page is laid out for the view. */
  fitted: boolean
  /** Annotate shows a picture of the page: the page keeps the layout of the picture until it closes, so a mark finds its element. */
  held?: boolean
  /** Another member signs in: this person gets no picture (RUN-14 step 5). */
  withheld: boolean
  /** Bumped when the page moved on (a navigation): a picture is due. */
  pageRevision: number
  /** The runner says this person does not have the browser (`not-holder`). */
  onNotHolder?: () => void
  /** The browser is gone (`unknown-instance`, or the watch says so). */
  onClosed?: () => void
  /** Escape twice: focus goes back to the panel. */
  onLeave?: () => void
  /** For buttons beside the view. */
  controlsRef?: { current: LiveViewControls | null }
  className?: string
}

function base64Bytes(data: string): Uint8Array<ArrayBuffer> {
  const text = atob(data)
  const bytes = new Uint8Array(new ArrayBuffer(text.length))
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}

/** One wheel step in CSS pixels, as browsers scroll a line or a page. */
function wheelPixels(delta: number, mode: number, page: number): number {
  return mode === 1 ? delta * 16 : mode === 2 ? delta * page : delta
}

export function LiveBrowserView({ instanceId, source, pageName, interactive, picking = false, fitted, held = false, withheld, pageRevision, onNotHolder, onClosed, onLeave, controlsRef, className }: LiveBrowserViewProps) {
  const { t } = useTranslation()
  // The stream lives as long as the browser shown, not as long as one `t` (a new one when translations load)
  const tRef = React.useRef(t)
  tRef.current = t
  const [own] = React.useState(() => source ?? browserSource())
  const { api, words, takesKeys = false } = source ?? own
  const areaRef = React.useRef<HTMLDivElement>(null)
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const sinkRef = React.useRef<HTMLTextAreaElement>(null)
  const streamRef = React.useRef<LiveStream | null>(null)
  const inputRef = React.useRef<LiveInput | null>(null)
  const frameSizeRef = React.useRef({ width: 0, height: 0 })
  const [state, setState] = React.useState<LiveStreamState>({ kind: 'starting' })
  // While the connection is away nothing is sent, now or later: a click or a word that arrives a minute late hits what is there by then
  const connection = useTransportConnectionState()
  const away = connection?.mode === 'remote' && connection.status !== 'connected'
  const interactiveRef = React.useRef(interactive)
  interactiveRef.current = interactive && !away
  // The mouse and the wheel also go while the person's element picker runs
  const pointerRef = React.useRef(interactive || picking)
  pointerRef.current = (interactive || picking) && !away
  const callbacksRef = React.useRef({ onNotHolder, onClosed, onLeave })
  callbacksRef.current = { onNotHolder, onClosed, onLeave }
  const keysRef = React.useRef<LiveKeys | null>(null)
  if (!keysRef.current) {
    keysRef.current = createLiveKeys({
      send: event => { if (interactiveRef.current) inputRef.current?.push(event) },
      interactive: () => interactiveRef.current,
      onLeave: () => callbacksRef.current.onLeave?.(),
      notice: notice => { toast.error(tRef.current(notice === 'pasteDenied' ? 'cloud.browser.pasteDenied' : words.tooLarge), { id: INPUT_TOAST_ID }) },
    })
  }
  const keys = keysRef.current
  React.useEffect(() => {
    if (!controlsRef) return
    controlsRef.current = {
      paste: () => { void keys.paste().then(() => sinkRef.current?.focus({ preventScroll: true })) },
      settled: () => inputRef.current?.settled() ?? Promise.resolve(),
    }
    return () => { controlsRef.current = null }
  }, [keys, controlsRef])

  const areaSize = () => {
    const area = areaRef.current
    return area ? { width: area.clientWidth, height: area.clientHeight } : { width: 0, height: 0 }
  }

  // The stream and the input, for this browser
  React.useEffect(() => {
    const draw = async (frame: BrowserPanelFrame) => {
      const bitmap = await createImageBitmap(new Blob([base64Bytes(frame.data)], { type: 'image/jpeg' }))
      try {
        const canvas = canvasRef.current
        const context = canvas?.getContext('2d')
        if (!canvas || !context) return
        const area = areaSize()
        const ratio = window.devicePixelRatio || 1
        const width = Math.max(1, Math.round(area.width * ratio))
        const height = Math.max(1, Math.round(area.height * ratio))
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width
          canvas.height = height
        }
        const placed = fitFrameInArea({ width: frame.width, height: frame.height }, area)
        context.clearRect(0, 0, width, height)
        context.imageSmoothingQuality = 'high'
        context.drawImage(bitmap, placed.x * ratio, placed.y * ratio, placed.width * ratio, placed.height * ratio)
        frameSizeRef.current = { width: frame.width, height: frame.height }
      } finally {
        bitmap.close()
      }
    }
    const clear = () => {
      const canvas = canvasRef.current
      canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
      frameSizeRef.current = { width: 0, height: 0 }
    }
    const stream = createLiveStream({
      api: { watch: api.watch, unwatch: api.unwatch, frameAck: api.frameAck, onFrame: api.onFrame },
      instanceId,
      draw,
      clear,
      onState: (next) => {
        setState(next)
        if (next.kind === 'closed') callbacksRef.current.onClosed?.()
      },
      onReconnected: window.electronAPI.onReconnected?.bind(window.electronAPI),
    })
    const refused = (reason: LiveInputRefusal) => {
      workspaceBreadcrumb({ message: 'browser_input_refused', data: { reason } })
      const text = refusalText(reason)
      if (text) toast.error(tRef.current(words[text]), { id: INPUT_TOAST_ID })
      if (reason === 'not-holder') callbacksRef.current.onNotHolder?.()
      else if (reason === 'unknown-instance') callbacksRef.current.onClosed?.()
    }
    const input = createLiveInput({ send: events => api.input(instanceId, events), onRefused: refused })
    streamRef.current = stream
    inputRef.current = input

    const visible = () => document.visibilityState !== 'hidden'
    if (visible()) stream.show(watchBox(areaSize(), window.devicePixelRatio))
    const onVisibility = () => {
      if (visible()) stream.show(watchBox(areaSize(), window.devicePixelRatio))
      else stream.hide()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stream.dispose()
      input.dispose()
      streamRef.current = null
      inputRef.current = null
    }
  }, [instanceId, api, words])

  // A new holder, Take over again, or a picker started: input goes again
  React.useEffect(() => {
    if (interactive || picking) inputRef.current?.resume()
  }, [interactive, fitted, picking])

  React.useEffect(() => { streamRef.current?.setWithheld(withheld) }, [withheld])
  React.useEffect(() => { if (pageRevision > 0) streamRef.current?.expectFrame() }, [pageRevision])

  // Resizes: the frame size, and the page's own while the person has it
  React.useEffect(() => {
    const area = areaRef.current
    if (!area) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const settle = () => {
      timer = null
      const size = areaSize()
      if (size.width < 1 || size.height < 1) return
      streamRef.current?.resize(watchBox(size, window.devicePixelRatio))
      if (fitted && !held) void api.setViewSize?.(instanceId, size).catch(() => {})
    }
    const observer = new ResizeObserver(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(settle, RESIZE_SETTLE_MS)
    })
    observer.observe(area)
    if (fitted && !held) settle()
    return () => {
      observer.disconnect()
      if (timer) clearTimeout(timer)
    }
  }, [instanceId, fitted, held, api])

  const sendPointer = (event: BrowserPanelInput) => {
    if (pointerRef.current) inputRef.current?.push(event)
  }

  const localPoint = (event: { clientX: number; clientY: number }) => {
    const rect = areaRef.current!.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const clicksRef = React.useRef(createClickCounter())
  const pointer = (event: React.PointerEvent, action: 'move' | 'down' | 'up') => {
    if (!pointerRef.current || !areaRef.current) return
    const point = toFramePoint(localPoint(event), frameSizeRef.current, areaSize(), action === 'up')
    if (!point) return
    const held = action === 'move' ? (event.buttons & 1 ? 'left' : event.buttons & 4 ? 'middle' : event.buttons & 2 ? 'right' : undefined) : buttonOf(event.button)
    if (action !== 'move' && !held) return
    sendPointer({
      kind: 'mouse',
      action,
      x: point.x,
      y: point.y,
      ...(held ? { button: held } : {}),
      ...(action === 'down' ? { clickCount: clicksRef.current.down(event.timeStamp, localPoint(event), held!) } : {}),
      ...(action === 'up' ? { clickCount: clicksRef.current.up() } : {}),
      modifiers: modifiersOf(event),
    })
  }

  // The wheel needs a listener that may prevent the panel from scrolling
  React.useEffect(() => {
    const area = areaRef.current
    if (!area) return
    const onWheel = (event: WheelEvent) => {
      if (!pointerRef.current) return
      event.preventDefault()
      const point = toFramePoint(localPoint(event), frameSizeRef.current, areaSize())
      if (!point) return
      const page = areaSize().height
      sendPointer({ kind: 'wheel', x: point.x, y: point.y, deltaX: wheelPixels(event.deltaX, event.deltaMode, page), deltaY: wheelPixels(event.deltaY, event.deltaMode, page) })
    }
    area.addEventListener('wheel', onWheel, { passive: false })
    return () => area.removeEventListener('wheel', onWheel)
  }, [])

  const keyEventOf = (event: React.KeyboardEvent) => ({
    key: event.key,
    code: event.code,
    altKey: event.altKey,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    shiftKey: event.shiftKey,
    isComposing: event.nativeEvent.isComposing,
    keyCode: event.keyCode,
  })

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (keys.keyDown(keyEventOf(event)) === 'handled') event.preventDefault()
  }

  // The browser's own `beforeinput` (an InputEvent with `inputType`): React's onBeforeInput is made from `textInput`
  // or `keypress` and has neither
  React.useEffect(() => {
    const sink = sinkRef.current
    if (!sink) return
    const onBeforeInput = (event: InputEvent) => {
      if (keys.beforeInput({ data: event.data, inputType: event.inputType ?? '', isComposing: event.isComposing })) event.preventDefault()
    }
    sink.addEventListener('beforeinput', onBeforeInput)
    return () => sink.removeEventListener('beforeinput', onBeforeInput)
  }, [keys])

  const onCompositionEnd = (event: React.CompositionEvent<HTMLTextAreaElement>) => {
    keys.compositionEnd(event.data)
    if (sinkRef.current) sinkRef.current.value = ''
  }

  // Without a word the last picture would look like one that is live
  const shown = away && state.kind === 'live' ? 'restarting' : state.kind

  const message = shown === 'restarting'
    ? t(words.reconnecting)
    : state.kind === 'stalled'
      ? t(words.stalled)
      : state.kind === 'too-many'
        ? t(words.tooMany)
        : state.kind === 'closed'
          ? t(words.closed)
          : state.kind === 'failed'
            ? state.message
            : null
  const retry = state.kind === 'stalled' || state.kind === 'too-many' || state.kind === 'failed'

  return (
    <div
      ref={areaRef}
      data-browser-live-view=""
      data-live-state={shown}
      data-interactive={interactive ? '' : undefined}
      data-picking={picking ? '' : undefined}
      data-takes-keys={interactive && takesKeys ? '' : undefined}
      className={cn('relative min-h-0 flex-1 overflow-hidden bg-background focus-within:outline focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-accent', className)}
      onPointerDown={(event) => {
        sinkRef.current?.focus({ preventScroll: true })
        if (!pointerRef.current) return
        event.preventDefault()
        ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
        pointer(event, 'down')
      }}
      onPointerMove={event => pointer(event, 'move')}
      onPointerUp={event => pointer(event, 'up')}
      onContextMenu={(event) => { if (interactiveRef.current) event.preventDefault() }}
    >
      <canvas ref={canvasRef} aria-hidden="true" className={cn('absolute inset-0 h-full w-full', picking ? 'cursor-crosshair' : interactive ? 'cursor-default' : 'cursor-not-allowed')} />
      <textarea
        ref={sinkRef}
        aria-label={t(words.label, { name: pageName })}
        aria-description={interactive ? t(words.hint) : t(words.watching)}
        aria-readonly={!interactive}
        data-browser-live-input=""
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="absolute left-0 top-0 h-px w-px resize-none overflow-hidden border-0 bg-transparent p-0 text-transparent opacity-0 caret-transparent outline-none"
        onKeyDown={onKeyDown}
        onKeyUp={event => keys.keyUp(keyEventOf(event))}
        onCompositionEnd={onCompositionEnd}
        onInput={(event) => { if (!(event.nativeEvent as InputEvent).isComposing) event.currentTarget.value = '' }}
        onPaste={event => event.preventDefault()}
        onBlur={() => keys.blur()}
      />
      {withheld && <div data-live-withheld="" className="absolute inset-0 bg-background" />}
      {message && (
        <div role="status" className="absolute inset-x-0 top-1/3 mx-auto flex max-w-sm flex-col items-center gap-2 rounded-lg bg-background/95 px-4 py-3 text-center text-[0.8125rem] text-foreground shadow-minimal">
          <span>{message}</span>
          {retry && (
            <button type="button" onClick={() => streamRef.current?.retry()} className="state-overlay flex h-7 items-center rounded-md bg-accent-solid px-3 font-medium text-on-accent">
              {t('cloud.browser.retry')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
