/**
 * PGE-7 for somebody outside the project: a one-page summary that was given to a guest, or shared with a colleague, looks as it does for the
 * project's members. The names behind its statements are small chips there too, or each sentence would seem to end with words that say
 * nothing. Its bar, its sources and its menu are the project's, so none of them is here.
 */
import { registerSpecDocumentBar, type SpecDocumentContext } from '../editor/registries'
import { useSummaryLook } from './summary-text'

function SummaryLook({ ctx }: { ctx: SpecDocumentContext }): null {
  useSummaryLook(ctx.editor, false)
  return null
}

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentBar({ id: 'summaries.shared-look', component: SummaryLook, visible: (ctx) => ctx.onePage === true, shared: true, guest: true })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
