/**
 * SGN-6: where the dialogs of a requirements document open: **Insert a shared requirement** and **For other projects**. They are
 * loaded when they are first asked for. What was inserted comes over the document's own connection: the page waits for it
 * and brings it into view.
 */
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import type { InsertedSharedRequirement } from '@nexgile/platform-client'
import { showSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { suggestionOf } from '../paths'
import { goToPlace } from '../sources/useRequirementSources'
import { showSuggestion } from '../suggestions/SuggestionsPanel'
import { requirementsIn } from './model'
import { closeSharedDialog, useSharedDialog } from './open-state'

const InsertDialog = lazy(() => import('./InsertDialog'))
const PublishDialog = lazy(() => import('./PublishDialog'))

/** How long the page waits for the text of what was inserted. */
export const TEXT_WAIT_MS = 10_000

/** Runs `show` with each change of the document until it answers true, or for `TEXT_WAIT_MS`; returns what stops it. */
export function whenThere(editor: Pick<Editor, 'on' | 'off' | 'isDestroyed'>, show: () => boolean): () => void {
  const stop = () => {
    clearTimeout(timer)
    editor.off('update', look)
  }
  const look = () => {
    if (editor.isDestroyed || show()) stop()
  }
  const timer = setTimeout(stop, TEXT_WAIT_MS)
  editor.on('update', look)
  look()
  return stop
}

export function SharedRequirementsHost({ ctx, orgSlug, projectKey }: { ctx: SpecDocumentContext; orgSlug: string | undefined; projectKey: string | undefined }) {
  const { t } = useTranslation()
  const { orgId, projectId, documentId, editor } = ctx
  const dialog = useSharedDialog(documentId)
  const [inserted, setInserted] = useState<InsertedSharedRequirement | null>(null)
  useEffect(() => () => closeSharedDialog(documentId), [documentId])
  // the requirements as they are when the dialog opens: others may go on writing
  const document = useMemo(() => (dialog === 'publish' && editor ? requirementsIn(editor) : null), [dialog, editor])
  useEffect(() => {
    if (!inserted || !editor) return
    return whenThere(editor, () => {
      if (inserted.accepted) return goToPlace(editor, 'requirements', inserted.requirementId)
      if (!showSuggestion(editor, inserted.suggestionId)) return false
      showSpecSidePanel('suggestions')
      return true
    })
  }, [editor, inserted])

  // a link from the sources to check: the suggestion comes with the text
  useEffect(() => {
    const asked = editor ? suggestionOf(window.location.search) : null
    if (!editor || !asked) return
    showSpecSidePanel('suggestions')
    return whenThere(editor, () => showSuggestion(editor, asked))
  }, [editor])

  const close = () => closeSharedDialog(documentId)
  return (
    <>
      <p role="status" className="sr-only" data-shared-inserted={inserted?.requirementId}>
        {inserted ? t(inserted.accepted ? 'specs.shared.insert.done' : 'specs.shared.insert.doneSuggested', { id: inserted.requirementId }) : ''}
      </p>
      <Suspense fallback={null}>
        {dialog === 'insert' && editor && (
          <InsertDialog
            orgId={orgId}
            documentId={documentId}
            isSuggested={ctx.mode === 'suggesting' || ctx.locked === true || !ctx.allowed.includes('document.edit')}
            onClose={close}
            onInserted={(answer) => {
              close()
              setInserted(answer)
            }}
          />
        )}
        {document && orgSlug && projectKey && <PublishDialog orgId={orgId} projectId={projectId} orgSlug={orgSlug} projectKey={projectKey} documentId={documentId} document={document} onClose={close} />}
      </Suspense>
    </>
  )
}
