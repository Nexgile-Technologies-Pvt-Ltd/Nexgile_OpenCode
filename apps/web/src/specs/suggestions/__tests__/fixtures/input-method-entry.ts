/** Browser fixture of ../input-method.browser.test.ts and ../phone-keyboard.browser.test.ts: a design in Suggesting. `window.page` puts the caret, and says what stands there. */
import { baseKeymap } from '@tiptap/pm/commands'
import { keymap } from '@tiptap/pm/keymap'
import { EditorState, Plugin, TextSelection, type PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, EditorView } from '@tiptap/pm/view'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { N, parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { LineBreaksAsText } from '../../../editor/line-breaks'
import { phoneKeysPlugin } from '../../../editor/phone-keys'
import { installSuggestionMarks } from '../../marks-view'
import { installSuggestWriter } from '../../suggest-plugin'
import { draftsOf, installSuggestRemote } from '../../suggest-remote'

export interface InputMethodPage {
  /** Selects from `from` to `to`, counted from the start of the first paragraph; without `to` the caret stands there. */
  select(from: number, to?: number): void
  /** The paragraph with the caret, with [what is struck] and +what is new+. */
  shown(): string
  /** Goes on in Editing. */
  edit(): void
  /** Goes on in Suggesting as somebody who may only comment: what they write is a draft beside the text. */
  comment(): void
  /**
   * From now on a colleague's caret moves to and fro in the first paragraph, which is drawn anew each time. It keeps away from the person's
   * own: one that goes over the very word that is put together still ends the word in Chromium.
   */
  colleague(): void
  /** A colleague writes `text` into the first paragraph, or a paragraph above it. */
  colleagueWrites(at: number | 'above', text: string): void
}

const schema = specSchema('design')
const doc = schema.nodeFromJSON(parseSpecMarkdown('# Design\n\nIt ends after 15 minutes of rest.\n\n**Never** for long.\n\n[Rules](https://example.test) hold.\n', 'design').doc)
const root = document.getElementById('root')!
root.style.whiteSpace = 'break-spaces'
const view = new EditorView(root, { state: EditorState.create({ schema, doc, plugins: [keymap(baseKeymap), new Plugin({ props: { domParser: new LineBreaksAsText(schema) } }), phoneKeysPlugin()] }) })
const editor = {
  view,
  isDestroyed: false,
  registerPlugin(plugin: Plugin, handle?: (plugin: Plugin, plugins: readonly Plugin[]) => Plugin[]) {
    const { plugins } = view.state
    view.updateState(view.state.reconfigure({ plugins: handle ? handle(plugin, plugins) : [...plugins, plugin] }))
  },
  unregisterPlugin(key: PluginKey) {
    view.updateState(view.state.reconfigure({ plugins: view.state.plugins.filter((plugin) => plugin.spec.key !== key) }))
  },
} as unknown as Parameters<typeof installSuggestWriter>[0]

installSuggestionMarks(editor, { records: { get: () => undefined, want: () => undefined, subscribe: () => () => undefined } as unknown as Parameters<typeof installSuggestionMarks>[1]['records'], t: (key: string) => key })
let made = 0
const edit = installSuggestWriter(editor, { mine: new Set(), onNew: () => undefined, onRefused: () => undefined, newId: () => `s${++made}` })

/** Where the text of the first paragraph begins. */
const start = view.state.doc.firstChild!.nodeSize + 1
const page: InputMethodPage = {
  select(from, to = from) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start + from, start + to)))
    view.focus()
  },
  shown() {
    const drafts = draftsOf(view.state)
    if (drafts.length > 0) {
      const [from, to] = [view.state.selection.$from.start(), view.state.selection.$from.end()]
      let [text, at] = ['', from]
      for (const draft of [...drafts].sort((a, b) => a.from - b.from)) {
        text += view.state.doc.textBetween(at, draft.from) + (draft.from < draft.to ? `[${view.state.doc.textBetween(draft.from, draft.to)}]` : '') + (draft.text && `+${draft.text}+`)
        at = draft.to
      }
      return text + view.state.doc.textBetween(at, to)
    }
    let text = ''
    view.state.selection.$from.parent.forEach((node) => {
      const names = node.marks.map((mark) => mark.type.name)
      text += names.includes(N.suggestionDelete) ? `[${node.text}]` : names.includes(N.suggestionInsert) ? `+${node.text}+` : node.text
    })
    return text
  },
  edit,
  comment() {
    edit()
    installSuggestRemote(editor, { api: { create: () => new Promise<never>(() => undefined), withdraw: () => new Promise<never>(() => undefined) }, anchor: () => ({}) as never, t: (key: string) => key, onRefused: () => undefined })
  },
  colleague() {
    let at = 0
    const away = (state: EditorState) => (state.selection.from < start + 10 ? 12 : 0)
    const caret = (state: EditorState) => DecorationSet.create(state.doc, [Decoration.widget(start + away(state) + (at % 6), () => document.createElement('i'), { key: `caret-${at}`, side: 10 })])
    setInterval(() => {
      at += 1
      view.setProps({ decorations: caret })
    }, 3)
  },
  colleagueWrites(at, text) {
    const { tr } = view.state
    const above = start - 1
    view.dispatch((at === 'above' ? tr.insert(above, schema.node('paragraph', null, schema.text(text))) : tr.insertText(text, start + at)).setMeta(ySyncPluginKey, { isChangeOrigin: true }))
  },
}
Object.assign(window, { page })
