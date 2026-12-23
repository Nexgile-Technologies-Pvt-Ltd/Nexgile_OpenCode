/**
 * SPC-13 on the spec page and the project document page: registers **Download** in the document toolbar
 * (`registerSpecDocumentAction`), shown to everyone who can read the document. It saves SPC-01's
 * `GET …/documents/:id/markdown?download=1` (`<kind>.md`, or `<name>.md` for a product or steering document).
 * Imported once by the spec page, in the browser only; a hot reload removes the registration before the module runs
 * again.
 */
import { markdownDownloadPath } from '../editor/EditorBoundary'
import { registerSpecDocumentAction, type SpecDocumentContext } from '../editor/registries'

export const DOWNLOAD_ACTION_ID = 'repo.download'

/** The document's Markdown as a file. */
export function documentDownloadPath(ctx: Pick<SpecDocumentContext, 'orgId' | 'documentId'>): string {
  return `${markdownDownloadPath(ctx.orgId, ctx.documentId)}?download=1`
}

function download(ctx: SpecDocumentContext): void {
  const a = document.createElement('a')
  a.href = documentDownloadPath(ctx)
  a.download = ''
  a.rel = 'noopener'
  document.body.append(a)
  a.click()
  a.remove()
}

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({ id: DOWNLOAD_ACTION_ID, labelKey: 'specs.repo.download.document', placement: 'toolbar', shared: true, part: true, visible: () => true, run: download })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}
