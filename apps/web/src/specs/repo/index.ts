/**
 * SPC-13 on the spec page and the project document page: registers **Download** in the document toolbar
 * (`registerSpecDocumentAction`), shown to everyone who can read the document. It saves SPC-01's
 * `GET …/documents/:id/markdown?download=1` (`<spec>-<kind>.md`, or `<name>.md` for a product or steering document).
 * Imported once by the spec page, in the browser only; a hot reload removes the registration before the module runs
 * again.
 */
import { Download } from 'lucide-react'
import { isHandledBySession } from '../../shell/errors'
import { registerSpecDocumentAction, type SpecDocumentContext } from '../editor/registries'
import { saveDownload, type DownloadClient } from '../restricted/DownloadLink'

export const DOWNLOAD_ACTION_ID = 'repo.download'

/** Through the tab's client, which asks first when the text rests on restricted sources (TRC-9). What went wrong is said by the page's bar. */
export async function downloadDocument(ctx: Pick<SpecDocumentContext, 'orgId' | 'documentId'>, client?: DownloadClient, save?: (blob: Blob, fileName: string) => void): Promise<void> {
  try {
    await saveDownload((tab) => tab.download('specs.document.markdown', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, query: { download: '1' } }), 'document.md', client, save)
  } catch (error) {
    if (!isHandledBySession(error)) throw error
  }
}

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({ id: DOWNLOAD_ACTION_ID, labelKey: 'specs.repo.download.document', placement: 'toolbar', place: 'menu', group: 'take', icon: Download, menuKey: 'specs.frame.menu.markdown', shared: true, part: true, visible: () => true, run: (ctx) => downloadDocument(ctx) })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
