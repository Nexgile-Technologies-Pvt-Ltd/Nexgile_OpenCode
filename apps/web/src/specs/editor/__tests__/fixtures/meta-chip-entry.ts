/** Browser fixture of ../meta-chip.browser.test.ts: a plan of two tasks in an editor whose meta lines are chips. `window.stored()` is its Markdown. */
import { EditorState } from '@tiptap/pm/state'
import { EditorView } from '@tiptap/pm/view'
import { N, parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { createMetaChipView } from '../../nodes/SpecMetaChip'

const schema = specSchema('tasks')
const PLAN = '- [ ] 1. Create the table\n  - _Requirements: 1.1_\n- [ ] 2. Read the table\n  - _Requirements: 1.2_\n  - _Depends: 1_\n'
const doc = schema.nodeFromJSON(parseSpecMarkdown(PLAN, 'tasks').doc)
const view: EditorView = new EditorView(document.getElementById('root')!, {
  state: EditorState.create({ schema, doc }),
  nodeViews: { [N.specMetaLine]: (node, editor, getPos) => createMetaChipView(node, editor, getPos, (key: string) => key) },
})
Object.assign(window, { stored: () => serializeSpecDoc(view.state.doc.toJSON()) })
