/** Mermaid diagrams as pictures (SGN-3), each with a limit of time and size. One that cannot be drawn is missing in the answer: the file shows its source instead. */

export const DIAGRAM_LIMITS = {
  /** Characters of a diagram's source (the web app previews no longer one either). */
  sourceChars: 50_000,
  /** How long one drawing may take. */
  timeMs: 5_000,
  /** Drawings of one file; the diagrams after these are shown as their source. */
  perFile: 500,
} as const

export interface Diagram {
  bytes: Uint8Array
  /** Its size in the file, in pixels at 96 to the inch; `bytes` has twice as many. */
  width: number
  height: number
}

export interface DiagramOptions {
  timeMs?: number
  /** Tests only: another worker, such as one that never ends. */
  worker?: string | URL
}

/** Draws diagrams until `close`; one thread, started with the first. */
/** A letter of a script that none of our fonts has (`fonts.ts`): drawn, it would be an empty box. */
const NO_FONT = /(?=\p{L})[^\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Devanagari}\p{Script=Arabic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Common}\p{Script=Inherited}]/u

export const hasFonts = (text: string): boolean => !NO_FONT.test(text)

export class DiagramDrawer {
  private worker: Worker | null = null
  private readonly drawn = new Map<string, Diagram | null>()

  constructor(private readonly options: DiagramOptions = {}) {}

  /** The picture of `source`, or null when it cannot be drawn. The same source is drawn once. */
  async draw(source: string): Promise<Diagram | null> {
    const known = this.drawn.get(source)
    if (known !== undefined) return known
    if (source.length > DIAGRAM_LIMITS.sourceChars || this.drawn.size >= DIAGRAM_LIMITS.perFile || !hasFonts(source)) return null
    const diagram = await this.ask(source)
    this.drawn.set(source, diagram)
    return diagram
  }

  private ask(source: string): Promise<Diagram | null> {
    const worker = (this.worker ??= new Worker(this.options.worker ?? new URL('./diagram-worker.ts', import.meta.url)))
    return new Promise((resolve) => {
      const done = (diagram: Diagram | null, keep: boolean) => {
        clearTimeout(timer)
        if (!keep) this.close()
        resolve(diagram)
      }
      // the first drawing also loads the fonts, which has nothing to do with the diagram: the limit is generous
      const timer = setTimeout(() => done(null, false), this.options.timeMs ?? DIAGRAM_LIMITS.timeMs)
      worker.onmessage = (event: MessageEvent<{ png: Uint8Array; width: number; height: number } | null>) => done(event.data && { bytes: event.data.png, width: event.data.width, height: event.data.height }, true)
      worker.onerror = () => done(null, false)
      worker.postMessage(source)
    })
  }

  close(): void {
    this.worker?.terminate()
    this.worker = null
  }
}
