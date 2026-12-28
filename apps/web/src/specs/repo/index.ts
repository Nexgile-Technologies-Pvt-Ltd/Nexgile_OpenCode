/**
 * SPC-13 on the spec page and the project document page: registers **Download** in the document toolbar
 * (`registerSpecDocumentAction`), shown to everyone who can read the document. It saves SPC-01's
 * `GET …/documents/:id/markdown?download=1` (`<kind>.md`, or `<name>.md` for a product or steering document).
 * Imported once by the spec page, in the browser only; a hot reload removes the registration before the module runs
 * again.
 */
import { Download } from 'lucide-react'
import { saveBlobAs } from '../../settings/audit-export'
import { isHandledBySession } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { fileNameOf } from '../demands/model'
import { markdownDownloadPath } from '../editor/EditorBoundary'
import { registerSpecDocumentAction, type SpecDocumentContext } from '../editor/registries'

export const DOWNLOAD_ACTION_ID = 'repo.download'

/** The document's Markdown as a file. */
export function documentDownloadPath(ctx: Pick<SpecDocumentContext, 'orgId' | 'documentId'>): string {
  return `${markdownDownloadPath(ctx.orgId, ctx.documentId)}?download=1`
}

/** Through the tab's client, which asks first when the text rests on restricted sources (TRC-9); any other refusal is the browser's to say. */
async function download(ctx: SpecDocumentContext): Promise<void> {
  try {
    const res = await platform.download('specs.document.markdown', { params: { orgId: ctx.orgId, documentId: ctx.documentId }, query: { download: '1' } })
    saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), 'document.md'))
  } catch (error) {
    if (isHandledBySession(error)) return
    const a = document.createElement('a')
    a.href = documentDownloadPath(ctx)
    a.download = ''
    a.rel = 'noopener'
    document.body.append(a)
    a.click()
    a.remove()
  }
}

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({ id: DOWNLOAD_ACTION_ID, labelKey: 'specs.repo.download.document', placement: 'toolbar', place: 'menu', group: 'take', icon: Download, menuKey: 'specs.frame.menu.markdown', shared: true, part: true, visible: () => true, run: download })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
