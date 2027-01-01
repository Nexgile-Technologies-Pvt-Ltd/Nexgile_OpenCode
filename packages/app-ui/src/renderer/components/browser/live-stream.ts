/**
 * The pictures of the live view of a cloud browser (WEB-08): watching it while the view is shown,
 * acknowledging each frame once it is drawn, and starting the stream again when it stalls. Plain
 * TypeScript with timers passed in (tests use fakes and a fake client).
 *
 * - `show(box)` watches (`browser-pane:watch`, the area in device pixels, `watchBox`); `hide()` (the
 *   tab hidden, the view gone) unwatches, so no frame comes while nobody looks; `resize(box)` watches
 *   again with a new size (the view waits 150 ms for the resize to settle), and asks nothing for the same one.
 * - Each frame of this browser goes to `draw`, and `browser-pane:frame-ack` follows once it is drawn:
 *   the runner sends the next one only then (RUN-14), so a slow link lowers the frame rate.
 * - A still page sends no frame (RUN-14), so a quiet stream is not a stalled one. A frame is due after
 *   a watch, after the page moved on (`expectFrame`: a navigation the panel saw) and after another
 *   member hands the browser back. When none comes within 5 s, the stream starts again once (unwatch
 *   and watch: the runner sends a new watcher its newest frame at once), noted as the breadcrumb
 *   `browser_stream_restart`; when that brings none either, the state is `stalled` and `retry()`
 *   tries again. After a reconnect (WEB-05) the stream starts again the same way.
 * - While another member signs in (`setWithheld(true)`, RUN-14 step 5) the runner sends this person
 *   no frame: the picture is cleared (the last frame is not kept) and nothing counts as stalled. A
 *   frame that arrives before the panel hears of the hand-back is acknowledged but drawn only once it
 *   does, so nothing is drawn while the view says someone signs in.
 * - A watch refused with "Too many people are watching this browser." is `too-many`, with "This
 *   browser is no longer open." `closed`; anything else is `failed` with its words.
 */

import {
  BROWSER_LIVE_VIEW_MESSAGES,
  type BrowserPanelFrame,
  type BrowserPanelWatchOptions,
  type BrowserPanelWatchResult,
} from '@nexgile/shared/protocol'
import { workspaceBreadcrumb } from '../../../shared/workspace-breadcrumbs'

/** No frame this long after one was due: the stream starts again (once, then Retry). */
export const LIVE_STREAM_STALL_MS = 5_000

export type LiveStreamState =
  | { kind: 'starting' }
  | { kind: 'live' }
  | { kind: 'restarting' }
  | { kind: 'stalled' }
  | { kind: 'withheld' }
  | { kind: 'hidden' }
  | { kind: 'too-many' }
  | { kind: 'closed' }
  | { kind: 'failed'; message: string }

/** What the stream needs of `window.electronAPI.browserPane`. */
export interface LiveStreamApi {
  watch(instanceId: string, options: BrowserPanelWatchOptions): Promise<BrowserPanelWatchResult>
  unwatch(instanceId: string): Promise<void>
  frameAck(instanceId: string, seq: number): Promise<void>
  onFrame(callback: (instanceId: string, frame: BrowserPanelFrame) => void): () => void
}

export interface LiveStream {
  show(box: BrowserPanelWatchOptions): void
  hide(): void
  resize(box: BrowserPanelWatchOptions): void
  /** The page moved on (a navigation): a frame is due. */
  expectFrame(): void
  setWithheld(withheld: boolean): void
  retry(): void
  dispose(): void
}

/**
 * What the view says. While the connection is away it says that it connects again, and it does so by itself (`onReconnected`): the last picture would look like
 * one that is live, and what was asked in that moment (the offline banner makes the picture smaller, which asks for another size) failed for no other reason.
 */
export function shownState(state: LiveStreamState, isAway: boolean): LiveStreamState['kind'] {
  return isAway && (state.kind === 'live' || state.kind === 'failed' || state.kind === 'stalled') ? 'restarting' : state.kind
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createLiveStream(options: {
  api: LiveStreamApi
  instanceId: string
  draw: (frame: BrowserPanelFrame) => Promise<void> | void
  clear: () => void
  onState: (state: LiveStreamState) => void
  /** WEB-05's reconnect (the web host); absent on the desktop. */
  onReconnected?: (callback: () => void) => () => void
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}): LiveStream {
  const { api, instanceId } = options
  const setTimer = options.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let box: BrowserPanelWatchOptions | null = null
  let visible = false
  let withheld = false
  /** The newest frame that came while withheld: the runner sends one only after the hand-back, drawn once the panel knows */
  let heldFrame: BrowserPanelFrame | null = null
  let restarted = false
  let stallTimer: unknown = null
  /** Bumped by each watch and hide: an answer to an older one changes nothing */
  let generation = 0
  let disposed = false
  let state: LiveStreamState | null = null

  const setState = (next: LiveStreamState) => {
    if (state && state.kind === next.kind && (next.kind !== 'failed' || (state as { message?: string }).message === next.message)) return
    state = next
    options.onState(next)
  }

  const cancelStall = () => {
    if (stallTimer !== null) clearTimer(stallTimer)
    stallTimer = null
  }

  const expectFrame = () => {
    if (disposed || !visible || withheld || stallTimer !== null) return
    stallTimer = setTimer(() => {
      stallTimer = null
      if (disposed || !visible || withheld) return
      if (restarted) {
        setState({ kind: 'stalled' })
        return
      }
      restarted = true
      workspaceBreadcrumb({ message: 'browser_stream_restart', data: { reason: 'stalled' } })
      setState({ kind: 'restarting' })
      void watch(true)
    }, LIVE_STREAM_STALL_MS)
  }

  /** Watches (`fresh`: as a new watcher, which gets the newest frame at once). */
  const watch = async (fresh: boolean) => {
    if (disposed || !visible || !box) return
    const asked = box
    const current = ++generation
    if (fresh) {
      await api.unwatch(instanceId).catch(() => {})
      if (current !== generation) return
    }
    try {
      await api.watch(instanceId, asked)
      if (current !== generation) return
      if (fresh) expectFrame()
    } catch (error) {
      if (current !== generation || disposed) return
      cancelStall()
      const message = messageOf(error)
      if (message.includes(BROWSER_LIVE_VIEW_MESSAGES.tooManyWatchers)) setState({ kind: 'too-many' })
      else if (message.includes(BROWSER_LIVE_VIEW_MESSAGES.closed)) setState({ kind: 'closed' })
      else setState({ kind: 'failed', message })
    }
  }

  const draw = async (frame: BrowserPanelFrame) => {
    try {
      await options.draw(frame)
    } catch {
      // A picture that does not decode is skipped; the next one replaces it
    }
  }

  const offFrame = api.onFrame((id, frame) => {
    if (id !== instanceId || disposed || !visible) return
    cancelStall()
    restarted = false
    if (withheld) {
      heldFrame = frame
      void api.frameAck(instanceId, frame.seq).catch(() => {})
      return
    }
    setState({ kind: 'live' })
    void (async () => {
      await draw(frame)
      if (!disposed) void api.frameAck(instanceId, frame.seq).catch(() => {})
    })()
  })

  const offReconnected = options.onReconnected?.(() => {
    if (disposed || !visible) return
    workspaceBreadcrumb({ message: 'browser_stream_restart', data: { reason: 'reconnect' } })
    cancelStall()
    restarted = false
    if (!withheld) setState({ kind: 'restarting' })
    void watch(true)
  }) ?? (() => {})

  return {
    show(next) {
      if (disposed) return
      box = next
      if (visible) return
      visible = true
      restarted = false
      setState(withheld ? { kind: 'withheld' } : { kind: 'starting' })
      void watch(true)
    },
    hide() {
      if (disposed || !visible) return
      visible = false
      generation++
      cancelStall()
      setState({ kind: 'hidden' })
      void api.unwatch(instanceId).catch(() => {})
    },
    resize(next) {
      if (disposed) return
      // The same size again (a new observer's first report, Take over's own resize): nothing to ask
      if (box && next.maxWidth === box.maxWidth && next.maxHeight === box.maxHeight) return
      box = next
      if (visible) void watch(false)
    },
    expectFrame,
    setWithheld(next) {
      if (disposed || next === withheld) return
      withheld = next
      if (withheld) {
        heldFrame = null
        cancelStall()
        options.clear()
        if (visible) setState({ kind: 'withheld' })
        return
      }
      const held = heldFrame
      heldFrame = null
      if (!visible) return
      if (held) {
        setState({ kind: 'live' })
        void draw(held)
        return
      }
      setState({ kind: 'starting' })
      expectFrame()
    },
    retry() {
      if (disposed || !visible) return
      cancelStall()
      restarted = false
      setState({ kind: 'starting' })
      void watch(true)
    },
    dispose() {
      if (disposed) return
      const wasVisible = visible
      disposed = true
      visible = false
      cancelStall()
      offFrame()
      offReconnected()
      if (wasVisible) void api.unwatch(instanceId).catch(() => {})
    },
  }
}
