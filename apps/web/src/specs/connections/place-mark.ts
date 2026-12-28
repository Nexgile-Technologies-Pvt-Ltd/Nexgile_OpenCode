/** The requirement whose connections are shown beside the text, marked in it (LNK-2). A decoration: the text and its Markdown stay as they are. */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { editMapping } from '../editor/edit-mapping'
import type { PlacedAnchor } from '../sources/source-marks'

export const placeMarkKey = new PluginKey<DecorationSet>('specConnectedPlace')

function draw(doc: ProseMirrorNode, place: Pick<PlacedAnchor, 'from' | 'to' | 'itemTo'> | null): DecorationSet {
  if (!place) return DecorationSet.empty
  const [from, to] = [Math.max(0, place.from), Math.min(doc.content.size, place.itemTo ?? place.to)]
  const blocks: Decoration[] = []
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true
    blocks.push(Decoration.node(pos, pos + node.nodeSize, { class: 'spec-connected-place' }))
    return false
  })
  return blocks.length > 0 ? DecorationSet.create(doc, blocks) : DecorationSet.empty
}

export const placeMarkPlugin = (): Plugin<DecorationSet> =>
  new Plugin<DecorationSet>({
    key: placeMarkKey,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, value, _old, state) => {
        const meta = tr.getMeta(placeMarkKey) as { place: PlacedAnchor | null } | undefined
        if (meta) return draw(state.doc, meta.place)
        return tr.docChanged && value !== DecorationSet.empty ? value.map(editMapping(tr), tr.doc) : value
      },
    },
    props: { decorations: (state) => placeMarkKey.getState(state) ?? DecorationSet.empty },
  })

/** The transaction that marks a place, or takes the mark away. */
export const setPlaceMark = (tr: Transaction, place: PlacedAnchor | null): Transaction => tr.setMeta(placeMarkKey, { place }).setMeta('addToHistory', false)
