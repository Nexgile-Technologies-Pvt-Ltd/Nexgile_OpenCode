/**
 * A template as the page it makes (DPH-2): headings, guidance and tables as a document shows them, written in like one,
 * instead of its Markdown. It has the schema of the documents and their lossless Markdown, so the lines that nobody
 * touched stay as they were typed, and a line of their own form (`{{title}}`, `<trigger>`) is only text. Nobody else is
 * in here: it has an undo of its own, no comments, suggestions, checks or uploads.
 *
 * `TemplatePage` is written in; `ReadOnlyPage` shows a page that is not stored, as the made-up feature. A text that the
 * schema cannot read (`canBePage`) stays Markdown.
 */
import { Extension, type AnyExtension } from '@tiptap/core'
import { history, redo, undo } from '@tiptap/pm/history'
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react'
import { useEffect, useMemo, useRef, type MouseEvent } from 'react'
import { parseSpecMarkdown, serializeSpecDoc, specEditorExtensions } from '@nexgile/spec-editor'
import { pasteGuardPlugin } from '../editor/extensions'
import { pastedHtmlPlugin, smartPastePlugin } from '../editor/smart-paste'
import { langOf } from '../text-lang'

const KIND = 'feature'

const OwnUndo = Extension.create({
  name: 'templateUndo',
  addProseMirrorPlugins: () => [history()],
  addKeyboardShortcuts() {
    const run = (step: typeof undo) => () => this.editor.isEditable && step(this.editor.state, this.editor.view.dispatch)
    return { 'Mod-z': run(undo), 'Mod-y': run(redo), 'Shift-Mod-z': run(redo) }
  },
})

/** Pictures stay out (a template has no place to upload them to), and Markdown from another editor comes in as a page. */
const Paste = Extension.create({
  name: 'templatePaste',
  addProseMirrorPlugins: () => [pastedHtmlPlugin(() => undefined), pasteGuardPlugin(undefined, KIND), smartPastePlugin()],
})

function pageOf(markdown: string): JSONContent | null {
  try {
    return parseSpecMarkdown(markdown, KIND).doc
  } catch {
    return null
  }
}

/** Whether the text can be shown and written as a page. */
export const canBePage = (markdown: string): boolean => pageOf(markdown) !== null

/** A press on a link of a template leads nowhere: its address is one of the page that will be made. */
function stay(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest('a[href]')) event.preventDefault()
}

export interface TemplatePageProps {
  markdown: string
  /** Without it the page is read only. */
  onChange?: ((markdown: string) => void) | undefined
  label: string
  describedBy?: string | undefined
  invalid?: boolean | undefined
}

export function TemplatePage({ markdown, onChange, label, describedBy, invalid }: TemplatePageProps) {
  /** The Markdown of what stands on the page: another text than this one came from outside. */
  const shown = useRef(markdown)
  const change = useRef(onChange)
  change.current = onChange
  const extensions = useMemo<AnyExtension[]>(() => [...specEditorExtensions(KIND), OwnUndo, Paste], [])
  const editable = onChange !== undefined
  const attributes = {
    class: 'spec-editor-content', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, 'data-template-page': '',
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(invalid ? { 'aria-invalid': 'true' } : {}),
    // A read-only page is a stop of the keyboard too: it scrolls, and what it says is read there
    ...(editable ? {} : { 'aria-readonly': 'true', tabindex: '0' }),
  }
  const editor = useEditor(
    {
      extensions,
      content: pageOf(markdown) ?? undefined,
      editable,
      editorProps: { attributes },
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      onUpdate: ({ editor: now }) => {
        shown.current = serializeSpecDoc(now.state.doc)
        change.current?.(shown.current)
      },
    },
    [extensions],
  )

  useEffect(() => {
    editor.setOptions({ editable, editorProps: { attributes } })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `attributes` is made of these
  }, [editor, editable, label, describedBy, invalid])

  // Saved by somebody else, discarded, taken back, or written in the Markdown view
  useEffect(() => {
    if (markdown === shown.current) return
    const page = pageOf(markdown)
    if (!page) return
    shown.current = markdown
    editor.commands.setContent(page, { emitUpdate: false })
  }, [editor, markdown])

  const lang = useMemo(() => langOf(markdown), [markdown])
  return (
    <div className="spec-editor min-w-0 [&_.spec-editor-content]:!rounded-none [&_.spec-editor-content]:!border-0 [&_.spec-editor-content]:!bg-transparent [&_.spec-editor-content]:!shadow-none [&_.spec-editor-content]:focus-visible:!outline-2 [&_.spec-editor-content]:focus-visible:!-outline-offset-2 [&_.spec-editor-content]:focus-visible:!outline-accent" onClickCapture={stay} onAuxClickCapture={stay}>
      <EditorContent editor={editor} lang={lang} />
    </div>
  )
}
