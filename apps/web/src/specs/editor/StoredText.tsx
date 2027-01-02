/**
 * The text of a document to read while it cannot be opened live and this browser has no copy of it: a server that takes no change
 * gives no ticket for the live connection (`no_changes`), and some networks let no WebSocket through. Nobody has to wait for
 * the text then: it is the Markdown that the server stored last (SPC-01's `GET …/documents/:id/markdown`), drawn in the document's schema.
 * It goes as soon as the live text is there. Where the server does not answer either, it says that the text is not here.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { EditorContent, useEditor, type AnyExtension } from '@tiptap/react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient } from '@nexgile/platform-client'
import { N, parseSpecMarkdown, specEditorExtensions, type SpecDocumentKind } from '@nexgile/spec-editor'
import { placesNow } from '../design-docs/places-now'
import { ReadOnlyLinks } from '../design-docs/ReadOnlyLinks'
import { langOf } from '../text-lang'
import { copiesOut } from './copy-out'
import { createSourceBlockView } from './nodes/SourceBlockView'

/** How long until the text is asked for again, while it does not come. */
const AGAIN_MS = 15_000

export type StoredTextClient = Pick<PlatformClient, 'call' | 'download'>

export interface StoredTextProps {
  client: StoredTextClient
  orgId: string
  documentId: string
  kind: SpecDocumentKind
  title: string
  /** The text is there to read. */
  onShown(): void
}

export function StoredText({ client, orgId, documentId, kind, title, onShown }: StoredTextProps) {
  const { t } = useTranslation()
  const [markdown, setMarkdown] = useState<string | null>(null)
  useEffect(() => {
    const gone = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = async () => {
      try {
        const answer = await client.download('specs.document.markdown', { params: { orgId, documentId }, query: {} }, { signal: gone.signal })
        const text = await answer.text()
        if (gone.signal.aborted) return
        setMarkdown(text)
        onShown()
      } catch {
        // the sentence below says it, and the live connection says why
        if (!gone.signal.aborted) timer = setTimeout(() => void read(), AGAIN_MS)
      }
    }
    void read()
    return () => {
      gone.abort()
      clearTimeout(timer)
    }
  }, [client, documentId, onShown, orgId])

  if (markdown === null) return <p className="absolute inset-x-0 -mt-8 text-label-sm text-muted-foreground" data-editor-not-here="">{t('specs.editor.status.notHere')}</p>
  return (
    <div data-editor-not-here="" data-stored-text={kind}>
      <p className="mb-4 text-label-sm text-muted-foreground" role="note">{t('specs.editor.status.storedText')}</p>
      <ReadOnlyLinks orgId={orgId} documentId={documentId} client={client}>
        <DrawnText documentId={documentId} markdown={markdown} kind={kind} title={title} />
      </ReadOnlyLinks>
    </div>
  )
}

function DrawnText({ documentId, markdown, kind, title }: { documentId: string; markdown: string; kind: SpecDocumentKind; title: string }) {
  const { t } = useTranslation()
  const content = useMemo(() => {
    try {
      return parseSpecMarkdown(markdown, kind).doc
    } catch {
      return null
    }
  }, [markdown, kind])
  // an API contract's text has its line numbers here too (DSI-1)
  const extensions = useMemo(
    () =>
      [...specEditorExtensions(kind).map((extension) =>
        extension.name === N.specSource
          ? (extension as unknown as { extend: (config: object) => AnyExtension }).extend({ addNodeView: () => ({ node, view }: { node: ProseMirrorNode; view: EditorView }) => createSourceBlockView(node, view) })
          : extension,
      ), copiesOut(t, () => placesNow(documentId))],
    [kind, t, documentId],
  )
  const editor = useEditor(
    {
      extensions,
      content: content ?? undefined,
      editable: false,
      editorProps: { attributes: { class: 'spec-editor-content', role: 'textbox', 'aria-multiline': 'true', 'aria-readonly': 'true', 'aria-label': t('specs.editor.editorLabel', { title }) } },
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
    },
    [content, extensions],
  )
  const lang = useMemo(() => langOf(markdown), [markdown])
  if (content === null) return <pre className="whitespace-pre-wrap break-words text-label-sm" lang={lang}>{markdown}</pre>
  return <EditorContent editor={editor} lang={lang} />
}
