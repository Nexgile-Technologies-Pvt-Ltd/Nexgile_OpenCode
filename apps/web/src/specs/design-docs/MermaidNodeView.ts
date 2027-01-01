/**
 * Every ```mermaid fence of every document kind in the editor (SPC-09 step 7): the drawing as wide as the text, and with **Show code** the
 * source as editable text beside it (above it on narrow screens). The preview is drawn 300 ms after the last keystroke as every diagram of the Specs
 * pages (`diagram-drawer.ts`: `beautiful-mermaid` in a worker, then DOMPurify with its SVG profiles, loaded the first
 * time a diagram shows). A syntax error keeps the last drawing and shows the error under it; a note stands in place of
 * a drawing that `beautiful-mermaid` does not make, that is over 50 KB, or that takes too long.
 * When the code that draws does not arrive, the block says that it could not be drawn, and asks again at the next change.
 * **Show large** opens the drawing in its own size (`mermaid-large.ts`): beside the source a big one cannot be read.
 * The source comes by itself with the caret, with a comment on it, and where nothing could be drawn (editor.css). It stays
 * until somebody presses **Hide code**, so that nothing jumps while they write. A screen reader reads it in any case: it says what the
 * drawing says.
 *
 * The source stays the node's own text (the editor's `contentDOM`): the preview only reads it, so the stored fence is
 * what was typed, byte for byte (SPC-15). Other fences keep the schema's own `pre`.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView, NodeView, ViewMutationRecord } from '@tiptap/pm/view'
import { createDesignBlockView, isDesignBlockFence } from './DesignBlockView'
import { drawDiagram, type DrawDiagram } from './diagram-drawer'
import { drawingOf, fitIntoText } from './drawing-svg'
import { openLargeDiagram } from './mermaid-large'
import { MERMAID_PREVIEW_DEBOUNCE_MS, previewMessage } from './mermaid-preview'

type Translate = (key: string, values?: Record<string, unknown>) => string

export const isMermaidFence = (node: ProseMirrorNode): boolean => String(node.attrs.info ?? '').trim().split(/\s+/)[0]?.toLowerCase() === 'mermaid'

export class MermaidBlockView implements NodeView {
  dom: HTMLElement
  contentDOM: HTMLElement
  private readonly preview: HTMLElement
  private readonly drawing: HTMLElement
  private readonly message: HTMLElement
  private readonly large: HTMLButtonElement
  private readonly code: HTMLButtonElement
  private timer: ReturnType<typeof setTimeout> | null = null
  /** What **Show large** opens: the drawing that stands there, and the text it was made of. */
  private shown: { svg: string; source: string } | null = null
  private drawnText: string | null = null
  /** Ends the wait for a drawing that a newer text or the end of the block has made needless. */
  private asked = new AbortController()

  constructor(private node: ProseMirrorNode, private readonly t: Translate, private readonly drawer: DrawDiagram = drawDiagram) {
    this.dom = document.createElement('div')
    this.dom.className = 'spec-mermaid'
    this.dom.setAttribute('data-mermaid-block', '')
    const pre = document.createElement('pre')
    pre.setAttribute('data-type', 'spec-code')
    pre.setAttribute('data-info', String(node.attrs.info ?? ''))
    pre.className = 'spec-mermaid-source'
    this.contentDOM = document.createElement('code')
    pre.append(this.contentDOM)
    this.preview = document.createElement('figure')
    this.preview.className = 'spec-mermaid-preview'
    this.preview.contentEditable = 'false'
    this.preview.setAttribute('aria-label', t('specs.designDocs.mermaid.preview'))
    this.preview.setAttribute('data-mermaid-preview', '')
    this.drawing = document.createElement('div')
    this.drawing.className = 'spec-mermaid-drawing'
    this.message = document.createElement('figcaption')
    this.message.className = 'spec-mermaid-message'
    this.message.setAttribute('aria-live', 'polite')
    this.large = document.createElement('button')
    this.large.type = 'button'
    this.large.className = 'spec-diagram-button'
    this.large.textContent = t('specs.designDocs.mermaid.showLarge')
    this.large.hidden = true
    this.large.addEventListener('click', () => {
      if (this.shown) openLargeDiagram(this.shown, t, this.dom)
    })
    this.code = document.createElement('button')
    this.code.type = 'button'
    this.code.className = 'spec-diagram-button spec-mermaid-code'
    this.code.setAttribute('data-mermaid-code-toggle', '')
    this.code.addEventListener('click', () => this.showCode(!this.isCodeShown))
    this.showCode(false)
    this.preview.append(this.drawing, this.large, this.code, this.message)
    this.dom.append(pre, this.preview)
    document.addEventListener('selectionchange', this.onSelection)
    this.schedule(0)
  }

  private get isCodeShown(): boolean {
    return this.dom.hasAttribute('data-mermaid-code')
  }

  private showCode(isShown: boolean): void {
    this.dom.toggleAttribute('data-mermaid-code', isShown)
    this.code.setAttribute('aria-expanded', String(isShown))
    this.code.textContent = this.t(isShown ? 'specs.designDocs.mermaid.hideCode' : 'specs.designDocs.mermaid.showCode')
  }

  /** Whoever writes or suggests a change moves the caret into the source: they see where they write. */
  private readonly onSelection = (): void => {
    if (this.isCodeShown) return
    const at = document.getSelection()?.focusNode
    if (at && this.contentDOM.contains(at)) this.showCode(true)
  }

  update(node: ProseMirrorNode): boolean {
    if (node.type !== this.node.type || !isMermaidFence(node)) return false
    const changed = node.textContent !== this.node.textContent
    this.node = node
    if (changed) this.schedule(MERMAID_PREVIEW_DEBOUNCE_MS)
    return true
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.draw()
    }, ms)
  }

  private async draw(): Promise<void> {
    const text = this.node.textContent
    if (text === this.drawnText) return
    this.asked.abort()
    const { signal } = (this.asked = new AbortController())
    const started = performance.now()
    const preview = await this.drawer(text, signal).catch(() => null)
    if (signal.aborted || text !== this.node.textContent) return
    if (!preview) {
      // The code that draws did not arrive: the last drawing stays, and the next change asks for the code again
      this.dom.setAttribute('data-mermaid-state', 'error')
      this.message.textContent = this.t('specs.designDocs.mermaid.errorUnknown')
      return
    }
    this.drawnText = text
    this.dom.setAttribute('data-mermaid-ms', String(Math.round(performance.now() - started)))
    // While a mistake is typed the last drawing stays
    if (preview.kind !== 'error') {
      const drawing = preview.kind === 'svg' ? drawingOf(preview.svg) : null
      if (drawing) fitIntoText(drawing)
      this.drawing.replaceChildren(...(drawing ? [drawing] : []))
      this.shown = drawing && preview.kind === 'svg' ? { svg: preview.svg, source: text } : null
      this.large.hidden = !drawing
    }
    this.dom.setAttribute('data-mermaid-state', preview.kind === 'svg' ? 'drawn' : preview.kind)
    this.message.textContent = previewMessage(preview, this.t)
  }

  /**
   * Only the source (the `contentDOM`) is the document's: the preview, and the state attributes this view sets on its
   * block, are not (read as a change of the document, they would make the editor draw the block again, endlessly).
   */
  ignoreMutation(mutation: ViewMutationRecord): boolean {
    if (mutation.type === 'selection') return false
    return !this.contentDOM.contains(mutation.target as Node)
  }

  stopEvent(event: Event): boolean {
    return event.target instanceof Node && this.preview.contains(event.target)
  }

  destroy(): void {
    document.removeEventListener('selectionchange', this.onSelection)
    this.asked.abort()
    if (this.timer) clearTimeout(this.timer)
  }
}

/**
 * The node view of a fence: the Mermaid view for ```mermaid, DOC-3's card for ```component and ```model (with the
 * editor's view, whose names it shares), else null (the schema's own `pre`).
 */
export function createCodeBlockView(node: ProseMirrorNode, t: Translate, view?: EditorView): NodeView | null {
  if (isMermaidFence(node)) return new MermaidBlockView(node, t)
  if (view && isDesignBlockFence(node)) return createDesignBlockView(node, view, t)
  return null
}
