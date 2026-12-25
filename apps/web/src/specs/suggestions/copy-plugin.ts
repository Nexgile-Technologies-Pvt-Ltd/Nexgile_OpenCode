/**
 * What is copied or cut from a text with suggestions that wait (#1116): the text as it stands, as a download and an
 * export have it. The clipboard cannot carry a suggestion to another place, so without this a paste put the words that
 * go and the words that come beside each other, both as the document's own. A selection that holds nothing but suggested
 * words is copied as those words.
 *
 * A selection moved with the mouse is no copy: it keeps its suggestions.
 */
import { getTextBetween, getTextSerializersFromSchema } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState, type Selection } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { decideSuggestion, suggestionsIn } from '@nexgile/spec-editor'

/** The selection in the text without the suggestions that touch it, or null when there are none or nothing is left. */
export function selectionAsItStands(state: EditorState): { doc: ProseMirrorNode; selection: Selection } | null {
  const { from, to } = state.selection
  const touching = [...suggestionsIn(state.doc).values()].filter(s => s.parts.some(part => part.from < to && part.to > from))
  if (touching.length === 0) return null
  const tr = state.tr
  for (const { id } of touching) decideSuggestion(tr, id, 'reject')
  const selection = state.selection.map(tr.doc, tr.mapping)
  return selection.content().size === 0 ? null : { doc: tr.doc, selection }
}

export function suggestionCopyPlugin(): Plugin {
  // set by the browser's event, which comes before ProseMirror asks: a drag asks for the same slice
  let copying = false
  const starts = (view: EditorView) => {
    copying = !view.state.selection.empty
    return false
  }
  return new Plugin({
    key: new PluginKey('specSuggestionCopy'),
    props: {
      handleDOMEvents: { copy: starts, cut: starts },
      transformCopied(slice, view) {
        const settled = copying ? selectionAsItStands(view.state) : null
        return settled ? settled.selection.content() : slice
      },
      clipboardTextSerializer(_slice, view) {
        const settled = copying ? selectionAsItStands(view.state) : null
        copying = false
        if (!settled) return ''
        const textSerializers = getTextSerializersFromSchema(view.state.schema)
        const ranges = [...settled.selection.ranges].sort((a, b) => a.$from.pos - b.$from.pos)
        return ranges.map(({ $from, $to }) => getTextBetween(settled.doc, { from: $from.pos, to: $to.pos }, { textSerializers })).join('\n\n')
      },
    },
  })
}
