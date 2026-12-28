/**
 * The text of a one-page summary as its page shows it (PGE-7): the links behind a statement are small chips, so that the sentence is read
 * first, and a part that says "Not decided yet" stands out. Both are decorations: the text and its Markdown stay as they are.
 */
import { useEffect } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { decideSuggestion, serializeSpecDoc, suggestionsIn } from '@nexgile/spec-editor'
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

/** The words "Not decided yet" at the beginning of a block: up to its first full stop. */
const undecidedTo = (text: string): number => {
  const end = text.indexOf('.')
  return end === -1 ? text.length : end
}

export function summaryDecorations(doc: ProseMirrorNode): DecorationSet {
  const found: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    if (node.type.name !== 'paragraph') return false
    const start = pos + 1
    const text = node.textContent
    if (saysNotDecided(text)) found.push(Decoration.inline(start, start + undecidedTo(text), { class: 'one-page-undecided' }))
    for (const [from, to] of sourcesIn(node)) found.push(Decoration.inline(start + from, start + to, { class: 'one-page-source' }))
    return false
  })
  return DecorationSet.create(doc, found)
}

export const summaryLookPlugin = (): Plugin<DecorationSet> =>
  new Plugin({
    key: summaryLookKey,
    state: { init: (_config, state) => summaryDecorations(state.doc), apply: (tr, before) => (tr.docChanged ? summaryDecorations(tr.doc) : before) },
    props: { decorations: (state) => summaryLookKey.getState(state) },
  })

export function useSummaryLook(editor: Editor | null): void {
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    editor.registerPlugin(summaryLookPlugin())
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(summaryLookKey)
    }
  }, [editor])
}

/** The page for an email or a message: plain text, without what is only suggested and without the links. */
export function textOfPage(editor: Pick<Editor, 'state'> | null): string {
  if (!editor) throw new Error('no text yet')
  const { tr } = editor.state
  for (const id of suggestionsIn(tr.doc).keys()) decideSuggestion(tr, id, 'reject')
  return summaryPlainText(serializeSpecDoc(tr.doc))
}
