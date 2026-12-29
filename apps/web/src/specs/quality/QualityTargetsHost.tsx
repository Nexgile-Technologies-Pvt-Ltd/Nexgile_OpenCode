/**
 * Where **Choose quality targets** opens on a document page (SCP-5): the toolbar's button and a finding's **Set a
 * target** ask for it (`open-state.ts`). The dialog and the catalogue are loaded when they are first asked for.
 */
import { Suspense, useEffect } from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import type { SpecDocumentContext } from '../editor/registries'
import { useFlag } from '../../shell/flags'
import { MEASUREMENTS_FLAG } from '../measurements/flag'
import { measurementsPath, orgQualityPath, projectOfPath } from '../paths'
import { askAboutQuality, askAboutQualityShown } from './ask-agent'
import { closeQualityTargets, useOpenQuality } from './open-state'

const QualityTargetsDialog = lazyPart(() => import('./QualityTargetsDialog'))

/** IMP-8: the measurements of the project whose page this is; undefined on a page outside it. */
function measurementsHere(): string | undefined {
  const at = projectOfPath(window.location.pathname)
  return at ? measurementsPath(at.orgSlug, at.key) : undefined
}

export function QualityTargetsHost({ ctx, orgSlug }: { ctx: SpecDocumentContext; orgSlug: string | undefined }) {
  const { documentId, editor } = ctx
  const open = useOpenQuality(documentId)
  const measurementsOn = useFlag(MEASUREMENTS_FLAG, ctx.orgId)
  useEffect(() => () => closeQualityTargets(documentId), [documentId])
  if (!open || !editor) return null
  const close = () => closeQualityTargets(documentId)
  return (
    <Suspense fallback={null}>
      <QualityTargetsDialog
        ctx={ctx}
        topic={open.topic}
        entriesHref={orgSlug ? orgQualityPath(orgSlug) : undefined}
        measurementsHref={measurementsOn ? measurementsHere() : undefined}
        onAskAgent={
          askAboutQualityShown(ctx)
            ? () => {
                close()
                askAboutQuality(ctx)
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
            // (the change scrolled to it already, but closing the dialog brings its button back into view)
            editor.view.dispatch(editor.state.tr.scrollIntoView())
          })
        }}
      />
    </Suspense>
  )
}
