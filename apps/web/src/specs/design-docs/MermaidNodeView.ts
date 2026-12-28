/**
 * Every ```mermaid fence of every document kind in the editor (SPC-09 step 7): the source as editable text and its
 * preview beside it (under it on narrow screens), drawn 300 ms after the last keystroke as the chat draws diagrams
 * (`renderInlineMermaidSvg`: `beautiful-mermaid`, then DOMPurify with its SVG profiles, loaded the first time a
 * diagram shows). A syntax error keeps the last drawing and shows the error under it; a diagram type that
 * `beautiful-mermaid` does not draw shows "Shown on GitHub; no preview here"; a diagram over 50 KB is not previewed.
 * When the code that draws does not arrive, the block says that it could not be drawn, and asks again at the next change.
 * **Show large** opens the drawing in its own size (`mermaid-large.ts`): beside the source a big one cannot be read.
 *
 * The source stays the node's own text (the editor's `contentDOM`): the preview only reads it, so the stored fence is
 * what was typed, byte for byte (SPC-15). Other fences keep the schema's own `pre`.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView, NodeView, ViewMutationRecord } from '@tiptap/pm/view'
import { createDesignBlockView, isDesignBlockFence } from './DesignBlockView'
import { openLargeDiagram } from './mermaid-large'
import { MERMAID_PREVIEW_DEBOUNCE_MS, nextShown, previewOf } from './mermaid-preview'
import { loadDiagramRenderer, type RenderDiagram } from './mermaid-renderer'

type Translate = (key: string, values?: Record<string, unknown>) => string

export const isMermaidFence = (node: ProseMirrorNode): boolean => String(node.attrs.info ?? '').trim().split(/\s+/)[0]?.toLowerCase() === 'mermaid'

export class MermaidBlockView implements NodeView {
  dom: HTMLElement
  contentDOM: HTMLElement
  private readonly preview: HTMLElement
  private readonly drawing: HTMLElement
  private readonly message: HTMLElement
  private readonly large: HTMLButtonElement
  private timer: ReturnType<typeof setTimeout> | null = null
  private shown: { svg: string | null } = { svg: null }
  private drawnText: string | null = null
  private destroyed = false

  constructor(private node: ProseMirrorNode, private readonly t: Translate, private readonly render: () => Promise<RenderDiagram> = loadDiagramRenderer) {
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
    this.large.className = 'spec-mermaid-button'
    this.large.textContent = t('specs.designDocs.mermaid.showLarge')
    this.large.hidden = true
    this.large.addEventListener('click', () => {
      const drawing = this.drawing.firstElementChild
      if (drawing) openLargeDiagram(drawing, t)
    })
    this.preview.append(this.drawing, this.large, this.message)
    this.dom.append(pre, this.preview)
    this.schedule(0)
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

  /**
   * The drawing, cleaned by DOMPurify's SVG profiles in `renderInlineMermaidSvg` (no script, foreignObject, on* or
   * javascript:). No Specs source writes markup into the page (`xss.test.tsx`): the cleaned text is parsed in a
   * detached document, which runs nothing and loads nothing, and only its `<svg>` element is moved in.
   */
  private showDrawing(svg: string | null): void {
    const root = svg === null ? null : new DOMParser().parseFromString(svg, 'text/html').body.firstElementChild
    if (root && root.localName === 'svg') this.drawing.replaceChildren(document.importNode(root, true))
    else this.drawing.replaceChildren()
    this.large.hidden = !this.drawing.firstElementChild
  }

  private async draw(): Promise<void> {
    const text = this.node.textContent
    if (text === this.drawnText) return
    const render = await this.render().catch(() => null)
    if (this.destroyed || text !== this.node.textContent) return
    if (!render) {
      // The code that draws did not arrive: the last drawing stays, and the next change asks for the code again
      this.dom.setAttribute('data-mermaid-state', 'error')
      this.message.textContent = this.t('specs.designDocs.mermaid.errorUnknown')
      return
    }
    this.drawnText = text
    const started = performance.now()
    const next = nextShown(this.shown, previewOf(text, render))
    this.dom.setAttribute('data-mermaid-ms', String(Math.round(performance.now() - started)))
    if (next.svg !== this.shown.svg) this.showDrawing(next.svg)
    this.shown = { svg: next.svg }
    this.dom.setAttribute('data-mermaid-state', next.error !== null ? 'error' : next.note ?? (next.svg ? 'drawn' : 'empty'))
    if (next.error !== null) this.message.textContent = next.error ? this.t('specs.designDocs.mermaid.error', { message: next.error }) : this.t('specs.designDocs.mermaid.errorUnknown')
    else if (next.note === 'notDrawn') this.message.textContent = this.t('specs.designDocs.mermaid.notDrawn')
    else if (next.note === 'tooLarge') this.message.textContent = this.t('specs.designDocs.mermaid.tooLarge')
    else this.message.textContent = ''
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
    this.destroyed = true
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
