/** Where **AI behaviour** opens on a requirements document (DSI-7, `open-state.ts`). The dialog is loaded when it is first asked for. */
import { Suspense, useEffect } from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import type { SpecDocumentContext } from '../editor/registries'
import { openQualityTargets, qualityTargetsVisible } from '../quality/open-state'
import { askAboutAi, askAboutAiShown } from './ask-agent'
import { closeAiBehavior, useOpenAiBehavior } from './open-state'

const AiBehaviorDialog = lazyPart(() => import('./AiBehaviorDialog'))

export function AiBehaviorHost({ ctx, orgSlug, projectKey }: { ctx: SpecDocumentContext; orgSlug: string | undefined; projectKey: string | undefined }) {
  const { documentId, editor } = ctx
  const isOpen = useOpenAiBehavior(documentId)
  useEffect(() => () => closeAiBehavior(documentId), [documentId])
  if (!isOpen || !editor) return null
  const close = () => closeAiBehavior(documentId)
  return (
    <Suspense fallback={null}>
      <AiBehaviorDialog
        ctx={ctx}
        // the test sets are of the whole project: somebody with a part of it has no page of them
        at={orgSlug && projectKey && !ctx.part ? { orgSlug, projectKey } : null}
        onSetTargets={
          qualityTargetsVisible(ctx)
            ? () => {
                close()
                openQualityTargets(documentId, 'ai_answers')
              }
            : undefined
        }
        onAskAgent={
          askAboutAiShown(ctx)
            ? () => {
                close()
                askAboutAi(ctx)
              }
            : undefined
        }
        onClose={close}
        onDone={() => {
          close()
          // the dialog gives the focus back to its button when it goes; the new section is what the person wants to see
          requestAnimationFrame(() => {
            if (editor.isDestroyed) return
            editor.view.focus()
            editor.view.dispatch(editor.state.tr.scrollIntoView())
          })
        }}
      />
    </Suspense>
  )
}
