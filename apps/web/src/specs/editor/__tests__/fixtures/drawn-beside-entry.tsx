/** Browser fixture of ../drawn-beside.browser.test.ts: a document in the editor of its page, and something beside it that React draws. */
import { Editor } from '@tiptap/core'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Awareness } from 'y-protocols/awareness'
import { yjsAdapter } from '@nexgile/spec-editor/collab/adapter'
import { specPageExtensions } from '../../extensions'

export interface DrawnBesidePage {
  /** Draws once more what is beside the text; how often a node inside the text was asked for the one after it meanwhile. */
  draw(): number
  /** The same while the caret is in a field like the editor that nobody told React about. */
  drawBesideAnother(): number
  /** What a browser, a screen reader and ProseMirror read of the editor. */
  field(): { attribute: string | null; isEditable: boolean; hasFocus: boolean; offset: number }
  setEditable(isEditable: boolean): { attribute: string | null; property: string }
}

const doc = yjsAdapter.fromMarkdown(`# Design\n\n${Array.from({ length: 50 }, (_, i) => `Paragraph ${i + 1}.`).join('\n\n')}\n`, 'design')
const editor = new Editor({
  element: document.getElementById('root')!,
  extensions: specPageExtensions({ kind: 'design', t: (key: string) => key, doc, provider: { awareness: new Awareness(doc) }, user: { name: 'Eddie', color: '#4b5563' }, documentId: 'document' } as unknown as Parameters<typeof specPageExtensions>[0]),
})
const beside = document.body.appendChild(document.createElement('div'))
let drawAgain = () => undefined as void
function Beside() {
  const [times, setTimes] = useState(0)
  drawAgain = () => setTimes((n) => n + 1)
  return <p>{times}</p>
}
flushSync(() => createRoot(beside).render(<Beside />))

const next = Object.getOwnPropertyDescriptor(Node.prototype, 'nextSibling')!
function askedIn(field: HTMLElement): number {
  let asked = 0
  Object.defineProperty(Node.prototype, 'nextSibling', { ...next, get(this: Node) {
    if (field.contains(this)) asked++
    return next.get!.call(this) as Node | null
  } })
  flushSync(drawAgain)
  Object.defineProperty(Node.prototype, 'nextSibling', next)
  return asked
}

const page: DrawnBesidePage = {
  draw() {
    editor.commands.focus(5, { scrollIntoView: false })
    editor.view.focus()
    return askedIn(editor.view.dom)
  },
  drawBesideAnother() {
    const other = document.body.appendChild(document.createElement('div'))
    other.contentEditable = 'true'
    other.innerHTML = '<p>One</p>'.repeat(50)
    other.focus()
    getSelection()!.setPosition(other.firstChild, 0)
    return askedIn(other)
  },
  field: () => ({ attribute: editor.view.dom.getAttribute('contenteditable'), isEditable: editor.view.dom.isContentEditable, hasFocus: editor.view.hasFocus(), offset: editor.state.selection.from }),
  setEditable(isEditable) {
    editor.setEditable(isEditable)
    return { attribute: editor.view.dom.getAttribute('contenteditable'), property: editor.view.dom.contentEditable }
  },
}
Object.assign(window, { page })
