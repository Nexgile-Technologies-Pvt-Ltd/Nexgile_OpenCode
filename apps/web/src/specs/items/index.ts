/** PGE-2: **Make a work item** in the small bar at selected text. Imported once by each document page (`editor/document-parts.ts`). */
import { ListPlus } from 'lucide-react'
import { registerSpecDocumentAction } from '../editor/registries'
import { askForWorkItem, makesWorkItems, toText } from './from-text'

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({
    id: 'items.from-text',
    labelKey: 'specs.workItems.fromText.action',
    place: 'selection',
    order: 50,
    icon: ListPlus,
    part: true,
    visible: makesWorkItems,
    run: (ctx) => {
      if (!ctx.selection) return
      const next = { documentId: ctx.documentId, text: ctx.selection.text, editor: ctx.editor }
      // the bar goes while the form is open
      toText(next)
      askForWorkItem(next)
    },
  })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
