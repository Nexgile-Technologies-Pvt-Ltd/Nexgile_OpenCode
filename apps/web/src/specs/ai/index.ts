/**
 * DSI-7 on the document pages: **AI behaviour** in the toolbar of a spec's requirements, for people who may write or suggest there.
 * Imported once by each document page, in the browser only.
 */
import { BrainCircuit } from 'lucide-react'
import { registerSpecDocumentAction } from '../editor/registries'
import { aiBehaviorVisible, openAiBehavior } from './open-state'

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({
    id: 'ai-behavior',
    icon: BrainCircuit,
    labelKey: 'specs.ai.title',
    placement: 'toolbar',
    place: 'slash',
    part: true,
    visible: (ctx) => aiBehaviorVisible(ctx),
    run: (ctx) => openAiBehavior(ctx.documentId),
  })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
