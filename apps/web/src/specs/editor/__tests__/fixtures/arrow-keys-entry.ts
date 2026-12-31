/** Browser fixture of ../arrow-keys.browser.test.ts: a paragraph with one mark behind "Before " in the editor of the page. */
import { Editor } from '@tiptap/core'
import { Plugin, TextSelection } from '@tiptap/pm/state'
import { DecorationSet } from '@tiptap/pm/view'
import { Awareness } from 'y-protocols/awareness'
import { yjsAdapter } from '@nexgile/spec-editor/collab/adapter'
import { commentDecorations } from '../../../comments/CommentHighlights'
import { mentionDecorations } from '../../../design-docs/MentionChips'
import { CODE_OF_TODAY } from '../../../design-docs/links-model'
import { linkDecorations } from '../../../design-docs/LinkStatusDecorations'
import { markElement } from '../../../feature-rules/rule-marks'
import { numberElement } from '../../../connections/place-numbers'
import { markBehind } from '../../edit-mapping'
import { specPageExtensions } from '../../extensions'

const t = ((key: string) => key) as never
const FILE = 'src/pay.ts'
const DOCUMENT = '/specs/SHOP/documents/1'

type Marks = (doc: Editor['state']['doc'], at: number) => DecorationSet
const link = (url: string | null): Marks => (doc) => linkDecorations(doc, 'design', new Map([[FILE, { href: FILE, kind: 'code', status: 'ok', targetPath: FILE, url } as never]]), CODE_OF_TODAY, t)
const alone = (draw: () => HTMLElement): Marks => (doc, at) => DecorationSet.create(doc, [markBehind(at, draw, { side: -1, key: 'mark' })])

/** Everything that stands between two words of a document and is no text of it. */
const MARKS = {
  comment: (doc, at) => commentDecorations(doc, new Map([['one', { from: at, to: at + 5 }]]), new Map(), null, t, () => {}),
  'open comment': (doc, at) => commentDecorations(doc, new Map([['one', { from: at, to: at + 5 }]]), new Map(), 'one', t, () => {}),
  'file that was found': link(null),
  'file that opens': link('https://code.fabrikam.test/pay.ts'),
  'mentioned document': (doc) => mentionDecorations(doc, 'design', new Map([[DOCUMENT, { href: DOCUMENT, target: 'document', found: true, title: 'Pay' } as never]]), () => '/pay', t, () => {}),
  'mark of a rule': alone(() => markElement({ rule: { id: 'r1', ref: 'R1', text: 'A rule' }, text: 'Will change', label: 'Will change' }, () => {})),
  number: alone(() => numberElement({ anchor: '1.1', number: '1.1', isWritten: false }, { label: () => '1.1', open: () => {} } as never)),
  'number that nobody can press': alone(() => numberElement({ anchor: '1.1', number: '1.1', isWritten: false }, { label: () => '1.1', open: null } as never)),
} satisfies Record<string, Marks>
export type MarkOfText = keyof typeof MARKS
const TEXT: Partial<Record<MarkOfText, string>> = { 'file that was found': `[Before](${FILE}) after`, 'file that opens': `[Before](${FILE}) after`, 'mentioned document': `[Before](${DOCUMENT}) after` }

export interface ArrowKeysPage {
  marks: MarkOfText[]
  /** The caret stands at the end then, or at the start. */
  open(mark: MarkOfText, from: 'end' | 'start'): void
  /** What stands between the two words now. */
  drawn(): string[]
  /** What is chosen, from where the caret was first to where it is now, by letters of the paragraph. */
  selection(): [anchor: number, head: number]
}

const page: ArrowKeysPage = {
  marks: Object.keys(MARKS) as MarkOfText[],
  open(mark, from) {
    const doc = yjsAdapter.fromMarkdown(`${TEXT[mark] ?? 'Before after'}\n`, 'design')
    const editor = new Editor({
      element: document.getElementById('root')!,
      extensions: specPageExtensions({ kind: 'design', t, doc, provider: { awareness: new Awareness(doc) }, user: { name: 'Eddie', color: '#4b5563' }, documentId: 'document' } as unknown as Parameters<typeof specPageExtensions>[0]),
    })
    editor.registerPlugin(new Plugin({ props: { decorations: (state) => MARKS[mark](state.doc, TEXT[mark] ? 7 : 8) } }))
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from === 'end' ? 13 : 1)))
    editor.view.focus()
    page.selection = () => [editor.state.selection.anchor - 1, editor.state.selection.head - 1]
  },
  drawn: () => [...document.querySelectorAll('p .ProseMirror-widget')].map((one) => one.className),
  selection: () => [0, 0],
}
Object.assign(window, { page })
