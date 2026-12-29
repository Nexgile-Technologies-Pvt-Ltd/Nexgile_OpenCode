/** Where **Variants and values** opens on a document page (SCP-10, `open-state.ts`); the dialog is loaded when it is first asked for. */
import { Suspense, useEffect } from 'react'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { lazyPart } from '@nexgile/ui/lazy-part'
import type { SpecDocumentContext } from '../editor/registries'
import { closeRuleVariants, useOpenRuleVariants } from './open-state'

const RuleVariantsDialog = lazyPart(() => import('./RuleVariantsDialog'))

export function RuleVariantsHost({ ctx, variants }: { ctx: SpecDocumentContext; variants: ProjectVariants }) {
  const { documentId, editor } = ctx
  const open = useOpenRuleVariants(documentId)
  useEffect(() => () => closeRuleVariants(documentId), [documentId])
  if (!open || !editor || variants.length === 0) return null
  const close = () => closeRuleVariants(documentId)
  return (
    <Suspense fallback={null}>
      <RuleVariantsDialog
        ctx={ctx}
        variants={variants}
        onClose={close}
        onDone={() => {
          close()
          // the dialog gives the focus back to its button when it goes; the rule is what the person wants to see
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
