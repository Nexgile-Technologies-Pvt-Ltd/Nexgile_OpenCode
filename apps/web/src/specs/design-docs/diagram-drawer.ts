/**
 * Draws a diagram for the page (WRK-5): in a worker, because the layout of a tangled one can take minutes, and in the page it would
 * stop everything, also for the people who only read a comment. 4 KB of arrows between a hundred boxes took 23 seconds.
 *
 * One at a time, in the order in which they are asked for. A drawing has {@link DIAGRAM_LIMIT_MS}, counted from when the code is
 * there; then the worker ends, the block says so, and the next one gets a new worker. The code is loaded with the first diagram. When
 * it does not arrive, all who wait are refused, and the next ask loads it again.
 *
 * What comes back is cleaned in the page (`sanitizeInlineSvg`, DOMPurify needs one), before anybody sees it.
 */
import { previewWithoutDrawing, type MermaidPreview } from './mermaid-preview'

export const DIAGRAM_LIMIT_MS = 5_000

export interface DiagramRequest {
  id: number
  source: string
}
export type DiagramReply = { isReady: true } | { id: number; preview: MermaidPreview }

/** A worker as this uses it (a test gives its own). */
export interface DiagramWorkerLike {
  onmessage: ((event: { data: DiagramReply }) => void) | null
  onerror: ((event: unknown) => void) | null
  postMessage(message: DiagramRequest): void
  terminate(): void
}

export interface DiagramDrawerOptions {
  start?: () => DiagramWorkerLike
  /** The cleaning, loaded with the first diagram. */
  loadCleaning?: () => Promise<(svg: string) => string>
  limitMs?: number
}

/** Refused (rejects) when the code that draws did not arrive, or when `signal` says that nobody waits any more. */
export type DrawDiagram = (source: string, signal?: AbortSignal) => Promise<MermaidPreview>

interface Ask extends DiagramRequest {
  signal: AbortSignal | undefined
  resolve(preview: MermaidPreview): void
  reject(error: unknown): void
}

export function createDiagramDrawer({
  start = () => new Worker(new URL('./diagram-worker.ts', import.meta.url), { type: 'module', name: 'spec-diagrams' }) as unknown as DiagramWorkerLike,
  loadCleaning = () => import('@nexgile/ui/sanitize-inline-svg').then(({ sanitizeInlineSvg }) => (svg: string) => sanitizeInlineSvg(svg)),
  limitMs = DIAGRAM_LIMIT_MS,
}: DiagramDrawerOptions = {}): DrawDiagram {
  let worker: { it: DiagramWorkerLike; isReady: boolean } | null = null
  let running: Ask | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let waiting: Ask[] = []
  let lastId = 0

  const stop = () => {
    clearTimeout(timer)
    if (worker) {
      worker.it.onmessage = worker.it.onerror = null
      worker.it.terminate()
    }
    worker = null
  }

  const startTheClock = () => {
    timer = setTimeout(() => {
      const late = running
      stop()
      running = null
      late?.resolve({ kind: 'tooSlow' })
      next()
    }, limitMs)
  }

  const fail = (error: unknown) => {
    stop()
    const all = running ? [running, ...waiting] : waiting
    running = null
    waiting = []
    for (const ask of all) ask.reject(error)
  }

  function next(): void {
    if (running) return
    const ask = waiting.shift()
    if (!ask) return
    if (ask.signal?.aborted) {
      ask.reject(ask.signal.reason)
      return next()
    }
    running = ask
    try {
      if (!worker) {
        const started = { it: start(), isReady: false }
        started.it.onmessage = ({ data }) => {
          if ('isReady' in data) {
            started.isReady = true
            if (running) startTheClock()
            return
          }
          if (data.id !== running?.id) return
          clearTimeout(timer)
          const { resolve } = running
          running = null
          resolve(data.preview)
          next()
        }
        started.it.onerror = () => fail(new Error('The code that draws diagrams did not arrive.'))
        worker = started
      }
      if (worker.isReady) startTheClock()
      worker.it.postMessage({ id: ask.id, source: ask.source })
    } catch (error) {
      fail(error)
    }
  }

  return async (source, signal) => {
    const known = previewWithoutDrawing(source)
    if (known) return known
    const drawn = new Promise<MermaidPreview>((resolve, reject) => {
      waiting.push({ id: ++lastId, source, signal, resolve, reject })
    })
    next()
    const [preview, clean] = await Promise.all([drawn, loadCleaning()])
    if (preview.kind !== 'svg') return preview
    const svg = clean(preview.svg)
    // Nothing left after cleaning (or no DOM) is an error rather than a blank block
    return svg ? { ...preview, svg } : { kind: 'error', message: '' }
  }
}

/** The page's own: one worker for every diagram on it. */
export const drawDiagram: DrawDiagram = createDiagramDrawer()
