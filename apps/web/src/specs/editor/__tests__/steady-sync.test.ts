/**
 * A plugin that comes to the open editor or goes leaves the text as it is (`steady-sync.ts`): the same nodes, nothing written, the caret
 * where it was, and what people type before and after reaches the others. Where the document may differ from the Yjs document it is still
 * written anew. Without a DOM: a stand-in for ProseMirror's view, which ends and makes the views of the plugins as it does.
 */
import { expect, test } from 'bun:test'
import { EditorState, Plugin, PluginKey, TextSelection, type PluginView, type Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { prosemirrorJSONToYXmlFragment, ySyncPlugin, ySyncPluginKey } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { parseSpecMarkdown, SPEC_COLLAB_FIELD, specSchema } from '@nexgile/spec-editor'
import { steadySync } from '../steady-sync'

const KIND = 'requirements'
const schema = specSchema(KIND)
const TEXT = '# Requirements\n\nIntroduction\n\n1. WHEN a gift is wrapped THE SYSTEM SHALL say so\n\nThe end.\n'

const parsed = (markdown: string) => parseSpecMarkdown(markdown, KIND).doc

function yText(markdown = TEXT): Y.Doc {
  const doc = new Y.Doc()
  prosemirrorJSONToYXmlFragment(schema, parsed(markdown), doc.getXmlFragment(SPEC_COLLAB_FIELD))
  return doc
}
const wordsOf = (doc: Y.Doc) => doc.getXmlFragment(SPEC_COLLAB_FIELD).toString()

/** ProseMirror's view as far as plugins see it: `updateState` with other plugins ends all their views and makes them anew. */
function viewOf(state: EditorState) {
  const written: Transaction[] = []
  let views: PluginView[] = []
  const view = {
    state,
    written,
    hasFocus: () => true,
    dispatch(tr: Transaction) {
      written.push(tr)
      view.updateState(view.state.apply(tr))
    },
    updateState(next: EditorState) {
      const before = view.state
      view.state = next
      if (before.plugins === next.plugins) {
        for (const each of views) each.update?.(view as never, before)
        return
      }
      view.end()
      view.begin()
    },
    end() {
      while (views.length > 0) views.pop()!.destroy?.()
    },
    begin() {
      views = []
      for (const plugin of view.state.plugins) if (plugin.spec.view) views.push(plugin.spec.view(view as unknown as EditorView))
    },
  }
  view.begin()
  return view
}

function opened(doc: Y.Doc, others: Plugin[] = []) {
  const sync = steadySync(ySyncPlugin(doc.getXmlFragment(SPEC_COLLAB_FIELD)))
  const view = viewOf(EditorState.create({ schema, plugins: [...others, sync] }))
  const come = (plugin: Plugin) => view.updateState(view.state.reconfigure({ plugins: [...view.state.plugins, plugin] }))
  const go = (plugin: Plugin) => view.updateState(view.state.reconfigure({ plugins: view.state.plugins.filter((p) => p !== plugin) }))
  /** What was written since the last time this was asked. */
  const written = () => view.written.splice(0).filter((tr) => tr.docChanged).length
  return { view, come, go, written, sync }
}
const some = () => new Plugin({ key: new PluginKey('some') })
const listeners = (doc: Y.Doc) => (doc.getXmlFragment(SPEC_COLLAB_FIELD) as unknown as { _dEH: { l: unknown[] } })._dEH.l.length

test('the text is written once, when the editor opens; plugins that come and go leave its nodes and the caret', () => {
  const doc = yText()
  const { view, come, go, written } = opened(doc)
  expect(view.state.doc.textContent).toContain('Introduction')
  expect(written()).toBe(1)
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 20)))
  const before = view.state.doc
  const plugins = [some(), new Plugin({ key: new PluginKey('other') })]
  for (const plugin of plugins) come(plugin)
  for (const plugin of plugins) go(plugin)
  expect(written()).toBe(0)
  expect(view.state.doc).toBe(before)
  expect(view.state.selection.from).toBe(20)
})

test('what is typed before and after a plugin came reaches the others, and theirs arrives', async () => {
  const doc = yText()
  const other = new Y.Doc()
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc))
  doc.on('update', (update: Uint8Array, origin: unknown) => origin !== 'other' && Y.applyUpdate(other, update, 'one'))
  other.on('update', (update: Uint8Array, origin: unknown) => origin !== 'one' && Y.applyUpdate(doc, update, 'other'))
  const { view, come } = opened(doc)
  const second = opened(other)
  const end = (v: typeof view) => v.state.doc.content.size - 1
  view.dispatch(view.state.tr.insertText(' One', end(view)))
  come(some())
  view.dispatch(view.state.tr.insertText(' two', end(view)))
  second.view.dispatch(second.view.state.tr.insertText(' three', end(second.view)))
  expect(view.state.doc.lastChild!.textContent).toBe('The end. One two three')
  expect(view.state.doc.eq(second.view.state.doc)).toBe(true)
  // each change is heard once
  await Promise.resolve()
  expect(listeners(doc)).toBe(1)
})

test('it is written again where it may differ: a change of the shared text while the views are made', async () => {
  const doc = yText()
  const { view, come, written } = opened(doc, [
    new Plugin({
      key: new PluginKey('writes'),
      view: () => ({
        destroy: () => {
          const line = doc.getXmlFragment(SPEC_COLLAB_FIELD).get(1) as Y.XmlElement
          ;(line.get(0) as Y.XmlText).insert(0, 'My ')
        },
      }),
    }),
  ])
  written()
  come(some())
  expect(written()).toBe(1)
  expect(view.state.doc.child(1).textContent).toBe('My Introduction')
  await Promise.resolve()
  expect(listeners(doc)).toBe(1)
})

test('another text in the state than the shared one is not kept, as before', () => {
  const doc = yText()
  const { view, written } = opened(doc)
  written()
  const words = wordsOf(doc)
  view.updateState(EditorState.create({ schema, doc: schema.nodeFromJSON(parsed('# Something else\n')), plugins: [...view.state.plugins, some()] }))
  expect(written()).toBe(1)
  expect(view.state.doc.textContent).toContain('Introduction')
  expect(wordsOf(doc)).toBe(words)
})

test('another editor, and the same one after a while without its views, read the shared text', async () => {
  const doc = yText()
  const { view, written } = opened(doc)
  const second = viewOf(view.state)
  expect(second.written.filter((tr) => tr.docChanged)).toHaveLength(1)
  second.end()
  view.end()
  await Promise.resolve()
  expect(listeners(doc)).toBe(0)
  ;((doc.getXmlFragment(SPEC_COLLAB_FIELD).get(1) as Y.XmlElement).get(0) as Y.XmlText).insert(0, 'My ')
  written()
  view.begin()
  expect(written()).toBe(1)
  expect(view.state.doc.child(1).textContent).toBe('My Introduction')
})

test('while an older version is shown the text is read again, as before', () => {
  const doc = yText()
  const { view, come, written } = opened(doc)
  const { binding } = ySyncPluginKey.getState(view.state)!
  written()
  view.dispatch(view.state.tr.setMeta(ySyncPluginKey, { snapshot: Y.snapshot(doc), prevSnapshot: Y.emptySnapshot }))
  let again = 0
  const real = binding._forceRerender.bind(binding)
  binding._forceRerender = () => {
    again++
    real()
  }
  come(some())
  expect(again).toBe(1)
})
