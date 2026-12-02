/**
 * The spec editor's performance hook for the end-to-end tests (SPC-03 step 9): with `?perf=1` in the address the page
 * keeps, in `window.__specEditorPerf`,
 *
 * - `inputToPaint`: for each key the person typed, the time from the input event to the next frame after the editor
 *   changed (the event's `timeStamp` to a task queued after `requestAnimationFrame`), in ms;
 * - `syncedPaintAt`: when the document was first `synced` with its first screen drawn (ms since the page started
 *   loading, `performance.now()`).
 *
 * Without `?perf=1` nothing is installed and nothing is measured.
 */

export const SPEC_EDITOR_PERF_GLOBAL = '__specEditorPerf'

export interface SpecEditorPerf {
  inputToPaint: number[]
  syncedPaintAt: number | null
  reset(): void
}

export function perfRequested(search: string): boolean {
  return new URLSearchParams(search).get('perf') === '1'
}

/** The hook, installed once per page when `?perf=1` asks for it (else null). */
export function specEditorPerf(): SpecEditorPerf | null {
  if (typeof window === 'undefined' || !perfRequested(window.location.search)) return null
  const holder = window as unknown as Record<string, SpecEditorPerf | undefined>
  holder[SPEC_EDITOR_PERF_GLOBAL] ??= {
    inputToPaint: [],
    syncedPaintAt: null,
    reset() {
      this.inputToPaint.length = 0
    },
  }
  return holder[SPEC_EDITOR_PERF_GLOBAL]!
}

/** The time from `start` (an event's `timeStamp`) to just after the next frame. */
function afterNextPaint(done: () => void): void {
  requestAnimationFrame(() => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => done()
    channel.port2.postMessage(null)
  })
}

/** Measures every input of `dom` (the editor's element); returns the function that stops. */
export function measureInputToPaint(dom: HTMLElement, perf: SpecEditorPerf): () => void {
  const onInput = (event: Event) => {
    const start = event.timeStamp
    afterNextPaint(() => perf.inputToPaint.push(performance.now() - start))
  }
  dom.addEventListener('beforeinput', onInput)
  return () => dom.removeEventListener('beforeinput', onInput)
}

/** Records the first `synced` with its screen drawn. */
export function markSyncedPaint(perf: SpecEditorPerf): void {
  if (perf.syncedPaintAt !== null) return
  afterNextPaint(() => {
    perf.syncedPaintAt ??= performance.now()
  })
}
