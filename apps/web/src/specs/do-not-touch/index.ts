/** MAP-5: **Mark as do not touch** in the small bar at selected text of a design. Imported once by each document page (`editor/document-parts.ts`). */
import { CircleAlert } from 'lucide-react'
import { registerSpecDocumentAction } from '../editor/registries'
import { askToMark } from './marking'
import { marksPassages, passageToMark } from './passage'

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({
    id: 'do-not-touch.mark',
    labelKey: 'specs.doNotTouch.mark.action',
    // the pages of a project's designs still have the bar of before
    placement: 'selection',
    place: 'selection',
    isMore: true,
    icon: CircleAlert,
    visible: marksPassages,
    run: (ctx) => {
      const passage = passageToMark(ctx)
      if (!passage) return
      // the bar goes while the form is open
      passage.back?.()
      askToMark(passage)
    },
  })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
