/** Browser fixture of ../input-method.browser.test.ts: a design in Suggesting. `window.page` puts the caret, and says what stands there. */
import { baseKeymap } from '@tiptap/pm/commands'
import { keymap } from '@tiptap/pm/keymap'
import { EditorState, Plugin, TextSelection, type PluginKey } from '@tiptap/pm/state'
import { EditorView } from '@tiptap/pm/view'
import { N, parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { LineBreaksAsText } from '../../../editor/line-breaks'
import { installSuggestionMarks } from '../../marks-view'
import { installSuggestWriter } from '../../suggest-plugin'

export interface InputMethodPage {
  /** Selects from `from` to `to`, counted from the start of the first paragraph; without `to` the caret stands there. */
  select(from: number, to?: number): void
  /** The paragraph with the caret, with [what is struck] and +what is new+. */
  shown(): string
  /** Goes on in Editing. */
  edit(): void
}

const schema = specSchema('design')
const doc = schema.nodeFromJSON(parseSpecMarkdown('# Design\n\nIt ends after 15 minutes of rest.\n\n**Never** for long.\n\n[Rules](https://example.test) hold.\n', 'design').doc)
const root = document.getElementById('root')!
root.style.whiteSpace = 'break-spaces'
const view = new EditorView(root, { state: EditorState.create({ schema, doc, plugins: [keymap(baseKeymap), new Plugin({ props: { domParser: new LineBreaksAsText(schema) } })] }) })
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
    let text = ''
    view.state.selection.$from.parent.forEach((node) => {
      const names = node.marks.map((mark) => mark.type.name)
      text += names.includes(N.suggestionDelete) ? `[${node.text}]` : names.includes(N.suggestionInsert) ? `+${node.text}+` : node.text
    })
    return text
  },
  edit,
}
Object.assign(window, { page })
