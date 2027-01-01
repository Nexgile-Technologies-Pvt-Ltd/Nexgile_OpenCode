/**
 * When a document cannot be opened in the editor (SPC-03, failure handling): an error while the editor is created
 * or drawn shows "This document could not be opened." with a link that downloads its Markdown (SPC-01's
 * `GET …/documents/:id/markdown`), and is reported with the document id and the error's name only. The rest of the
 * page (the status line, the outline, the panels) stays.
 */
import { Component, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../pages/page-parts'
import { BrokenNumber } from '../../shell/CrashFallback'
import { DownloadLink } from '../restricted/DownloadLink'
import { reportEditorProblem } from './report'

/** SPC-01's Markdown of a document (`text/markdown`, read with the person's session). */
export function markdownDownloadPath(orgId: string, documentId: string): string {
  return `/api/v1/orgs/${encodeURIComponent(orgId)}/documents/${encodeURIComponent(documentId)}/markdown`
}

export function DocumentOpenFailed({ orgId, documentId, fileName, guest = false }: { orgId: string; documentId: string; fileName: string; guest?: boolean }) {
  const { t } = useTranslation()
  return (
    <div data-document-open-failed="">
      <Notice>
        {t('specs.editor.openFailed')}{' '}
        {/* a guest downloads nothing (SGN-2.2) */}
        {!guest && (
          <DownloadLink
            href={markdownDownloadPath(orgId, documentId)}
            get={(tab) => tab.download('specs.document.markdown', { params: { orgId, documentId }, query: { download: '1' } })}
            fallback={fileName}
            className="underline underline-offset-2"
            data-download-markdown=""
          >
            {t('specs.editor.downloadMarkdown')}
          </DownloadLink>
        )}
      </Notice>
    </div>
  )
}

export class EditorBoundary extends Component<{ documentId: string; fallback: ReactNode; children: ReactNode }, { failed: boolean; error?: unknown }> {
  override state: { failed: boolean; error?: unknown } = { failed: false }
  static getDerivedStateFromError(error: unknown): { failed: boolean; error: unknown } {
    return { failed: true, error }
  }
  override componentDidCatch(error: unknown): void {
    reportEditorProblem(error, 'open', this.props.documentId)
  }
  override render(): ReactNode {
    return this.state.failed ? <>{this.props.fallback}<BrokenNumber error={this.state.error} /></> : this.props.children
  }
}
