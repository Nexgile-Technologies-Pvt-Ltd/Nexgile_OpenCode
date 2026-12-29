/**
 * The text stays as it is when a plugin comes to the open editor or goes (the marks of the comments, of suggestions, of a search).
 *
 * ProseMirror ends the views of all plugins then and makes them anew, at once, and y-tiptap's sync plugin writes the whole document from
 * its Yjs document each time a view of it is made. The words are the same afterwards, the nodes are not: in a document of 200 KB each of
 * the four plugins that come while a page opens took 50 ms, every decoration in the text was taken away and drawn again, and as the nodes
 * on the screen were never those of the document again, each later key compared all of them (5 ms).
 *
 * So the document is written once, when the editor opens, and again only when it may differ from the Yjs document: another editor, another
 * text in its state, or a change in between.
 */
import Collaboration from '@tiptap/extension-collaboration'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Plugin } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { ySyncPluginKey } from '@tiptap/y-tiptap'

/** What a view of the plugin left when it ended, until the end of the task that ended it. */
interface Left {
  view: EditorView
  /** The document that is in the Yjs document as well. */
  doc: ProseMirrorNode
  isChanged: boolean
}

/** `plugin`, y-tiptap's sync plugin, without writing the document again where a new view finds what the last one left. */
export function steadySync(plugin: Plugin): Plugin {
  const make = plugin.spec.view
  if (!make) return plugin
  let left: Left | null = null
  plugin.spec.view = (view) => {
    const { binding } = ySyncPluginKey.getState(view.state)!
    const isThere = left !== null && left.view === view && left.doc === view.state.doc && !left.isChanged
    left = null
    // of the plugin's own steps only this one is left out: it hears of changes again, and says that it is ready
    if (isThere) binding._forceRerender = () => undefined
    let made: ReturnType<typeof make>
    try {
      made = make(view)
    } finally {
      if (isThere) Reflect.deleteProperty(binding, '_forceRerender')
    }
    /** The document that both have; none while an older version is shown. */
    let synced: ProseMirrorNode | null = view.state.doc
    return {
      ...made,
      update(now, before) {
        made.update?.(now, before)
        const { snapshot, prevSnapshot } = ySyncPluginKey.getState(now.state)!
        synced = snapshot == null && prevSnapshot == null ? now.state.doc : null
      },
      destroy() {
        made.destroy?.()
        if (synced === null || binding.invalidContentError !== null) return
        const mine: Left = { view, doc: synced, isChanged: false }
        const onChange = () => {
          mine.isChanged = true
        }
        left = mine
        binding.type.observeDeep(onChange)
        // the new views are made in the same task: later nobody comes for it
        queueMicrotask(() => {
          binding.type.unobserveDeep(onChange)
          if (left === mine) left = null
        })
      },
    }
  }
  return plugin
}

export const SteadyCollaboration = Collaboration.extend({
  // The keys are taken also when there is nothing to take back or to make again. Left to others, Redo became Undo where the key comes as a
  // small z (a Mac with Cmd held, Caps Lock): the table of keys tries it without Shift then. And Undo became the browser's own.
  addKeyboardShortcuts() {
    const step = (name: 'undo' | 'redo') => () => {
      this.editor.commands[name]()
      return true
    }
    return { 'Mod-z': step('undo'), 'Mod-y': step('redo'), 'Shift-Mod-z': step('redo') }
  },
  addProseMirrorPlugins() {
    return (this.parent?.() ?? []).map((plugin) => (plugin.spec.key === ySyncPluginKey ? steadySync(plugin) : plugin))
  },
})
