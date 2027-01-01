/**
 * A template as the page it makes (DPH-2): headings, guidance and tables as a document shows them, written in like one,
 * instead of its Markdown. It has the schema of the documents and their lossless Markdown, so the lines that nobody
 * touched stay as they were typed, and a line of their own form (`{{title}}`, `<trigger>`) is only text. Nobody else is
 * in here: it has an undo of its own, no comments, suggestions, checks or uploads.
 *
 * `TemplatePage` is written in; `ReadOnlyPage` shows a page that is not stored, as the made-up feature. A text that the
 * schema cannot read (`canBePage`) stays Markdown.
 */
import type { AnyExtension } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/react'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { serializeSpecDoc, specEditorExtensions } from '@nexgile/spec-editor'
import { ALONE_PAGE, aloneExtensions, pageOf, stayHere } from '../editor/page-alone'
import { langOf } from '../text-lang'

const KIND = 'feature'

/** Whether the text can be shown and written as a page. */
export const canBePage = (markdown: string): boolean => pageOf(markdown, KIND) !== null

export interface TemplatePageProps {
  markdown: string
  /** Without it the page is read only. */
  onChange?: ((markdown: string) => void) | undefined
  label: string
  describedBy?: string | undefined
  invalid?: boolean | undefined
}

export function TemplatePage({ markdown, onChange, label, describedBy, invalid }: TemplatePageProps) {
  const { t } = useTranslation()
  /** The words of now: another language is no other page, which would take what was typed. */
  const words = useRef(t)
  words.current = t
  /** The Markdown of what stands on the page. */
  const shown = useRef(markdown)
  /** What `onChange` was told and does not come back as `markdown` yet, the newest last. */
  const told = useRef<string[]>([])
  const change = useRef(onChange)
  change.current = onChange
  const extensions = useMemo<AnyExtension[]>(() => [...specEditorExtensions(KIND), ...aloneExtensions(KIND, (key, values) => words.current(key, values))], [])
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
      content: pageOf(markdown, KIND) ?? undefined,
      editable,
      editorProps: { attributes },
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      onUpdate: ({ editor: now }) => {
        shown.current = serializeSpecDoc(now.state.doc)
        told.current.push(shown.current)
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
    // On a busy machine the text of a moment ago is drawn when somebody has typed on: put on the page, it would take their last letters
    const own = told.current.indexOf(markdown)
    told.current = own < 0 ? [] : told.current.slice(own + 1)
    if (own >= 0 || markdown === shown.current) return
    const page = pageOf(markdown, KIND)
    if (!page) return
    shown.current = markdown
    editor.commands.setContent(page, { emitUpdate: false })
  }, [editor, markdown])

  const lang = useMemo(() => langOf(markdown), [markdown])
  return (
    <div className={ALONE_PAGE} onClickCapture={stayHere} onAuxClickCapture={stayHere}>
      <EditorContent editor={editor} lang={lang} />
    </div>
  )
}
