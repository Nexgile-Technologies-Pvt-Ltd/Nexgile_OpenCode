/**
 * EDT-7 on the document pages: **Share** in the document toolbar (SPC-03's `registerSpecDocumentAction`), shown to the
 * people who manage the project's members (Owners and Admins, `members.manage`) and never on a document that is itself
 * only shared with the person, nor in a personal space. It opens the page's `ShareDialogHost`. Imported once by each document page.
 */
import { Share2 } from 'lucide-react'
import { registerSpecDocumentAction, type SpecDocumentContext } from '../editor/registries'
import { openShareDialog } from './model'

export const SHARE_ACTION_ID = 'shares.share'

export function shareActionShown(ctx: SpecDocumentContext): boolean {
  return ctx.shared !== true && ctx.alone !== true && ctx.allowed.includes('members.manage')
}

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({ id: SHARE_ACTION_ID, labelKey: 'specs.shares.action', placement: 'toolbar', place: 'bar', order: 20, icon: Share2, visible: shareActionShown, run: ctx => openShareDialog(ctx.documentId) })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
