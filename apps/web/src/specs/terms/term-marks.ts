/**
 * The project's terms in the reading view (DSI-4 step 4): a ProseMirror plugin that underlines each term, and each
 * allowed word of one, with a thin line, and shows its meaning in a small card while the pointer is on it or it has
 * the focus. The marks are decorations: the document is unchanged. It draws nothing until it is given terms
 * (`setTermMarks`, from `useTermMeanings.ts` while a person reads).
 *
 * - Not underlined: code (blocks and inline), the words of a link (it has its own focus), and what the document's
 *   schema holds as something else than text.
 * - Every use answers the pointer; Tab stops at the first use of a term after each heading, so a long section is not a
 *   row of the same stop. The meaning is the underline's accessible description too.
 * - The word with the focus keeps it when its paragraph is drawn again (a check's underline, a colleague's change).
 * - The card can be pointed at, stays until the pointer or the focus leaves, and Escape closes it (WCAG 1.4.13).
 * - Only the part of the document on screen, and a margin, is searched and drawn (as the checks' underlines are), and
 *   what was found in a paragraph is kept with it, so an edit elsewhere searches nothing again.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { termPlaces, type Term, type TermPlace } from '@nexgile/spec-model/terms'
import { visibleRange, windowFor } from '../checks/CheckDecorations'

type Translate = (key: string, values?: Record<string, unknown>) => string

export interface TermMarksState {
  terms: readonly Term[]
  byId: ReadonlyMap<string, Term>
  /** The places of the terms in a textblock, kept per textblock (they never change). */
  placesOf: (block: ProseMirrorNode) => readonly TermPlace[]
  /** The positions on screen, with the margin; null until the view says. */
  window: { from: number; to: number } | null
  decorations: DecorationSet
}

type TermMarksMeta = { terms: readonly Term[] } | { window: { from: number; to: number } }

export const termMarksKey = new PluginKey<TermMarksState>('specTermMarks')

/** What stands for everything that is not plain text: no word holds it, so none is found across it. */
const NOT_TEXT = '\ufffc'

/** A textblock's text with one character per position, code and links blanked out. */
export function readableText(block: ProseMirrorNode): string {
  let out = ''
  block.forEach((child) => {
    const plain = child.isText && !child.marks.some((mark) => mark.type.spec.code || mark.type.name === 'code' || mark.type.name === 'link')
    out += plain ? child.text! : NOT_TEXT.repeat(child.nodeSize)
  })
  return out
}

function finder(terms: readonly Term[]): TermMarksState['placesOf'] {
  if (terms.length === 0) return () => []
  const find = termPlaces(terms)
  const kept = new WeakMap<ProseMirrorNode, readonly TermPlace[]>()
  return (block) => {
    let places = kept.get(block)
    if (!places) kept.set(block, (places = find(readableText(block))))
    return places
  }
}

function draw(state: Pick<TermMarksState, 'placesOf' | 'byId' | 'window'>, doc: ProseMirrorNode): DecorationSet {
  if (!state.window || state.byId.size === 0) return DecorationSet.empty
  const decos: Decoration[] = []
  let seen = new Set<string>()
  doc.nodesBetween(Math.max(0, state.window.from), Math.min(doc.content.size, state.window.to), (node, pos) => {
    if (!node.isTextblock) return true
    if (node.type.name === 'heading') seen = new Set()
    if (node.type.spec.code) return false
    for (const place of state.placesOf(node)) {
      const term = state.byId.get(place.termId)
      if (!term) continue
      const first = !seen.has(term.id)
      seen.add(term.id)
      decos.push(
        Decoration.inline(pos + 1 + place.from, pos + 1 + place.to, {
          nodeName: 'span',
          class: 'spec-term',
          'data-term': term.id,
          'aria-description': term.meaning,
          ...(first ? { tabindex: '0' } : {}),
        }),
      )
    }
    return false
  })
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

function apply(tr: Transaction, value: TermMarksState, state: EditorState): TermMarksState {
  const meta = tr.getMeta(termMarksKey) as TermMarksMeta | undefined
  if (!meta && !tr.docChanged) return value
  let next = value
  if (tr.docChanged && value.window) next = { ...next, window: { from: tr.mapping.map(value.window.from, -1), to: tr.mapping.map(value.window.to, 1) } }
  if (meta && 'terms' in meta) next = { ...next, terms: meta.terms, byId: new Map(meta.terms.map((term) => [term.id, term])), placesOf: finder(meta.terms) }
  if (meta && 'window' in meta) next = { ...next, window: meta.window }
  if (next.terms.length === 0) return next === value ? value : { ...next, decorations: DecorationSet.empty }
  return { ...next, decorations: draw(next, state.doc) }
}

/** The transaction that underlines `terms` (none: takes the underlines away). */
export function setTermMarks(tr: Transaction, terms: readonly Term[]): Transaction {
  return tr.setMeta(termMarksKey, { terms } satisfies TermMarksMeta).setMeta('addToHistory', false)
}

/** The transaction that says which part of the document is on screen. */
export function setTermWindow(tr: Transaction, window: { from: number; to: number }): Transaction {
  return tr.setMeta(termMarksKey, { window } satisfies TermMarksMeta).setMeta('addToHistory', false)
}

/** The card's content: the agreed word, its meaning, the other words for it and what the code calls it. */
export function termCard(term: Term, t: Translate, doc: Document = document): HTMLElement {
  const card = doc.createElement('div')
  card.className = 'spec-term-card'
  card.setAttribute('role', 'tooltip')
  card.setAttribute('data-term-card', term.id)
  const line = (text: string, className: string) => {
    const p = doc.createElement('p')
    p.className = className
    p.dir = 'auto'
    p.textContent = text
    card.appendChild(p)
  }
  line(term.term, 'spec-term-card-word')
  line(term.meaning, 'spec-term-card-meaning')
  if (term.allowed.length > 0) line(t('specs.terms.reading.alsoCalled', { words: term.allowed.join(', ') }), 'spec-term-card-more')
  if (term.codeName) line(t('specs.terms.reading.inCode', { name: term.codeName }), 'spec-term-card-more')
  return card
}

/** How long the card stays after the pointer left, so it can be reached. */
export const CARD_LEAVE_MS = 200

/** Shows the card of the term under the pointer or with the focus, in the element that holds the editor. */
class TermCards {
  private card: HTMLElement | null = null
  private anchor: HTMLElement | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  /** The word with the focus: its element, its term, and which of the term's Tab stops it is. */
  private focused: { el: HTMLElement; term: string | undefined; nth: number } | null = null
  private refocusing = false

  constructor(
    private readonly view: EditorView,
    private readonly t: Translate,
  ) {
    const dom = view.dom
    dom.addEventListener('pointerover', this.enter)
    dom.addEventListener('pointerout', this.leave)
    dom.addEventListener('focusin', this.enter)
    dom.addEventListener('focusout', this.leave)
    dom.addEventListener('click', this.enter)
    dom.ownerDocument.addEventListener('keydown', this.key, true)
  }

  private termOf(target: EventTarget | null): HTMLElement | null {
    const el = target instanceof Element ? target.closest<HTMLElement>('[data-term]') : null
    return el && this.view.dom.contains(el) ? el : null
  }

  private enter = (event: Event) => {
    const el = this.termOf(event.target)
    if (event.type === 'focusin') this.focused = el ? { el, term: el.dataset.term, nth: this.stopsOf(el.dataset.term).indexOf(el) } : null
    if (el && !this.refocusing) this.show(el)
  }

  /** The Tab stops of a term, in the document's order. */
  private stopsOf(term: string | undefined): HTMLElement[] {
    return [...this.view.dom.querySelectorAll<HTMLElement>('[data-term][tabindex]')].filter((stop) => stop.dataset.term === term)
  }

  private leave = (event: Event) => {
    // A redraw takes the focus from the word and calls `update` before the microtask; when anything else took it, the
    // word is left alone from then on
    if (event.type === 'focusout') {
      const { focused } = this
      queueMicrotask(() => {
        if (this.focused === focused && focused?.el !== this.view.dom.ownerDocument.activeElement) this.focused = null
      })
    }
    if (!this.card || this.termOf(event.target) !== this.anchor) return
    // the focus keeps the card of its own term open while the pointer moves about
    if (event.type === 'pointerout' && this.anchor === this.view.dom.ownerDocument.activeElement) return
    this.later()
  }

  private key = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !this.card) return
    // Escape closes the card only: a drawer or a dialog behind it stays
    event.stopPropagation()
    this.hide()
  }

  private later() {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.hide(), CARD_LEAVE_MS)
  }

  private keep = () => {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private show(anchor: HTMLElement) {
    this.keep()
    if (this.anchor === anchor && this.card) return
    const term = termMarksKey.getState(this.view.state)?.byId.get(anchor.getAttribute('data-term') ?? '')
    const host = this.view.dom.parentElement
    if (!term || !host) return
    this.hide()
    const card = termCard(term, this.t, this.view.dom.ownerDocument)
    card.addEventListener('pointerenter', this.keep)
    card.addEventListener('pointerleave', () => this.later())
    host.appendChild(card)
    this.card = card
    this.anchor = anchor
    this.place()
  }

  /** Under the word, inside the editor's width; above it when there is no room below on the screen. */
  private place() {
    const { card, anchor } = this
    const host = card?.offsetParent
    if (!card || !anchor || !host) return
    // the first line of a term that wraps
    const word = anchor.getClientRects()[0] ?? anchor.getBoundingClientRect()
    const box = host.getBoundingClientRect()
    const left = Math.max(0, Math.min(word.left - box.left, box.width - card.offsetWidth))
    const below = word.bottom + card.offsetHeight + 8 <= window.innerHeight || word.top - card.offsetHeight - 8 < 0
    card.style.left = `${left}px`
    card.style.top = `${below ? word.bottom - box.top + 4 : word.top - box.top - card.offsetHeight - 4}px`
  }

  /**
   * After a redraw: the focus goes back to its word, and a card whose word is gone goes with it. The editor uses its
   * elements again for other text, so an element that is still there may not be the word's any more. Firefox leaves the
   * focus on such an element until it draws the page, and only then takes it away.
   */
  update() {
    const { focused } = this
    if (focused) {
      const nth = focused.el === this.view.dom.ownerDocument.activeElement ? this.stopsOf(focused.term).indexOf(focused.el) : -1
      if (nth >= 0) focused.nth = nth
      else this.refocus(focused)
    }
    if (this.anchor && (!this.anchor.isConnected || this.termOf(this.anchor) !== this.anchor)) this.hide()
  }

  private refocus({ el, term, nth }: { el: HTMLElement; term: string | undefined; nth: number }) {
    this.focused = null
    const next = this.stopsOf(term)[nth]
    const { activeElement, body } = this.view.dom.ownerDocument
    // the focus is somewhere else by now
    if (!next || (activeElement && activeElement !== body && activeElement !== el)) return
    // a card that Escape closed stays closed
    const open = this.card !== null && this.anchor === el
    this.refocusing = true
    next.focus({ preventScroll: true })
    this.refocusing = false
    if (!open) return
    this.keep()
    this.anchor = next
    this.place()
  }

  hide() {
    this.keep()
    this.card?.remove()
    this.card = null
    this.anchor = null
  }

  destroy() {
    this.hide()
    const dom = this.view.dom
    dom.removeEventListener('pointerover', this.enter)
    dom.removeEventListener('pointerout', this.leave)
    dom.removeEventListener('focusin', this.enter)
    dom.removeEventListener('focusout', this.leave)
    dom.removeEventListener('click', this.enter)
    dom.ownerDocument.removeEventListener('keydown', this.key, true)
  }
}

export function termMarksPlugin(t: Translate): Plugin<TermMarksState> {
  return new Plugin<TermMarksState>({
    key: termMarksKey,
    state: {
      init: () => ({ terms: [], byId: new Map(), placesOf: () => [], window: null, decorations: DecorationSet.empty }),
      apply: (tr, value, _old, state) => apply(tr, value, state),
    },
    props: {
      decorations: (state) => termMarksKey.getState(state)?.decorations ?? DecorationSet.empty,
    },
    view: (view) => {
      let frame = 0
      const cards = new TermCards(view, t)
      // what is on screen, read once a frame after a scroll, a resize or new terms, while there are terms
      const follow = () => {
        frame = 0
        if (view.isDestroyed) return
        const state = termMarksKey.getState(view.state)
        if (!state || state.terms.length === 0) return
        const visible = visibleRange(view)
        if (!visible) return
        const next = windowFor(visible, state.window, view.state.doc.content.size)
        if (next !== state.window) view.dispatch(setTermWindow(view.state.tr, next))
      }
      const soon = () => {
        if (!frame && typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(follow)
      }
      window.addEventListener('scroll', soon, { passive: true, capture: true })
      window.addEventListener('resize', soon, { passive: true })
      return {
        update(view, previous) {
          cards.update()
          const now = termMarksKey.getState(view.state)
          if (now?.terms.length && (now.terms !== termMarksKey.getState(previous)?.terms || view.state.doc !== previous.doc)) soon()
        },
        destroy() {
          if (frame) cancelAnimationFrame(frame)
          window.removeEventListener('scroll', soon, { capture: true })
          window.removeEventListener('resize', soon)
          cards.destroy()
        },
      }
    },
  })
}
