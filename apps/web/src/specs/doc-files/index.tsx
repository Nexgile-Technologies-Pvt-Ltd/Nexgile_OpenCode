/**
 * SGN-3 on the document pages: **Download as Word or PDF** in the document toolbar (`registerSpecDocumentAction`), for everyone
 * who reads the document, on a document shared with the person too. Knowledge notes and API contracts have none. The same button for a
 * spec and for a page's documents is `DocumentFileButton`. Imported once by each document page.
 */
import { useTranslation } from 'react-i18next'
import { FileDown } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { flagsStore, useFlag } from '../../shell/flags'
import { registerSpecDocumentAction, type SpecDocumentContext } from '../editor/registries'
import { hasVariantTexts } from '../variants/kinds'
import { isOnePage } from '../summaries/open-page'
import { DOCUMENT_FILES_FLAG, type FileTarget } from './model'
import { openFileDialog } from './request'

export const DOCUMENT_FILE_ACTION_ID = 'doc-files.download'

export function documentFileShown(ctx: Pick<SpecDocumentContext, 'orgId' | 'kind'>, isOn: (orgId: string) => boolean = (orgId) => flagsStore.isOn(orgId, DOCUMENT_FILES_FLAG)): boolean {
  return ctx.kind !== 'knowledge' && ctx.kind !== 'contract' && isOn(ctx.orgId)
}

if (typeof window !== 'undefined') {
  const remove = registerSpecDocumentAction({
    id: DOCUMENT_FILE_ACTION_ID,
    labelKey: 'specs.docFiles.action',
    placement: 'toolbar',
    place: 'menu',
    group: 'take',
    icon: FileDown,
    shared: true,
    part: true,
    visible: documentFileShown,
    run: (ctx) => openFileDialog(ctx.orgId, { of: 'document', documentId: ctx.documentId, projectId: ctx.projectId, kind: ctx.kind, shared: ctx.shared === true, variants: !ctx.shared && !ctx.guest && !ctx.part && hasVariantTexts(ctx.kind), onePage: isOnePage(ctx.documentId) }),
  })
  if (import.meta.hot) import.meta.hot.dispose(remove)
}

/** **Download as Word or PDF** for a spec or a page's documents; nothing while the kill switch is off. */
export function DocumentFileButton({ orgId, target, disabled = false, className = '' }: { orgId: string; target: FileTarget; disabled?: boolean; className?: string }) {
  const { t } = useTranslation()
  if (!useFlag(DOCUMENT_FILES_FLAG, orgId)) return null
  return (
    <SecondaryButton className={className} disabled={disabled} aria-disabled={disabled} aria-haspopup="dialog" onClick={() => openFileDialog(orgId, target)} data-document-file-button={target.of}>
      {t('specs.docFiles.action')}
    </SecondaryButton>
  )
}
