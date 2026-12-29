/**
 * The text of a one-page summary as its page shows it (PGE-7): the links behind a statement are small chips, so that the sentence is read
 * first, and a part that says "Not decided yet" stands out. Both are decorations: the text and its Markdown stay as they are. A press on a
 * chip leads to its source: the page is read by people who do not write on it.
 */
import { useEffect } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { decideSuggestion, serializeSpecDoc, suggestionsIn } from '@nexgile/spec-editor'
import { navigateShell } from '../../shell/router'
import { isSourcePlace, saysNotDecided, summaryPlainText } from '@nexgile/spec-model/one-page-summary'
import './one-page.css'

export const summaryLookKey = new PluginKey<DecorationSet>('onePageSummary')

const isLink = (node: ProseMirrorNode): boolean => node.marks.some(({ type }) => type.name === 'link')
/** What stands between two links that belong together. */
const isBetween = (node: ProseMirrorNode): boolean => node.isText && /^[\s·,;]*$/.test(node.text ?? '')

/** The links to sources of a block, each from and to: those at its end, and those that a person went on writing behind. */
export function sourcesIn(block: ProseMirrorNode): Array<[from: number, to: number]> {
  const pieces: Array<{ node: ProseMirrorNode; from: number; to: number }> = []
  block.forEach((node, from) => pieces.push({ node, from, to: from + node.nodeSize }))
  const words = (from: number, to: number) => block.textBetween(from, to, undefined, '\ufffc')
  const out: Array<[number, number]> = []
  for (let i = 0; i < pieces.length; i++) {
    if (!isLink(pieces[i]!.node)) continue
    const first = i
    while (i + 1 < pieces.length && (isLink(pieces[i + 1]!.node) || (isBetween(pieces[i + 1]!.node) && i + 2 < pieces.length && isLink(pieces[i + 2]!.node)))) i++
    if (!isSourcePlace(words(0, pieces[first]!.from), words(pieces[i]!.to, block.content.size))) continue
    for (const { node, from, to } of pieces.slice(first, i + 1)) if (isLink(node)) out.push([from, to])
  }
  return out
}

/** The words "Not decided yet" at the beginning of a block: its first sentence. */
const undecidedTo = (text: string): number => {
  const end = text.indexOf('.')
  return end === -1 ? text.length : end + 1
}

/** `withPlaces`: a source that is a page of the app is marked as a place to go to, which it is not for somebody who may not open the project. */
export function summaryDecorations(doc: ProseMirrorNode, withPlaces = true): DecorationSet {
  const found: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    if (node.type.name !== 'paragraph') return false
    const start = pos + 1
    const text = node.textContent
    if (saysNotDecided(text)) found.push(Decoration.inline(start, start + undecidedTo(text), { class: 'one-page-undecided' }))
    for (const [from, to] of sourcesIn(node)) {
      const href = String(doc.nodeAt(start + from)?.marks.find(({ type }) => type.name === 'link')?.attrs.href ?? '')
      const isPlace = withPlaces && pathOfSource(href, null, globalThis.location?.origin ?? '') !== null
      found.push(Decoration.inline(start + from, start + to, { class: 'one-page-source', ...(isPlace ? { 'data-one-page-place': '' } : {}) }))
    }
    return false
  })
  return DecorationSet.create(doc, found)
}

/**
 * Where a press on a source leads in the web app. A page has its place from the chip that the editor draws behind each mention (DOC-4), and
 * what is no page has its whole address in the link. Null for an address elsewhere: that is the editor's business, as in every text.
 */
export function pathOfSource(href: string, mentioned: string | null, origin: string): string | null {
  if (mentioned) return mentioned
  if (!URL.canParse(href)) return null
  const url = new URL(href)
  return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : null
}

function openSource(event: MouseEvent): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return false
  const link = event.target.closest('.one-page-source') && event.target.closest('a')
  if (!link) return false
  const chip = link.nextElementSibling
  const path = pathOfSource(link.getAttribute('href') ?? '', chip?.matches('a.spec-mention-chip-found') ? chip.getAttribute('href') : null, window.location.origin)
  if (!path) return false
  event.preventDefault()
  navigateShell(path)
  return true
}

export const summaryLookPlugin = (withPlaces = true): Plugin<DecorationSet> =>
  new Plugin({
    key: summaryLookKey,
    state: { init: (_config, state) => summaryDecorations(state.doc, withPlaces), apply: (tr, before) => (tr.docChanged ? summaryDecorations(tr.doc, withPlaces) : before) },
    props: { decorations: (state) => summaryLookKey.getState(state), handleDOMEvents: { click: (_view, event) => withPlaces && openSource(event) } },
  })

export function useSummaryLook(editor: Editor | null, withPlaces = true): void {
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    editor.registerPlugin(summaryLookPlugin(withPlaces))
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(summaryLookKey)
    }
  }, [editor, withPlaces])
}

/** The page for an email or a message: plain text, without what is only suggested and without the links. */
export function textOfPage(editor: Pick<Editor, 'state'> | null): string {
  if (!editor) throw new Error('no text yet')
  const { tr } = editor.state
  for (const id of suggestionsIn(tr.doc).keys()) decideSuggestion(tr, id, 'reject')
  return summaryPlainText(serializeSpecDoc(tr.doc))
}
