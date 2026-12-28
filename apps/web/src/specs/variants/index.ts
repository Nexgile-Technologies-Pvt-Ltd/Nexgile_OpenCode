/**
 * SCP-10 on the document pages: **Variants and values** in the toolbar, for people who may write in a document of a
 * project with variants. Imported once by each document page, in the browser only.
 */
import { Split } from 'lucide-react'
import { platform } from '../../shell/platform'
import { registerSpecDocumentAction } from '../editor/registries'
import { openRuleVariants, ruleVariantsVisible } from './open-state'
import { projectVariantsFor } from './project-variants'
import { hasVariantTexts } from './VariantReading'

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({
    id: 'variants.rule',
    icon: Split,
    labelKey: 'specs.variants.rule.title',
    placement: 'toolbar',
    place: 'slash',
    // the page draws its toolbar again when the variants are read (`SpecDocumentEditor`)
    visible: (ctx) => hasVariantTexts(ctx.kind) && ruleVariantsVisible(ctx) && projectVariantsFor(platform, ctx.orgId, ctx.projectId).variants().length > 0,
    run: (ctx) => openRuleVariants(ctx.documentId),
  })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
