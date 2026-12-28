/**
 * SCP-5 on the document pages: **Choose quality targets** in the toolbar of a spec's requirements and of the project's
 * constraints document, for people who may write them. Imported once by each document page, in the browser only.
 */
import { Target } from 'lucide-react'
import { registerSpecDocumentAction } from '../editor/registries'
import { openQualityTargets, qualityTargetsVisible } from './open-state'

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({
    id: 'choose-quality-targets',
    icon: Target,
    labelKey: 'specs.quality.title',
    placement: 'toolbar',
    place: 'slash',
    visible: qualityTargetsVisible,
    run: (ctx) => openQualityTargets(ctx.documentId),
  })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
