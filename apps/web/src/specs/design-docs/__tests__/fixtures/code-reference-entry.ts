/** Browser fixture of ../code-reference-names.browser.test.ts: a design with references to code in an editor. `window.stored()` is its Markdown, `window.edit(false)` makes it read only. */
import { baseKeymap } from '@tiptap/pm/commands'
import { keymap } from '@tiptap/pm/keymap'
import { EditorState } from '@tiptap/pm/state'
import { EditorView } from '@tiptap/pm/view'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { codeReferenceNamesPlugin } from '../../CodeReferenceNames'
import { linkOpeningPlugin } from '../../link-opening'

export const DESIGN = 'Refused #[[file:acme/shop//services/orders/src/cancel-order.ts#L7-L14]], and it is kept.\n\nThe desk #[[file:acme/shop//apps/desk/src/main.ts#L1]] and the shop #[[file:acme/shop//apps/shop-web/src/main.ts]].\n'
const schema = specSchema('system_design')
const root = document.getElementById('root')!
root.className = 'spec-editor'
const said: string[] = []
let isEditable = true
const view = new EditorView(root, {
  state: EditorState.create({ doc: schema.nodeFromJSON(parseSpecMarkdown(DESIGN, 'system_design').doc), plugins: [codeReferenceNamesPlugin(), linkOpeningPlugin((key) => said.push(key)), keymap(baseKeymap)] }),
  attributes: { class: 'spec-editor-content' },
  editable: () => isEditable,
})
export interface ReferencePage { stored(): string; edit(on: boolean): void; said: string[] }
Object.assign(window, { stored: () => serializeSpecDoc(view.state.doc.toJSON()), said, edit: (on: boolean) => { isEditable = on; view.updateState(view.state) } } satisfies ReferencePage)
