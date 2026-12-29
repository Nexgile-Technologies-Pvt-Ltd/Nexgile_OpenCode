/**
 * PGE-2: the line of facts under the name of a document. The name is mostly the first heading of the text itself, so what stands
 * under it stands in the text: an element after that heading, for React to draw into (as the card of a change, LIV-5). Where the
 * page writes the name above the text, the element is the first thing in the text.
 *
 * It is no part of the document: it is not copied, not printed, and the editor hears nothing of what happens in it.
 */
import { useEffect, useLayoutEffect, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { keepFocus } from '../suggestions/change-card'
import { firstHeadingOf, textStartOf } from './presence'

interface UnderTitleState {
  isInText: boolean
  decorations: DecorationSet
}

export const underTitleKey = new PluginKey<UnderTitleState>('specUnderTitle')

/** After the heading that is the name, which somebody may take away while they write; else before the text. */
export function placeUnderTitle(doc: ProseMirrorNode, isInText: boolean): number {
  if (!isInText || typeof firstHeadingOf(doc) !== 'string') return 0
  const { pos, node } = textStartOf(doc)
  return pos + node!.nodeSize
}

const decorationsOf = (doc: ProseMirrorNode, isInText: boolean, host: HTMLElement): DecorationSet =>
  DecorationSet.create(doc, [Decoration.widget(placeUnderTitle(doc, isInText), host, { key: 'spec-under-title', side: -1, marks: [], ignoreSelection: true, stopEvent: () => true })])

/** Before the browser draws; on a server, where nothing is drawn, React asks for the other one. */
export const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

function newHost() {
  const element = document.createElement('div')
  element.className = 'spec-under-title'
  element.setAttribute('data-print-hide', '')
  element.setAttribute('data-under-title', '')
  return { element, focus: keepFocus(element) }
}

/**
 * The element under the name. `isInText`: the text begins with the name; null: nothing is to stand there.
 *
 * It is there before the editor is, React draws into it from the first moment, and it is in the text before that is drawn: put there
 * a moment later, or empty and then filled, it pushed the text that somebody had begun to read.
 */
export function useUnderTitle(editor: Editor | null, isInText: boolean | null): HTMLElement | null {
  const [{ element, focus }] = useState(newHost)
  const isWanted = isInText !== null
  useBeforePaint(() => {
    if (!editor || editor.isDestroyed || !isWanted) return
    editor.registerPlugin(new Plugin<UnderTitleState>({
      key: underTitleKey,
      state: {
        init: (_config, state) => ({ isInText: false, decorations: decorationsOf(state.doc, false, element) }),
        apply(tr, value) {
          const meta = tr.getMeta(underTitleKey) as { isInText: boolean } | undefined
          if (!meta && !tr.docChanged) return value
          const is = meta?.isInText ?? value.isInText
          return { isInText: is, decorations: decorationsOf(tr.doc, is, element) }
        },
      },
      props: { decorations: (state) => underTitleKey.getState(state)?.decorations ?? DecorationSet.empty },
      view: () => ({ update: () => focus.put() }),
    }))
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(underTitleKey)
    }
  }, [editor, isWanted, element, focus])
  useBeforePaint(() => {
    if (!editor || editor.isDestroyed || isInText === null || underTitleKey.getState(editor.view.state)?.isInText === isInText) return
    editor.view.dispatch(editor.view.state.tr.setMeta(underTitleKey, { isInText }).setMeta('addToHistory', false))
  }, [editor, isInText])
  return isWanted ? element : null
}
