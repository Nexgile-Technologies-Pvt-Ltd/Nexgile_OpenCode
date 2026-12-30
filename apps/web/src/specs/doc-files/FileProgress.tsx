/** How far a file is (SGN-3), in the dialog and on the file's own page: being made, ready with its name and size, or why not. */
import { useTranslation } from 'react-i18next'
import type { SpecDocumentFile } from '@nexgile/platform-client'
import { formatBytes, formatDate } from '../../format'
import { Notice } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { failureKey, isInVolumes } from './model'

export function FileProgress({ file, mayClose = false }: { file: SpecDocumentFile; mayClose?: boolean }) {
  const { t } = useTranslation()
  if (file.status === 'failed') {
    return (
      <div data-document-file="failed" data-failure={file.failure ?? undefined}>
        <Notice tone="error">{t(failureKey(file))}</Notice>
      </div>
    )
  }
  if (file.status !== 'ready') {
    return (
      <p role="status" className="text-label-sm" data-document-file={file.status}>
        {t('specs.docFiles.making')} {mayClose && t('specs.docFiles.makingClose')}
      </p>
    )
  }
  const name = file.fileName ?? ''
  return (
    <div role="status" className="flex flex-col gap-1 text-label-sm" data-document-file="ready">
      <p>
        <span className="font-medium" {...nameProps(name, 120)} /> <span className="text-foreground/70">({formatBytes(file.sizeBytes ?? 0)})</span>
      </p>
      <p className="text-foreground/70">{t('specs.docFiles.until', { date: formatDate(file.expiresAt) })}</p>
      {isInVolumes(file) && <p data-volumes>{t('specs.docFiles.volumes')}</p>}
      {file.picturesLeftOut !== null && file.picturesLeftOut > 0 && <p data-pictures-left-out={file.picturesLeftOut}>{t('specs.docFiles.picturesLeftOut', { count: file.picturesLeftOut })}</p>}
    </div>
  )
}
