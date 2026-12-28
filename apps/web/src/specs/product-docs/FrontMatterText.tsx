/** The front matter of a document as it is written (PGE-5): what the page says of it elsewhere, and every line that only a program reads. */
import { useEffect, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { frontMatterOfDoc } from '@nexgile/spec-editor'
import type { SpecDocumentContext } from '../editor/registries'

export const frontMatterIn = (editor: Editor | null): string | null => (editor && !editor.isDestroyed ? frontMatterOfDoc(editor.state.doc) : null)

export function FrontMatterText({ ctx: { editor } }: { ctx: Pick<SpecDocumentContext, 'editor'> }) {
  const [text, setText] = useState(() => frontMatterIn(editor))
  useEffect(() => {
    if (!editor) return
    const read = () => setText(frontMatterIn(editor))
    read()
    editor.on('update', read)
    return () => {
      editor.off('update', read)
    }
  }, [editor])
  return <pre className="max-h-80 overflow-auto rounded-md bg-sunken p-2 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere" tabIndex={0} dir="ltr" data-front-matter-text="">{text ?? ''}</pre>
}
